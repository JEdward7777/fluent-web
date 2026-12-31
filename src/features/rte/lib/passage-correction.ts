import { correctedText, type PassageCorrection } from '@/features/checks/corrections';
import { Logger } from '@/lib/services/logger';

import { documentOffsetAt, isCaretAt, keepScroll, takeBack } from './repeated-word-fixes';
import { documentRange, usjVerseTexts } from './usj-verse-text';
import { readVerseTexts } from './verse-text-dom';

import type { EditorRef } from '@eten-tech-foundation/platform-editor';
import type { MarkerContent, Usj } from '@eten-tech-foundation/scripture-utilities';

function planCorrection(root: HTMLElement, usj: Usj, correction: PassageCorrection) {
  const { span, verseNumber, checkedText, substitute } = correction;
  const verse = usjVerseTexts(usj).get(verseNumber);
  const dom = readVerseTexts(root).get(verseNumber);
  if (!verse || correctedText(verse.text, correction) === null || dom?.text !== checkedText)
    return null;

  const range = documentRange(verse, span);
  const first = verse.points[span.start];
  const last = verse.points[span.end - 1];
  const start = dom.point(span.start, 'start');
  const end = dom.point(span.end, 'end');
  if (
    !range ||
    !first ||
    first.jsonPath !== last?.jsonPath ||
    !start ||
    !end ||
    documentOffsetAt(root, start) !== range.start ||
    documentOffsetAt(root, end) !== range.end
  )
    return null;

  // Check the whole resulting document so a delta cannot silently change an adjacent marker.
  const expected = structuredClone(usj);
  const indices = Array.from(first.jsonPath.matchAll(/\.content\[(\d+)\]/g), match =>
    Number(match[1])
  );
  const index = indices.pop();
  let parent: { content?: MarkerContent[] } = expected;
  for (const childIndex of indices) {
    const child = parent.content?.[childIndex];
    if (typeof child !== 'object') return null;
    parent = child;
  }
  const contents = parent.content;
  const original = index === undefined ? undefined : contents?.[index];
  if (
    !contents ||
    index === undefined ||
    typeof original !== 'string' ||
    original.slice(first.offset, last.offset + 1) !== correction.orig
  )
    return null;
  const updated = original.slice(0, first.offset) + substitute + original.slice(last.offset + 1);
  if (updated === '') contents.splice(index, 1);
  else contents[index] = updated;
  return { first, range, expected };
}

// Editorial inserts a separating space before a verse marker on its first local delta.
// Compare the document with those display separators removed, as the saved verse reader does.
function documentIdentity(usj: Usj | undefined) {
  return JSON.stringify(usj, (key, value: unknown) => {
    if (key !== 'content' || !Array.isArray(value)) return value;
    const contents = value as MarkerContent[];
    return contents.map((item, index) => {
      const next = contents[index + 1];
      return typeof item === 'string' && typeof next === 'object' && next.type === 'verse'
        ? item.trimEnd()
        : item;
    });
  });
}

/** Apply one verified replacement as a local editor transaction, with normal undo and save. */
export function applyPassageCorrection(
  editor: EditorRef,
  root: HTMLElement,
  correction: PassageCorrection
): boolean {
  if (!root.isContentEditable) return false;
  const restoreScroll = keepScroll(root);
  try {
    editor.getSelection();
    const initial = editor.getUsj();
    const firstPlan = initial && planCorrection(root, initial, correction);
    if (!firstPlan) return false;
    editor.setSelection({ start: firstPlan.first });
    if (!isCaretAt(editor.getSelection(), firstPlan.first)) return false;
    const before = editor.getUsj();
    const plan = before && planCorrection(root, before, correction);
    if (
      !before ||
      plan?.range.start !== firstPlan.range.start ||
      plan.range.end !== firstPlan.range.end
    )
      return false;

    try {
      editor.applyUpdate(
        [
          { retain: plan.range.start },
          { delete: plan.range.end - plan.range.start },
          ...(correction.substitute ? [{ insert: correction.substitute }] : []),
        ],
        'local'
      );
    } catch (error) {
      Logger.logException(error, { context: 'Check correction failed' });
    }
    const after = documentIdentity(editor.getUsj());
    if (after === documentIdentity(plan.expected)) return true;
    if (after !== documentIdentity(before) && !takeBack(editor, before)) {
      Logger.error('Check correction could not be reverted.');
    }
    return false;
  } finally {
    restoreScroll();
  }
}
