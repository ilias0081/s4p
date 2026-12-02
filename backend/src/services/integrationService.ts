import { sql } from 'kysely';

import { db } from '../db/database.js';
import { createCodeVerifier, type Integration, type IntegrationRecord, type PendingOAuth } from '../lib/Integration.js';
import { codedError } from '../lib/utils.js';
import { UUID } from 'crypto';
import { restoreIntegrationSubscriptions } from './subscriptionService.js';

export type IntegrationListItem = {
  id: string;
  name: string;
  ui_name: string | null;
  is_connected: boolean;
  needs_reauth: boolean;
  needs_reconnect: boolean;
};

export async function getIntegrationsForUser(userId: string): Promise<IntegrationListItem[]> {
  const rows = await db
    .selectFrom('s4p.integrations as integration')
    .leftJoin('s4p.user_integrations as connection', (join) => join
      .onRef('connection.integration_id', '=', 'integration.id').on('connection.user_id', '=', userId))
    .select((eb) => [
      'integration.id', 'integration.name', 'integration.ui_name',
      eb('connection.id', 'is not', null).as('is_connected'),
      eb.fn.coalesce('connection.needs_reauth', sql<boolean>`false`).as('needs_reauth'),
      eb.or([
        eb('connection.needs_reauth', 'is', true),
        eb.and([
          eb('connection.id', 'is', null),
          eb.exists(
            eb.selectFrom('s4p.apps as app')
              .innerJoin('s4p.operations as operation', 'operation.app_id', 'app.id')
              .innerJoin('s4p.workflows as workflow', 'workflow.id', 'operation.workflow_id')
              .select('operation.id').whereRef('app.integration_id', '=', 'integration.id')
              .where('workflow.user_id', '=', userId),
          ),
        ]),
      ]).as('needs_reconnect'),
    ])
    .orderBy('needs_reconnect', 'desc')
    .orderBy('is_connected', 'desc')
    .orderBy('integration.name', 'asc')
    .execute();

  return rows.map((row) => ({
    ...row, is_connected: Boolean(row.is_connected), needs_reconnect: Boolean(row.needs_reconnect),
  }));
}

export async function loadIntegration(integrationId: string): Promise<Integration> {
  const record: IntegrationRecord | undefined = await db
    .selectFrom('s4p.integrations')
    .select(['id', 'name', 'credentials'])
    .where('id', '=', integrationId)
    .executeTakeFirst();

  if (!record) {
    throw codedError('INTEGRATION_NOT_FOUND', 'Integration not found.');
  }

  // the name becomes part of an import path, so only accept plain identifiers
  if (!/^[a-z0-9_]+$/.test(record.name)) {
    throw codedError('INTEGRATION_NOT_SUPPORTED', `Invalid integration name: ${record.name}`);
  }

  let module: { default: new (record: IntegrationRecord) => Integration };

  try {
    const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
    module = await import(`../integrations/${record.name}/${record.name}.${extension}`);
  } catch {
    throw codedError('INTEGRATION_NOT_SUPPORTED', `No implementation for integration: ${record.name}`);
  }

  return new module.default(record);
}

export async function getIntegrationAuthUrl(
  integrationId: string,
  redirectUri: string
): Promise<{ url: string; codeVerifier?: string }> {
  const integration = await loadIntegration(integrationId);
  const codeVerifier = integration.supportsPkce ? createCodeVerifier() : undefined;

  return { url: integration.getAuthUrl(redirectUri, codeVerifier), codeVerifier };
}

export async function completeIntegrationOAuth(userId: string, pending: PendingOAuth, code: string): Promise<void> {
  const integration = await loadIntegration(pending.integrationId);
  const { tokens, account } = await integration.completeOAuth(code, pending.redirectUri, pending.codeVerifier);

  const values = {
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    access_token_expiry: tokens.expiresAt.toISOString(),
    account_id: account.accountId,
    email: account.email,
    needs_reauth: false,
  };

  await db.transaction().execute(async (trx) => {
    const existing = await trx.selectFrom('s4p.user_integrations').select(['id', 'account_id'])
      .where('user_id', '=', userId).where('integration_id', '=', pending.integrationId)
      .forUpdate().executeTakeFirst();
    if (existing && existing.account_id !== account.accountId) {
      await trx.updateTable('s4p.user_integration_subscriptions').set({ needs_reactivation: true })
        .where('user_integration_id', '=', existing.id).execute();
    }

    await trx.insertInto('s4p.user_integrations')
      .values({ user_id: userId, integration_id: pending.integrationId, ...values })
      .onConflict((oc) => oc.columns(['integration_id', 'user_id']).doUpdateSet(values))
      .execute();
  });

  await restoreIntegrationSubscriptions(userId, pending.integrationId);
}

export async function deleteIntegrationForUser(integrationId: string, userId: string) {
  const result = await db
    .deleteFrom('s4p.user_integrations')
    .where('integration_id', '=', integrationId)
    .where('user_id', '=', userId)
    .executeTakeFirst();

  return result.numDeletedRows > 0n;
}
