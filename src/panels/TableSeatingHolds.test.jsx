import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import TableSeatingHolds from './TableSeatingHolds';

const { mockUseGameState, mockUseDispatch } = vi.hoisted(() => ({
  mockUseGameState: vi.fn(),
  mockUseDispatch: vi.fn(),
}));

vi.mock('../state/GameContext', () => ({
  useGameState: () => mockUseGameState(),
  useDispatch: () => mockUseDispatch,
}));

beforeEach(() => {
  mockUseGameState.mockReturnValue({ tables: [] });
  mockUseDispatch.mockClear();
});

const queuedParty = (id, size) => ({
  partyId: id,
  members: Array.from({ length: size }, (_value, index) => ({ id: `${id}-${index}` })),
});

it('shows current table status and permits changing an empty table or releasing a stale occupied hold', () => {
  mockUseGameState.mockReturnValue({
    tables: [
      { id: 1, status: 'empty' },
      { id: 2, status: 'occupied' },
      { id: 3, status: 'occupied', admissionHeld: true },
    ],
  });
  render(<TableSeatingHolds />);

  const section = screen.getByRole('region', { name: 'Table seating holds' });
  expect(within(section).getByText('Status: empty')).toBeInTheDocument();
  expect(within(section).getAllByText('Status: occupied')).toHaveLength(2);
  expect(within(section).getByRole('combobox', { name: 'Seating admission for table 1' }))
    .toHaveValue('open');
  expect(within(section).getByRole('combobox', { name: 'Seating admission for table 1' }))
    .toBeEnabled();
  expect(within(section).getByRole('combobox', { name: 'Seating admission for table 2' }))
    .toBeDisabled();
  expect(within(section).getByRole('combobox', { name: 'Seating admission for table 3' }))
    .toHaveValue('held');
});

it('selects bookings-only admission for empty tables and never offers it on a busy table', () => {
  mockUseGameState.mockReturnValue({
    tables: [
      { id: 'empty', status: 'empty' },
      { id: 'busy', status: 'reserved', admissionMode: 'bookings-only' },
    ],
  });
  render(<TableSeatingHolds />);

  const empty = screen.getByRole('combobox', { name: 'Seating admission for table empty' });
  expect(within(empty).getByRole('option', { name: 'Bookings only' })).toBeEnabled();
  fireEvent.change(empty, { target: { value: 'bookings-only' } });
  expect(mockUseDispatch).toHaveBeenCalledWith({
    type: 'SET_TABLE_ADMISSION_MODE', id: 'empty', mode: 'bookings-only',
  });

  const busy = screen.getByRole('combobox', { name: 'Seating admission for table busy' });
  expect(busy).toBeDisabled();
  expect(within(busy).getByRole('option', { name: 'Bookings only' })).toBeDisabled();
});

it('skips missing, invalid, and string-equivalent ambiguous IDs', () => {
  mockUseGameState.mockReturnValue({
    tables: [
      { status: 'empty' },
      { id: '', status: 'empty' },
      { id: -1, status: 'empty' },
      { id: 1.5, status: 'empty' },
      { id: 'duplicated', status: 'empty' },
      { id: 'duplicated', status: 'empty' },
      { id: 7, status: 'empty' },
      { id: '7', status: 'empty' },
      { id: 'usable', status: 'empty' },
    ],
  });
  render(<TableSeatingHolds />);

  const section = screen.getByRole('region', { name: 'Table seating holds' });
  expect(within(section).getAllByRole('combobox', { name: /Seating admission for table/ }))
    .toHaveLength(1);
  expect(within(section).getByRole('combobox', { name: 'Seating admission for table usable' }))
    .toBeInTheDocument();
});

