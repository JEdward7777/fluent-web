import type { ReactNode } from 'react';

import { createHash, webcrypto } from 'node:crypto';

import { QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, it, vi } from 'vitest';

import { config } from '@/lib/config';
import type { ProjectItem } from '@/lib/types';
import { server } from '@/test/msw/server';
import { act, createTestQueryClient, renderHook, waitFor } from '@/test/render';

import { type CheckFinding, type PassageCheckRequest } from '../passage-checks';

import { REPEATED_WORDS_SELECTOR } from './useCheckSelection';
import { useDraftChecks } from './useDraftChecks';

const url = config.api.url;
const punctuation = 'GreekRoom:Wildebeest:punctuation:unpaired-delimiter';
const projectItem = {
  projectUnitId: 7,
  projectId: 9,
  chapterAssignmentId: 42,
  bookCode: 'PSA',
  chapterNumber: 19,
} as ProjectItem;

const repeated: CheckFinding = {
  selector: REPEATED_WORDS_SELECTOR,
  check: REPEATED_WORDS_SELECTOR,
  snt_id: 'PSA 19:1',
  orig: 'the the',
  span: [[2, 9]],
  severity: 0.5,
  action_menu: [],
  repeated_word: 'the the',
  legitimate: false,
  metadata: {},
};
const delimiter: CheckFinding = {
  selector: punctuation,
  check: `${punctuation}:missing opener`,
  snt_id: 'PSA 19:2',
  orig: '”',
  span: [[5, 6]],
  severity: 0.7,
  action_menu: [],
  metadata: {},
};
const response = (findings: CheckFinding[]) =>
  HttpResponse.json({
    tool: 'greek_room.checks',
    status: 'completed',
    result: { scope: 'passage', findings, errors: [] },
  });
function configWithPassageChecks() {
  server.use(
    http.post(`${url}/ai/tools/greek-room/ignores/query`, () =>
      HttpResponse.json({ revision: 0, rules: [] })
    ),
    http.get(`${url}/config/checks`, () =>
      HttpResponse.json({
        checks: [REPEATED_WORDS_SELECTOR, punctuation].map(selector => ({
          selector,
          scope: 'passage',
          available: true,
        })),
        defaults: {
          passage: [REPEATED_WORDS_SELECTOR, punctuation],
          corpus: [],
          minimumSeverity: null,
        },
      })
    )
  );
}

const initialVerses = [
  { verseNumber: 1, content: 'İ the the!' },
  { verseNumber: 2, content: 'close”' },
];
const props = {
  projectItem,
  userId: 13,
  verses: initialVerses,
  saveCounter: 0,
  readOnly: false,
  legacyEnabled: true,
  occurrenceReady: true,
  occurrenceError: false,
  occurrenceRules: {},
  saveOccurrenceRules: () => {},
};
function setup(initialProps: Parameters<typeof useDraftChecks>[0]) {
  const client = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const renders: Array<{ rows: number; active: number; underlines: number }> = [];
  const hook = renderHook(
    args => {
      const checks = useDraftChecks(args);
      renders.push({
        rows: checks.panel.resolved.active.length + checks.panel.passageRows.length,
        active: checks.activeCount,
        underlines:
          checks.repeatedWords.highlights.filter(highlight => highlight.isActive).length +
          (checks.repeatedWords.passageHighlights?.length ?? 0),
      });
      return checks;
    },
    { wrapper, initialProps }
  );
  return { ...hook, client, renders };
}

afterEach(() => localStorage.clear());

