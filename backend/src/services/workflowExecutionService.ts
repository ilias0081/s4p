import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { type Kysely, sql } from 'kysely';
import { db } from '../db/database.js';
import type { DB, Json } from '../db/types.js';
import { logger } from '../lib/logger.js';
import { resolveOperationReferences } from '../lib/operationReferences.js';
import { codedError } from '../lib/utils.js';
import { loadApp } from './appService.js';
import { type findSubscriptions, matchingTriggers } from './subscriptionService.js';
import { getWorkflowOperations } from './workflowEditorService.js';

type ExecutionTable = 's4p.workflow_executions' | 's4p.operation_executions';
type ExecutionStatus = 'in_progress' | 'success' | 'error';
type ExecutionDatabase = {
  [Table in ExecutionTable]: Omit<DB[Table], 'status'> & { status: ExecutionStatus };
};

// The generated types currently describe these scalar enum columns as arrays.
const executionDb = db as unknown as Kysely<ExecutionDatabase>;
type ExecutionProgress = { status: ExecutionStatus; completed: number };
type TrackedExecution = { userId: string; workflowId: string; progress: ExecutionProgress };
const trackedExecutions = new Map<string, TrackedExecution>();
const executionProgressEvents = new EventEmitter().setMaxListeners(0);
const progressWaitMs = 20_000;
const finishedProgressRetentionMs = 5 * 60_000;

function publishExecutionProgress(executionId: string, progress: ExecutionProgress) {
  const execution = trackedExecutions.get(executionId);
  if (execution) execution.progress = progress;
  executionProgressEvents.emit(executionId, progress);
}

function executionErrorInfo(error: unknown, fallbackCode: string): Json {
  const code = error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : fallbackCode;
  return { code };
}

function executionJson(value: unknown) {
  return sql<Json>`${JSON.stringify(value ?? null)}::jsonb`;
}

export async function runWorkflow(userId: string, workflowId: string, webhookData?: unknown): Promise<void> {
  const execution = await startWorkflowExecution(userId, workflowId, webhookData);
  await execution.completion;
}

export async function startWorkflowExecution(userId: string, workflowId: string, webhookData?: unknown) {
  const operations = await getWorkflowOperations(userId, workflowId);
  if (!operations) throw codedError('WORKFLOW_NOT_FOUND', 'Workflow not found.');

  const workflowExecutionId = randomUUID();
  const startedAt = new Date();
  await executionDb.insertInto('s4p.workflow_executions').values({
    id: workflowExecutionId,
    workflow_id: workflowId,
    status: 'in_progress',
    started_at: startedAt,
    finished_at: startedAt,
  }).executeTakeFirstOrThrow();

  trackedExecutions.set(workflowExecutionId, {
    userId, workflowId, progress: { status: 'in_progress', completed: 0 },
  });

  return {
    executionId: workflowExecutionId,
    total: operations.length,
    completion: completeWorkflowExecution(userId, workflowId, workflowExecutionId, operations, webhookData),
  };
}

export async function waitForWorkflowExecutionProgress(
  userId: string,
  workflowId: string,
  executionId: string,
  completed: number | undefined,
  signal: AbortSignal,
) {
  const execution = trackedExecutions.get(executionId);
  if (!execution || execution.userId !== userId || execution.workflowId !== workflowId) return;

  const { progress } = execution;
  if (progress.status !== 'in_progress' || progress.completed !== completed) return progress;

  const waitSignal = AbortSignal.any([signal, AbortSignal.timeout(progressWaitMs)]);
  try {
    const [update] = await once(executionProgressEvents, executionId, { signal: waitSignal });
    return update as ExecutionProgress;
  } catch (error) {
    if (signal.aborted) return;
    if (waitSignal.aborted) return execution.progress;
    throw error;
  }
}

async function completeWorkflowExecution(
  userId: string,
  workflowId: string,
  workflowExecutionId: string,
  operations: NonNullable<Awaited<ReturnType<typeof getWorkflowOperations>>>,
  webhookData?: unknown,
) {
  const outputs = new Map<string, unknown>();

  try {
    const steps = await buildExecutionPlan(operations);
    for (const step of steps) {
      await runWorkflowStep(userId, workflowId, workflowExecutionId, step, outputs, webhookData);
    }
    await executionDb.updateTable('s4p.workflow_executions')
      .set({ status: 'success', finished_at: new Date() })
      .where('id', '=', workflowExecutionId)
      .executeTakeFirstOrThrow();
    publishExecutionProgress(workflowExecutionId, { status: 'success', completed: outputs.size });
  } catch (error) {
    try {
      await executionDb.updateTable('s4p.workflow_executions')
        .set({ status: 'error', finished_at: new Date(), error_info: executionErrorInfo(error, 'WORKFLOW_RUN_FAILED') })
        .where('id', '=', workflowExecutionId)
        .executeTakeFirstOrThrow();
    } finally {
      publishExecutionProgress(workflowExecutionId, { status: 'error', completed: outputs.size });
    }
    throw error;
  } finally {
    setTimeout(() => trackedExecutions.delete(workflowExecutionId), finishedProgressRetentionMs).unref();
  }
}

async function buildExecutionPlan(operations: NonNullable<Awaited<ReturnType<typeof getWorkflowOperations>>>) {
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

  return steps;
}

async function runWorkflowStep(
  userId: string,
  workflowId: string,
  workflowExecutionId: string,
  { operation, app, method }: Awaited<ReturnType<typeof buildExecutionPlan>>[number],
  outputs: Map<string, unknown>,
  webhookData: unknown,
) {
  const operationExecutionId = randomUUID();
  const startedAt = new Date();
  await executionDb.insertInto('s4p.operation_executions').values({
    id: operationExecutionId,
    workflow_execution_id: workflowExecutionId,
    operation_id: operation.id,
    status: 'in_progress',
    started_at: startedAt,
    finished_at: startedAt,
  }).executeTakeFirstOrThrow();

  try {
    app.setAppExecutionContext({
      userId, operationId: operation.id, workflowId,
      ...(operation.type === 'trigger' && webhookData !== undefined ? { webhookData } : {}),
    });
    const input = resolveOperationReferences(operation.configuration, outputs);
    await executionDb.updateTable('s4p.operation_executions')
      .set({ input: executionJson(input) })
      .where('id', '=', operationExecutionId)
      .executeTakeFirstOrThrow();

    const output = await app.executeMethod(method, input);
    await executionDb.updateTable('s4p.operation_executions')
      .set({ status: 'success', finished_at: new Date(), output: executionJson(output) })
      .where('id', '=', operationExecutionId)
      .executeTakeFirstOrThrow();

    outputs.set(operation.id.toLowerCase(), output);
    publishExecutionProgress(workflowExecutionId, { status: 'in_progress', completed: outputs.size });
  } catch (error) {
    await executionDb.updateTable('s4p.operation_executions')
      .set({ status: 'error', finished_at: new Date(), error_info: executionErrorInfo(error, 'OPERATION_RUN_FAILED') })
      .where('id', '=', operationExecutionId)
      .executeTakeFirstOrThrow();
    throw error;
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
