import { greekRoomPairs } from './highlight/repeated-pair';
import { REPEATED_WORDS_SELECTOR } from './hooks/useCheckSelection';

import type { PassageHighlight, RepeatedWordsFinding, TextSpan } from './checks.types';
import type { CheckFinding } from './passage-checks';

export function utf16Spans(
  text: string,
  spans: ReadonlyArray<readonly [number, number]>
): TextSpan[] {
  const offsets = [0];
  let position = 0;
  for (const character of text) {
    position += character.length;
    offsets.push(position);
  }
  let lastEnd = 0;
  const converted: TextSpan[] = [];
  for (const [start, end] of spans) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < lastEnd ||
      start >= end ||
      end >= offsets.length
    ) {
      return [];
    }
    converted.push({ start: offsets[start], end: offsets[end] });
    lastEnd = end;
  }
  return converted;
}

export function verifiedSpans(text: string, finding: CheckFinding): TextSpan[] {
  const spans = utf16Spans(text, finding.span);
  return spans.map(span => text.slice(span.start, span.end)).join('') === finding.orig ? spans : [];
}

export function verifiedSpan(text: string, finding: CheckFinding): TextSpan | null {
  return finding.span.length === 1 ? (verifiedSpans(text, finding)[0] ?? null) : null;
}

export interface PassageFindingRow {
  key: string;
  finding: CheckFinding;
  checkedText: string;
  spans: TextSpan[];
  verseReference?: string;
  awaitingRefresh?: boolean;
}

/** Every verse, including clean ones, keeps its identity in the response snapshot. */
export function matchingVerseTexts(
  checked: ReadonlyMap<string, string>,
  live: ReadonlyMap<string, string>
) {
  return new Map(Array.from(checked).filter(([id, text]) => live.get(id) === text));
}

export function selectPassageFindings(
  findings: readonly CheckFinding[],
  currentVerses: ReadonlyMap<string, string>,
  minimumSeverity: number | null
) {
  const repeated: RepeatedWordsFinding[] = [];
  const other: PassageFindingRow[] = [];
  const seen = new Set<string>();
  for (const finding of findings) {
    const checkedText = currentVerses.get(finding.snt_id);
    if (checkedText === undefined) continue;
    const spans = verifiedSpans(checkedText, finding);

    if (finding.selector === REPEATED_WORDS_SELECTOR) {
      // The shared route supplies original offsets. Verify both whole words at those offsets
      // before mapping to the legacy pair identity and removal pipeline.
      const span = spans.length === 1 ? spans[0] : undefined;
      const pair =
        span &&
        greekRoomPairs(checkedText).find(
          candidate =>
            candidate.first.start === span.start &&
            candidate.second.end === span.end &&
            candidate.repeatedWord === finding.repeated_word
        );
      if (pair)
        repeated.push({
          snt_id: finding.snt_id,
          repeated_word: pair.repeatedWord,
          surf: finding.orig,
          start_position: pair.startPosition,
          legitimate: finding.legitimate === true,
          severity: finding.severity,
        });
      continue;
    }

    if (finding.severity < (minimumSeverity ?? 0)) continue;
    const key = JSON.stringify([
      finding.selector,
      finding.check,
      finding.snt_id,
      finding.span,
      finding.orig,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    other.push({ key, finding, checkedText, spans });
  }

  return { repeated, other };
}

export function checkHeading(check: string) {
  return check
    .replace(/^GreekRoom:Wildebeest:/, '')
    .split(':')
    .filter(Boolean)
    .map(part => part.replaceAll('-', ' ').replace(/^./, initial => initial.toUpperCase()))
    .join(' · ');
}

export function verseNumberFor(
  sntId: string,
  bookCode: string,
  chapterNumber: number
): number | null {
  const prefix = `${bookCode} ${chapterNumber}:`;
  if (!sntId.startsWith(prefix)) return null;
  const value = sntId.slice(prefix.length);
  const verse = Number(value);
  return Number.isSafeInteger(verse) && verse > 0 && String(verse) === value ? verse : null;
}

export function passageHighlights(
  rows: readonly PassageFindingRow[],
  bookCode: string,
  chapterNumber: number
): PassageHighlight[] {
  return rows.flatMap(({ key, finding, checkedText, spans, verseReference }) => {
    const verseNumber = verseNumberFor(verseReference ?? finding.snt_id, bookCode, chapterNumber);
    if (verseNumber === null) return [];
    return spans.map((span, index) => ({
      key: `${key}/${index}`,
      verseNumber,
      checkedText,
      span,
      orig: checkedText.slice(span.start, span.end),
    }));
  });
}