it('waits for both suppression sources, then gives severity the same ignored rows and overlay inputs', async () => {
  configWithPassageChecks();
  let resolveSettings = () => {};
  const settings = new Promise<void>(resolve => {
    resolveSettings = resolve;
  });
  let probes = 0;
  let posts = 0;
  server.use(
    http.get(`${url}/self/settings`, async () => {
      probes++;
      await settings;
      return HttpResponse.json({ settings: { checkIgnoredWordPairs: { 'the the': 'suppress' } } });
    }),
    http.post(`${url}/ai/tools/greek-room/checks`, () => {
      posts++;
      return response([repeated]);
    })
  );
  const { result, rerender, renders } = setup({ ...props, occurrenceReady: false });
  await waitFor(() => expect(probes).toBe(1));
  expect(posts).toBe(0);
  resolveSettings();
  rerender(props);
  await waitFor(() => expect(result.current.panel.resolved.inactive).toHaveLength(1));
  expect(result.current.repeatedWords.highlights[0]).toMatchObject({
    checkedText: 'İ the the!',
    first: { start: 2, end: 5 },
    second: { start: 6, end: 9 },
    isActive: false,
  });
  expect(
    renders.every(render => render.active === 0 && render.rows === 0 && render.underlines === 0)
  ).toBe(true);
  act(() => result.current.severity.setValue(0.6));
  expect(result.current.panel.resolved.inactive).toHaveLength(0);
  expect(result.current.repeatedWords.highlights).toHaveLength(0);
  act(() => result.current.severity.setValue(null));
  expect(result.current.panel.resolved.inactive).toHaveLength(1);
  expect(posts).toBe(1);
});

it('retains only unchanged verses during a delayed cross-verse result and restores an identical undo', async () => {
  configWithPassageChecks();
  let completeSecond = () => {};
  const pending = new Promise<void>(resolve => {
    completeSecond = resolve;
  });
  const requests: PassageCheckRequest[] = [];
  server.use(
    http.get(`${url}/self/settings`, () => HttpResponse.json({ settings: null })),
    http.post(`${url}/ai/tools/greek-room/checks`, async ({ request }) => {
      requests.push((await request.json()) as PassageCheckRequest);
      if (requests.length === 1) return response([repeated, delimiter]);
      await pending;
      return response([]);
    })
  );
  const { result, rerender } = setup(props);
  await waitFor(() => expect(result.current.activeCount).toBe(2));
  const initialTracked = result.current.repeatedWords.trackedHighlights;
  const changed = [{ verseNumber: 1, content: '“İ the light.' }, initialVerses[1]];
  rerender({ ...props, verses: changed });
  expect(result.current.activeCount).toBe(1);
  expect(result.current.repeatedWords.trackedHighlights).toBe(initialTracked);
  expect(result.current.repeatedWords.highlights).toHaveLength(0);
  expect(result.current.panel.passageRows[0].finding.snt_id).toBe('PSA 19:2');
  rerender(props);
  expect(result.current.activeCount).toBe(2);
  expect(result.current.repeatedWords.highlights).toHaveLength(1);
  rerender({ ...props, saveCounter: 1, verses: changed });
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(result.current.activeCount).toBe(1);
  rerender({
    ...props,
    saveCounter: 1,
    verses: [changed[0], { verseNumber: 2, content: 'new edit' }],
  });
  expect(result.current.activeCount).toBe(0);
  completeSecond();
  await waitFor(() => expect(result.current.panel.isPending).toBe(false));
  expect(result.current.panel.verseTextBySntId.get('PSA 19:1')).toBe(changed[0].content);
  expect(result.current.panel.verseTextBySntId.has('PSA 19:2')).toBe(false);
  expect(result.current.activeCount).toBe(0);
});

it.each([true, false])(
  'fails closed on a failed global suppression read (shared=%s)',
  async shared => {
    if (shared) configWithPassageChecks();
    let posts = 0;
    server.use(
      http.get(`${url}/self/settings`, () => new HttpResponse(null, { status: 500 })),
      http.post(`${url}/ai/tools/greek-room/:tool`, () => {
        posts++;
        return response([repeated]);
      })
    );
    const { result, renders } = setup(props);
    await waitFor(() => expect(result.current.panel.isError).toBe(true));
    expect(posts).toBe(0);
    expect(
      renders.every(render => render.active === 0 && render.rows === 0 && render.underlines === 0)
    ).toBe(true);
  }
);

