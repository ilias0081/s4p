import type { Request, Response } from 'express';
import { z } from 'zod';
import { randomBytes, timingSafeEqual } from 'node:crypto';

import { env } from '../../config/env.js';
import { Integration, type IntegrationAccount, type OAuthTokens } from '../../lib/Integration.js';
import { logger } from '../../lib/logger.js';
import { codedError, handleError } from '../../lib/utils.js';
import { findSubscriptions } from '../../services/subscriptionService.js';
import { activateWorkflows } from '../../services/workflowExecutionService.js';

export default class MicrosoftGraph extends Integration<z.output<typeof MicrosoftGraph.credentials>> {
  private static readonly meSchema = z.object({
    id: z.string().min(1),
    mail: z.string().nullish(),
    userPrincipalName: z.string().min(1),
  });

  private static readonly tokenErrorSchema = z.object({ error: z.string() });

  private static readonly credentials = z.object({
    clientId: z.string().min(1),
    tenantId: z.string().min(1),
    clientSecret: z.string().min(1),
  });

  readonly supportsPkce = true;

  override async request(
    userId: string,
    path: string,
    init: Omit<RequestInit, 'body'> & { body?: string } = {},
  ): Promise<globalThis.Response> {
    const url = new URL(path, 'https://graph.microsoft.com/v1.0/');
    if (url.origin !== 'https://graph.microsoft.com') {
      throw codedError('GRAPH_REQUEST_URL_INVALID', 'Expected a Microsoft Graph URL.');
    }

    const token = await this.getAccessToken(userId);
    const response = await this.sendWithAccessToken(url, token, init);
    if (response.status !== 401) return response;

    await response.body?.cancel().catch(() => {});
    init.signal?.throwIfAborted();
    const refreshedToken = await this.refreshAfterRejectedToken(userId, token);
    return this.sendWithAccessToken(url, refreshedToken, init);
  }

