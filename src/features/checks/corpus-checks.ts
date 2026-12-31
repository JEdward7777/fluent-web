import { z } from 'zod';

import { config } from '@/lib/config';

import { CheckRequestError, findingSchema, retryAfterMs } from './passage-checks';

const chapterSchema = z.object({
  completed_at: z.string().datetime({ offset: true }),
  insufficient_text: z.boolean(),
  verses: z.array(
    z.object({
      verse_number: z.number().int(),
      text_hash: z.string().regex(/^[a-f0-9]{64}$/),
    })
  ),
  findings: z.array(
    z.object({
      verse_number: z.number().int(),
      checked_text: z.string(),
      finding: findingSchema,
    })
  ),
});

const corpusResponseSchema = z.object({
  published: chapterSchema.nullable(),
  preview: chapterSchema.nullable(),
  automatic: z.object({
    pending: z.boolean(),
    due_at: z.string().datetime({ offset: true }).nullable(),
    server_now: z.string().datetime({ offset: true }),
  }),
});

const retrySchema = z.object({
  batch_key: z.string().min(1),
  completed_at: z.string().datetime({ offset: true }).nullable(),
});
const busyResponseSchema = z.object({ retry: retrySchema.optional() });

export type CorpusRetry = z.infer<typeof retrySchema>;

export class CorpusCheckError extends CheckRequestError {
  constructor(
    status: number,
    retryAfter: number,
    public readonly retry?: CorpusRetry
  ) {
    super(status, retryAfter);
  }
}

export interface CorpusRequest {
  project_unit_id: number;
  chapter_assignment_id: number;
  checks: readonly string[];
  action: 'read' | 'automatic' | 'manual';
  retry?: CorpusRetry;
}

type CorpusChapter = z.infer<typeof chapterSchema>;

async function digestText(text: string) {
  try {
    // Compare the exact UTF-8 bytes, without normalizing whitespace or Unicode.
    const bytes = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    // Without Web Crypto, the editor can't verify the saved identity.
    return '';
  }
}

async function verifyCorpusChapter(chapter: CorpusChapter | null) {
  if (!chapter) return null;
  const identities = new Map(chapter.verses.map(verse => [verse.verse_number, verse.text_hash]));
  const texts = new Map<string, Promise<string>>();
  function hash(text: string) {
    const cached = texts.get(text);
    if (cached) return cached;
    const digest = digestText(text);
    texts.set(text, digest);
    return digest;
  }
  return {
    ...chapter,
    findings: await Promise.all(
      chapter.findings.map(async row => ({
        ...row,
        verified: (await hash(row.checked_text)) === identities.get(row.verse_number),
      }))
    ),
  };
}

export async function postCorpusChecks(request: CorpusRequest, signal: AbortSignal) {
  const response = await fetch(`${config.api.url}/ai/tools/greek-room/corpus`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    const busy =
      response.status === 503 &&
      busyResponseSchema.safeParse(await response.json().catch(() => null));
    throw new CorpusCheckError(
      response.status,
      retryAfterMs(response.headers.get('Retry-After')),
      busy && busy.success ? busy.data.retry : undefined
    );
  }
  const { published, preview, automatic } = corpusResponseSchema.parse(await response.json());
  const [checkedPublished, checkedPreview] = await Promise.all([
    verifyCorpusChapter(published),
    verifyCorpusChapter(preview),
  ]);
  return { published: checkedPublished, preview: checkedPreview, automatic };
}
