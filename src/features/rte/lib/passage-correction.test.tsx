import { createRef } from 'react';

import { Editorial, type EditorRef } from '@eten-tech-foundation/platform-editor';
import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { PassageCorrection } from '@/features/checks/corrections';

import { EDITOR_SELECTOR } from './editor-dom';
import { applyPassageCorrection } from './passage-correction';
import { pericopeVersesToUsj, usjToPericopeVerses } from './pericope-usj';

const text = 'Their 🕊 light travels far аnd wide,.';
const rows = [
  { verseNumber: 1, text, markers: null },
  { verseNumber: 2, text: 'God said it.', markers: null },
];

async function setup() {
  const ref = createRef<EditorRef>();
  const onUsjChange = vi.fn();
  const { container } = render(
    <Editorial
      ref={ref}
      defaultUsj={pericopeVersesToUsj(rows, 1, 'GEN')}
      onUsjChange={onUsjChange}
    />
  );
  await waitFor(() => expect(container.querySelector('[data-marker="v"]')).not.toBeNull());
  const root = container.querySelector<HTMLElement>(EDITOR_SELECTOR);
  if (!root || !ref.current) throw new Error('editor did not mount');
  Object.defineProperty(root, 'isContentEditable', { value: true });
  const editor = ref.current;
  return {
    root,
    editor,
    onUsjChange,
    savedText: () => usjToPericopeVerses(editor.getUsj()!).map(row => row.text),
  };
}

function correction(orig: string, substitute: string): PassageCorrection {
  const start = text.indexOf(orig);
  return {
    bookCode: 'GEN',
    chapterNumber: 1,
    verseNumber: 1,
    checkedText: text,
    orig,
    span: { start, end: start + orig.length },
    substitute,
  };
}

describe('applyPassageCorrection', () => {
  it.each([
    ['аnd', 'and', 'Their 🕊 light travels far and wide,.'],
    [',.', '.', 'Their 🕊 light travels far аnd wide.'],
    [',', '', 'Their 🕊 light travels far аnd wide.'],
  ])(
    'applies %s → %s with one undo and the normal change callback',
    async (orig, substitute, expected) => {
      const { root, editor, onUsjChange, savedText } = await setup();
      await act(async () =>
        expect(applyPassageCorrection(editor, root, correction(orig, substitute))).toBe(true)
      );
      expect(savedText()).toEqual([expected, rows[1].text]);
      expect(onUsjChange).toHaveBeenCalled();
      await act(async () => editor.undo());
      expect(savedText()).toEqual([text, rows[1].text]);
    }
  );

  it('rejects an obsolete snapshot, inaccurate original, or wrong verse', async () => {
    const { root, editor, savedText } = await setup();
    const selected = correction(',', '');
    expect(applyPassageCorrection(editor, root, { ...selected, checkedText: text + '!' })).toBe(
      false
    );
    expect(applyPassageCorrection(editor, root, { ...selected, orig: '.' })).toBe(false);
    expect(applyPassageCorrection(editor, root, { ...selected, verseNumber: 2 })).toBe(false);
    expect(savedText()).toEqual([text, rows[1].text]);
  });
});
