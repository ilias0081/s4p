import { useRef } from 'react';
import warningIcon from '../../../lib/assets/warning.svg';

import { Button } from '../../../lib/components/Button/Button';
import { List, ListItem } from '../../../lib/components/List/List';
import { Modal, type ModalHandle } from '../../../lib/components/Modal/Modal';
import {
  useIntegrations,
  useRemoveIntegration,
  type Integration,
} from '../integrations';
import { useIntegrationConnection } from '../useIntegrationConnection';

export function IntegrationsPage() {
  const integrationsQuery = useIntegrations();
  const connection = useIntegrationConnection();
  const removeIntegrationMutation = useRemoveIntegration();
  const removeModalRef = useRef<ModalHandle<Integration>>(null);

  if (integrationsQuery.isLoading) {
    return <p className="text-secondary">Loading integrations...</p>;
  }

  if (integrationsQuery.isError) {
    return <p className="text-red-400">Unable to load integrations.</p>;
  }

  const integrations = integrationsQuery.data?.integrations ?? [];

  return (
    <div>
      <h2>Integrations</h2>

      {connection.error ? <p className="mt-4 text-sm text-red-400">{connection.error}</p> : null}
      {connection.waitingForPopup && (
        <Button type="button" variant="neutral" size="sm" className="mt-4" onClick={connection.cancel}>Cancel connection</Button>
      )}

      {integrations.length === 0 ? (
        <p className="mt-4 text-secondary">No integrations available.</p>
      ) : (
        <List id="integrations-list" hasSearch className="mt-4">
          {integrations.map((integration) => (
            <ListItem
              key={integration.id}
              id={`integration-${integration.id}`}
              className={integration.is_connected && !integration.needs_reconnect ? '!border-white' : ''}
              style={integration.needs_reconnect ? { borderColor: 'var(--color-warning)' } : undefined}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden">
                    <img
                      src={new URL(`../../../lib/assets/integration_app_icons/${integration.name}.webp`, import.meta.url).href}
                      alt=""
                      className="max-h-full max-w-full object-contain"
                      onError={(event) => {
                        event.currentTarget.style.visibility = 'hidden';
                      }}
                    />
                  </div>
                  <span className="searchable font-semibold">{integration.ui_name ?? integration.name}</span>
                  {integration.needs_reconnect && <img src={warningIcon} alt="Needs reconnection" className="size-5 shrink-0" />}
                </div>
                {integration.is_connected && !integration.needs_reconnect ? (
                  <Button
                    variant="danger"
                    size="sm"
                    className="!text-red-600 hover:!text-red-700"
                    disabled={removeIntegrationMutation.isPending && removeIntegrationMutation.variables === integration.id}
                    onClick={() => removeModalRef.current?.showModal(integration)}
                  >
                    Remove
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={connection.pending}
                    onClick={() => void connection.connect(integration.id)}
                  >
                    {integration.needs_reconnect ? 'Reconnect' : 'Connect'}
                  </Button>
                )}
              </div>
            </ListItem>
          ))}
        </List>
      )}

      <Modal<Integration>
        ref={removeModalRef}
        add_title="Remove integration"
        body={() => (
          <p>Are you sure you want to remove this integration? This may break your workflows.</p>
        )}
        footer={({ status }) => (
          <>
            <Button
              type="button"
              variant="neutral"
              disabled={status === 'loading'}
              onClick={() => removeModalRef.current?.hideModal()}
            >
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={status === 'loading'}>
              {status === 'loading' ? 'Removing...' : 'Remove'}
            </Button>
          </>
        )}
        submit={async (data) => {
          if (!data?.id) {
            throw new Error('Integration not found.');
          }

          try {
            await removeIntegrationMutation.mutateAsync(data.id);
          } catch {
            throw new Error('Unable to delete the connection. Please try again.');
          }

          removeModalRef.current?.hideModal();
        }}
      />
    </div>
  );
}
