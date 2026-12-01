import { useState } from 'react';
import { HTTPError } from 'ky';

import { OptionsMenu, OptionsMenuItem } from '../../lib/components/OptionsMenu/OptionsMenu';
import { useDeleteOperation } from './operations';

export function OperationNodeMenu({ workflowId, operationId, viewOnly, canDelete, onOpen }: {
  workflowId: string; operationId: string; viewOnly: boolean; canDelete: boolean; onOpen: () => void;
}) {
  const [error, setError] = useState('');
  const deleteMutation = useDeleteOperation(workflowId);

  const remove = async (close: () => void) => {
    if (viewOnly || !canDelete || deleteMutation.isPending) return;
    setError('');
    try {
      await deleteMutation.mutateAsync(operationId);
      close();
    } catch (cause) {
      const body = cause instanceof HTTPError
        ? await cause.response.json().catch(() => null) as { error?: string } | null : null;
      setError(body?.error ?? 'Unable to delete operation. Please try again.');
    }
  };

  return (
    <OptionsMenu label="Operation options" placement="right" size="small">
      {(close) => (
        <>
          {viewOnly && <OptionsMenuItem onClick={() => { close(); onOpen(); }}>View</OptionsMenuItem>}
          <OptionsMenuItem disabled={viewOnly || deleteMutation.isPending} onClick={() => { close(); onOpen(); }}>
            Edit
          </OptionsMenuItem>
          <OptionsMenuItem danger disabled={viewOnly || !canDelete || deleteMutation.isPending} onClick={() => void remove(close)}>
            {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
          </OptionsMenuItem>
          {error ? <p role="alert" className="px-2 py-1 text-xs text-red-400">{error}</p> : null}
        </>
      )}
    </OptionsMenu>
  );
}
