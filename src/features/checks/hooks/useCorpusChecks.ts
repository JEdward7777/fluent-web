import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { ProjectItem } from '@/lib/types';

import {
  CorpusCheckError,
  postCorpusChecks,
  type CorpusRequest,
  type CorpusRetry,
} from '../corpus-checks';
import { CheckRequestError, checkRetryDelay, shouldRetryChecks } from '../passage-checks';

let visits = 0;

interface Refresh {
  identity: string;
  request: CorpusRequest;
  controller: AbortController;
  resumeRevision: number;
  saveCounter: number;
  completedAt: string | null;
  retry?: CorpusRetry;
  dueAt?: string;
}

export function corpusRefreshDelay(
  dueAt: number,
  projectId: number,
  serverNow: number,
  catchUp: boolean
) {
  // A fixed 0–5 second offset keeps a save burst on one deadline and spreads projects out.
  const stagger = (Math.imul(projectId, 0x9e3779b1) >>> 0) % 5000;
  if (dueAt === 0 || (catchUp && dueAt <= serverNow)) return 0;
  return Math.max(0, dueAt - serverNow) + stagger;
}

export function useCorpusChecks({
  projectItem,
  userId,
  selected,
  defaults,
  enabled,
  checksOpen,
  saveCounter,
}: {
  projectItem: ProjectItem;
  userId: number;
  selected: readonly string[];
  defaults: readonly string[];
  enabled: boolean;
  checksOpen: boolean;
  saveCounter: number;
}) {
  const [visit] = useState(() => ++visits);
  const [hasOpenedChecks, setHasOpenedChecks] = useState(checksOpen);
  const selectedKey = [...selected].sort().join(',');
  const defaultsKey = [...defaults].sort().join(',');
  const preview =
    selected.length !== defaults.length || selected.some(selector => !defaults.includes(selector));
  const { projectId, projectUnitId, chapterAssignmentId } = projectItem;
  const queryKey = useMemo(
    () =>
      [
        'corpus-status',
        visit,
        userId,
        projectId,
        projectUnitId,
        chapterAssignmentId,
        selectedKey,
        defaultsKey,
      ] as const,
    [visit, userId, projectId, projectUnitId, chapterAssignmentId, selectedKey, defaultsKey]
  );
  const identity = JSON.stringify(queryKey);
  const readRequest = useMemo<CorpusRequest>(
    () => ({
      project_unit_id: projectUnitId,
      chapter_assignment_id: chapterAssignmentId,
      checks: selectedKey ? selectedKey.split(',') : [],
      action: 'read',
    }),
    [projectUnitId, chapterAssignmentId, selectedKey]
  );

  const client = useQueryClient();
  const running = useRef<Refresh>();
  const lastAutomatic = useRef<string>();
  const resumeRevision = useRef(0);
  const lastRead = useRef<{ identity: string; revision: number }>();
  const schedule = useRef<{ key: string; deadline: number }>();
  const available = enabled && (selected.length > 0 || defaults.length > 0);
  const status = useQuery({
    queryKey,
    enabled: available,
    queryFn: async ({ signal }) => {
      const revision = resumeRevision.current;
      const requestedSave = saveCounter;
      const response = await postCorpusChecks(readRequest, signal);
      signal.throwIfAborted();
      const catchUp =
        lastRead.current?.identity !== identity || lastRead.current.revision !== revision;
      lastRead.current = { identity, revision };
      return {
        response,
        catchUp,
        observedAt: performance.now(),
        revision,
        saveCounter: requestedSave,
      };
    },
    refetchOnWindowFocus: false,
    refetchOnReconnect: 'always',
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const { data: statusRead, refetch } = status;
  const reread = useCallback(async () => {
    // A normal refetch shares an in-flight first read when the cache is empty.
    await client.cancelQueries({ queryKey, exact: true });
    await client.refetchQueries({ queryKey, exact: true, type: 'active' });
  }, [client, queryKey]);
  const data = statusRead?.response;

  useEffect(() => {
    if (!available) return;
    const onResume = () => {
      if (document.visibilityState === 'hidden') return;
      resumeRevision.current += 1;
      void reread();
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
      if (running.current?.identity === identity) {
        running.current.controller.abort();
        running.current = undefined;
      }
    };
  }, [available, identity, reread]);

  useEffect(() => {
    if (available && saveCounter > 0) void reread();
  }, [available, reread, saveCounter]);

  useEffect(() => {
    if (checksOpen) setHasOpenedChecks(true);
  }, [checksOpen]);

  const refresh = useMutation({
    mutationFn: async (attempt: Refresh) => {
      const { request, controller, retry } = attempt;
      controller.signal.throwIfAborted();
      try {
        return await postCorpusChecks(retry ? { ...request, retry } : request, controller.signal);
      } catch (error) {
        if (error instanceof CorpusCheckError && error.retry) attempt.retry = error.retry;
        throw error;
      }
    },
    retry: shouldRetryChecks,
    retryDelay: checkRetryDelay,
    onSuccess: async (response, attempt) => {
      if (attempt.controller.signal.aborted) return;
      await client.cancelQueries({ queryKey, exact: true });
      if (running.current !== attempt) return;
      const observedAt = performance.now();
      const { due_at: nextDue, server_now: serverNow } = response.automatic;
      if (nextDue && nextDue === attempt.dueAt) {
        const remaining = Date.parse(nextDue) - Date.parse(serverNow);
        if (remaining > 0) {
          // The server declined an early automatic attempt. Keep the same deadline eligible.
          lastAutomatic.current = undefined;
          schedule.current = {
            key: JSON.stringify([attempt.identity, nextDue, attempt.resumeRevision]),
            deadline: observedAt + Math.max(10, remaining),
          };
        }
      }
      client.setQueryData(queryKey, {
        response,
        catchUp: false,
        observedAt,
        revision: attempt.resumeRevision,
        saveCounter: attempt.saveCounter,
      });
      // Saves made while the scan was running may need another check.
      void client.invalidateQueries({ queryKey, exact: true });
    },
    onSettled: (_response, _error, attempt) => {
      if (running.current === attempt) running.current = undefined;
    },
  });
  const { mutate, reset } = refresh;
  const dueAt = data?.automatic.due_at;
  const hasPublished = Boolean(data?.published);
  const publishedCompletion = data?.published?.completed_at ?? null;
  const canTriggerInitial = hasOpenedChecks || saveCounter > 0;
  useEffect(() => {
    if (!available || !dueAt || !statusRead) {
      schedule.current = undefined;
      return;
    }
    if (!hasPublished && !canTriggerInitial) return;
    // A resumed editor must read the current project before scheduling from cached status.
    if (statusRead.revision !== resumeRevision.current || statusRead.saveCounter !== saveCounter)
      return;
    const attemptKey = JSON.stringify([identity, dueAt, saveCounter, statusRead.revision]);
    if (lastAutomatic.current === attemptKey) return;
    const scheduleKey = JSON.stringify([identity, dueAt, statusRead.revision]);
    if (schedule.current?.key !== scheduleKey) {
      schedule.current = {
        key: scheduleKey,
        deadline:
          statusRead.observedAt +
          corpusRefreshDelay(
            Date.parse(dueAt),
            projectId,
            Date.parse(statusRead.response.automatic.server_now),
            statusRead.catchUp
          ),
      };
    }
    const { deadline } = schedule.current;
    const delay = Math.min(2_147_483_647, Math.max(0, Math.ceil(deadline - performance.now())));
    const timer = window.setTimeout(() => {
      if (running.current || document.visibilityState === 'hidden') return;
      if (deadline > performance.now()) {
        void refetch();
        return;
      }
      lastAutomatic.current = attemptKey;
      const attempt = {
        identity,
        request: { ...readRequest, action: 'automatic' as const },
        dueAt,
        completedAt: publishedCompletion,
        controller: new AbortController(),
        resumeRevision: resumeRevision.current,
        saveCounter,
      };
      running.current = attempt;
      mutate(attempt);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    available,
    canTriggerInitial,
    dueAt,
    hasPublished,
    identity,
    mutate,
    projectId,
    publishedCompletion,
    readRequest,
    refetch,
    refresh.isPending,
    saveCounter,
    statusRead,
  ]);

  const attempt = refresh.variables;
  const activeRefresh = attempt?.identity === identity ? refresh : undefined;
  const displayRefresh =
    !preview || attempt?.request.action === 'manual' ? activeRefresh : undefined;
  const selectedBatch = preview ? data?.preview : data?.published;
  const latestCompletion =
    attempt?.request.action === 'automatic' ? publishedCompletion : selectedBatch?.completed_at;
  const completedSinceAttempt = Boolean(
    latestCompletion && attempt && latestCompletion !== attempt.completedAt
  );
  const obsoleteError = completedSinceAttempt && activeRefresh?.isError;
  useEffect(() => {
    if (obsoleteError) reset();
  }, [obsoleteError, reset]);

  const refreshError = obsoleteError ? null : activeRefresh?.error;
  const accessDenied = [status.error, refreshError].some(
    error => error instanceof CheckRequestError && [401, 403, 404].includes(error.status)
  );
  const chapter = available && selected.length && !accessDenied ? selectedBatch : null;
  const readingFirstStatus = !statusRead && (status.isPending || status.isFetching);
  return {
    chapter,
    panel:
      available && selected.length
        ? {
            completedAt: chapter?.completed_at,
            insufficient: chapter?.insufficient_text ?? false,
            pending:
              status.isPending ||
              (displayRefresh?.isPending ?? false) ||
              (!preview && (data?.automatic.pending ?? false)),
            error: status.isError || Boolean(displayRefresh && refreshError),
            refreshing: readingFirstStatus || (activeRefresh?.isPending ?? false),
            refresh: () => {
              if (running.current || readingFirstStatus) return;
              if (!statusRead) {
                // Recover the first read before taking a manual refresh baseline.
                void reread();
                return;
              }
              const attempt: Refresh = {
                identity,
                request: { ...readRequest, action: 'manual' as const },
                completedAt: selectedBatch?.completed_at ?? null,
                controller: new AbortController(),
                resumeRevision: resumeRevision.current,
                saveCounter,
              };
              running.current = attempt;
              mutate(attempt);
            },
          }
        : undefined,
  };
}
