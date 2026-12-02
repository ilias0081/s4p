import { useRef } from 'react';
import { Link } from 'react-router-dom';
import disconnectedIcon from '../../../lib/assets/integration_disconnected.svg';

import { Button } from '../../../lib/components/Button/Button';
import { CollapsibleSection } from '../../../lib/components/CollapsibleSection/CollapsibleSection';
import { Input } from '../../../lib/components/Input/Input';
import { List, ListItem } from '../../../lib/components/List/List';
import { Modal, type ModalHandle } from '../../../lib/components/Modal/Modal';
import { OptionsMenu, OptionsMenuItem, OptionsMenuLink } from '../../../lib/components/OptionsMenu/OptionsMenu';
import { Tooltip } from '../../../lib/components/Tooltip/Tooltip';
import { WorkflowActiveToggle } from '../WorkflowActiveToggle';
import {
  useCreateWorkflow,
  useDeleteWorkflow,
  useUpdateWorkflow,
  useWorkflows,
  type Workflow,
} from '../workflows';

export function WorkflowList() {
  const workflowsQuery = useWorkflows();
  const createWorkflowMutation = useCreateWorkflow();
  const updateWorkflowMutation = useUpdateWorkflow();
  const deleteWorkflowMutation = useDeleteWorkflow();

  const workflowModalRef = useRef<ModalHandle<Workflow | undefined>>(null);
  const deleteModalRef = useRef<ModalHandle<Workflow>>(null);

  if (workflowsQuery.isLoading) {
    return <p className="text-secondary">Loading workflows...</p>;
  }

  if (workflowsQuery.isError) {
    return <p className="text-red-400">Unable to load workflows.</p>;
  }

  const workflows = workflowsQuery.data?.workflows ?? [];
  const sections = [
    {
      id: 'drafts',
      title: 'Drafts',
      initiallyOpen: true,
      emptyMessage: 'No drafts yet.',
      workflows: workflows.filter((workflow) => !workflow.published),
    },
    {
      id: 'published',
      title: 'Published',
      initiallyOpen: true,
      emptyMessage: 'No published workflows yet.',
      workflows: workflows.filter((workflow) => workflow.published),
    },
  ];

  return (
    <div>
      <div className="flex items-center justify-between">
        <h2>Workflows</h2>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => workflowModalRef.current?.showModal()}
        >
          Add Workflow
        </Button>
      </div>

      <div className="mt-4 flex flex-col gap-4">
        {sections.map(({ id, title, initiallyOpen, emptyMessage, workflows }) => (
          <CollapsibleSection key={id} title={title} initiallyOpen={initiallyOpen}>
            {workflows.length === 0 ? (
              <p className="text-secondary">{emptyMessage}</p>
            ) : (
              <List id={`workflows-${id}`} hasSearch>
                {workflows.map((workflow) => (
                  <ListItem key={workflow.id} id={`workflow-${workflow.id}`}>
                    <div className="flex items-center justify-between">
                      <Link to={`/dashboard/workflows/${workflow.id}`} className="searchable hover:underline focus-visible:underline">
                        {workflow.name}
                      </Link>
                      <div className="flex items-center gap-2">
                        {workflow.needs_integration_reconnect && (
                          <Tooltip text="One or more integrations used in this workflow needs to be reconnected.">
                            {(tooltipId) => (
                              <Link to="/dashboard/integrations" aria-label="Go to Integrations" aria-describedby={tooltipId}
                                className="flex size-9 items-center justify-center rounded-md hover:bg-white/10">
                                <img src={disconnectedIcon} alt="" className="size-5" />
                              </Link>
                            )}
                          </Tooltip>
                        )}
                        {workflow.published && <WorkflowActiveToggle workflow={workflow} />}
                        <OptionsMenu label={`Options for ${workflow.name}`}>
                          {(close) => (
                            <>
                              <OptionsMenuLink to={`/dashboard/workflows/${workflow.id}`} onClick={close}>
                                {id === "published" ? "View" : "Open"}
                              </OptionsMenuLink>
                              <OptionsMenuItem onClick={() => { close(); workflowModalRef.current?.showModal(workflow); }}>
                                Edit
                              </OptionsMenuItem>
                              <OptionsMenuItem danger onClick={() => { close(); deleteModalRef.current?.showModal(workflow); }}>
                                Delete
                              </OptionsMenuItem>
                            </>
                          )}
                        </OptionsMenu>
                      </div>
                    </div>
                  </ListItem>
                ))}
              </List>
            )}
          </CollapsibleSection>
        ))}
      </div>

      <Modal<Workflow | undefined>
        ref={workflowModalRef}
        add_title="Add workflow"
        edit_title="Edit workflow"
        button_alignment="right"
        body={({ data }) => (
          <Input label="Workflow name" name="name" defaultValue={data?.name ?? ''} required />
        )}
        footer={({ isEdit, status }) => (
          <>
            <Button
              type="button"
              variant="neutral"
              onClick={() => workflowModalRef.current?.hideModal()}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={status === 'loading'}>
              {isEdit ? 'Save' : 'Create'}
            </Button>
          </>
        )}
        submit={async (data, event) => {
          const formData = new FormData(event.currentTarget);
          const name = String(formData.get('name') ?? '').trim();

          if (!name) {
            throw new Error('Workflow name is required.');
          }

          if (data?.id) {
            await updateWorkflowMutation.mutateAsync({ id: data.id, name });
          } else {
            await createWorkflowMutation.mutateAsync(name);
          }

          workflowModalRef.current?.hideModal();
        }}
      />

      <Modal<Workflow>
        ref={deleteModalRef}
        add_title="Delete workflow"
        button_alignment="right"
        body={({ data }) => (
          <p>
            Are you sure you want to delete <strong>{data?.name}</strong>? This cannot be undone.
          </p>
        )}
        footer={({ status }) => (
          <>
            <Button
              type="button"
              variant="neutral"
              onClick={() => deleteModalRef.current?.hideModal()}
            >
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={status === 'loading'}>
              Delete
            </Button>
          </>
        )}
        submit={async (data) => {
          if (!data?.id) {
            throw new Error('Workflow not found.');
          }

          await deleteWorkflowMutation.mutateAsync(data.id);
          deleteModalRef.current?.hideModal();
        }}
      />
    </div>
  );
}
