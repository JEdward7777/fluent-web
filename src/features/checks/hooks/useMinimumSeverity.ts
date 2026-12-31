import { useState } from 'react';

export const minimumSeverityKey = (userId: number, projectId: number) =>
  `fluent.minimumCheckSeverity.${userId}.${projectId}`;

function readPreference(key: string): number | null | undefined {
  try {
    const value = localStorage.getItem(key);
    if (value === 'all') return null;
    if (value === null) return undefined;
    const cutoff: unknown = JSON.parse(value);
    return typeof cutoff === 'number' && Number.isFinite(cutoff) && cutoff >= 0 && cutoff <= 1
      ? cutoff
      : undefined;
  } catch {
    return undefined;
  }
}

export function useMinimumSeverity(userId: number, projectId: number, defaultValue: number | null) {
  const key = minimumSeverityKey(userId, projectId);
  const [selection, setSelection] = useState<{ key: string; value: number | null }>();
  const preference = selection?.key === key ? selection.value : readPreference(key);
  const value = preference === undefined ? defaultValue : preference;
  const setValue = (next: number | null) => {
    if (next !== null && (!Number.isFinite(next) || next < 0 || next > 1)) return;
    setSelection({ key, value: next });
    try {
      localStorage.setItem(key, next === null ? 'all' : String(next));
    } catch {
      // The current view still uses the user's selection.
    }
  };
  return { value, setValue };
}
