import type { Request, Response } from 'express';
import { z } from 'zod';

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