it('keeps the old visible order for unique IDs, zero, and mixed-type aliases', () => {
  mockUseGameState.mockReturnValue({
    tables: [
      { id: 'first', status: 'empty' },
      { id: 0, status: 'empty' },
      { id: 1.5, status: 'empty' },
      { id: '1.5', status: 'empty' },
      { id: '7', status: 'empty' },
      { id: 7, status: 'empty' },
      { id: 'middle', status: 'empty' },
      { id: 'last', status: 'empty' },
    ],
  });
  render(<TableSeatingHolds />);

  const rows = within(screen.getByRole('list', { name: 'Tables and seating holds' }))
    .getAllByRole('listitem');
  expect(rows.map(row => row.firstElementChild.textContent))
    .toEqual(['Table first', 'Table 0', 'Table middle', 'Table last']);
});

it('visits table IDs a bounded number of times as the table count grows', () => {
  const tableCount = 160;
  let idVisits = 0;
  const tables = Array.from({ length: tableCount }, (_value, index) => ({
    get id() {
      idVisits += 1;
      return `table-${index}`;
    },
    status: 'empty',
  }));
  mockUseGameState.mockReturnValue({ tables });

  render(<TableSeatingHolds />);

  expect(within(screen.getByRole('list', { name: 'Tables and seating holds' }))
    .getAllByRole('listitem')).toHaveLength(tableCount);
  expect(idVisits).toBeLessThanOrEqual(tableCount * 10);

  fireEvent.click(screen.getByRole('checkbox', { name: 'Show restricted tables only (0)' }));
  expect(screen.getByText(/No restricted tables match this filter/)).toBeInTheDocument();
  expect(idVisits).toBeLessThanOrEqual(tableCount * 10);
});

it.each([0, Number.MAX_SAFE_INTEGER, ' '])(
  'accepts reducer-valid table ID %s without changing its payload type', id => {
    mockUseGameState.mockReturnValue({ tables: [{ id, status: 'empty' }] });
    render(<TableSeatingHolds />);

    const selector = screen.getByRole('combobox', {
      name: id === ' ' ? 'Seating admission for table' : `Seating admission for table ${id}`,
    });
    fireEvent.change(selector, { target: { value: 'held' } });

    expect(mockUseDispatch).toHaveBeenCalledWith({
      type: 'SET_TABLE_ADMISSION_MODE', id, mode: 'held',
    });
  },
);

it('uses the latest rendered table state and preserves focus on a stable row through a toggle', () => {
  mockUseGameState.mockReturnValue({ tables: [{ id: 42, status: 'empty' }] });
  const { rerender } = render(<TableSeatingHolds />);
  const admission = screen.getByRole('combobox', { name: 'Seating admission for table 42' });
  admission.focus();
  expect(admission).toHaveFocus();

  mockUseGameState.mockReturnValue({
    tables: [{ id: 42, status: 'occupied', admissionHeld: true }],
  });
  rerender(<TableSeatingHolds />);

  const selector = screen.getByRole('combobox', { name: 'Seating admission for table 42' });
  expect(selector).toBe(admission);
  expect(selector).toHaveFocus();
  fireEvent.change(selector, { target: { value: 'open' } });
  expect(mockUseDispatch).toHaveBeenCalledWith({
    type: 'SET_TABLE_ADMISSION_MODE', id: 42, mode: 'open',
  });
});

it('guards a table that became occupied before the user activates its hold button', () => {
  mockUseGameState.mockReturnValue({ tables: [{ id: 't1', status: 'empty' }] });
  const { rerender } = render(<TableSeatingHolds />);

  mockUseGameState.mockReturnValue({ tables: [{ id: 't1', status: 'occupied' }] });
  rerender(<TableSeatingHolds />);
  const selector = screen.getByRole('combobox', { name: 'Seating admission for table t1' });
  expect(selector).toBeDisabled();
  selector.disabled = false;
  fireEvent.change(selector, { target: { value: 'held' } });
  expect(mockUseDispatch).not.toHaveBeenCalled();
});

