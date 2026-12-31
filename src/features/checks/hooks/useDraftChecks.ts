import { useCallback, useMemo, useRef } from 'react';

import {
  NO_REPEATED_WORDS,
  type RepeatedWordsContextValue,
} from '@/features/rte/lib/repeated-words-context';
import type { ProjectItem } from '@/lib/types';

import { matchingVerseTexts, passageHighlights, selectPassageFindings } from '../passage-findings';

import { useCheckIgnores } from './useCheckIgnores';
import { REPEATED_WORDS_SELECTOR, useCheckSelection } from './useCheckSelection';
import { useCorpusChecks } from './useCorpusChecks';
import { useMinimumSeverity } from './useMinimumSeverity';
import { usePassageChecks } from './usePassageChecks';
import { useRepeatedWordHighlights } from './useRepeatedWordHighlights';
import { buildSntId, type CheckVerseInput, useRepeatedWordsCheck } from './useRepeatedWordsCheck';
import { useResolvedFindings } from './useResolvedFindings';
import { useSuppressions } from './useSuppressions';

import type { IgnoreAction, IgnoreChange } from '../check-ignores';
import type { OccurrenceRules } from '../checks.types';
import type { ApplyPassageCorrection, PassageCorrection } from '../corrections';
import type { PassageFindingRow } from '../passage-findings';

const EMPTY_TEXTS: ReadonlyMap<string, string> = new Map();

