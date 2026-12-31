import type { ReactNode } from 'react';

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectItem } from '@/lib/types';
import { createTestQueryClient, renderHook } from '@/test/render';

import { usePassageChecks } from './usePassageChecks';

import type { PassageCheckRequest } from '../passage-checks';

const projectItem = {
  projectUnitId: 7,
  chapterAssignmentId: 42,
  bookCode: 'PSA',
  chapterNumber: 19,
} as ProjectItem;

function setup() {
  const client = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(usePassageChecks, {
    wrapper,
    initialProps: testProps({
      projectItem,
      userId: 3,
      checks: ['GreekRoom:Wildebeest:script'],
      saveCounter: 0,
      enabled: true,
      verses: [
        { verseNumber: 2, content: '' },
        { verseNumber: 1, content: 'Draft' },
      ],
    }),
  });
}

const complete = () =>
  Response.json({
    tool: 'greek_room.checks',
    status: 'completed',
    result: { scope: 'passage', findings: [], errors: [] },
  });
const busy = () => new Response(null, { status: 503, headers: { 'Retry-After': '3' } });
const tick = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
type Props = Parameters<typeof usePassageChecks>[0];

function testProps(overrides: Partial<Props>): Props {
  return {
    projectItem,
    userId: 3,
    checks: ['GreekRoom:Wildebeest:script'],
    saveCounter: 0,
    enabled: true,
    verses: [{ verseNumber: 1, content: 'Draft' }],
    ...overrides,
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('passage check retries and identity', () => {
  it('keeps the Retry-After delay across saves and sends the latest ordered snapshot', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const requestBodies: PassageCheckRequest[] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, request) => {
      requestBodies.push(JSON.parse(String(request?.body)) as PassageCheckRequest);
      return requestBodies.length === 1 ? busy() : complete();
    });
    const { rerender, result } = setup();
    await tick(100);
    expect(result.current.isPending).toBe(true);
    expect(result.current.isError).toBe(false);
    expect(requestBodies[0].verses).toEqual([
      { snt_id: 'PSA 19:1', text: 'Draft' },
      { snt_id: 'PSA 19:2', text: '' },
    ]);
    rerender(testProps({ saveCounter: 1, verses: [{ verseNumber: 1, content: 'Latest save' }] }));
    await tick(2800);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    rerender(
      testProps({ saveCounter: 1, verses: [{ verseNumber: 1, content: 'Unsubmitted edit' }] })
    );
    await tick(150);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBodies[1].verses).toEqual([{ snt_id: 'PSA 19:1', text: 'Latest save' }]);
    expect(result.current.data?.verseTextBySntId.get('PSA 19:1')).toBe('Latest save');
  });

  it('cancels a superseded active request and ignores its late reply', async () => {
    vi.useFakeTimers();
    let reply: (response: Response) => void = () => {};
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            reply = resolve;
          })
      )
      .mockImplementation(async () => complete());
    const { rerender, result } = setup();
    await tick(50);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    rerender(testProps({ saveCounter: 1, verses: [{ verseNumber: 1, content: 'New draft' }] }));
    await tick(50);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(result.current.data?.verseTextBySntId.get('PSA 19:1')).toBe('New draft');
    reply(complete());
    await tick(50);
    expect(result.current.data?.verseTextBySntId.get('PSA 19:1')).toBe('New draft');
    rerender(testProps({ checks: ['GreekRoom:Wildebeest:encoding'] }));
    expect(result.current.data).toBeUndefined();
  });

  it('reports exhaustion after the bounded series of doubling delays', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(null, { status: 503 }));
    const { result } = setup();
    await tick(10);
    for (const delay of [1_000, 2_000, 4_000]) {
      expect(result.current.isPending).toBe(true);
      await tick(delay);
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(result.current.isPending).toBe(false);
    expect(result.current.isError).toBe(true);
  });
});
