import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { HTTPError } from 'ky';

import api from '../../lib/api/api';
import { Button } from '../../lib/components/Button/Button';

type StartedRun = { executionId: string; total: number };
type RunProgress = { completed: number; status: 'in_progress' | 'success' | 'error' };

function isRunUnavailable(error: unknown) {
  return error instanceof HTTPError && error.response.status === 404;
}

export function WorkflowRunButton({ workflowId, canRun }: { workflowId: string; canRun: boolean }) {
  const queryClient = useQueryClient();
  const runsPath = `workflows/${workflowId}/runs`;
  const startRun = useMutation({
    mutationFn: () => api.post(runsPath, { retry: 0 }).json<StartedRun>(),
  });
  const run = startRun.data;
  const progress = useQuery({
    queryKey: ['workflow-run-progress', workflowId, run?.executionId],
    enabled: Boolean(run),
    queryFn: ({ signal, queryKey }) => {
      const completed = queryClient.getQueryData<RunProgress>(queryKey)?.completed ?? 0;
      return api.get(`${runsPath}/${run!.executionId}`, {
        signal,
        searchParams: { completed },
        timeout: 25_000,
        retry: 0,
      }).json<RunProgress>();
    },
    staleTime: Infinity,
    retry: false,
    refetchInterval: ({ state }) => {
      const status = state.data?.status;
      if (isRunUnavailable(state.error)) return false;
      if (state.fetchStatus !== 'idle' || status === 'success' || status === 'error') return false;
      return state.status === 'error' ? 2_000 : 1;
    },
  });

  const running = startRun.isPending || (Boolean(run) && !isRunUnavailable(progress.error) && (!progress.data || progress.data.status === 'in_progress'));
  const message = startRun.isError ? 'Unable to start run'
    : progress.isError ? 'Progress unavailable'
    : progress.data?.status === 'error' ? 'Run failed' : null;

  return (
    <div className="flex shrink-0 items-center justify-center gap-2">
      <Button type="button" variant="success" size="sm" disabled={!canRun || running} onClick={() => startRun.mutate()}>
        <span aria-hidden="true">▶</span>
        Run
      </Button>
      <span role="status" className="text-sm tabular-nums">
        {run && `${progress.data?.completed ?? 0}/${run.total}`}
        {message && <span className="ml-2 text-red-400">{message}</span>}
      </span>
    </div>
  );
}