  private sendWithAccessToken(url: URL, token: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetch(url, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(15_000),
    });
  }

  private async requestJson(userId: string, path: string, body: object, headers: Record<string, string>): Promise<unknown> {
    try {
      const response = await this.request(userId, path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw codedError('EXTERNAL_SERVICE_FAILED', `Microsoft Graph request returned ${response.status}.`);
      }
      return await response.json();
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw codedError('EXTERNAL_SERVICE_TIMEOUT', 'Microsoft Graph request timed out.');
      }
      if (error instanceof Error && 'code' in error) throw error;
      throw codedError('EXTERNAL_SERVICE_FAILED', 'Microsoft Graph request failed.');
    }
  }

  protected readonly credentialsSchema = MicrosoftGraph.credentials;

  protected getAuthEndpoint(): string {
    const { tenantId } = this.getCredentials();

    return `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize`;
  }

  protected getScopes(): string[] {
    return ['openid', 'profile', 'email', 'offline_access', 'User.Read', 'Mail.ReadWrite', 'Mail.Send', 'Files.ReadWrite'];
  }

  protected getTokenEndpoint(): string {
    const { tenantId } = this.getCredentials();

    return `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  }

  protected async requestTokenRefresh(refreshToken: string): Promise<OAuthTokens> {
    const { clientId, clientSecret } = this.getCredentials();
    const response = await fetch(this.getTokenEndpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = MicrosoftGraph.tokenErrorSchema.safeParse(body);
      if (error.success && ['invalid_grant', 'interaction_required', 'consent_required', 'login_required'].includes(error.data.error)) {
        throw codedError('OAUTH_REAUTH_REQUIRED', 'Reconnect Microsoft to authorize access again.');
      }
      throw codedError('OAUTH_TOKEN_REFRESH_FAILED', `Microsoft token refresh returned ${response.status}.`);
    }
    return this.parseTokenResponse(body);
  }

  protected async getAccount(accessToken: string): Promise<IntegrationAccount> {
    // OAuth completion looks up the profile before saving the exchanged token.
    const response = await this.sendWithAccessToken(new URL('https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName'), accessToken);

    if (!response.ok) {
      throw codedError('OAUTH_ACCOUNT_LOOKUP_FAILED', `Microsoft Graph /me returned ${response.status}.`);
    }

    const me = MicrosoftGraph.meSchema.safeParse(await response.json());

    if (!me.success) {
      throw codedError('OAUTH_ACCOUNT_LOOKUP_FAILED', 'Microsoft Graph /me returned an unexpected response.');
    }

    return { accountId: me.data.id, email: me.data.mail ?? me.data.userPrincipalName };
  }

  static async microsoftGraphWebhook(request: Request, response: Response) {
    const validationToken = request.query.validationToken;
    if (typeof validationToken === 'string') {
      response.set('X-Content-Type-Options', 'nosniff').type('text/plain').send(validationToken);
      return;
    }

    const notifications = MicrosoftGraph.parseNotifications(request.body);
    if (!notifications) {
      response.sendStatus(400);
      return;
    }

    try {
      const ids = [...new Set(notifications.map((item) => item.subscriptionId))];
      const records = ids.length ? await findSubscriptions('microsoft_graph', ids) : [];
      const subscriptions = new Map(records.map((record) => [record.provider_subscription_id, record]));

      const now = Date.now();
      for (const [key, expiry] of MicrosoftGraph.recentDeliveries) {
        if (expiry <= now) MicrosoftGraph.recentDeliveries.delete(key);
      }

      response.sendStatus(202);
      for (const notification of notifications) {
        const subscription = subscriptions.get(notification.subscriptionId);
        if (!subscription || notification.changeType !== 'created' ||
          !MicrosoftGraph.matchesClientState(subscription.provider_data, notification.clientState)) continue;

        const key = JSON.stringify([notification.subscriptionId, notification.resourceData.id]);
        if (MicrosoftGraph.recentDeliveries.has(key)) continue;
        if (MicrosoftGraph.recentDeliveries.size >= 10_000) {
          const oldest = MicrosoftGraph.recentDeliveries.keys().next();
          if (!oldest.done) MicrosoftGraph.recentDeliveries.delete(oldest.value);
        }
        MicrosoftGraph.recentDeliveries.set(key, now + 4 * 60 * 60 * 1000);

        void activateWorkflows(subscription, notification.resourceData).catch(() => {
          logger.error(new Error('Microsoft Graph webhook dispatch failed.'));
        });
      }
    } catch (error) {
      if (!handleError(error, response)) response.sendStatus(500);
    }
  }

  /*
   * --------------------------------------------
   * Subscriptions and webhook delivery
   * --------------------------------------------
   */
  private static readonly recentDeliveries = new Map<string, number>();

  private static readonly notificationSchema = z.object({
    subscriptionId: z.uuid(),
    clientState: z.string().length(64),
    changeType: z.string(),
    resourceData: z.looseObject({ id: z.string().min(1) }),
  });

  private static readonly notificationBatchSchema = z.object({ value: z.array(z.unknown()) });
  private static readonly clientStateSchema = z.string().regex(/^[0-9a-f]{64}$/);
  private static readonly providerDataSchema = z.object({ clientState: MicrosoftGraph.clientStateSchema });
  private static readonly subscriptionSchema = z.object({
    id: z.uuid(),
    expirationDateTime: z.iso.datetime({ offset: true }),
  });

  static parseNotifications(body: unknown) {
    const batch = MicrosoftGraph.notificationBatchSchema.safeParse(body);
    return batch.success ? batch.data.value.flatMap((item) => {
      const result = MicrosoftGraph.notificationSchema.safeParse(item);
      return result.success ? [result.data] : [];
    }) : undefined;
  }

  static matchesClientState(providerData: unknown, received: string) {
    const result = MicrosoftGraph.providerDataSchema.safeParse(providerData);
    return result.success && MicrosoftGraph.clientStateSchema.safeParse(received).success &&
      timingSafeEqual(Buffer.from(result.data.clientState, 'hex'), Buffer.from(received, 'hex'));
  }

  async createChangeSubscription(
    userId: string,
    options: { resource: string; changeType: string; expirationDateTime: string },
    headers: Record<string, string> = {},
  ) {
    const notificationUrl = URL.parse(env.webhookBaseUrl ?? '');
    if (notificationUrl?.protocol !== 'https:') {
      throw codedError('WEBHOOK_CONFIGURATION_INVALID', 'WEBHOOK_BASE_URL must be a public HTTPS base URL.');
    }
    const clientState = randomBytes(32).toString('hex');
    const subscription = await this.requestJson(userId, 'subscriptions', {
      ...options,
      notificationUrl: new URL('/api/webhooks/microsoft_graph', notificationUrl).href,
      clientState,
    }, headers);
    const parsed = MicrosoftGraph.subscriptionSchema.safeParse(subscription);
    if (!parsed.success) throw codedError('EXTERNAL_SERVICE_FAILED', 'Microsoft Graph returned an invalid subscription.');
    return {
      providerSubscriptionId: parsed.data.id,
      expiry: new Date(parsed.data.expirationDateTime),
      providerData: { clientState },
    };
  }

  override async unsubscribe(userId: string, providerSubscriptionId: string): Promise<void> {
    let status: number;
    try {
      const response = await this.request(userId, `subscriptions/${encodeURIComponent(providerSubscriptionId)}`, {
        method: 'DELETE',
      });
      status = response.status;
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw codedError('EXTERNAL_SERVICE_TIMEOUT', 'Microsoft Graph subscription deletion timed out.');
      }
      if (error instanceof Error && 'code' in error) throw error;
      throw codedError('EXTERNAL_SERVICE_FAILED', 'Microsoft Graph subscription deletion request failed.');
    }

    if (status !== 204 && status !== 404) {
      throw codedError('EXTERNAL_SERVICE_FAILED', `Microsoft Graph subscription deletion returned ${status}.`);
    }
  }
}
