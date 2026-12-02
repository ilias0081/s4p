import { logger } from '../lib/logger.js';
import { resolveOperationReferences } from '../lib/operationReferences.js';
import { codedError } from '../lib/utils.js';
import { loadApp } from './appService.js';
import { type findSubscriptions, matchingTriggers } from './subscriptionService.js';
import { getWorkflowOperations } from './workflowEditorService.js';

export async function runWorkflow(userId: string, workflowId: string, webhookData?: unknown): Promise<void> {
  const operations = await getWorkflowOperations(userId, workflowId);
  if (!operations) throw codedError('WORKFLOW_NOT_FOUND', 'Workflow not found.');

  const roots = operations.filter((operation) => operation.previous_operation_id === null);
  const trigger = roots[0];
  if (roots.length !== 1 || trigger.type !== 'trigger') {
    throw codedError('WORKFLOW_TRIGGER_INVALID', 'Workflow must start with a single trigger.');
  }

  const operationsById = new Map(operations.map((operation) => [operation.id, operation]));
  const visited = new Set<string>();
  const steps = [];
  let operation = trigger;
  for (;;) {
    const { id, type, app_id: appId, app_method: method, next_operation_id_true: nextId } = operation;
    if (visited.has(id) || operation.next_operation_id_false !== null ||
      type !== (id === trigger.id ? 'trigger' : 'action_in_app') || !appId || !method) {
      throw codedError('WORKFLOW_OPERATION_UNSUPPORTED', 'Workflow contains an invalid or unsupported operation.');
    }
    visited.add(id);
    const app = await loadApp(appId);
    if (!app.getAppMethods(type).some((candidate) => candidate.method === method)) {
      throw codedError('WORKFLOW_OPERATION_UNSUPPORTED', 'Workflow operation method is unavailable.');
    }
    steps.push({ operation, app, method });
    if (!nextId) break;

    const next = operationsById.get(nextId);
    if (!next || next.previous_operation_id !== id) {
      throw codedError('WORKFLOW_CONNECTION_INVALID', 'Workflow contains an invalid connection.');
    }
    operation = next;
  }
  if (visited.size !== operations.length) {
    throw codedError('WORKFLOW_CONNECTION_INVALID', 'Workflow contains disconnected operations.');
  }

  const outputs = new Map<string, unknown>();
  for (const { operation: step, app, method } of steps) {
    app.setAppExecutionContext({
      userId, operationId: step.id, workflowId,
      ...(step.type === 'trigger' && webhookData !== undefined ? { webhookData } : {}),
    });
    const configuration = resolveOperationReferences(step.configuration, outputs);
    outputs.set(step.id.toLowerCase(), await app.executeMethod(method, configuration));
  }
}

export async function activateWorkflows(subscription: Awaited<ReturnType<typeof findSubscriptions>>[number], webhookData: unknown) {
  const triggers = await matchingTriggers(subscription.user_id, subscription.app_id, subscription.trigger_method);
  const workflowIds = [...new Set(triggers.map((trigger) => trigger.workflow_id))];
  const runs = await Promise.allSettled(workflowIds.map((workflowId) => runWorkflow(subscription.user_id, workflowId, webhookData)));
  for (const [index, run] of runs.entries()) {
    if (run.status === 'rejected') {
      const error = run.reason;
      const code = error instanceof Error && 'code' in error ? error.code : 'WORKFLOW_RUN_FAILED';
      logger.error(Object.assign(new Error('Webhook workflow execution failed.'), {
        code, workflowId: workflowIds[index],
        providerStatus: error instanceof Error && 'providerStatus' in error ? error.providerStatus : undefined,
        providerErrorCode: error instanceof Error && 'providerErrorCode' in error ? error.providerErrorCode : undefined,
        providerRequestId: error instanceof Error && 'providerRequestId' in error ? error.providerRequestId : undefined,
      }));
    }
  }
}
