import assert from 'node:assert/strict';
import test from 'node:test';

import Outlook from '../src/apps/outlook/outlook.js';
import MicrosoftGraph from '../src/integrations/microsoft_graph/microsoft_graph.js';

test('send email maps recipients and retries only a rejected access token', async (t) => {
  const integration = new MicrosoftGraph({ id: 'integration-id', name: 'microsoft_graph', credentials: null });
  t.mock.method(integration, 'getAccessToken', async (userId: string) => {
    assert.equal(userId, 'user-id');
    return 'test-token';
  });
  const requests: Record<string, any>[] = [];
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.href, 'https://graph.microsoft.com/v1.0/me/sendMail');
    assert.equal(options.method, 'POST');
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer test-token');
    assert.equal(new Headers(options.headers).get('Content-Type'), 'application/json');
    assert.ok(options.signal instanceof AbortSignal);
    requests.push(JSON.parse(options.body as string));
    return new Response(null, { status: 202 });
  });
  const outlook = new Outlook(integration);
  outlook.setAppExecutionContext({ userId: 'user-id', operationId: 'operation-id', workflowId: 'workflow-id' });
  const input = {
    recipients: ['to@example.com', 'other@example.com'],
    cc: ['cc@example.com'], bcc: ['bcc@example.com'],
    subject: 'Hello', body: 'First line\nSecond line', saveToSentItems: false,
  };

  assert.deepEqual(await outlook.executeMethod('send_email', input), { accepted: true });
  assert.deepEqual(requests[0], {
    message: {
      subject: input.subject, body: { contentType: 'Text', content: input.body },
      toRecipients: [{ emailAddress: { address: 'to@example.com' } }, { emailAddress: { address: 'other@example.com' } }],
      ccRecipients: [{ emailAddress: { address: 'cc@example.com' } }],
      bccRecipients: [{ emailAddress: { address: 'bcc@example.com' } }],
    },
    saveToSentItems: false,
  });

  await outlook.executeMethod('send_email', { recipients: input.recipients, subject: input.subject, body: input.body });
  assert.equal(requests[1].saveToSentItems, true);
  assert.deepEqual(requests[1].message.ccRecipients, []);
  assert.deepEqual(requests[1].message.bccRecipients, []);

  await assert.rejects(outlook.executeMethod('send_email', { ...input, recipients: [] }));
  assert.equal(fetchMock.mock.callCount(), 2);

  fetchMock.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  await assert.rejects(outlook.executeMethod('send_email', input), {
    code: 'EXTERNAL_SERVICE_FAILED', message: 'Microsoft Graph sendMail request returned 403.',
  });
  assert.equal(fetchMock.mock.callCount(), 3);

  fetchMock.mock.mockImplementation(async () => { throw new DOMException('Timed out', 'TimeoutError'); });
  await assert.rejects(outlook.executeMethod('send_email', input), {
    code: 'EXTERNAL_SERVICE_TIMEOUT', message: 'Microsoft Graph sendMail request timed out after 15 seconds.',
  });
  assert.equal(fetchMock.mock.callCount(), 4);

  const refresh = t.mock.method(integration, 'refreshAccessToken', async (userId: string, rejectedToken?: string) => {
    assert.equal(userId, 'user-id');
    assert.equal(rejectedToken, 'test-token');
    return 'replacement-token';
  });
  const attempts: { authorization: string | null; body: RequestInit['body'] }[] = [];
  fetchMock.mock.mockImplementation(async (_url: URL, options: RequestInit) => {
    attempts.push({ authorization: new Headers(options.headers).get('Authorization'), body: options.body });
    return new Response(null, { status: attempts.length === 1 ? 401 : 202 });
  });
  assert.deepEqual(await outlook.executeMethod('send_email', input), { accepted: true });
  assert.deepEqual(attempts.map((attempt) => attempt.authorization), ['Bearer test-token', 'Bearer replacement-token']);
  assert.equal(attempts[0].body, attempts[1].body);
  assert.equal(refresh.mock.callCount(), 1);
});