it('keeps tracking legacy pairs after an edit when the settings route is unsupported', async () => {
  server.use(
    http.get(`${url}/self/settings`, () => new HttpResponse(null, { status: 404 })),
    http.post(`${url}/ai/tools/greek-room/repeated-words`, () =>
      HttpResponse.json({
        status: 'completed',
        result: {
          findings: [
            {
              snt_id: 'PSA 19:1',
              repeated_word: 'the the',
              surf: 'the the',
              start_position: 3,
              legitimate: false,
              severity: 0.5,
            },
          ],
        },
      })
    )
  );
  const { result, rerender } = setup(props);
  await waitFor(() => expect(result.current.activeCount).toBe(1));
  rerender({ ...props, verses: [{ verseNumber: 1, content: 'new İ the the!' }] });
  expect(result.current.repeatedWords.highlights[0]).toMatchObject({ isActive: true });
  expect(result.current.panel.resolved.active).toHaveLength(1);
  expect(result.current.panel.isError).toBe(false);
});

it('holds cached findings until the exact project rules arrive, without flashing rows, overlays or the dot', async () => {
  configWithPassageChecks();
  let releaseRules = () => {};
  const hold = new Promise<void>(resolve => {
    releaseRules = resolve;
  });
  let posts = 0;
  server.use(
    http.post(`${url}/ai/tools/greek-room/ignores/query`, async () => {
      await hold;
      return HttpResponse.json({
        revision: 1,
        rules: [{ check: delimiter.check, orig: delimiter.orig, snt_id: null, verdict: 'ignore' }],
      });
    }),
    http.get(`${url}/self/settings`, () => HttpResponse.json({ settings: null })),
    http.post(`${url}/ai/tools/greek-room/checks`, () => {
      posts++;
      return response([delimiter]);
    })
  );
  const { result, renders } = setup(props);
  await waitFor(() => expect(posts).toBe(1));
  expect(result.current.panel.isPending).toBe(true);
  releaseRules();
  await waitFor(() => expect(result.current.panel.ignoredPassageRows).toHaveLength(1));
  expect(renders.every(({ active, rows, underlines }) => active + rows + underlines === 0)).toBe(
    true
  );
});

it.each([false, true])(
  'restores all exact matches subject to severity, even with a legitimate default (%s)',
  async legitimate => {
    configWithPassageChecks();
    const second = {
      ...delimiter,
      legitimate,
      severity: 0.4,
      span: [[6, 7]] as CheckFinding['span'],
    };
    const distinct = { ...delimiter, orig: '"', span: [[7, 8]] as CheckFinding['span'] };
    const verses = [initialVerses[0], { verseNumber: 2, content: 'close””"' }];
    let posts = 0;
    let writes = 0;
    server.use(
      http.get(`${url}/self/settings`, () => HttpResponse.json({ settings: null })),
      http.post(`${url}/ai/tools/greek-room/checks`, () => {
        posts++;
        return response([delimiter, second, distinct]);
      }),
      http.patch(`${url}/ai/tools/greek-room/ignores`, async ({ request }) => {
        writes++;
        const body = await request.json();
        expect(body).toMatchObject({
          project_unit_id: projectItem.projectUnitId,
          check: delimiter.check,
          orig: delimiter.orig,
          snt_id: delimiter.snt_id,
        });
        if (writes === 2) expect(body).toMatchObject({ action: 'undo_verse', legitimate });
        return HttpResponse.json({
          revision: writes,
          rules:
            writes === 1 || legitimate
              ? [
                  {
                    check: delimiter.check,
                    orig: delimiter.orig,
                    snt_id: delimiter.snt_id,
                    verdict: writes === 1 ? 'ignore' : 'surface',
                  },
                ]
              : [],
        });
      })
    );

    const { result, rerender, client } = setup({ ...props, verses });
    await waitFor(() => expect(result.current.activeCount).toBe(legitimate ? 2 : 3));
    const savedRow = result.current.panel.passageRows[0];
    rerender({ ...props, verses: [verses[0], { verseNumber: 2, content: 'edit' }] });
    act(() => result.current.panel.onPassageIgnore(savedRow, 'ignore_project'));
    expect(writes).toBe(0);
    rerender({ ...props, verses });

    act(() =>
      result.current.panel.onPassageIgnore(result.current.panel.passageRows[0], 'ignore_verse')
    );
    await waitFor(() => expect(result.current.activeCount).toBe(1));
    expect(result.current.panel.ignoredPassageRows).toHaveLength(2);
    expect(result.current.repeatedWords.passageHighlights).toHaveLength(1);

    act(() => result.current.severity.setValue(0.5));
    expect(result.current.panel.ignoredPassageRows).toHaveLength(1);
    act(() =>
      result.current.panel.onPassageIgnore(result.current.panel.ignoredPassageRows[0], 'undo_verse')
    );
    await waitFor(() => expect(result.current.activeCount).toBe(2));
    expect(result.current.repeatedWords.passageHighlights).toHaveLength(2);
    act(() => result.current.severity.setValue(null));
    expect(result.current.activeCount).toBe(3);
    expect(result.current.repeatedWords.passageHighlights).toHaveLength(3);
    await waitFor(() =>
      expect(
        client.getQueryData(['check-ignores', props.userId, projectItem.projectId])
      ).toMatchObject({
        revision: 2,
      })
    );
    expect(posts).toBe(1);
  }
);

