import { useState } from 'react';

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';

import { REPEATED_WORDS_SELECTOR } from '../hooks/useCheckSelection';
import { checkHeading, type PassageFindingRow } from '../passage-findings';

import { FindingRow } from './FindingRow';
import { PassageFinding } from './PassageFinding';

import type { IgnoreAction, ResolveCheckIgnore } from '../check-ignores';
import type { ResolvedFinding, ResolvedFindings } from '../checks.types';

export interface ChecksPanelProps {
  resolved: ResolvedFindings;
  selectors?: readonly string[];
  passageRows?: readonly PassageFindingRow[];
  awaitingRows?: readonly PassageFindingRow[];
  corpus?: {
    completedAt?: string;
    insufficient: boolean;
    pending: boolean;
    error: boolean;
    refreshing: boolean;
    refresh: () => void;
  };
  ignoredPassageRows?: readonly PassageFindingRow[];
  resolvePassageIgnore?: ResolveCheckIgnore;
  onPassageIgnore?: (row: PassageFindingRow, action: IgnoreAction) => void;
  checkProjectName?: string;
  verseTextBySntId: ReadonlyMap<string, string>;
  isError: boolean;
  isPending?: boolean;
  minimumSeverity?: number | null;
  onMinimumSeverity?: (value: number | null) => void;
  onCorrect?: (row: PassageFindingRow, optionIndex: number) => void;
  globalIgnoresAvailable: boolean;
  onIgnoreHere: (occurrenceKey: string) => void;
  onIgnoreEverywhere: (repeatedWord: string) => void;
  onUndo: (resolved: ResolvedFinding) => void;
  onStopIgnoringEverywhere: (repeatedWord: string) => void;
}

type Layout = 'check' | 'verse';
type Row = { kind: 'repeated'; row: ResolvedFinding } | { kind: 'passage'; row: PassageFindingRow };

const verseHeading = (id: string) => {
  const verse = id.split(':').at(-1) ?? '';
  return id.includes(':') && /^\d+(?:-\d+)?$/.test(verse) ? `Verse ${verse}` : id;
};
const verseNumber = (id: string) => Number.parseInt(id.split(':').at(-1) ?? '', 10) || Infinity;
const rowVerse = (entry: Row) =>
  entry.kind === 'passage'
    ? (entry.row.verseReference ?? entry.row.finding.snt_id)
    : entry.row.finding.snt_id;
const rowSelector = (entry: Row) =>
  entry.kind === 'repeated' ? REPEATED_WORDS_SELECTOR : entry.row.finding.selector;
const rowCheck = (entry: Row) =>
  entry.kind === 'repeated' ? 'Repeated Words' : checkHeading(entry.row.finding.check);
const group = <T,>(items: readonly T[], key: (item: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const rows = groups.get(id);
    if (rows) rows.push(item);
    else groups.set(id, [item]);
  }
  return groups;
};
const orderByVerse = (rows: Row[]) =>
  [...rows].sort((a, b) => verseNumber(rowVerse(a)) - verseNumber(rowVerse(b)));

function FindingGroups({
  rows,
  layout,
  props,
}: {
  rows: Row[];
  layout: Layout;
  props: ChecksPanelProps;
}) {
  const byVerse = layout === 'verse';
  const ordered = orderByVerse(rows);
  const selectors = props.selectors ?? [];
  if (!byVerse)
    ordered.sort((a, b) => selectors.indexOf(rowSelector(a)) - selectors.indexOf(rowSelector(b)));
  const groups = group(ordered, byVerse ? rowVerse : rowCheck);
  return (
    <>
      {Array.from(groups, ([id, entries]) => (
        <Accordion key={id} collapsible defaultValue={id} type='single'>
          <AccordionItem className='mb-2 rounded-lg border px-2' value={id}>
            <AccordionTrigger className='py-2 text-sm'>
              {byVerse ? verseHeading(id) : id}
            </AccordionTrigger>
            <AccordionContent>
              {Array.from(
                group(entries, byVerse ? rowCheck : rowVerse),
                ([label, groupRows], index) => (
                  <div key={label}>
                    {index > 0 && <Separator className='my-2' />}
                    <h4 className='text-sm font-bold'>{byVerse ? label : verseHeading(label)}</h4>
                    {groupRows.map(entry =>
                      entry.kind === 'repeated' ? (
                        <FindingRow key={entry.row.occurrenceKey} {...props} resolved={entry.row} />
                      ) : (
                        <PassageFinding
                          key={entry.row.key}
                          ignore={props.resolvePassageIgnore?.(entry.row.finding)}
                          projectName={props.checkProjectName}
                          row={entry.row}
                          onCorrect={props.onCorrect}
                          onIgnore={props.onPassageIgnore}
                        />
                      )
                    )}
                  </div>
                )
              )}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      ))}
    </>
  );
}

