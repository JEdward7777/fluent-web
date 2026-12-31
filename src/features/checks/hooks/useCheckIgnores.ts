import { useId, useMemo } from 'react';

import {
  skipToken,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';

import type { ProjectItem } from '@/lib/types';

import {
  applyIgnoreChange,
  indexCheckIgnores,
  readCheckIgnores,
  writeCheckIgnore,
} from '../check-ignores';

import type { IgnoreChange, IgnoreSnapshot } from '../check-ignores';

export function useCheckIgnores(
  userId: number,
  { projectId, projectUnitId }: Pick<ProjectItem, 'projectId' | 'projectUnitId'>,
  enabled: boolean
) {
  const queryClient = useQueryClient();
  const queryKey = ['check-ignores', userId, projectId];
  const mutationKey = ['change-check-ignore', userId, projectId];
  const visit = useId();
  // A previous chapter's write can acknowledge while this visit's read is still pending.
  // Use a separate read key so write acknowledgments cannot mark the visit ready.
  const read = useQuery({
    queryKey: ['check-ignores-read', userId, projectId, projectUnitId, visit],
    queryFn: ({ signal }) => readCheckIgnores(projectUnitId, signal),
    enabled,
    gcTime: 0,
    retry: false,
  });
  const { data: latestWrite } = useQuery<IgnoreSnapshot>({ queryKey, queryFn: skipToken });
  const { mutate } = useMutation({
    mutationKey,
    scope: { id: JSON.stringify(mutationKey) },
    mutationFn: (change: IgnoreChange) => writeCheckIgnore(projectUnitId, change),
    onSuccess: snapshot => queryClient.setQueryData(queryKey, snapshot),
    onError: () => {
      toast.error('Could not save the check ignore. Try again.');
    },
  });
  const pending = useMutationState({
    filters: { mutationKey, exact: true, status: 'pending' },
    select: mutation => mutation.state.variables as IgnoreChange,
  });
  // Rebase uncommitted commands on the latest server snapshot. A failed command drops out
  // of the list without undoing previously confirmed changes or other optimistic commands.
  const ready = enabled && read.isSuccess;
  // A background read can finish after a newer write acknowledgment.
  const data =
    latestWrite && latestWrite.revision > (read.data?.revision ?? -1) ? latestWrite : read.data;
  const resolve = useMemo(
    () => indexCheckIgnores(ready && data ? pending.reduce(applyIgnoreChange, data.rules) : []),
    [data, pending, ready]
  );

  return {
    ready,
    isPending: enabled && !ready && !read.isError,
    isError: enabled && read.isError,
    resolve,
    change: mutate,
  };
}
