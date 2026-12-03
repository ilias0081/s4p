import { useCallback, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { useCreateWorkflowDraft, usePublishWorkflow, useWorkflows } from '../dashboard/workflows';
import { WorkflowActiveToggle } from '../dashboard/WorkflowActiveToggle';
import { useWorkflowOperations, type OperationPosition, type Operation } from './operations';
import { WorkflowRunButton } from './WorkflowRunButton';
import { OperationsCanvas } from './OperationsCanvas';
import { OperationModal } from './OperationModal';
import { Button } from '../../lib/components/Button/Button';
import { Modal, type ModalHandle } from '../../lib/components/Modal/Modal';
import './workflow_editor.css';

export function WorkflowEditor() {
  const { workflowId } = useParams<{ workflowId: string }>();
  const navigate = useNavigate();
  const workflowsQuery = useWorkflows();
  const operationsQuery = useWorkflowOperations(workflowId);
  const publishMutation = usePublishWorkflow();
  const draftMutation = useCreateWorkflowDraft();
  const publishModal = useRef<ModalHandle<string>>(null);
  const draftModal = useRef<ModalHandle<string>>(null);
  const [modalMode, setModalMode] = useState<'choose' | 'trigger' | null>(null);
  const [position, setPosition] = useState<OperationPosition>();
  const [editingOperation, setEditingOperation] = useState<Operation | null>(null);
  const openOperationModal = useCallback((nextPosition: OperationPosition) => {
    setEditingOperation(null);
    setPosition(nextPosition);
    setModalMode('choose');
  }, []);
  const openOperation = useCallback((operation: Operation) => {
    setEditingOperation(operation);
    setPosition(undefined);
    setModalMode('choose');
  }, []);

  const workflow = workflowsQuery.data?.workflows.find((item) => item.id === workflowId);
  const published = workflow?.published ?? false;
  const canEdit = Boolean(workflow) && !published;
  const isEditDraft = Boolean(workflow?.publish_overwrite_workflow_id);

  return (
    <main className="min-h-screen bg-background text-text">
      <header className="sticky top-0 z-40 flex flex-wrap items-center gap-4 border-b border-white/15 bg-background/80 px-6 py-4 backdrop-blur-md">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <Link to="/dashboard" className="text-lg font-bold tracking-[0.06em] text-text">
            s4p
          </Link>

          <button
            type="button"
            aria-label="Back"
            className="rounded-full border border-white/20 px-3 py-1 text-sm hover:bg-white/10"
            onClick={() => navigate('/dashboard')}
          >
            ← Back
          </button>

          <h1 className="truncate text-lg font-semibold">{workflow?.name ?? 'Workflow'}</h1>
        </div>
        {workflow && (
          <div className="order-last basis-full sm:order-none sm:basis-auto">
            <WorkflowRunButton key={workflow.id} workflowId={workflow.id} canRun={Boolean(operationsQuery.data?.length) && !operationsQuery.isError} />
          </div>
        )}
        <div className="flex flex-1 justify-end">
          {workflow && !published && (
            <Button type="button" variant="success" size="sm"
              onClick={() => publishModal.current?.showModal(workflow.id)}>
              Publish
            </Button>
          )}
          {workflow && published && (
            <div className="flex shrink-0 items-center gap-2">
              <WorkflowActiveToggle workflow={workflow} />
              <Button type="button" variant="info" size="sm"
                onClick={() => draftModal.current?.showModal(workflow.id)}>
                Edit as Draft
              </Button>
              <Button type="button" variant="success" size="sm" disabled>Published</Button>
            </div>
          )}
        </div>
      </header>
      <div className="relative h-[calc(100vh-77px)] min-h-96">
        {operationsQuery.isLoading ? <p className="p-6 text-secondary">Loading operations...</p> :
          operationsQuery.isError ? <p className="p-6 text-red-400">Unable to load operations.</p> : (
            <>
              <OperationsCanvas workflowId={workflowId!} operations={operationsQuery.data ?? []}
                viewOnly={!canEdit} onAdd={openOperationModal} onOpen={openOperation} />
              {canEdit && operationsQuery.data?.length === 0 ? (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <Button type="button" className="pointer-events-auto" onClick={() => { setEditingOperation(null); setPosition(undefined); setModalMode('trigger'); }}>+ Add a trigger</Button>
                </div>
              ) : null}
            </>
          )}
      </div>
      {(canEdit || (published && editingOperation)) && modalMode && workflowId ? <OperationModal key={`${workflowId}-${editingOperation?.id ?? modalMode}`} workflowId={workflowId}
        viewOnly={published}
        operation={editingOperation ?? undefined} position={position} triggerOnly={editingOperation ? !editingOperation.previous : modalMode === 'trigger'}
        onClose={() => setModalMode(null)} /> : null}
      <Modal<string>
        ref={draftModal}
        add_title="Edit as Draft"
        body={() => (
          <p>Unpublish this workflow to stop automatic runs and edit it directly, or keep it published and edit a separate draft copy.</p>
        )}
        footer={({ status }) => (
          <>
            <Button type="button" variant="neutral" disabled={status === 'loading'}
              onClick={() => draftModal.current?.hideModal()}>Cancel</Button>
            <Button type="submit" value="unpublish" variant="neutral" disabled={status === 'loading'}>Unpublish workflow</Button>
            <Button type="submit" value="copy" variant="info" disabled={status === 'loading'}>Keep workflow published</Button>
          </>
        )}
        submit={async (id, event) => {
          if (!id) return;
          const submitter = (event.nativeEvent as SubmitEvent).submitter;
          const mode = submitter instanceof HTMLButtonElement && submitter.value === 'unpublish' ? 'unpublish' : 'copy';
          const { workflow: draft } = await draftMutation.mutateAsync({ id, mode });
          draftModal.current?.hideModal();
          if (draft.id !== id) navigate(`/dashboard/workflows/${draft.id}`);
        }}
      />
      <Modal<string>
        ref={publishModal}
        add_title="Publish workflow"
        body={() => isEditDraft ? (
          <p>This draft was created from a published workflow. Publish it separately to keep both workflows, or replace the original with this draft.</p>
        ) : (
          <p>Are you sure you want to publish this workflow and have it actively running? It can be deactivated at any time.</p>
        )}
        footer={({ status }) => (
          <>
            <Button type="button" variant="neutral" disabled={status === 'loading'}
              onClick={() => publishModal.current?.hideModal()}>Cancel</Button>
            {isEditDraft ? (
              <>
                <Button type="submit" value="separate" variant="info" disabled={status === 'loading'}>Publish Separately</Button>
                <Button type="submit" value="replace" variant="success" disabled={status === 'loading'}>Replace Published</Button>
              </>
            ) : (
              <Button type="submit" variant="success" disabled={status === 'loading'}>Publish</Button>
            )}
          </>
        )}
        submit={async (id, event) => {
          if (!id) return;
          const submitter = (event.nativeEvent as SubmitEvent).submitter;
          const value = submitter instanceof HTMLButtonElement ? submitter.value : '';
          const mode = value === 'separate' || value === 'replace' ? value : undefined;
          const { workflow: result } = await publishMutation.mutateAsync({ id, mode });
          publishModal.current?.hideModal();
          if (result.id !== id) navigate(`/dashboard/workflows/${result.id}`, { replace: true });
        }}
      />
    </main>
  );
}
