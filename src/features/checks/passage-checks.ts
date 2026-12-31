import { z } from 'zod';

import { config } from '@/lib/config';

import type { VerseInput } from './checks.types';

const offset = z.number().int().nonnegative();
const spans = z.array(z.tuple([offset, offset]));
const severity = z.number().min(0).max(1);
export const findingSchema = z
  .object({
    selector: z.string(),
    check: z.string().min(1),
    snt_id: z.string().min(1),
    orig: z.string().min(1),
    span: spans.min(1),
    severity,
    action_menu: z.array(z.object({ substitute: z.string(), confidence: severity }).passthrough()),
    scripts: z.array(z.string()).nullish(),
    minority_script: z.string().nullish(),
    minority_script_span: spans.nullish(),
    repeated_word: z.string().nullish(),
    legitimate: z.boolean().nullish(),
    metadata: z.record(z.unknown()),
  })
  .passthrough();

const responseSchema = z
  .object({
    tool: z.literal('greek_room.checks'),
    status: z.literal('completed'),
    result: z
      .object({
        scope: z.literal('passage'),
        findings: z.array(findingSchema),
        errors: z.array(
          z
            .object({
              provider: z.enum(['owl', 'wildebeest']),
              checks: z.array(z.string()),
              code: z.string(),
              message: z.string(),
            })
            .passthrough()
        ),
      })
      .passthrough(),
  })
  .passthrough();

export type CheckFinding = z.infer<typeof findingSchema>;
export type PassageCheckResult = z.infer<typeof responseSchema>['result'];

export interface PassageCheckRequest {
  scope: 'passage';
  project_unit_id: number;
  checks: string[];
  verses: VerseInput[];
}

export class CheckRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly retryAfterMs: number
  ) {
    super(`Failed to run checks (HTTP ${status})`);
  }
}

export function retryAfterMs(header: string | null, now = Date.now()) {
  const value = header?.trim();
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : 0;
}

const CHECK_RETRY_JITTER_MS = 250;

export function shouldRetryChecks(failures: number, error: unknown) {
  return (
    failures < 3 &&
    error instanceof CheckRequestError &&
    error.status === 503 &&
    error.retryAfterMs <= 2_147_483_647 - CHECK_RETRY_JITTER_MS
  );
}

export function checkRetryDelay(attempt: number, error: unknown) {
  return (
    Math.max(1_000 * 2 ** attempt, error instanceof CheckRequestError ? error.retryAfterMs : 0) +
    Math.random() * CHECK_RETRY_JITTER_MS
  );
}

export async function postPassageChecks(request: PassageCheckRequest, signal: AbortSignal) {
  const response = await fetch(`${config.api.url}/ai/tools/greek-room/checks`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    throw new CheckRequestError(response.status, retryAfterMs(response.headers.get('Retry-After')));
  }

  return responseSchema.parse(await response.json()).result;
}