test('inbox trigger fetches one newest email for the executing user', async (t) => {
  const integration = new MicrosoftGraph({ id: 'integration-id', name: 'microsoft_graph', credentials: null });
  t.mock.method(integration, 'getAccessToken', async (userId: string) => {
    assert.equal(userId, 'user-id');
    return 'test-token';
  });
  const email = { id: 'message-id', subject: 'Hello', body: { content: 'Email body' } };
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.origin + url.pathname, 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages');
    assert.equal(url.searchParams.get('$top'), '1');
    assert.equal(url.searchParams.get('$orderby'), 'receivedDateTime desc');
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer test-token');
    return Response.json({ value: [email] });
  });
  const outlook = new Outlook(integration);
  await assert.rejects(outlook.executeMethod('new_email_in_inbox', {}), {
    code: 'APP_EXECUTION_CONTEXT_MISSING',
  });
  assert.equal(fetchMock.mock.callCount(), 0);
  outlook.setAppExecutionContext({ userId: 'user-id', operationId: 'operation-id', workflowId: 'workflow-id' });

  assert.deepEqual(await outlook.executeMethod('new_email_in_inbox', {}), email);
  assert.equal(fetchMock.mock.callCount(), 1);

  fetchMock.mock.mockImplementation(async () => Response.json({ value: [] }));
  assert.equal(await outlook.executeMethod('new_email_in_inbox', {}), null);

  const refresh = t.mock.method(integration, 'refreshAccessToken', async () => 'replacement-token');
  fetchMock.mock.mockImplementation(async () => new Response(null, { status: 401 }));
  await assert.rejects(outlook.executeMethod('new_email_in_inbox', {}), {
    code: 'EXTERNAL_SERVICE_FAILED', message: 'Microsoft Graph inbox request returned 401.',
  });
  assert.equal(refresh.mock.callCount(), 1);
  assert.equal(fetchMock.mock.callCount(), 4);

  fetchMock.mock.mockImplementation(async () => { throw new DOMException('Timed out', 'TimeoutError'); });
  await assert.rejects(outlook.executeMethod('new_email_in_inbox', {}), {
    code: 'EXTERNAL_SERVICE_TIMEOUT', message: 'Microsoft Graph inbox request timed out after 15 seconds.',
  });
});

test('inbox webhook fetches the notified message and never falls back to the latest email', async (t) => {
  const integration = new MicrosoftGraph({ id: 'integration-id', name: 'microsoft_graph', credentials: null });
  t.mock.method(integration, 'getAccessToken', async () => 'test-token');
  const messageId = 'exact/message+id=';
  const email = { id: messageId, subject: 'Notified message' };
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.pathname, '/v1.0/me/messages/exact%2Fmessage%2Bid%3D');
    assert.equal(new Headers(options.headers).get('Prefer'), 'IdType="ImmutableId"');
    return Response.json(email);
  });
  const outlook = new Outlook(integration);
  const context = { userId: 'user-id', operationId: 'operation-id', workflowId: 'workflow-id' };
  outlook.setAppExecutionContext({ ...context, webhookData: { id: messageId, '@odata.type': '#Microsoft.Graph.Message' } });
  assert.deepEqual(await outlook.executeMethod('new_email_in_inbox', {}), email);

  fetchMock.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  await assert.rejects(outlook.executeMethod('new_email_in_inbox', {}), { code: 'EXTERNAL_SERVICE_FAILED' });
  assert.equal(fetchMock.mock.callCount(), 2);

  outlook.setAppExecutionContext({ ...context, webhookData: { id: 123 } });
  await assert.rejects(outlook.executeMethod('new_email_in_inbox', {}), { code: 'WORKFLOW_TRIGGER_INVALID' });
  assert.equal(fetchMock.mock.callCount(), 2);
});
