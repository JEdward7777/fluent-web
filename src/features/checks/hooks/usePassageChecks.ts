import { useLayoutEffect, useRef, useState } from 'react';

import { useQuery } from '@tanstack/react-query';

import type { ProjectItem } from '@/lib/types';

import { PassageCheckError, postPassageChecks, type PassageCheckRequest } from '../passage-checks';

import { buildSntId, type CheckVerseInput } from './useRepeatedWordsCheck';

let visits = 0;
const MAX_RETRIES = 3;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const JITTER_MS = 250;

interface CheckRun {
  identity: string;
  revision: number;
  lineage: number;
  saveCounter: number;
  request: PassageCheckRequest;
  backingOff: boolean;
}

export function buildPassageRequest(
  projectItem: ProjectItem,
  verses: readonly CheckVerseInput[],
  checks: string[]
): PassageCheckRequest {
  return {
    scope: 'passage',
    project_unit_id: projectItem.projectUnitId,
    checks,
    verses: [...verses]
      .sort((a, b) => a.verseNumber - b.verseNumber)
      .map(verse => ({
        snt_id: buildSntId(projectItem.bookCode, projectItem.chapterNumber, verse.verseNumber),
        text: verse.content,
      })),
  };
}

export function usePassageChecks({
  projectItem,
  verses,
  checks,
  userId,
  saveCounter,
  enabled,
}: {
  projectItem: ProjectItem;
  verses: readonly CheckVerseInput[];
  checks: string[];
  userId: number;
  saveCounter: number;
  enabled: boolean;
}) {
  const [visit] = useState(() => ++visits);
  const [run, setRun] = useState<CheckRun>();
  const active = useRef<CheckRun>();
  const revision = useRef(0);
  const running = enabled && checks.length > 0 && verses.some(verse => verse.content.trim());
  const identity = JSON.stringify([
    userId,
    projectItem.chapterAssignmentId,
    projectItem.projectUnitId,
    checks,
  ]);
  const current = running && run?.identity === identity ? run : undefined;

  useLayoutEffect(() => {
    if (!running) {
      active.current = undefined;
      setRun(undefined);
      return;
    }
    const previous = active.current;
    if (previous?.identity === identity && previous.saveCounter === saveCounter) return;

    const request = buildPassageRequest(projectItem, verses, checks);
    if (previous?.identity === identity && previous.backingOff) {
      // TanStack keeps its retry timer. The next attempt uses the newest save's snapshot.
      previous.request = request;
      previous.saveCounter = saveCounter;
      return;
    }

    const nextRevision = ++revision.current;
    const next = {
      identity,
      revision: nextRevision,
      lineage: previous?.identity === identity ? previous.lineage : nextRevision,
      saveCounter,
      request,
      backingOff: false,
    };
    active.current = next;
    setRun(next);
  }, [checks, identity, projectItem, running, saveCounter, verses]);

  const query = useQuery({
    queryKey: ['passage-checks', visit, current?.lineage, current?.revision],
    enabled: current !== undefined,
    queryFn: async ({ signal }) => {
      if (!current) throw new Error('No active passage check');
      current.backingOff = false;
      const request = current.request;
      const result = await postPassageChecks(request, signal);
      const selected = new Set(request.checks);
      return {
        result: {
          ...result,
          findings: result.findings.filter(finding => selected.has(finding.selector)),
        },
        verseTextBySntId: new Map(request.verses.map(verse => [verse.snt_id, verse.text])),
      };
    },
    placeholderData: (previous, previousQuery) =>
      current && previousQuery?.queryKey[2] === current.lineage ? previous : undefined,
    retry: (failures, error) => {
      const retry =
        failures < MAX_RETRIES &&
        error instanceof PassageCheckError &&
        error.status === 503 &&
        error.retryAfterMs <= MAX_TIMER_DELAY_MS - JITTER_MS;
      if (current) current.backingOff = retry;
      return retry;
    },
    retryDelay: (attempt, error) =>
      Math.max(1_000 * 2 ** attempt, error instanceof PassageCheckError ? error.retryAfterMs : 0) +
      Math.random() * JITTER_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  return {
    data: current ? query.data : undefined,
    isPending: running && (!current || query.isFetching || query.isPending),
    isError: current !== undefined && (query.isError || Boolean(query.data?.result.errors.length)),
  };
}
