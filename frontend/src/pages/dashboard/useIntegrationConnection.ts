import { useEffect, useRef, useState } from 'react';
import { HTTPError } from 'ky';

import { OAUTH_CHANNEL, useCompleteIntegrationOAuth, useConnectIntegration, type OAuthMessage } from './integrations';

export function useIntegrationConnection() {
  const { mutateAsync: start } = useConnectIntegration();
  const { mutateAsync: complete } = useCompleteIntegrationOAuth();
  const popupRef = useRef<Window | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const channel = new BroadcastChannel(OAUTH_CHANNEL);
    channel.onmessage = async ({ data }: MessageEvent<OAuthMessage>) => {
      if (!popupRef.current) return;
      popupRef.current = null;

      try {
        if ('error' in data) {
          setError(data.error);
        } else {
          await complete(data.code);
        }
      } catch (cause) {
        const body = cause instanceof HTTPError
          ? await cause.response.json().catch(() => null) as { error?: string } | null
          : null;
        setError(body?.error ?? 'Unable to complete the connection. Please try again.');
      } finally {
        setPending(false);
      }
    };

    return () => {
      channel.close();
      const popup = popupRef.current;
      popupRef.current = null;
      popup?.close();
    };
  }, [complete]);

  async function connect(integrationId: string) {
    const currentPopup = popupRef.current;
    if (currentPopup && !currentPopup.closed) {
      currentPopup.focus();
      return;
    }
    if (pending && !currentPopup) return;
    popupRef.current = null;
    setError('');
    const popup = window.open('about:blank', 'integration_oauth', 'width=500,height=500');
    if (!popup) {
      setPending(false);
      setError('The popup was blocked. Allow popups for this site and try again.');
      return;
    }

    popupRef.current = popup;
    setPending(true);
    try {
      const { url } = await start(integrationId);
      if (popupRef.current === popup) popup.location.href = url;
    } catch {
      if (popupRef.current !== popup) return;
      popupRef.current = null;
      popup.close();
      setPending(false);
      setError('Unable to start the connection. Please try again.');
    }
  }

  function cancel() {
    const popup = popupRef.current;
    if (!popup) return;
    popupRef.current = null;
    popup.close();
    setPending(false);
  }

  return { connect, cancel, error, pending, waitingForPopup: pending && popupRef.current !== null };
}
