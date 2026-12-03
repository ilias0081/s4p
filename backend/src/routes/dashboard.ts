import { Router } from 'express';

import {
  createEditDraft,
  deleteWorkflow,
  editWorkflow,
  getWorkflows,
  getManualWorkflowRunProgress,
  startManualWorkflowRun,
  publishWorkflow,
  setWorkflowActive,
  setWorkflow,
} from '../controllers/dashboardController.js';
import { 
  completeOAuth, 
  getAuthUrl, 
  getIntegrations,
  deleteIntegration
} from '../controllers/integrationController.js';

const dashboardRouter = Router();

dashboardRouter.get('/workflows', getWorkflows);
dashboardRouter.post('/workflows', setWorkflow);
dashboardRouter.post('/workflows/:workflowId/publish', publishWorkflow);
dashboardRouter.post('/workflows/:workflowId/runs', startManualWorkflowRun);
dashboardRouter.get('/workflows/:workflowId/runs/:executionId', getManualWorkflowRunProgress);
dashboardRouter.patch('/workflows/:workflowId/active', setWorkflowActive);
dashboardRouter.post('/workflows/:workflowId/draft', createEditDraft);
dashboardRouter.put('/workflows/:workflowId', editWorkflow);
dashboardRouter.delete('/workflows/:workflowId', deleteWorkflow);

dashboardRouter.get('/integrations', getIntegrations);
dashboardRouter.post('/integrations/:integrationId/auth-url', getAuthUrl);
dashboardRouter.delete('/integrations/:integrationId/delete', deleteIntegration);
dashboardRouter.post('/integrations/oauth-callback', completeOAuth);

export { dashboardRouter };