it('disables changes during a pending career decision and guards the handler', () => {
  mockUseGameState.mockReturnValue({
    careerRun: { needsDecision: true },
    tables: [{ id: 't1', status: 'empty' }],
  });
  render(<TableSeatingHolds />);

  const selector = screen.getByRole('combobox', { name: 'Seating admission for table t1' });
  expect(selector).toBeDisabled();
  selector.disabled = false;
  fireEvent.change(selector, { target: { value: 'held' } });
  expect(mockUseDispatch).not.toHaveBeenCalled();
});

it('provides an accessible selector and explains the admission choices', () => {
  mockUseGameState.mockReturnValue({ tables: [{ id: 't1', status: 'empty' }] });
  render(<TableSeatingHolds />);

  const selector = screen.getByRole('combobox', { name: 'Seating admission for table t1' });
  expect(selector.tagName).toBe('SELECT');
  expect(selector.tabIndex).toBe(0);
  expect(within(selector).getAllByRole('option').map(option => option.value))
    .toEqual(['open', 'bookings-only', 'held']);
  expect(screen.getByText(/Open tables admit any compatible party.*Bookings only admits booked contract guests.*Existing reservations and parties already seated are unaffected\./))
    .toBeInTheDocument();
});

it('shows a concise empty state when there are no tables', () => {
  render(<TableSeatingHolds />);

  const section = screen.getByRole('region', { name: 'Table seating holds' });
  expect(within(section).getByText('No tables available to control.')).toBeInTheDocument();
  expect(within(section).queryByRole('combobox', { name: /Seating admission for table/ }))
    .not.toBeInTheDocument();
});

it('dispatches the seating policy and reflects the latest persisted selection', () => {
  mockUseGameState.mockReturnValue({ restaurant: {}, tables: [] });
  const { rerender } = render(<TableSeatingHolds />);
  const selector = screen.getByRole('combobox', { name: 'Seating policy' });

  expect(selector).toHaveValue('automatic');
  expect(screen.getByText(/Automatic uses the existing table order/)).toBeInTheDocument();
  expect(screen.getByText(/walk-in and contract guests/)).toBeInTheDocument();
  fireEvent.change(selector, { target: { value: 'best-fit' } });
  expect(mockUseDispatch).toHaveBeenCalledWith({
    type: 'SET_SEATING_POLICY', policy: 'best-fit',
  });

  mockUseGameState.mockReturnValue({
    restaurant: { seatingPolicy: 'best-fit' }, tables: [],
  });
  rerender(<TableSeatingHolds />);

  expect(screen.getByRole('combobox', { name: 'Seating policy' })).toHaveValue('best-fit');
});

it('disables and guards seating policy changes during a pending career decision', () => {
  mockUseGameState.mockReturnValue({
    careerRun: { needsDecision: true }, restaurant: {}, tables: [],
  });
  render(<TableSeatingHolds />);

  const selector = screen.getByRole('combobox', { name: 'Seating policy' });
  expect(selector).toBeDisabled();
  selector.disabled = false;
  fireEvent.change(selector, { target: { value: 'best-fit' } });

  expect(mockUseDispatch).not.toHaveBeenCalled();
});

it('offers accessible minimum choices up to physical capacity and dispatches the selected value', () => {
  mockUseGameState.mockReturnValue({
    tables: [{ id: 't1', seats: 4, status: 'empty', x: 100, y: 100 }],
    chairs: [
      { id: 'ch1', tableId: 't1', x: 100, y: 80 },
      { id: 'ch2', tableId: 't1', x: 100, y: 120 },
      { id: 'ch3', tableId: 'other', x: 100, y: 160 },
    ],
  });
  render(<TableSeatingHolds />);

  const selector = screen.getByRole('combobox', { name: 'Minimum party size for table t1' });
  expect(selector).toHaveValue('1');
  expect(within(selector).getAllByRole('option').map(option => option.value))
    .toEqual(['1', '2']);
  fireEvent.change(selector, { target: { value: '2' } });

  expect(mockUseDispatch).toHaveBeenCalledWith({
    type: 'SET_TABLE_MIN_PARTY_SIZE', id: 't1', minPartySize: 2,
  });
});

