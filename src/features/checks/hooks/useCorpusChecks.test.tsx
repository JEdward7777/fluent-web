import type { ReactNode } from 'react';

import { QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { config } from '@/lib/config';
import type { ProjectItem } from '@/lib/types';
import { server } from '@/test/msw/server';
import { act, createTestQueryClient, renderHook, waitFor } from '@/test/render';

import { corpusRefreshDelay, useCorpusChecks } from './useCorpusChecks';

import type { CorpusRequest } from '../corpus-checks';

const url = `${config.api.url}/ai/tools/greek-room/corpus`;
const rare = 'GreekRoom:Wildebeest:character:rare';
const props = {
  projectItem: { projectId: 9, projectUnitId: 7, chapterAssignmentId: 42 } as ProjectItem,
  userId: 13,
  selected: [rare],
  defaults: [rare],
  enabled: true,
  checksOpen: false,
  saveCounter: 0,
};
const completed = '2026-12-29T00:00:00Z';
const serverNow = '2026-12-29T00:30:00Z';
const initial = {
  published: null,
  preview: null,
  automatic: { pending: true, due_at: new Date(0).toISOString(), server_now: serverNow },
};
const scanned = {
  published: { completed_at: completed, insufficient_text: true, verses: [], findings: [] },
  preview: null,
  automatic: { pending: false, due_at: null, server_now: serverNow },
};
const defer = () => {
  let release = () => {};
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return { promise, release };
};
function setup(initialProps = props, queryClient = createTestQueryClient()) {
  return renderHook(useCorpusChecks, {
    initialProps,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

describe('project corpus scheduling', () => {
  it.each(['open', 'save'])('starts the initial project scan on first %s', async trigger => {
    const batches: CorpusRequest[] = [];
    let saved = false;
    server.use(
      http.post(url, async ({ request }) => {
        const body = (await request.json()) as CorpusRequest;
        batches.push(body);
        if (body.action === 'automatic') saved = true;
        return HttpResponse.json(saved ? scanned : initial);
      })
    );
    const hook = setup();
    await waitFor(() => expect(batches).toHaveLength(1));
    expect(batches[0].action).toBe('read');

    hook.rerender({
      ...props,
      checksOpen: trigger === 'open',
      saveCounter: trigger === 'save' ? 1 : 0,
    });
    await waitFor(() => expect(hook.result.current.panel?.completedAt).toBe(completed));
    const automatic = batches.filter(batch => batch.action === 'automatic');
    expect(automatic).toEqual([
      {
        action: 'automatic',
        project_unit_id: 7,
        chapter_assignment_id: 42,
        checks: [rare],
      },
    ]);
  });

  it('waits for a new status read on revisit and retains the batch on a failed manual refresh', async () => {
    const gate = defer();
    let holdReads = false;
    let fail = false;
    server.use(
      http.post(url, async ({ request }) => {
        const { action } = (await request.json()) as CorpusRequest;
        if (action === 'read' && holdReads) await gate.promise;
        if (action === 'manual' && fail) return new HttpResponse(null, { status: 502 });
        return HttpResponse.json(scanned);
      })
    );
    const client = createTestQueryClient();
    const first = setup(props, client);
    await waitFor(() => expect(first.result.current.panel?.completedAt).toBe(completed));
    first.unmount();

    holdReads = true;
    const second = setup(props, client);
    expect(second.result.current.chapter).toBeUndefined();
    gate.release();
    await waitFor(() => expect(second.result.current.panel?.completedAt).toBe(completed));
    fail = true;
    act(() => second.result.current.panel?.refresh());
    await waitFor(() => expect(second.result.current.panel?.error).toBe(true));
    expect(second.result.current.panel?.completedAt).toBe(completed);
    expect(second.result.current.panel?.insufficient).toBe(true);
  });

  it('uses the server interval regardless of the client clock', () => {
    const now = 20_000;
    expect(corpusRefreshDelay(0, 9, now, true)).toBe(0);
    expect(corpusRefreshDelay(10_000, 9, now, true)).toBe(0);
    const stagger = corpusRefreshDelay(10_000, 9, now, false);
    expect(stagger).toBeGreaterThan(0);
    expect(stagger).toBeLessThan(5000);
    expect(corpusRefreshDelay(30_000, 9, now, false)).toBe(10_000 + stagger);
    expect(corpusRefreshDelay(30_000, 10, now, false)).not.toBe(10_000 + stagger);
  });

  it('resumes an overdue project using deployment checks even when locally forced off', async () => {
    const scans = vi.fn();
    const reads = vi.fn();
    let dirty = false;
    server.use(
      http.post(url, async ({ request }) => {
        const { action } = (await request.json()) as CorpusRequest;
        if (action === 'read') reads();
        if (action === 'automatic') {
          scans();
          dirty = false;
        }
        return HttpResponse.json(
          dirty
            ? {
                ...scanned,
                automatic: { pending: true, due_at: completed, server_now: serverNow },
              }
            : scanned
        );
      })
    );
    const hook = setup({ ...props, selected: [] });
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
    dirty = true;
    await act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(scans).toHaveBeenCalledTimes(1));
    expect(hook.result.current.panel).toBeUndefined();
  });
});

it('carries a contended manual refresh observation only on retries', async () => {
  const requests: CorpusRequest[] = [];
  const observation = { batch_key: 'preview-batch', completed_at: null };
  const preview = { ...scanned, preview: scanned.published, published: null };
  server.use(
    http.post(url, async ({ request }) => {
      const body = (await request.json()) as CorpusRequest;
      if (body.action === 'manual') {
        requests.push(body);
        if (requests.length === 1) {
          return HttpResponse.json(
            { retry: observation },
            { status: 503, headers: { 'Retry-After': '1' } }
          );
        }
        return HttpResponse.json(preview);
      }
      return HttpResponse.json(requests.length > 1 ? preview : initial);
    })
  );
  const hook = setup({ ...props, defaults: [] });
  await waitFor(() => expect(hook.result.current.panel?.refreshing).toBe(false));
  await act(() => {
    hook.result.current.panel?.refresh();
  });
  await waitFor(() => expect(hook.result.current.panel?.completedAt).toBe(completed), {
    timeout: 3000,
  });
  expect(requests.map(request => request.retry)).toEqual([undefined, observation]);

  await act(() => {
    hook.result.current.panel?.refresh();
  });
  await waitFor(() => expect(requests).toHaveLength(3));
  expect(requests[2].retry).toBeUndefined();
});

it.each(['save', 'resume'])('supersedes an in-flight first status read on %s', async event => {
  const firstRead = defer();
  const reads = vi.fn();
  const scans = vi.fn();
  server.use(
    http.post(url, async ({ request }) => {
      const { action } = (await request.json()) as CorpusRequest;
      if (action === 'automatic') {
        scans();
        return HttpResponse.json(scanned);
      }
      reads();
      if (reads.mock.calls.length === 1) {
        await firstRead.promise;
        return HttpResponse.json(scanned);
      }
      if (scans.mock.calls.length) return HttpResponse.json(scanned);
      return HttpResponse.json(
        event === 'resume'
          ? { ...scanned, automatic: { pending: true, due_at: completed, server_now: serverNow } }
          : initial
      );
    })
  );
  const hook = setup();
  try {
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
    if (event === 'save') hook.rerender({ ...props, saveCounter: 1 });
    else
      await act(() => {
        window.dispatchEvent(new Event('focus'));
      });
    await waitFor(() => expect(scans).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(hook.result.current.panel?.completedAt).toBe(completed));
  } finally {
    firstRead.release();
  }
});

it.each([-30_000, 30_000])(
  'rearms a server-confirmed early automatic response with client skew %d ms',
  async skew => {
    const wallClock = Date.now.bind(Date);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => wallClock() + skew);
    const attempts: number[] = [];
    const overdue = {
      ...scanned,
      automatic: { pending: true, due_at: completed, server_now: serverNow },
    };
    const early = {
      ...overdue,
      automatic: {
        ...overdue.automatic,
        server_now: new Date(Date.parse(completed) - 150).toISOString(),
      },
    };
    server.use(
      http.post(url, async ({ request }) => {
        const { action } = (await request.json()) as CorpusRequest;
        if (action === 'automatic') attempts.push(performance.now());
        return HttpResponse.json(
          attempts.length === 0 ? overdue : attempts.length === 1 ? early : scanned
        );
      })
    );
    try {
      const hook = setup();
      await waitFor(() => expect(attempts).toHaveLength(2));
      expect(attempts[1] - attempts[0]).toBeGreaterThanOrEqual(140);
      await waitFor(() => expect(hook.result.current.panel?.pending).toBe(false));
    } finally {
      clock.mockRestore();
    }
  }
);

it('remembers opening Checks while the first status read is pending', async () => {
  const firstRead = defer();
  const reads = vi.fn();
  const scans = vi.fn();
  server.use(
    http.post(url, async ({ request }) => {
      const { action } = (await request.json()) as CorpusRequest;
      if (action === 'automatic') {
        scans();
        return HttpResponse.json(scanned);
      }
      reads();
      await firstRead.promise;
      return HttpResponse.json(scans.mock.calls.length ? scanned : initial);
    })
  );
  const hook = setup();
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
  hook.rerender({ ...props, checksOpen: true });
  hook.rerender({ ...props, checksOpen: false });
  expect(scans).not.toHaveBeenCalled();
  firstRead.release();
  await waitFor(() => expect(scans).toHaveBeenCalledTimes(1));
});

it.each([403, 502])(
  'clears a prior %d only after focus reads a new completion',
  async status => {
    const ready = (assert: () => void) => waitFor(assert, { timeout: 5000 });
    const latest = '2026-12-29T00:15:00Z';
    const later = '2026-12-29T00:20:00Z';
    let completion = completed;
    const reads = vi.fn();
    server.use(
      http.post(url, async ({ request }) => {
        const { action } = (await request.json()) as CorpusRequest;
        if (action === 'manual') return new HttpResponse(null, { status });
        reads();
        return HttpResponse.json({
          ...scanned,
          published: {
            ...scanned.published,
            completed_at: completion,
            insufficient_text: false,
          },
        });
      })
    );
    const client = createTestQueryClient();
    const hook = setup(props, client);
    await ready(() => expect(hook.result.current.panel?.completedAt).toBe(completed));

    const failRefresh = async () => {
      await act(() => {
        hook.result.current.panel?.refresh();
      });
      await ready(() => expect(hook.result.current.panel?.error).toBe(true));
    };
    const focus = async () => {
      await act(() => {
        window.dispatchEvent(new Event('focus'));
      });
    };

    await failRefresh();
    await focus();
    await ready(() => expect(reads).toHaveBeenCalledTimes(2));
    await ready(() => expect(client.isFetching()).toBe(0));
    expect(hook.result.current.panel?.error).toBe(true);

    completion = latest;
    await focus();
    await ready(() =>
      expect(hook.result.current.panel).toMatchObject({
        completedAt: latest,
        error: false,
      })
    );

    await failRefresh();
    completion = later;
    await focus();
    await ready(() =>
      expect(hook.result.current.panel).toMatchObject({
        completedAt: later,
        error: false,
      })
    );
  },
  20_000
);

it('waits for the first status read and recovers it before a manual refresh', async () => {
  const firstRead = defer();
  let reads = 0;
  const manual = vi.fn();
  server.use(
    http.post(url, async ({ request }) => {
      const { action } = (await request.json()) as CorpusRequest;
      if (action === 'manual') {
        manual();
        return HttpResponse.json(scanned);
      }
      if (++reads === 1) {
        await firstRead.promise;
        return new HttpResponse(null, { status: 502 });
      }
      return HttpResponse.json(manual.mock.calls.length ? scanned : initial);
    })
  );
  const hook = setup();
  const ready = (assert: () => void) => waitFor(assert, { timeout: 5000 });
  await ready(() => expect(reads).toBe(1));
  expect(hook.result.current.panel?.refreshing).toBe(true);
  await act(() => {
    hook.result.current.panel?.refresh();
  });
  expect(manual).not.toHaveBeenCalled();

  firstRead.release();
  await ready(() =>
    expect(hook.result.current.panel).toMatchObject({ refreshing: false, error: true })
  );
  await act(() => {
    hook.result.current.panel?.refresh();
  });
  await ready(() =>
    expect(hook.result.current.panel).toMatchObject({ refreshing: false, error: false })
  );
  expect(reads).toBe(2);
  expect(manual).not.toHaveBeenCalled();

  // A successful read of an empty project is a known baseline for a manual scan.
  await act(() => {
    hook.result.current.panel?.refresh();
  });
  await ready(() => expect(hook.result.current.panel?.completedAt).toBe(completed));
  expect(manual).toHaveBeenCalledTimes(1);
}, 20_000);
