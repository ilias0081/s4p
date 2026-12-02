import { Button } from '../../../lib/components/Button/Button';
import type { Integration } from '../../dashboard/integrations';
import { useIntegrationConnection } from '../../dashboard/useIntegrationConnection';
import { OperationConfigurationStep, type Navigation } from './OperationConfigurationStep';

export function IntegrationConnectionStep({ integration, loading, failed, retry, ...navigation }: Navigation & {
  integration?: Integration;
  loading: boolean;
  failed: boolean;
  retry: () => void;
}) {
  const connection = useIntegrationConnection();
  const integrationName = integration?.ui_name ?? integration?.name;

  return (
    <OperationConfigurationStep {...navigation} title="Connect integration" error={connection.error}>
      {loading ? <p className="text-sm text-secondary">Loading connection...</p> :
        failed ? (
          <p role="alert" className="text-sm text-red-400">Unable to load the connection.
            <button type="button" className="ml-2 underline" onClick={retry}>Retry</button>
          </p>
        ) : !integration ? <p className="text-sm text-secondary">This app’s integration is unavailable.</p> :
          integration.is_connected && !integration.needs_reauth ? <p className="text-sm text-secondary">{integrationName} is connected.</p> : (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-secondary">Connect {integrationName} to use this app in your workflow.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={connection.pending} onClick={() => void connection.connect(integration.id)}>
                  {connection.pending ? 'Connecting...' : integration.needs_reconnect ? 'Reconnect' : 'Connect'}
                </Button>
                {connection.waitingForPopup && (
                  <Button type="button" size="sm" variant="neutral" onClick={connection.cancel}>Cancel connection</Button>
                )}
              </div>
            </div>
          )}
    </OperationConfigurationStep>
  );
}