it('shows a stale minimum and chair-shortfall warning while allowing reset to Any', () => {
  mockUseGameState.mockReturnValue({
    tables: [{ id: 't1', seats: 4, status: 'empty', minPartySize: 3, x: 100, y: 100 }],
    chairs: [{ id: 'ch1', tableId: 't1', x: 100, y: 80 }, { id: 'ch2', tableId: 't1', x: 100, y: 120 }],
  });
  render(<TableSeatingHolds />);

  const selector = screen.getByRole('combobox', { name: 'Minimum party size for table t1' });
  expect(selector).toHaveValue('3');
  expect(within(selector).getAllByRole('option').map(option => option.value))
    .toEqual(['1', '2', '3']);
  expect(within(selector).getByRole('option', { name: /3\+.*current/i })).toBeInTheDocument();
  expect(screen.getByText(/minimum party size 3\+ exceeds current physical capacity of 2/i))
    .toBeInTheDocument();
  fireEvent.change(selector, { target: { value: '1' } });

  expect(mockUseDispatch).toHaveBeenCalledWith({
    type: 'SET_TABLE_MIN_PARTY_SIZE', id: 't1', minPartySize: 1,
  });
});

it('counts only queued parties that fit the table and fall below its minimum', () => {
  mockUseGameState.mockReturnValue({
    tables: [{ id: 't1', seats: 4, status: 'empty', minPartySize: 3, x: 100, y: 100 }],
    chairs: Array.from({ length: 4 }, (_value, index) => ({
      id: `ch${index}`, tableId: 't1', x: 100, y: 80 + index * 20,
    })),
    queue: [queuedParty('pair-a', 2), queuedParty('pair-b', 2), queuedParty('large', 5)],
  });
  render(<TableSeatingHolds />);

  expect(screen.getByText('2 queued parties fit this table but fall below its minimum.'))
    .toBeInTheDocument();
});

it('hides the excluded-party notice when no queued party fits below the minimum', () => {
  mockUseGameState.mockReturnValue({
    tables: [{ id: 't1', seats: 4, status: 'empty', minPartySize: 3, x: 100, y: 100 }],
    chairs: Array.from({ length: 4 }, (_value, index) => ({
      id: `ch${index}`, tableId: 't1', x: 100, y: 80 + index * 20,
    })),
    queue: [queuedParty('eligible', 3), queuedParty('large', 5)],
  });
  render(<TableSeatingHolds />);

  expect(screen.queryByText(/queued parties fit this table but fall below its minimum/))
    .not.toBeInTheDocument();
});

it('does not show a minimum selector for high-top counter children', () => {
  mockUseGameState.mockReturnValue({
    tables: [{
      id: 'counter-seat', seats: 1, status: 'empty', x: 100, y: 100,
      highTopCounterId: 'counter',
    }],
    chairs: [{ id: 'counter-chair', tableId: 'counter-seat', x: 100, y: 80 }],
  });
  render(<TableSeatingHolds />);

  expect(screen.queryByRole('combobox', { name: 'Minimum party size for table counter-seat' }))
    .not.toBeInTheDocument();
});

it('disables and guards minimum changes during a pending career decision', () => {
  mockUseGameState.mockReturnValue({
    careerRun: { needsDecision: true },
    tables: [{ id: 't1', seats: 4, status: 'empty', x: 100, y: 100 }],
    chairs: [{ id: 'ch1', tableId: 't1', x: 100, y: 80 }, { id: 'ch2', tableId: 't1', x: 100, y: 120 }],
  });
  render(<TableSeatingHolds />);

  const selector = screen.getByRole('combobox', { name: 'Minimum party size for table t1' });
  expect(selector).toBeDisabled();
  selector.disabled = false;
  fireEvent.change(selector, { target: { value: '2' } });

  expect(mockUseDispatch).not.toHaveBeenCalled();
});

