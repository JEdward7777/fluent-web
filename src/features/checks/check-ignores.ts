import { z } from 'zod';

import { config } from '@/lib/config';

const ruleSchema = z.object({
  check: z.string().min(1),
  orig: z.string().min(1),
  snt_id: z.string().min(1).nullable(),
  verdict: z.enum(['ignore', 'surface']),
});
const snapshotSchema = z.object({
  revision: z.number().int().nonnegative(),
  rules: z.array(ruleSchema),
});

type Rule = z.infer<typeof ruleSchema>;
export type IgnoreSnapshot = z.infer<typeof snapshotSchema>;
type RuleTarget = Pick<Rule, 'check' | 'orig'>;
export type IgnoreChange = RuleTarget &
  (
    | { action: 'ignore_project' }
    | { action: 'stop_ignoring_project' }
    | { action: 'ignore_verse'; snt_id: string }
    | { action: 'undo_verse'; snt_id: string; legitimate: boolean }
  );

export type IgnoreAction = IgnoreChange['action'];
export interface CheckIgnoreResolution {
  reason: 'verse' | 'project' | 'default' | null;
  hasProjectRule: boolean;
}
export type ResolveCheckIgnore = (
  target: RuleTarget & { snt_id: string; legitimate?: boolean | null }
) => CheckIgnoreResolution;

async function requestIgnores(projectUnitId: number, change?: IgnoreChange, signal?: AbortSignal) {
  const path = change ? 'ignores' : 'ignores/query';
  const response = await fetch(`${config.api.url}/ai/tools/greek-room/${path}`, {
    method: change ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    signal,
    body: JSON.stringify({ project_unit_id: projectUnitId, ...change }),
  });

  if (!response.ok)
    throw new Error(`Could not load or save check ignores (HTTP ${response.status})`);
  return snapshotSchema.parse(await response.json());
}

export const readCheckIgnores = (projectUnitId: number, signal: AbortSignal) =>
  requestIgnores(projectUnitId, undefined, signal);
export const writeCheckIgnore = (projectUnitId: number, change: IgnoreChange) =>
  requestIgnores(projectUnitId, change);

const key = (check: string, orig: string, sntId: string | null) =>
  JSON.stringify([check, orig, sntId]);

export function indexCheckIgnores(rules: readonly Rule[]) {
  const byIdentity = new Map(
    rules.map(rule => [key(rule.check, rule.orig, rule.snt_id), rule.verdict])
  );
  const resolve: ResolveCheckIgnore = ({ check, orig, snt_id: sntId, legitimate }) => {
    const local = byIdentity.get(key(check, orig, sntId));
    const hasProjectRule = byIdentity.get(key(check, orig, null)) === 'ignore';
    const reason =
      local === 'surface'
        ? null
        : local === 'ignore'
          ? 'verse'
          : hasProjectRule
            ? 'project'
            : legitimate
              ? 'default'
              : null;
    return { reason, hasProjectRule };
  };
  return resolve;
}

/** Mirror the API's command semantics while a write is pending. */
export function applyIgnoreChange(rules: readonly Rule[], change: IgnoreChange): Rule[] {
  const { check, orig, action } = change;
  const matches = (rule: Rule) => rule.check === check && rule.orig === orig;

  if (action === 'ignore_project') {
    return [
      ...rules.filter(
        rule => !matches(rule) || (rule.snt_id !== null && rule.verdict === 'ignore')
      ),
      { check, orig, snt_id: null, verdict: 'ignore' },
    ];
  }
  if (action === 'stop_ignoring_project') {
    return rules.filter(rule => !matches(rule) || rule.snt_id !== null);
  }
  const { snt_id: sntId } = change;
  const remaining = rules.filter(rule => !matches(rule) || rule.snt_id !== sntId);
  if (action === 'ignore_verse') {
    return [...remaining, { check, orig, snt_id: sntId, verdict: 'ignore' }];
  }
  if (change.legitimate || remaining.some(rule => matches(rule) && rule.snt_id === null)) {
    return [...remaining, { check, orig, snt_id: sntId, verdict: 'surface' }];
  }
  return remaining;
}
