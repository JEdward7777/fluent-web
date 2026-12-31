import { useMemo } from 'react';

import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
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
  const { data, isFetchedAfterMount, isSuccess, isError } = useQuery<IgnoreSnapshot>({
    queryKey,
    queryFn: ({ signal }) => readCheckIgnores(projectUnitId, signal),
    enabled,
    retry: false,
    refetchOnMount: 'always',
    // A GET-equivalent request can finish after a newer mutation has been acknowledged.
    structuralSharing: (previous, next) => {
      const previousSnapshot = previous as IgnoreSnapshot | undefined;
      const receivedSnapshot = next as IgnoreSnapshot;
      return previousSnapshot && previousSnapshot.revision > receivedSnapshot.revision
        ? previousSnapshot
        : receivedSnapshot;
    },
  });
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
  const ready = enabled && isFetchedAfterMount && isSuccess;
  const resolve = useMemo(
    () => indexCheckIgnores(ready ? pending.reduce(applyIgnoreChange, data.rules) : []),
    [data, pending, ready]
  );

  return {
    ready,
    isPending: enabled && !ready && !isError,
    isError: enabled && isError,
    resolve,
    change: mutate,
  };
}
