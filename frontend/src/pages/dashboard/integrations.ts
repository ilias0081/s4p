import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import api from '../../lib/api/api';
import { showUiError } from '../../lib/api/uiErrors';

export type Integration = {
  id: string;
  name: string;
  ui_name: string | null;
  is_connected: boolean;
  needs_reauth: boolean;
  needs_reconnect: boolean;
};

export type IntegrationsResponse = {
  integrations: Integration[];
};

export async function getIntegrations(): Promise<IntegrationsResponse> {
  return api.get('integrations').json<IntegrationsResponse>();
}

export function useIntegrations() {
  return useQuery({
    queryKey: ['integrations'],
    queryFn: getIntegrations,
  });
}

export async function getAuthUrl(integrationId: string): Promise<{ url: string }> {
  const redirectUri = `${window.location.origin}/integration_oauth_callback`;

  return api.post(`integrations/${integrationId}/auth-url`, { json: { redirectUri } }).json<{ url: string }>();
}

export async function removeIntegration(integrationId: string) {
  return api.delete(`integrations/${integrationId}/delete`)
}

export function useConnectIntegration() {
  return useMutation({
    mutationFn: getAuthUrl,
  });
}

export const OAUTH_CHANNEL = 'integration_oauth';

export type OAuthMessage = { code: string } | { error: string };

export async function completeOAuth(code: string): Promise<void> {
  const response = await api.post('integrations/oauth-callback', {
    json: { code },
    // Token exchange, profile lookup, and trigger subscription creation can each take up to 15 seconds.
    timeout: 55_000,
    retry: 0, // Authorization codes are single use.
  });
  if (response.status === 200) {
    const { warning } = await response.json<{ warning: string }>();
    showUiError(warning, 'Integration connected');
  }
}

export function useCompleteIntegrationOAuth() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: completeOAuth,
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['integrations'] }),
        queryClient.invalidateQueries({ queryKey: ['workflows'] }),
      ]);
    },
  });
}

export function useRemoveIntegration() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: removeIntegration,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['integrations'] });
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
  })
}