export function ChecksPanel(props: ChecksPanelProps) {
  const {
    resolved,
    passageRows = [],
    ignoredPassageRows = [],
    awaitingRows = [],
    corpus,
    isError,
    isPending,
    minimumSeverity,
    onMinimumSeverity,
  } = props;
  const [showIgnored, setShowIgnored] = useState(false);
  const [layoutChoice, setLayout] = useState<Layout>();
  const layout = layoutChoice ?? (props.selectors?.length ? 'verse' : 'check');
  const active: Row[] = [
    ...resolved.active.map(row => ({ kind: 'repeated' as const, row })),
    ...[...passageRows, ...awaitingRows].map(row => ({ kind: 'passage' as const, row })),
  ];
  const inactive: Row[] = [
    ...resolved.inactive.map(row => ({ kind: 'repeated' as const, row })),
    ...ignoredPassageRows.map(row => ({ kind: 'passage' as const, row })),
  ];
  const showingIgnored = showIgnored && inactive.length > 0;

  return (
    <div className='flex h-full flex-col'>
      <div
        data-checks-panel
        className='h-full overflow-y-auto px-1 py-3'
        data-testid='checks-panel-scroll'
        tabIndex={-1}
      >
        {onMinimumSeverity && (
          <label className='mb-2 flex items-center justify-between gap-2 text-sm'>
            Group by
            <select
              className='rounded border px-1'
              value={layout}
              onChange={event => setLayout(event.target.value === 'verse' ? 'verse' : 'check')}
            >
              <option value='check'>Check type</option>
              <option value='verse'>Verse</option>
            </select>
          </label>
        )}
        {corpus && (
          <div className='mb-2 space-y-1'>
            <div className='flex items-center justify-between gap-2'>
              <p className='text-muted-foreground text-sm'>
                Last corpus refresh{' '}
                {corpus.completedAt ? (
                  <time dateTime={corpus.completedAt}>
                    {new Date(corpus.completedAt).toLocaleString()}
                  </time>
                ) : (
                  '—'
                )}
              </p>
              <Button
                disabled={corpus.refreshing}
                size='sm'
                type='button'
                variant='outline'
                onClick={corpus.refresh}
              >
                Refresh checks
              </Button>
            </div>
            {corpus.pending && !corpus.error && (
              <p className='text-sm' role='status'>
                Corpus refresh pending
              </p>
            )}
            {corpus.error && (
              <p className='text-sm text-red-500' role='alert'>
                Corpus checks failed to refresh
              </p>
            )}
          </div>
        )}
        {isPending && (
          <p className='mb-2 text-sm' role='status'>
            Checking…
          </p>
        )}
        {isError && (
          <p className='mb-2 text-sm text-red-500' role='alert'>
            Checks failed to refresh
          </p>
        )}
        {!isPending &&
          !isError &&
          active.length === 0 &&
          !showingIgnored &&
          (!corpus ||
            (corpus.completedAt && !corpus.pending && !corpus.error && !corpus.insufficient)) && (
            <p className='py-4 text-center text-sm font-bold'>No issues found</p>
          )}
        <FindingGroups key={layout} layout={layout} props={props} rows={active} />
        {corpus?.insufficient && (
          <div className='mb-2 rounded-lg border p-2 text-sm'>
            <h4 className='font-bold'>Character · Rare</h4>
            <p>Insufficient text</p>
          </div>
        )}
        {inactive.length > 0 && (
          <div className='mt-3 flex items-center gap-2 border-t pt-3'>
            <Switch
              checked={showIgnored}
              id='checks-show-ignored'
              onCheckedChange={setShowIgnored}
            />
            <Label className='text-sm font-normal' htmlFor='checks-show-ignored'>
              Show Ignored
            </Label>
          </div>
        )}
        {showingIgnored && (
          <div className='mt-3' data-testid='ignored-section'>
            <FindingGroups key={layout} layout={layout} props={props} rows={inactive} />
          </div>
        )}
      </div>
      {onMinimumSeverity && (
        <div className='shrink-0 border-t px-2 pt-2'>
          <div className='flex justify-between text-sm'>
            <span id='minimum-check-severity'>Minimum severity</span>
            <span>{minimumSeverity ?? 'All'}</span>
          </div>
          <Slider
            className='h-8'
            max={1}
            min={0}
            step={0.01}
            thumbProps={{
              'aria-labelledby': 'minimum-check-severity',
              'aria-valuetext': String(minimumSeverity ?? 'All'),
            }}
            value={[minimumSeverity ?? 0]}
            onValueChange={([value]) => onMinimumSeverity(value === 0 ? null : value)}
          />
        </div>
      )}
    </div>
  );
}

export default ChecksPanel;
