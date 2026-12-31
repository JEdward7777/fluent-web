import { useState } from 'react';

import { describe, expect, it } from 'vitest';

import { renderWithProviders, screen, waitFor, within } from '@/test/render';

import { applyIgnoreChange, indexCheckIgnores } from '../check-ignores';

import { ChecksPanel } from './ChecksPanel';

import type { IgnoreChange, IgnoreSnapshot } from '../check-ignores';
import type { PassageFindingRow } from '../passage-findings';

const selector = 'GreekRoom:Wildebeest:punctuation:space';
const check = `${selector}:before-comma`;

function finding(orig: string, start: number): PassageFindingRow {
  const end = start + orig.length;
  return {
    key: String(start),
    finding: {
      selector,
      check,
      orig,
      snt_id: 'JHN 2:1',
      span: [[start, end]],
      severity: 0.6,
      action_menu: [],
      metadata: {},
    },
    checkedText: 'Hi , there ,,',
    spans: [{ start, end }],
  };
}

const rows = [finding(' ,', 2), finding(' ,', 10), finding(',', 12)];

function Panel() {
  const [rules, setRules] = useState<IgnoreSnapshot['rules']>([]);
  const resolve = indexCheckIgnores(rules);
  return (
    <ChecksPanel
      globalIgnoresAvailable
      checkProjectName='Translation Project'
      ignoredPassageRows={rows.filter(row => resolve(row.finding).reason)}
      isError={false}
      passageRows={rows.filter(row => !resolve(row.finding).reason)}
      resolved={{ active: [], inactive: [] }}
      resolvePassageIgnore={resolve}
      selectors={[selector]}
      verseTextBySntId={new Map()}
      onIgnoreEverywhere={() => {}}
      onIgnoreHere={() => {}}
      onMinimumSeverity={() => {}}
      onPassageIgnore={({ finding: { check, orig, snt_id: sntId } }, action) => {
        const target = { check, orig };
        const change: IgnoreChange =
          action === 'undo_verse'
            ? { ...target, action, snt_id: sntId, legitimate: false }
            : action === 'ignore_verse'
              ? { ...target, action, snt_id: sntId }
              : { ...target, action };
        setRules(previous => applyIgnoreChange(previous, change));
      }}
      onStopIgnoringEverywhere={() => {}}
      onUndo={() => {}}
    />
  );
}

describe.each(['verse', 'check'] as const)('%s layout', layout => {
  it('confirms the exact text, check and project, preserves the distinct text and shows undo and stop', async () => {
    const { user } = renderWithProviders(<Panel />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Group by' }), layout);
    await user.click(screen.getAllByRole('button', { name: 'Ignore Everywhere' })[0]);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('“␣,”');
    expect(dialog).toHaveTextContent(check);
    expect(dialog).toHaveTextContent('Translation Project');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getAllByTestId('finding-row')).toHaveLength(3);

    await user.click(screen.getAllByRole('button', { name: 'Ignore Everywhere' })[0]);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Ignore Everywhere' })
    );
    expect(screen.getAllByTestId('finding-row')).toHaveLength(1);
    await user.click(screen.getByRole('switch', { name: 'Show Ignored' }));
    const ignored = within(screen.getByTestId('ignored-section'));
    expect(ignored.getAllByText('Ignored in this project')).toHaveLength(2);
    await user.click(ignored.getAllByRole('button', { name: 'Undo Ignore' })[0]);
    await waitFor(() => expect(screen.queryByTestId('ignored-section')).not.toBeInTheDocument());
    expect(screen.getAllByTestId('finding-row')).toHaveLength(3);

    await user.click(screen.getAllByRole('button', { name: 'Stop ignoring in project' })[0]);
    expect(
      screen.queryByRole('button', { name: 'Stop ignoring in project' })
    ).not.toBeInTheDocument();
    expect(screen.getAllByTestId('finding-row')).toHaveLength(3);

    await user.click(screen.getAllByRole('button', { name: 'Ignore Everywhere' })[0]);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Ignore Everywhere' })
    );
    await user.click(
      within(screen.getByTestId('ignored-section')).getAllByRole('button', {
        name: 'Stop ignoring in project',
      })[0]
    );
    expect(screen.getAllByTestId('finding-row')).toHaveLength(3);
  });
});
