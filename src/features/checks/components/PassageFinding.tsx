import { Fragment, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { buildVerseWindow } from '../highlight/verse-window';
import { utf16Spans, type PassageFindingRow } from '../passage-findings';

import { IgnoreEverywhereDialog } from './IgnoreEverywhereDialog';

import type { CheckIgnoreResolution, IgnoreAction } from '../check-ignores';

const ignoredScope = {
  verse: 'Ignored in this verse',
  project: 'Ignored in this project',
  default: 'Ignored by default',
};

const visible = (text: string) => text.replaceAll(' ', '␣');
const unicode = (character: string) =>
  `U+${character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0') ?? ''}`;

function correctionLabel(original: string, substitute: string) {
  const before = Array.from(original);
  const after = Array.from(substitute);
  const sameLength = before.length === after.length;
  const differences = before.flatMap((character, index) =>
    character === after[index] ? [] : [index]
  );
  const index = differences[0];
  const codes =
    sameLength && differences.length === 1
      ? ` (${unicode(before[index])} → ${unicode(after[index])})`
      : '';
  return `“${visible(original)}” → “${visible(substitute)}”${codes}`;
}

export function PassageFinding({
  row,
  onCorrect,
  ignore,
  projectName,
  onIgnore,
}: {
  row: PassageFindingRow;
  onCorrect?: (row: PassageFindingRow, optionIndex: number) => void;
  ignore?: CheckIgnoreResolution;
  projectName?: string;
  onIgnore?: (row: PassageFindingRow, action: IgnoreAction) => void;
}) {
  const { finding, checkedText, spans, awaitingRefresh } = row;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement | null>(null);
  const reason = ignore?.reason;
  const muted = Boolean(reason ?? awaitingRefresh);
  const highlightClass = cn('font-semibold', !muted && 'text-red-600');
  const canIgnore =
    !awaitingRefresh && !!onIgnore && !!finding.check && !!finding.orig && spans.length > 0;
  const start = spans.at(0)?.start;
  const end = spans.at(-1)?.end;
  const excerpt =
    start !== undefined && end !== undefined
      ? buildVerseWindow(checkedText, start, end - start)
      : null;
  const minority = utf16Spans(checkedText, finding.minority_script_span ?? []);
  const emphasis =
    minority.length > 0 &&
    minority.every(segment =>
      spans.some(span => span.start <= segment.start && segment.end <= span.end)
    )
      ? minority
      : spans;

  return (
    <div
      className={cn('py-2', muted && 'text-muted-foreground')}
      data-active-finding={muted ? undefined : true}
      data-testid='finding-row'
      tabIndex={-1}
    >
      <p className='text-sm whitespace-pre-wrap'>
        {excerpt && excerpt.truncatedStart && '… '}
        {excerpt?.before}
        {excerpt && end !== undefined ? (
          <>
            {emphasis.map((span, index) => (
              <Fragment key={span.start}>
                {checkedText.slice(emphasis[index - 1]?.end ?? start, span.start)}
                <span className={highlightClass} data-testid='verse-highlight'>
                  {visible(checkedText.slice(span.start, span.end))}
                </span>
              </Fragment>
            ))}
            {checkedText.slice(emphasis.at(-1)?.end ?? start, end)}
          </>
        ) : (
          <span className={highlightClass}>{visible(finding.orig)}</span>
        )}
        {excerpt?.after}
        {excerpt && excerpt.truncatedEnd && ' …'}
      </p>
      {awaitingRefresh && <p className='mt-1 text-xs'>Awaiting refresh</p>}
      {!awaitingRefresh && !!finding.scripts?.length && (
        <p className='text-muted-foreground mt-1 text-xs'>{finding.scripts.join(' · ')}</p>
      )}
      {!awaitingRefresh &&
        !reason &&
        onCorrect &&
        spans.length === 1 &&
        finding.action_menu.length > 0 && (
          <div className='mt-2 flex flex-wrap gap-2'>
            {finding.action_menu.map(({ substitute, confidence }, index) => (
              <Button
                key={index}
                className='h-auto whitespace-normal'
                size='sm'
                title={`Confidence: ${confidence}`}
                type='button'
                variant='outline'
                onClick={() => onCorrect(row, index)}
              >
                {correctionLabel(finding.orig, substitute)}
              </Button>
            ))}
          </div>
        )}
      {!awaitingRefresh && reason && <p className='mt-1 text-xs'>{ignoredScope[reason]}</p>}
      {canIgnore && (
        <div className='mt-2 flex flex-wrap gap-2'>
          {reason ? (
            <Button
              size='sm'
              title='Restore exact matches in this verse'
              type='button'
              variant='outline'
              onClick={() => onIgnore(row, 'undo_verse')}
            >
              Undo Ignore
            </Button>
          ) : (
            <>
              <Button
                size='sm'
                title='Ignore exact matches in this verse'
                type='button'
                onClick={() => onIgnore(row, 'ignore_verse')}
              >
                Ignore Here
              </Button>
              {!!projectName && (
                <Button
                  ref={trigger}
                  size='sm'
                  type='button'
                  onClick={event => {
                    panel.current = event.currentTarget.closest('[data-checks-panel]');
                    setConfirmOpen(true);
                  }}
                >
                  Ignore Everywhere
                </Button>
              )}
            </>
          )}
          {ignore?.hasProjectRule && (
            <Button
              size='sm'
              type='button'
              variant='outline'
              onClick={() => onIgnore(row, 'stop_ignoring_project')}
            >
              Stop ignoring in project
            </Button>
          )}
        </div>
      )}
      {canIgnore && !reason && projectName && (
        <IgnoreEverywhereDialog
          description={
            <>
              Ignore exact matches of{' '}
              <strong className='whitespace-pre-wrap'>
                “
                {visible(finding.orig).replace(
                  /[\p{White_Space}\p{Cc}\p{Cf}]/gu,
                  character => `‹${unicode(character)}›`
                )}
                ”
              </strong>{' '}
              for <strong>{finding.check}</strong> throughout <strong>{projectName}</strong>. This
              rule applies only to you.
            </>
          }
          open={confirmOpen}
          onCloseAutoFocus={event => {
            event.preventDefault();
            (trigger.current ?? panel.current)?.focus();
          }}
          onConfirm={() => onIgnore(row, 'ignore_project')}
          onOpenChange={setConfirmOpen}
        />
      )}
    </div>
  );
}
