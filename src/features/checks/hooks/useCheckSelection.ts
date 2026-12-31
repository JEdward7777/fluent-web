import { useSyncExternalStore } from 'react';

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { useFeatureFlags } from '@/features/flags/useFeatureFlags';
import { config } from '@/lib/config';

export const REPEATED_WORDS_SELECTOR = 'GreekRoom:Owl:RepeatedWords';
export const CHECK_SCOPES = ['passage', 'corpus'] as const;
const checksConfigSchema = z.object({
  checks: z.array(
    z.object({
      selector: z.string().min(1),
      scope: z.enum(CHECK_SCOPES),
      available: z.boolean(),
    })
  ),
  defaults: z.object({
    passage: z.array(z.string()),
    corpus: z.array(z.string()),
    minimumSeverity: z.number().min(0).max(1).nullable(),
  }),
});

const storageKey = 'fluent.checkSelectorOverrides';
const changeEvent = 'fluent-check-selectors';
const readOverrides = () => {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
};
const subscribe = (listener: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === storageKey) listener();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(changeEvent, listener);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(changeEvent, listener);
  };
};
function parseOverrides(raw: string | null): Record<string, boolean> {
  try {
    return z.record(z.boolean()).parse(JSON.parse(raw ?? '{}'));
  } catch {
    return {};
  }
}
function writeOverrides(overrides: Record<string, boolean>) {
  try {
    if (Object.keys(overrides).length) localStorage.setItem(storageKey, JSON.stringify(overrides));
    else localStorage.removeItem(storageKey);
    window.dispatchEvent(new Event(changeEvent));
  } catch {
    // Local overrides are optional when storage is unavailable.
  }
}
export function setCheckOverride(selector: string, value: boolean | null) {
  const overrides = parseOverrides(readOverrides());
  if (value === null) delete overrides[selector];
  else overrides[selector] = value;
  writeOverrides(overrides);
}
export const clearCheckOverrides = () => writeOverrides({});

export function useCheckSelection() {
  const { features, overrides: flagOverrides } = useFeatureFlags();
  const query = useQuery({
    queryKey: ['checks-config'],
    queryFn: async ({ signal }) => {
      const response = await fetch(`${config.api.url}/config/checks`, {
        credentials: 'include',
        signal,
      });
      if (response.status === 404) return null;
      if (!response.ok)
        throw new Error(`Failed to load checks configuration (HTTP ${response.status})`);
      return checksConfigSchema.parse(await response.json());
    },
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const overrides = parseOverrides(useSyncExternalStore(subscribe, readOverrides, () => null));
  const rows = (query.data?.checks ?? []).map(check => {
    const published = query.data?.defaults[check.scope].includes(check.selector) ?? false;
    const override = overrides[check.selector];
    const legacyOverride =
      check.selector === REPEATED_WORDS_SELECTOR ? flagOverrides.repeatedWordCheck : undefined;
    return {
      ...check,
      published,
      override,
      effective: check.available && (override ?? legacyOverride ?? published),
    };
  });
  const passage = rows
    .filter(row => row.scope === 'passage' && row.effective)
    .map(row => row.selector);
  const corpus = rows
    .filter(row => row.scope === 'corpus' && row.effective)
    .map(row => row.selector);
  const legacyRepeatedWords = query.data === null && features.repeatedWordCheck;

  return {
    query,
    rows,
    passage,
    corpus,
    legacyRepeatedWords,
    enabled: legacyRepeatedWords || passage.length > 0 || corpus.length > 0,
    minimumSeverity: query.data?.defaults.minimumSeverity ?? null,
    hasOverrides: Object.keys(overrides).length > 0,
  };
}
