import type { Request, Response } from 'express';
import { z } from 'zod';

import { logger } from '../lib/logger.js';
import { startWorkflowExecution, waitForWorkflowExecutionProgress } from '../services/workflowExecutionService.js';
import { getUserId, handleError, validateBody } from '../lib/utils.js';
import {
  createWorkflow,
  createWorkflowDraft,
  deleteWorkflowForUser,
  getWorkflowsForUser,
  publishWorkflowForUser,
  setWorkflowActiveForUser,
  updateWorkflowForUser,
} from '../services/dashboardServices.js';

export async function getWorkflows(request: Request, response: Response) {
  try {
    const userId = getUserId(request);
    const workflows = await getWorkflowsForUser(userId);
    return response.status(200).json({ workflows });
  } catch (error) {
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to fetch workflows.' });
  }
}

export async function setWorkflow(request: Request, response: Response) {
  try {
    const userId = getUserId(request);
    const { name } = validateBody(request.body, z.object({
      name: z.string().trim().min(1),
    }));
    const workflow = await createWorkflow(userId, name);
    return response.status(201).json({ message: 'Workflow created.', workflow });
  } catch (error) {
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to create workflow.' });
  }
}

export async function createEditDraft(request: Request, response: Response) {
  try {
    const userId = getUserId(request);
    const { workflowId } = validateBody(request.params, z.object({ workflowId: z.uuid() }));
    const { mode } = validateBody(request.body ?? {}, z.object({ mode: z.enum(['copy', 'unpublish']).optional() }));
    const workflow = await createWorkflowDraft(userId, workflowId, mode);
    if (!workflow) return response.status(404).json({ error: 'Workflow not found.' });
    return mode === 'unpublish'
      ? response.status(200).json({ message: 'Workflow unpublished.', workflow })
      : response.status(201).json({ message: 'Draft created.', workflow });
  } catch (error) {
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to create a workflow draft.' });
  }
}

export async function publishWorkflow(request: Request, response: Response) {
  try {
    const userId = getUserId(request);
    const { workflowId } = validateBody(request.params, z.object({ workflowId: z.uuid() }));
    const { mode } = validateBody(request.body ?? {}, z.object({
      mode: z.enum(['separate', 'replace']).optional(),
    }));
    const workflow = await publishWorkflowForUser(userId, workflowId, mode);
    if (!workflow) return response.status(404).json({ error: 'Workflow not found.' });
    return response.status(200).json({ message: 'Workflow published.', workflow });
  } catch (error) {
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to publish workflow.' });
  }
}

export async function setWorkflowActive(request: Request, response: Response) {
  try {
    const userId = getUserId(request);
    const { workflowId } = validateBody(request.params, z.object({ workflowId: z.uuid() }));
    const { active } = validateBody(request.body, z.object({ active: z.boolean() }));
    const workflow = await setWorkflowActiveForUser(userId, workflowId, active);
    if (!workflow) return response.status(404).json({ error: 'Workflow not found.' });
    return response.status(200).json({ workflow });
  } catch (error) {
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to update workflow active status.' });
  }
}

export async function editWorkflow(request: Request, response: Response) {
  try {
    const userId = getUserId(request);
    const { workflowId } = validateBody(request.params, z.object({
      workflowId: z.uuid(),
    }));
    const { name } = validateBody(request.body, z.object({
      name: z.string().trim().min(1),
    }));
    const workflow = await updateWorkflowForUser(
      workflowId,
      userId,
      name
    );

    if (!workflow) {
      return response.status(404).json({ error: 'Workflow not found.' });
    }

    return response.status(200).json({ message: 'Workflow updated.', workflow });
  } catch (error) {
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to update workflow.' });
  }
}

export async function deleteWorkflow(request: Request, response: Response) {
  try {
    const userId = getUserId(request);
    const { workflowId } = validateBody(request.params, z.object({
      workflowId: z.uuid(),
    }));
    const wasDeleted = await deleteWorkflowForUser(workflowId, userId);

    if (!wasDeleted) {
      return response.status(404).json({ error: 'Workflow not found.' });
    }

    return response.status(204).send();
  } catch (error) {
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to delete workflow.' });
  }
}

export async function startManualWorkflowRun(request: Request, response: Response) {
  try {
    const userId = getUserId(request);
    const { workflowId } = validateBody(request.params, z.object({ workflowId: z.uuid() }));
    const { executionId, total, completion } = await startWorkflowExecution(userId, workflowId);
    void completion.catch((error: unknown) => {
      const code = error instanceof Error && 'code' in error ? error.code : 'WORKFLOW_RUN_FAILED';
      logger.error(Object.assign(new Error('Manual workflow execution failed.'), { code, workflowId, executionId }));
    });
    return response.status(202).json({ executionId, total });
  } catch (error) {
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to start workflow.' });
  }
}

export async function getManualWorkflowRunProgress(request: Request, response: Response) {
  const disconnected = new AbortController();
  const onClose = () => disconnected.abort();
  response.once('close', onClose);

  try {
    const userId = getUserId(request);
    const { workflowId, executionId } = validateBody(request.params, z.object({
      workflowId: z.uuid(),
      executionId: z.uuid(),
    }));
    const { completed } = validateBody(request.query, z.object({
      completed: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative()).optional(),
    }));
    const progress = await waitForWorkflowExecutionProgress(userId, workflowId, executionId, completed, disconnected.signal);
    if (disconnected.signal.aborted) return;
    if (!progress) return response.status(404).json({ error: 'Workflow execution not found.' });
    return response.set('Cache-Control', 'no-store').status(200).json(progress);
  } catch (error) {
    if (disconnected.signal.aborted) return;
    return handleError(error, response) ?? response.status(500).json({ error: 'Unable to fetch run progress.' });
  } finally {
    response.off('close', onClose);
  }
}
