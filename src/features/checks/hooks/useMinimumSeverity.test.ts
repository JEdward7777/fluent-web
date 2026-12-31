import { act } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { renderHook } from '@/test/render';

import { minimumSeverityKey, useMinimumSeverity } from './useMinimumSeverity';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it('keeps an explicit All across visits and selects the current user and project synchronously', () => {
  localStorage.setItem(minimumSeverityKey(1, 2), '0.8');
  localStorage.setItem(minimumSeverityKey(2, 2), 'invalid');
  const { result, rerender, unmount } = renderHook(
    ({ user, project }) => useMinimumSeverity(user, project, 0.6),
    { initialProps: { user: 1, project: 1 } }
  );
  expect(result.current.value).toBe(0.6);
  act(() => result.current.setValue(null));
  expect(result.current.value).toBeNull();
  rerender({ user: 1, project: 2 });
  expect(result.current.value).toBe(0.8);
  rerender({ user: 2, project: 2 });
  expect(result.current.value).toBe(0.6);
  unmount();

  expect(renderHook(() => useMinimumSeverity(1, 1, 0.9)).result.current.value).toBeNull();
});

it('falls back to All with unavailable storage and uses a temporary selection', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('Blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Blocked');
  });
  const { result, rerender } = renderHook(({ project }) => useMinimumSeverity(1, project, null), {
    initialProps: { project: 1 },
  });
  expect(result.current.value).toBeNull();
  act(() => result.current.setValue(0.7));
  expect(result.current.value).toBe(0.7);
  rerender({ project: 2 });
  expect(result.current.value).toBeNull();
});
