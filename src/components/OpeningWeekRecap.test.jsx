import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import OpeningWeekRecap from './OpeningWeekRecap';

const career = { scenarioId: 'opening-week', status: 'active' };
const first = { day: 1, profit: 15 };
const second = { day: 2, arrivals: 3, abandoned: 1, closed: 2, profit: -4 };

it('compares consecutive days without confusing legacy figures with zero', () => {
  const view = render(<OpeningWeekRecap careerRun={career} dailyHistory={[first]} />);
  expect(screen.getByRole('columnheader', { name: 'Day 1' })).toBeVisible();
  expect(screen.queryByText('Day 0')).toBeNull();
  view.rerender(<OpeningWeekRecap careerRun={career} dailyHistory={[first, second]} />);
  const cells = label => within(screen.getByRole('rowheader', { name: label }).closest('tr'))
    .getAllByRole('cell').map(cell => cell.textContent);
  expect(cells('Parties arrived')).toEqual(['Unavailable', '3']);
  expect(cells('Left before seating')).toEqual(['Unavailable', '3']);
  expect(cells('Gave up waiting')).toEqual(['Unavailable', '1']);
  expect(cells('Still waiting at closing')).toEqual(['Unavailable', '2']);
  expect(cells('Profit after payroll')).toEqual(['$15.00', '-$4.00']);
  expect(screen.getByText('What would you change for the next service?')).toBeVisible();
  view.rerender(<OpeningWeekRecap careerRun={career} dailyHistory={[first, { ...second, day: 3 }]} />);
  expect(screen.queryByText('Day 1')).toBeNull();
  view.rerender(<OpeningWeekRecap careerRun={career} dailyHistory={[second, { day: 3, arrivals: 0, abandoned: 0, closed: 0, profit: 0 }]} />);
  expect(cells('Left before seating')).toEqual(['3', '0']);
  expect(cells('Gave up waiting')).toEqual(['1', '0']);
  expect(cells('Still waiting at closing')).toEqual(['2', '0']);
});

it.each([[null, [first]], [{ ...career, scenarioId: 'lunch-shift' }, [first]],
  [{ ...career, status: 'won' }, [first]], [career, []]])('stays out of unrelated play', (run, history) => {
  const { container } = render(<OpeningWeekRecap careerRun={run} dailyHistory={history} />);
  expect(container).toBeEmptyDOMElement();
});