it('filters by admission and applicable minimum, counts unique tables, and preserves stale-hold controls', () => {
  mockUseGameState.mockReturnValue({
    tables: [
      { id: 'stale-hold', status: 'occupied', admissionHeld: true },
      { id: 'minimum', status: 'empty', minPartySize: 3 },
      { id: 'bookings', status: 'empty', admissionMode: 'bookings-only' },
      { id: 'busy-open', status: 'occupied' },
      { id: 'high-top', status: 'empty', highTopCounterId: 'counter', minPartySize: 4 },
      { id: 'any', status: 'empty', minPartySize: 1 },
      { id: 'invalid-minimum', status: 'empty', minPartySize: 1.5 },
      { id: 'duplicate', status: 'empty', admissionHeld: true },
      { id: 'duplicate', status: 'empty', admissionHeld: true },
    ],
  });
  render(<TableSeatingHolds />);

  const filter = screen.getByRole('checkbox', {
    name: 'Show restricted tables only (3)',
  });
  expect(filter).not.toBeChecked();
  expect(within(screen.getByRole('list', { name: 'Tables and seating holds' }))
    .getAllByRole('listitem')).toHaveLength(7);

  fireEvent.click(filter);

  expect(filter).toBeChecked();
  expect(mockUseDispatch).not.toHaveBeenCalled();
  const rows = within(screen.getByRole('list', { name: 'Tables and seating holds' }))
    .getAllByRole('listitem');
  expect(rows.map(row => row.firstElementChild.textContent))
    .toEqual(['Table stale-hold', 'Table minimum', 'Table bookings']);
  const staleHold = screen.getByRole('combobox', {
    name: 'Seating admission for table stale-hold',
  });
  expect(staleHold).toBeEnabled();
  fireEvent.change(staleHold, { target: { value: 'open' } });
  expect(mockUseDispatch).toHaveBeenCalledWith({
    type: 'SET_TABLE_ADMISSION_MODE', id: 'stale-hold', mode: 'open',
  });
});

it('shows a distinct no-valid-table state when all table IDs are unusable or ambiguous', () => {
  mockUseGameState.mockReturnValue({
    tables: [
      { status: 'empty' },
      { id: '', status: 'empty' },
      { id: -1, status: 'empty' },
      { id: 'ambiguous', status: 'empty' },
      { id: 'ambiguous', status: 'empty' },
    ],
  });
  render(<TableSeatingHolds />);

  expect(screen.getByRole('checkbox', { name: 'Show restricted tables only (0)' }))
    .toBeInTheDocument();
  expect(screen.getByText('No valid tables available to control.')).toBeInTheDocument();
});

it('shows a no-match state with the filter available to restore all tables', () => {
  mockUseGameState.mockReturnValue({ tables: [{ id: 'open', status: 'empty' }] });
  render(<TableSeatingHolds />);

  const filter = screen.getByRole('checkbox', {
    name: 'Show restricted tables only (0)',
  });
  fireEvent.click(filter);

  expect(filter).toBeChecked();
  expect(screen.getByText(/No restricted tables match this filter/)).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Tables and seating holds' })).not.toBeInTheDocument();

  fireEvent.click(filter);

  expect(filter).not.toBeChecked();
  expect(screen.getByRole('list', { name: 'Tables and seating holds' }))
    .toBeInTheDocument();
});

it('keeps pending admission locks in force while the view-only filter is toggled', () => {
  mockUseGameState.mockReturnValue({
    careerRun: { needsDecision: true },
    tables: [{ id: 'held', status: 'empty', admissionMode: 'held' }],
  });
  render(<TableSeatingHolds />);

  const filter = screen.getByRole('checkbox', {
    name: 'Show restricted tables only (1)',
  });
  fireEvent.click(filter);
  const admission = screen.getByRole('combobox', { name: 'Seating admission for table held' });
  expect(admission).toBeDisabled();
  admission.disabled = false;
  fireEvent.change(admission, { target: { value: 'open' } });

  expect(mockUseDispatch).not.toHaveBeenCalled();
});