export function useDraftChecks({
  projectItem,
  userId,
  verses,
  saveCounter,
  checksOpen = false,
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
  checksOpen?: boolean;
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
  const suppressionsError = occurrenceError || (repeatedEnabled && settingsProbeFailed);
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
  const {
    ready: ignoresReady,
    resolve: resolvePassageIgnore,
    change: savePassageIgnore,
    isPending: ignoresPending,
    isError: ignoresError,
  } = useCheckIgnores(
    userId,
    projectItem,
    !readOnly &&
      (selection.corpus.length > 0 ||
        selection.passage.some(selector => selector !== REPEATED_WORDS_SELECTOR))
  );
  const passage = usePassageChecks({
    projectItem,
    userId,
    verses,
    checks: selection.passage,
    saveCounter,
    enabled: allowed,
  });

  const corpus = useCorpusChecks({
    projectItem,
    userId,
    selected: selection.corpus,
    defaults: selection.publishedCorpus,
    enabled: !readOnly,
    checksOpen,
    saveCounter,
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
  const repeatedTexts = selection.legacyRepeatedWords ? checked : currentTexts;
  const { repeated, other } = useMemo(
    () => selectPassageFindings(passage.data?.result.findings ?? [], checked, null),
    [checked, passage.data]
  );
  const corpusRows = useMemo(() => {
    if (!allowed || !corpus.chapter || corpus.chapter.insufficient_text) return [];
    const texts = new Map<string, string>();
    const references = new Map<string, string>();
    const verified = new Set<string>();
    const findings = corpus.chapter.findings.map(
      ({ verse_number: verseNumber, checked_text: checkedText, finding, verified: matches }) => {
        const reference = buildSntId(projectItem.bookCode, projectItem.chapterNumber, verseNumber);
        texts.set(finding.snt_id, checkedText);
        references.set(finding.snt_id, reference);
        if (matches && live.get(reference) === checkedText) verified.add(finding.snt_id);
        return finding;
      }
    );
    return selectPassageFindings(findings, texts, null).other.map(row => ({
      ...row,
      verseReference: references.get(row.finding.snt_id),
      awaitingRefresh: !verified.has(row.finding.snt_id),
    }));
  }, [allowed, corpus.chapter, live, projectItem.bookCode, projectItem.chapterNumber]);
  const resolved = useResolvedFindings({
    findings: legacyData?.result?.findings ?? repeated,
    occurrenceRules: liveOccurrenceRules,
    globalRules,
  });

  // Resolve ordinal keys before severity filtering. Otherwise lowering the cutoff can shift
  // a repeated pair's occurrence key and apply a saved ignore to the wrong pair.
  const visible = useMemo(() => {
    const passes = (entry: (typeof resolved.active)[number]) =>
      repeatedTexts.has(entry.finding.snt_id) && entry.finding.severity >= (severity.value ?? 0);
    return { active: resolved.active.filter(passes), inactive: resolved.inactive.filter(passes) };
  }, [repeatedTexts, resolved, severity.value]);
  const checkedHighlights = useRepeatedWordHighlights(
    resolved,
    checked,
    projectItem.bookCode,
    projectItem.chapterNumber
  );
  const trackedHighlights = useMemo(
    () =>
      selection.legacyRepeatedWords
        ? checkedHighlights
        : checkedHighlights.map(highlight => ({ ...highlight, requiresCheckedText: true })),
    [checkedHighlights, selection.legacyRepeatedWords]
  );
  const highlights = useMemo(() => {
    const visiblePairs = new Set(
      [...visible.active, ...visible.inactive].map(row => row.occurrenceKey)
    );
    return trackedHighlights.filter(highlight => visiblePairs.has(highlight.occurrenceKey));
  }, [trackedHighlights, visible]);
  const passageRows = useMemo(() => {
    const active: PassageFindingRow[] = [];
    const ignored: PassageFindingRow[] = [];
    const awaiting: PassageFindingRow[] = [];
    if (ignoresReady) {
      const accepted = [
        ...other.filter(row => currentTexts.has(row.finding.snt_id)),
        ...corpusRows,
      ];
      for (const row of accepted) {
        if (row.finding.severity < (severity.value ?? 0)) continue;
        const resolution = resolvePassageIgnore(row.finding);
        (resolution.reason ? ignored : row.awaitingRefresh ? awaiting : active).push(row);
      }
    }
    return { active, ignored, awaiting };
  }, [corpusRows, currentTexts, other, ignoresReady, resolvePassageIgnore, severity.value]);
  const changePassageIgnore = (row: PassageFindingRow, action: IgnoreAction) => {
    const { check, orig, snt_id: sntId } = row.finding;
    if (!ignoresReady || row.awaitingRefresh || !check || !orig || row.spans.length === 0) return;
    if (!passageRows.active.includes(row) && !passageRows.ignored.includes(row)) return;
    const target = { check, orig };
    const change: IgnoreChange =
      action === 'undo_verse'
        ? {
            ...target,
            action,
            snt_id: sntId,
            // Undo covers the whole verse identity, including matches below the cutoff.
            legitimate: [...other, ...corpusRows].some(
              ({ finding }) =>
                finding.snt_id === sntId &&
                finding.check === check &&
                finding.orig === orig &&
                finding.legitimate === true
            ),
          }
        : action === 'ignore_verse'
          ? { ...target, action, snt_id: sntId }
          : { ...target, action };
    savePassageIgnore(change);
  };
  const overlays = useMemo(
    () => passageHighlights(passageRows.active, projectItem.bookCode, projectItem.chapterNumber),
    [passageRows, projectItem.bookCode, projectItem.chapterNumber]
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
            trackedHighlights,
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
      trackedHighlights,
    ]
  );

  return {
    enabled: selection.enabled,
    repeatedWords,
    applyInRichEditor,
    activeCount: visible.active.length + passageRows.active.length,
    severity,
    panel: {
      resolved: visible,
      selectors: [...selection.passage, ...selection.corpus],
      corpus: corpus.panel,
      awaitingRows: passageRows.awaiting,
      passageRows: passageRows.active,
      ignoredPassageRows: passageRows.ignored,
      resolvePassageIgnore,
      onPassageIgnore: changePassageIgnore,
      checkProjectName: projectItem.projectName,
      globalIgnoresAvailable,
      verseTextBySntId: repeatedTexts,
      isPending:
        passage.isPending ||
        ignoresPending ||
        (legacyEnabled && legacy.isFetching) ||
        (selection.enabled &&
          !readOnly &&
          !suppressionsError &&
          (selection.query.isPending || !allowed)),
      isError:
        suppressionsError ||
        selection.query.isError ||
        passage.isError ||
        ignoresError ||
        (legacyEnabled && legacy.isError),
      onIgnoreHere: ignoreHere,
      onIgnoreEverywhere: ignoreEverywhere,
      onUndo: undoOccurrence,
      onStopIgnoringEverywhere: stopIgnoringEverywhere,
    },
  };
}
