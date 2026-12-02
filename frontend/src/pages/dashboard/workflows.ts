import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import api from '../../lib/api/api';

export type Workflow = {
  id: string;
  user_id: string;
  name: string;
  published: boolean;
  active: boolean;
  needs_integration_reconnect?: boolean;
  publish_overwrite_workflow_id: string | null;
};

export type WorkflowsResponse = {
  workflows: Workflow[];
};

export type WorkflowResponse = {
  message: string;
  workflow: Workflow;
};

export async function getWorkflows(): Promise<WorkflowsResponse> {
  return api.get('workflows').json<WorkflowsResponse>();
}

export async function createWorkflow(name: string): Promise<WorkflowResponse> {
  return api.post('workflows', { json: { name } }).json<WorkflowResponse>();
}

export async function updateWorkflow(id: string, name: string): Promise<WorkflowResponse> {
  return api.put(`workflows/${id}`, { json: { name } }).json<WorkflowResponse>();
}

export async function deleteWorkflow(id: string): Promise<void> {
  await api.delete(`workflows/${id}`);
}

export function useWorkflows() {
  return useQuery({
    queryKey: ['workflows'],
    queryFn: getWorkflows,
  });
}

export function usePublishWorkflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, mode }: { id: string; mode?: 'separate' | 'replace' }) =>
      api.post(`workflows/${id}/publish`, { json: { mode }, timeout: 65_000 }).json<WorkflowResponse>(),
    onSuccess: async ({ workflow }, { id }) => {
      queryClient.setQueryData<WorkflowsResponse>(['workflows'], (data) => data && ({
        workflows: data.workflows.filter((item) => id === workflow.id || item.id !== id)
          .map((item) => item.id === workflow.id ? workflow : item),
      }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workflows'] }),
        queryClient.invalidateQueries({ queryKey: ['workflow-operations', workflow.id] }),
      ]);
    },
  });
}

export function useSetWorkflowActive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      api.patch(`workflows/${id}/active`, { json: { active }, timeout: 65_000 }).json<{ workflow: Workflow }>(),
    onSuccess: ({ workflow }) => {
      queryClient.setQueryData<WorkflowsResponse>(['workflows'], (data) => data && ({
        workflows: data.workflows.map((item) => item.id === workflow.id ? workflow : item),
      }));
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
  });
}

export function useCreateWorkflowDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, mode }: { id: string; mode: 'copy' | 'unpublish' }) =>
      api.post(`workflows/${id}/draft`, { json: { mode } }).json<WorkflowResponse>(),
    onSuccess: ({ workflow }) => {
      queryClient.setQueryData<WorkflowsResponse>(['workflows'], (data) => data && ({
        workflows: data.workflows.some((item) => item.id === workflow.id)
          ? data.workflows.map((item) => item.id === workflow.id ? { ...item, ...workflow } : item)
          : [...data.workflows, workflow],
      }));
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
  });
}

export function useCreateWorkflow() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createWorkflow,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
  });
}

export function useUpdateWorkflow() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => updateWorkflow(id, name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
  });
}

export function useDeleteWorkflow() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteWorkflow,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
  });
}
