import { Fragment } from 'react';

import { Button } from '@/components/ui/button';

import { buildVerseWindow } from '../highlight/verse-window';
import { utf16Spans, type PassageFindingRow } from '../passage-findings';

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
}: {
  row: PassageFindingRow;
  onCorrect?: (row: PassageFindingRow, optionIndex: number) => void;
}) {
  const { finding, checkedText, spans } = row;
  const start = spans[0]?.start;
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
    <div data-active-finding className='py-2' data-testid='finding-row' tabIndex={-1}>
      <p className='text-sm whitespace-pre-wrap'>
        {excerpt && excerpt.truncatedStart && '… '}
        {excerpt && excerpt.before}
        {excerpt && end !== undefined ? (
          <>
            {emphasis.map((span, index) => (
              <Fragment key={span.start}>
                {checkedText.slice(emphasis[index - 1]?.end ?? start, span.start)}
                <span className='font-semibold text-red-600' data-testid='verse-highlight'>
                  {visible(checkedText.slice(span.start, span.end))}
                </span>
              </Fragment>
            ))}
            {checkedText.slice(emphasis.at(-1)?.end ?? start, end)}
          </>
        ) : (
          <span className='font-semibold text-red-600'>{visible(finding.orig)}</span>
        )}
        {excerpt && excerpt.after}
        {excerpt && excerpt.truncatedEnd && ' …'}
      </p>
      {!!finding.scripts?.length && (
        <p className='text-muted-foreground mt-1 text-xs'>{finding.scripts.join(' · ')}</p>
      )}
      {onCorrect && spans.length === 1 && finding.action_menu.length > 0 && (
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
    </div>
  );
}
