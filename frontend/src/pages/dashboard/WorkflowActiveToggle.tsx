import { useSetWorkflowActive, type Workflow } from './workflows';

export function WorkflowActiveToggle({ workflow }: { workflow: Workflow }) {
  const mutation = useSetWorkflowActive();

  return (
    <button
      type="button"
      role="switch"
      aria-label={`Active: ${workflow.name}`}
      aria-checked={workflow.active}
      disabled={mutation.isPending}
      onClick={() => mutation.mutate({ id: workflow.id, active: !workflow.active })}
      className="inline-flex shrink-0 items-center gap-2 rounded-md px-2 py-1 text-sm font-medium hover:bg-white/10 disabled:opacity-50"
    >
      <span>{workflow.active ? 'Active' : 'Inactive'}</span>
      <span aria-hidden="true" className={`relative h-5 w-9 rounded-full transition-colors ${workflow.active ? 'bg-green-600' : 'bg-white/25'}`}>
        <span className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform ${workflow.active ? 'translate-x-4' : ''}`} />
      </span>
    </button>
  );
}
