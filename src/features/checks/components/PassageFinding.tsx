import { Button } from '@/components/ui/button';

import { buildVerseWindow } from '../highlight/verse-window';
import { utf16Span, type PassageFindingRow } from '../passage-findings';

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
  const { finding, checkedText, span } = row;
  const excerpt = span && buildVerseWindow(checkedText, span.start, span.end - span.start);
  const minority =
    finding.minority_script_span && utf16Span(checkedText, finding.minority_script_span);
  const emphasis =
    span && minority && minority.start >= span.start && minority.end <= span.end
      ? { start: minority.start - span.start, end: minority.end - span.start }
      : { start: 0, end: excerpt ? excerpt.match.length : finding.orig.length };
  const match = excerpt ? excerpt.match : finding.orig;

  return (
    <div data-active-finding className='py-2' data-testid='finding-row' tabIndex={-1}>
      <p className='text-sm whitespace-pre-wrap'>
        {excerpt && excerpt.truncatedStart && '… '}
        {excerpt && excerpt.before}
        {match.slice(0, emphasis.start)}
        <span className='font-semibold text-red-600' data-testid='verse-highlight'>
          {visible(match.slice(emphasis.start, emphasis.end))}
        </span>
        {match.slice(emphasis.end)}
        {excerpt && excerpt.after}
        {excerpt && excerpt.truncatedEnd && ' …'}
      </p>
      {!!finding.scripts?.length && (
        <p className='text-muted-foreground mt-1 text-xs'>{finding.scripts.join(' · ')}</p>
      )}
      {onCorrect && span && finding.action_menu.length > 0 && (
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
