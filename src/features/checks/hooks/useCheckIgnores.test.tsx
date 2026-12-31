import type { ReactNode } from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';

import { config } from '@/lib/config';
import { server } from '@/test/msw/server';
import { act, renderHook, waitFor } from '@/test/render';

import { useCheckIgnores } from './useCheckIgnores';

const path = `${config.api.url}/ai/tools/greek-room/ignores`;
const project = { projectId: 4, projectUnitId: 8 };
const userId = 1;
const queryKey = ['check-ignores', userId, project.projectId];
const first = { check: 'script:mixed', orig: 'а ', snt_id: 'JHN 2:1' };
const second = { ...first, orig: 'a ' };
const empty = { revision: 0, rules: [] };
const persisted = {
  revision: 1,
  rules: [{ check: second.check, orig: second.orig, snt_id: null, verdict: 'ignore' }],
};

function setup(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  user = userId
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return {
    client,
    ...renderHook(() => useCheckIgnores(user, project, true), { wrapper }),
  };
}

it('re-reads rules before using warm cache and hides them when the refreshed read is denied', async () => {
  let release = () => {};
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  const client = new QueryClient();
  client.setQueryData(queryKey, persisted);
  server.use(
    http.post(`${path}/query`, async () => {
      await hold;
      return new HttpResponse(null, { status: 403 });
    })
  );

  const { result } = setup(client);
  expect(result.current.ready).toBe(false);
  expect(result.current.isPending).toBe(true);
  expect(result.current.resolve(second).reason).toBeNull();
  release();
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.ready).toBe(false);
});

it('serializes writes and removes only a failed optimistic command', async () => {
  let release = () => {};
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  const requests: unknown[] = [];
  server.use(
    http.post(`${path}/query`, () => HttpResponse.json(empty)),
    http.patch(path, async ({ request }) => {
      requests.push(await request.json());
      if (requests.length > 1) return HttpResponse.json(persisted);
      await hold;
      return new HttpResponse(null, { status: 500 });
    })
  );
  const { result } = setup();
  await waitFor(() => expect(result.current.ready).toBe(true));

  act(() => {
    result.current.change({ ...first, action: 'ignore_verse' });
    result.current.change({ check: second.check, orig: second.orig, action: 'ignore_project' });
  });
  await waitFor(() => expect(result.current.resolve(second).reason).toBe('project'));
  expect(result.current.resolve(first).reason).toBe('verse');
  expect(requests).toHaveLength(1);
  release();
  await waitFor(() => expect(result.current.resolve(first).reason).toBe(null));
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(result.current.resolve(second).reason).toBe('project');
});

it('keeps the newer revision when a background read finishes after a mutation', async () => {
  let release = () => {};
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  let reads = 0;
  server.use(
    http.post(`${path}/query`, async () => {
      reads++;
      if (reads === 2) await hold;
      return HttpResponse.json(empty);
    }),
    http.patch(path, () => HttpResponse.json(persisted))
  );

  const { result, client } = setup();
  await waitFor(() => expect(result.current.ready).toBe(true));
  const refetch = client.refetchQueries({ queryKey: ['check-ignores-read'] });
  await waitFor(() => expect(reads).toBe(2));
  act(() =>
    result.current.change({ check: second.check, orig: second.orig, action: 'ignore_project' })
  );
  await waitFor(() => expect(client.getQueryData(queryKey)).toEqual(persisted));
  release();
  await refetch;
  expect(client.getQueryData(queryKey)).toEqual(persisted);
  expect(result.current.resolve(second).reason).toBe('project');
});

it('keeps one user’s project snapshot out of another user’s view', async () => {
  const client = new QueryClient();
  client.setQueryData(queryKey, persisted);
  server.use(http.post(`${path}/query`, () => HttpResponse.json(empty)));
  const { result } = setup(client, 2);
  expect(result.current.ready).toBe(false);
  expect(result.current.resolve(second).reason).toBeNull();
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.resolve(second).reason).toBeNull();
  expect(client.getQueryData(queryKey)).toEqual(persisted);
});

it('requires a successful read when a previous visit’s delayed write acknowledges during reopening', async () => {
  let releaseWrite = () => {};
  let releaseRead = () => {};
  const heldWrite = new Promise<void>(resolve => {
    releaseWrite = resolve;
  });
  const heldRead = new Promise<void>(resolve => {
    releaseRead = resolve;
  });
  const current = {
    revision: 2,
    rules: [
      ...persisted.rules,
      { check: first.check, orig: first.orig, snt_id: null, verdict: 'ignore' },
    ],
  };
  let writes = 0;
  let reads = 0;
  server.use(
    http.post(`${path}/query`, async () => {
      if (++reads === 1) return HttpResponse.json(empty);
      await heldRead;
      return HttpResponse.json(current);
    }),
    http.patch(path, async () => {
      writes++;
      await heldWrite;
      return HttpResponse.json(persisted);
    })
  );

  const previous = setup();
  await waitFor(() => expect(previous.result.current.ready).toBe(true));
  act(() =>
    previous.result.current.change({
      check: second.check,
      orig: second.orig,
      action: 'ignore_project',
    })
  );
  await waitFor(() => expect(writes).toBe(1));
  previous.unmount();

  const next = setup(previous.client);
  await waitFor(() => expect(reads).toBe(2));
  releaseWrite();
  await waitFor(() => expect(previous.client.getQueryData(queryKey)).toEqual(persisted));
  expect(next.result.current.ready).toBe(false);
  expect(next.result.current.isPending).toBe(true);

  releaseRead();
  await waitFor(() => expect(next.result.current.ready).toBe(true));
  expect(next.result.current.resolve(first).reason).toBe('project');
});
