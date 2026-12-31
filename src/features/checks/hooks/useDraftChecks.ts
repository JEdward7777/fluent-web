import { useCallback, useMemo, useRef } from 'react';

import {
  NO_REPEATED_WORDS,
  type RepeatedWordsContextValue,
} from '@/features/rte/lib/repeated-words-context';
import type { ProjectItem } from '@/lib/types';

import { matchingVerseTexts, passageHighlights, selectPassageFindings } from '../passage-findings';

import { REPEATED_WORDS_SELECTOR, useCheckSelection } from './useCheckSelection';
import { useMinimumSeverity } from './useMinimumSeverity';
import { usePassageChecks } from './usePassageChecks';
import { useRepeatedWordHighlights } from './useRepeatedWordHighlights';
import { buildSntId, type CheckVerseInput, useRepeatedWordsCheck } from './useRepeatedWordsCheck';
import { useResolvedFindings } from './useResolvedFindings';
import { useSuppressions } from './useSuppressions';

import type { OccurrenceRules } from '../checks.types';
import type { ApplyPassageCorrection, PassageCorrection } from '../corrections';

const EMPTY_TEXTS: ReadonlyMap<string, string> = new Map();

export function useDraftChecks({
  projectItem,
  userId,
  verses,
  saveCounter,
  readOnly,
  legacyEnabled: legacyFlag,
  repeatedWordsOverride,
  occurrenceReady,
  occurrenceError,
  occurrenceRules,
  saveOccurrenceRules,
}: {
  projectItem: ProjectItem;
  userId: number;
  verses: CheckVerseInput[];
  saveCounter: number;
  readOnly: boolean;
  legacyEnabled: boolean;
  repeatedWordsOverride?: boolean;
  occurrenceReady: boolean;
  occurrenceError: boolean;
  occurrenceRules: OccurrenceRules;
  saveOccurrenceRules: (rules: OccurrenceRules) => void;
}) {
  const selection = useCheckSelection(legacyFlag, repeatedWordsOverride);
  const repeatedEnabled =
    selection.legacyRepeatedWords || selection.passage.includes(REPEATED_WORDS_SELECTOR);
  const severity = useMinimumSeverity(userId, projectItem.projectId, selection.minimumSeverity);
  const {
    occurrenceRules: liveOccurrenceRules,
    globalRules,
    globalIgnoresAvailable,
    settingsProbeResolved,
    settingsProbeFailed,
    ignoreHere,
    ignoreEverywhere,
    undoOccurrence,
    stopIgnoringEverywhere,
  } = useSuppressions({
    occurrenceRules,
    saveOccurrenceRules,
    enabled: repeatedEnabled && !readOnly,
  });
  const suppressionsError =
    occurrenceError || (!selection.legacyRepeatedWords && repeatedEnabled && settingsProbeFailed);
  const allowed =
    !readOnly &&
    occurrenceReady &&
    !suppressionsError &&
    (!repeatedEnabled || settingsProbeResolved);
  const legacyEnabled =
    selection.legacyRepeatedWords && allowed && verses.some(verse => verse.content.trim());
  const legacy = useRepeatedWordsCheck({
    projectItem,
    verses,
    saveCounter,
    enabled: legacyEnabled,
  });
  const passage = usePassageChecks({
    projectItem,
    userId,
    verses,
    checks: selection.passage,
    saveCounter,
    enabled: allowed,
  });

  const legacyData = legacyEnabled ? legacy.data : undefined;
  const checked = passage.data?.verseTextBySntId ?? legacyData?.verseTextBySntId ?? EMPTY_TEXTS;
  const live = useMemo(
    () =>
      new Map(
        verses.map(verse => [
          buildSntId(projectItem.bookCode, projectItem.chapterNumber, verse.verseNumber),
          verse.content,
        ])
      ),
    [projectItem.bookCode, projectItem.chapterNumber, verses]
  );
  const currentTexts = useMemo(() => matchingVerseTexts(checked, live), [checked, live]);
  const { repeated, other } = useMemo(
    () => selectPassageFindings(passage.data?.result.findings ?? [], currentTexts, severity.value),
    [currentTexts, passage.data, severity.value]
  );
  const resolved = useResolvedFindings({
    findings: legacyData?.result?.findings ?? repeated,
    occurrenceRules: liveOccurrenceRules,
    globalRules,
  });

  // Resolve ordinal keys before severity filtering. Otherwise lowering the cutoff can shift
  // a repeated pair's occurrence key and apply a saved ignore to the wrong pair.
  const visible = useMemo(() => {
    const passes = (entry: (typeof resolved.active)[number]) =>
      currentTexts.has(entry.finding.snt_id) && entry.finding.severity >= (severity.value ?? 0);
    return { active: resolved.active.filter(passes), inactive: resolved.inactive.filter(passes) };
  }, [currentTexts, resolved, severity.value]);
  const highlights = useRepeatedWordHighlights(
    visible,
    currentTexts,
    projectItem.bookCode,
    projectItem.chapterNumber
  );
  const overlays = useMemo(
    () => passageHighlights(other, projectItem.bookCode, projectItem.chapterNumber),
    [other, projectItem.bookCode, projectItem.chapterNumber]
  );
  const correctionTargets = useRef(new Set<ApplyPassageCorrection>());
  const registerCorrection = useCallback((apply: ApplyPassageCorrection) => {
    const targets = correctionTargets.current;
    targets.add(apply);
    return () => {
      targets.delete(apply);
    };
  }, []);
  const applyInRichEditor = useCallback((correction: PassageCorrection) => {
    for (const apply of correctionTargets.current) {
      if (apply(correction)) return true;
    }
    return false;
  }, []);
  const repeatedWords = useMemo<RepeatedWordsContextValue>(
    () =>
      !allowed
        ? NO_REPEATED_WORDS
        : {
            highlights,
            passageHighlights: overlays,
            registerCorrection,
            actions: { ignoreHere, ignoreEverywhere, canIgnoreEverywhere: globalIgnoresAvailable },
          },
    [
      allowed,
      globalIgnoresAvailable,
      highlights,
      ignoreEverywhere,
      ignoreHere,
      overlays,
      registerCorrection,
    ]
  );

  return {
    enabled: selection.enabled,
    repeatedWords,
    applyInRichEditor,
    activeCount: visible.active.length + other.length,
    severity,
    panel: {
      resolved: visible,
      selectors: selection.passage,
      passageRows: other,
      globalIgnoresAvailable,
      verseTextBySntId: currentTexts,
      isPending:
        passage.isPending ||
        (legacyEnabled && legacy.isFetching) ||
        (selection.enabled &&
          !readOnly &&
          !suppressionsError &&
          (selection.query.isPending || !allowed)),
      isError:
        suppressionsError ||
        selection.query.isError ||
        passage.isError ||
        (legacyEnabled && legacy.isError),
      onIgnoreHere: ignoreHere,
      onIgnoreEverywhere: ignoreEverywhere,
      onUndo: undoOccurrence,
      onStopIgnoringEverywhere: stopIgnoringEverywhere,
    },
  };
}
