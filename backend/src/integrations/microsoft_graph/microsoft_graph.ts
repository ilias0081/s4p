import { z } from 'zod';
import { randomBytes, timingSafeEqual } from 'node:crypto';

import { env } from '../../config/env.js';
import { Integration, type IntegrationAccount, type OAuthTokens } from '../../lib/Integration.js';
import { codedError } from '../../lib/utils.js';

export default class MicrosoftGraph extends Integration<z.output<typeof MicrosoftGraph.credentials>> {
  private static readonly meSchema = z.object({
    id: z.string().min(1),
    mail: z.string().nullish(),
    userPrincipalName: z.string().min(1),
  });

  private static readonly notificationSchema = z.object({
    subscriptionId: z.uuid(),
    clientState: z.string().length(64),
    changeType: z.string(),
    resourceData: z.object({ id: z.string().min(1) }),
  });

  private static readonly notificationBatchSchema = z.object({ value: z.array(z.unknown()) });
  private static readonly clientStateSchema = z.string().regex(/^[0-9a-f]{64}$/);
  private static readonly providerDataSchema = z.object({ clientState: MicrosoftGraph.clientStateSchema });
  private static readonly subscriptionSchema = z.object({
    id: z.uuid(),
    expirationDateTime: z.iso.datetime({ offset: true }),
  });
  private static readonly tokenErrorSchema = z.object({ error: z.string() });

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

  private static readonly credentials = z.object({
    clientId: z.string().min(1),
    tenantId: z.string().min(1),
    clientSecret: z.string().min(1),
  });

  readonly supportsPkce = true;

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
    const accessToken = await this.getAccessToken(userId);
    const subscription = await this.requestJson('subscriptions', accessToken, {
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

  async requestJson(path: string, accessToken: string, body?: object, headers: Record<string, string> = {}): Promise<unknown> {
    try {
      const response = await fetch(`https://graph.microsoft.com/v1.0/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          ...headers,
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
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
    const response = await fetch('https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      throw codedError('OAUTH_ACCOUNT_LOOKUP_FAILED', `Microsoft Graph /me returned ${response.status}.`);
    }

    const me = MicrosoftGraph.meSchema.safeParse(await response.json());

    if (!me.success) {
      throw codedError('OAUTH_ACCOUNT_LOOKUP_FAILED', 'Microsoft Graph /me returned an unexpected response.');
    }

    return { accountId: me.data.id, email: me.data.mail ?? me.data.userPrincipalName };
  }
}
