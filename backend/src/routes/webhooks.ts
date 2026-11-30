import { Router } from 'express';

import MicrosoftGraph from '../integrations/microsoft_graph/microsoft_graph.js';

const webhookRouter = Router();

webhookRouter.post('/microsoft_graph', MicrosoftGraph.microsoftGraphWebhook);

export { webhookRouter };
