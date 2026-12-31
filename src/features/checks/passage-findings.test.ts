import { expect, it } from 'vitest';

import { correctionFor } from './corrections';
import {
  passageHighlights,
  selectPassageFindings,
  verifiedSpan,
  verifiedSpans,
} from './passage-findings';

import type { CheckFinding } from './passage-checks';

const checkedText = '🕊e\u0301 ok,';
const finding: CheckFinding = {
  selector: 'GreekRoom:Wildebeest:encoding',
  check: 'GreekRoom:Wildebeest:encoding',
  snt_id: 'PSA 19:1',
  span: [
    [1, 3],
    [6, 7],
  ],
  orig: 'e\u0301,',
  severity: 0.6,
  metadata: {},
  action_menu: [{ substitute: 'é', confidence: 0.9 }],
};

it('maps disjoint code-point spans correctly through astral and combining characters', () => {
  expect(verifiedSpans(checkedText, finding)).toEqual([
    { start: 2, end: 4 },
    { start: 7, end: 8 },
  ]);
  expect(verifiedSpan(checkedText, finding)).toBeNull();
  const { other } = selectPassageFindings([finding], new Map([[finding.snt_id, checkedText]]), 0.6);
  expect(passageHighlights(other, 'PSA', 19)).toMatchObject([
    { orig: 'e\u0301', span: { start: 2, end: 4 } },
    { orig: ',', span: { start: 7, end: 8 } },
  ]);
  expect(correctionFor(other[0], 0, 'PSA', 19)).toBeNull();
});

it('rejects overlapping, out of bounds and mismatched spans', () => {
  expect(
    verifiedSpans(checkedText, {
      ...finding,
      span: [
        [1, 3],
        [2, 4],
      ],
    })
  ).toEqual([]);
  expect(
    verifiedSpans(checkedText, {
      ...finding,
      span: [
        [1, 3],
        [7, 8],
      ],
    })
  ).toEqual([]);
  expect(verifiedSpans(checkedText, { ...finding, orig: 'é,' })).toEqual([]);
});
