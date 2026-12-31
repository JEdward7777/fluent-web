import { verifiedSpan, verseNumberFor, type PassageFindingRow } from './passage-findings';

import type { TextSpan } from './checks.types';

export interface PassageCorrection {
  bookCode: string;
  chapterNumber: number;
  verseNumber: number;
  checkedText: string;
  orig: string;
  span: TextSpan;
  substitute: string;
}

export type ApplyPassageCorrection = (correction: PassageCorrection) => boolean;

export function correctionFor(
  row: PassageFindingRow,
  optionIndex: number,
  bookCode: string,
  chapterNumber: number
): PassageCorrection | null {
  const { finding, checkedText, verseReference } = row;
  const option = finding.action_menu.at(optionIndex);
  const span = verifiedSpan(checkedText, finding);
  const verseNumber = verseNumberFor(verseReference ?? finding.snt_id, bookCode, chapterNumber);
  if (
    verseNumber === null ||
    !span ||
    !option ||
    optionIndex < 0 ||
    !Number.isInteger(optionIndex) ||
    /[\uD800-\uDFFF]/u.test(option.substitute) ||
    /[\r\n]/u.test(option.substitute) ||
    option.substitute === finding.orig
  )
    return null;
  return {
    bookCode,
    chapterNumber,
    verseNumber,
    checkedText,
    orig: finding.orig,
    span,
    substitute: option.substitute,
  };
}

export function correctedText(text: string, correction: PassageCorrection): string | null {
  const { checkedText, orig, span, substitute } = correction;
  if (
    text !== checkedText ||
    !Number.isInteger(span.start) ||
    !Number.isInteger(span.end) ||
    span.start < 0 ||
    span.end > text.length ||
    span.end <= span.start ||
    text.slice(span.start, span.end) !== orig
  )
    return null;
  return text.slice(0, span.start) + substitute + text.slice(span.end);
}

function isEditable(textarea: HTMLTextAreaElement) {
  return textarea.isConnected && !textarea.readOnly && !textarea.disabled;
}

export function correctTextarea(
  textarea: HTMLTextAreaElement,
  correction: PassageCorrection
): boolean {
  if (!isEditable(textarea) || correctedText(textarea.value, correction) === null) return false;
  textarea.focus({ preventScroll: true });
  if (
    textarea.ownerDocument.activeElement !== textarea ||
    !isEditable(textarea) ||
    correctedText(textarea.value, correction) === null
  )
    return false;
  textarea.setSelectionRange(correction.span.start, correction.span.end);
  // Native editing dispatches the ordinary input event and creates the textarea's native undo entry.
  return correction.substitute === ''
    ? textarea.ownerDocument.execCommand('delete')
    : textarea.ownerDocument.execCommand('insertText', false, correction.substitute);
}