it('marks only changed rare findings awaiting refresh and reactivates exact undo', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const rare = 'GreekRoom:Wildebeest:character:rare';
  const checkedText = '😀e\u0301 ø  ';
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  server.use(
    http.get(`${url}/config/checks`, () =>
      HttpResponse.json({
        checks: [{ selector: rare, scope: 'corpus', available: true }],
        defaults: { passage: [], corpus: [rare], minimumSeverity: null },
      })
    ),
    http.post(`${url}/ai/tools/greek-room/ignores/query`, () =>
      HttpResponse.json({ revision: 0, rules: [] })
    ),
    http.post(`${url}/ai/tools/greek-room/corpus`, () =>
      HttpResponse.json({
        published: {
          completed_at: '2026-12-30T21:00:03Z',
          insufficient_text: false,
          verses: [
            { verse_number: 1, text_hash: digest(checkedText) },
            { verse_number: 2, text_hash: digest('clean') },
          ],
          findings: [
            {
              verse_number: 1,
              checked_text: checkedText,
              finding: {
                selector: rare,
                check: rare,
                snt_id: '7:501',
                orig: 'ø',
                span: [[4, 5]],
                severity: 0.6,
                action_menu: [],
                metadata: {},
              },
            },
          ],
        },
        preview: null,
        automatic: { pending: false, due_at: null, server_now: '2026-12-30T21:01:00Z' },
      })
    )
  );
  const verses = [
    { verseNumber: 1, content: checkedText },
    { verseNumber: 2, content: 'clean' },
  ];
  try {
    const hook = setup({ ...props, verses });
    await waitFor(() => expect(hook.result.current.activeCount).toBe(1));
    expect(hook.result.current.panel.passageRows[0].finding.snt_id).toBe('7:501');
    expect(hook.result.current.repeatedWords.passageHighlights).toMatchObject([{ verseNumber: 1 }]);

    hook.rerender({
      ...props,
      verses: [
        { verseNumber: 1, content: checkedText.trimEnd() },
        { verseNumber: 2, content: 'changed clean verse' },
      ],
    });
    expect(hook.result.current.activeCount).toBe(0);
    expect(hook.result.current.repeatedWords.passageHighlights).toEqual([]);
    expect(hook.result.current.panel.awaitingRows).toMatchObject([
      { checkedText, awaitingRefresh: true },
    ]);

    hook.rerender({ ...props, verses });
    expect(hook.result.current.activeCount).toBe(1);
    expect(hook.result.current.panel.awaitingRows).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
