import { greekRoomPairs } from './highlight/repeated-pair';
import { REPEATED_WORDS_SELECTOR } from './hooks/useCheckSelection';

import type { RepeatedWordsFinding, TextSpan } from './checks.types';
import type { CheckFinding } from './passage-checks';

export function utf16Span(
  text: string,
  spans: ReadonlyArray<readonly [number, number]>
): TextSpan | null {
  if (spans.length !== 1) return null;
  const [start, end] = spans[0];
  const codePoints = Array.from(text);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start >= end ||
    end > codePoints.length
  ) {
    return null;
  }
  return {
    start: codePoints.slice(0, start).join('').length,
    end: codePoints.slice(0, end).join('').length,
  };
}

export function verifiedSpan(text: string, finding: CheckFinding): TextSpan | null {
  const span = utf16Span(text, finding.span);
  return span && text.slice(span.start, span.end) === finding.orig ? span : null;
}

export interface PassageFindingRow {
  key: string;
  finding: CheckFinding;
  checkedText: string;
  span: TextSpan | null;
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
    const span = verifiedSpan(checkedText, finding);

    if (finding.selector === REPEATED_WORDS_SELECTOR) {
      // The shared route supplies original offsets. Verify both whole words at those offsets
      // before mapping to the legacy pair identity and removal pipeline.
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
    other.push({ key, finding, checkedText, span });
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
