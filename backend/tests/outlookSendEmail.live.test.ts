import assert from 'node:assert/strict';
import test from 'node:test';

import Outlook from '../src/apps/outlook/outlook.js';
import { closeDatabase, db } from '../src/db/database.js';
import MicrosoftGraph from '../src/integrations/microsoft_graph/microsoft_graph.js';

// This separate opt-in sends one real message to the fixed recipient.
// Docker: docker exec -e GRAPH_LIVE_TEST=1 -e GRAPH_LIVE_SEND=1 s4p-backend-1 node --import tsx --test tests/outlookSendEmail.live.test.ts
test('Outlook sends a live test email through Microsoft Graph', {
  skip: process.env.GRAPH_LIVE_TEST !== '1' || process.env.GRAPH_LIVE_SEND !== '1',
}, async (t) => {
  try {
    let query = db.selectFrom('s4p.user_integrations as account')
      .innerJoin('s4p.integrations as integration', 'integration.id', 'account.integration_id')
      .select(['account.user_id', 'integration.id', 'integration.name', 'integration.credentials'])
      .where('integration.name', '=', 'microsoft_graph');
    if (process.env.GRAPH_ACCOUNT_ID) query = query.where('account.id', '=', process.env.GRAPH_ACCOUNT_ID);
    const accounts = await query.execute();
    assert.equal(accounts.length, 1, 'Select exactly one Microsoft connection using GRAPH_ACCOUNT_ID if needed.');

    const { user_id: userId, ...record } = accounts[0];
    const outlook = new Outlook(new MicrosoftGraph(record));
    outlook.setAppExecutionContext({ userId, operationId: 'live-test', workflowId: 'live-test' });

    let result: unknown;
    try {
      result = await outlook.executeMethod('send_email', {
        recipients: ['ibell4567@hotmail.com'],
        subject: 'S4P Outlook send test',
        body: 'This is a test email from the S4P Outlook integration.',
      });
    } catch (error) {
      if (error instanceof Error) {
        t.diagnostic(JSON.stringify({
          code: 'code' in error ? error.code : undefined,
          status: 'providerStatus' in error ? error.providerStatus : undefined,
          graphCode: 'providerErrorCode' in error ? error.providerErrorCode : undefined,
          requestId: 'providerRequestId' in error ? error.providerRequestId : undefined,
        }));
      }
      assert.fail('Microsoft Graph did not accept the test email.');
    }
    assert.deepEqual(result, { accepted: true });
  } finally {
    await closeDatabase();
  }
});
