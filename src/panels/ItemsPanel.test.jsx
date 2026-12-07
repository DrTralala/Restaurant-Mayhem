import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ItemsPanel from './ItemsPanel';
import { useDispatch, useGameState } from '../state/GameContext';

vi.mock('../state/GameContext', () => ({
  useGameState: vi.fn(),
  useDispatch: vi.fn(),
}));

describe('ItemsPanel', () => {
  it('offers the complete high top counter for $300', () => {
    const startPlacement = vi.fn();
    useGameState.mockReturnValue({ restaurant: { funds: 300 } });
    useDispatch.mockReturnValue(vi.fn());
    render(<ItemsPanel onStartPlacement={startPlacement} />);
    expect(screen.getByText(/4×1 countertop with four built-in chairs.*4×2/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Buy High top counter ($300)' }));
    expect(startPlacement).toHaveBeenCalledWith('highTopCounter');
  });

  it('offers physical tables and chairs as items', () => {
    useGameState.mockReturnValue({ restaurant: { funds: 500 } });
    useDispatch.mockReturnValue(vi.fn());

    render(<ItemsPanel onStartPlacement={vi.fn()} />);

    expect(screen.getByText('Dining table')).toBeInTheDocument();
    expect(screen.getByText('Dining chair')).toBeInTheDocument();
    expect(screen.getByText('Additional door')).toBeInTheDocument();
    expect(screen.getByText('Cashier')).toBeInTheDocument();
    expect(screen.getByText('A four-seat dining table. Add chairs separately before seating guests.'))
      .toBeInTheDocument();
    expect(screen.getByText('Adds one movable chair next to a table with an available seat.'))
      .toBeInTheDocument();
    expect(screen.getByText('Adds a new entrance door. Change its role from the canvas when needed.'))
      .toBeInTheDocument();
    expect(screen.getByText('A cashier station assigned to an available waiter when placed.'))
      .toBeInTheDocument();
  });

  it('offers one service-counter card with its installed count and canonical handoff capacity at exact funds', () => {
    const startPlacement = vi.fn();
    const dispatch = vi.fn();
    useGameState.mockReturnValue({
      restaurant: { funds: 300 },
      serviceTables: [{ id: 'st1' }, { id: 'st2' }],
    });
    useDispatch.mockReturnValue(dispatch);

    render(<ItemsPanel onStartPlacement={startPlacement} />);

    const serviceCounters = screen.getAllByText('Service counter');
    expect(serviceCounters).toHaveLength(1);
    const button = screen.getByRole('button', { name: 'Buy Service counter ($300)' });
    const card = button.parentElement;
    expect(card).toHaveTextContent('2 installed.');
    expect(card).toHaveTextContent('8 handoff slots');
    expect(button).toBeEnabled();

    fireEvent.click(button);

    expect(startPlacement.mock.calls).toEqual([['serviceTable']]);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('offers the automatic dishwasher at $2000 with its level and capacity description', () => {
    useGameState.mockReturnValue({ restaurant: { funds: 1000 } });
    useDispatch.mockReturnValue(vi.fn());

    render(<ItemsPanel onStartPlacement={vi.fn()} />);

    expect(screen.getByText('Automatic dishwasher')).toBeInTheDocument();
    expect(screen.getByText('$2000')).toBeInTheDocument();
    expect(screen.getByText(/10 levels.*600 seconds.*12 items/i))
      .toBeInTheDocument();
  });

  it('offers the couch, break bench, arcade, and bed with their staff wellbeing policies', () => {
    useGameState.mockReturnValue({ restaurant: { funds: 3000 } });
    useDispatch.mockReturnValue(vi.fn());

    render(<ItemsPanel onStartPlacement={vi.fn()} />);

    expect(screen.getByText('Couch')).toBeInTheDocument();
    expect(screen.getByText(/Two staff seats.*15 minutes.*\+6 morale per hour/i)).toBeInTheDocument();
    expect(screen.getByText('Break bench')).toBeInTheDocument();
    expect(screen.getByText(/3 staff seats.*15 minutes.*\+4 morale per hour/i)).toBeInTheDocument();
    expect(screen.getByText('Arcade')).toBeInTheDocument();
    expect(screen.getByText(/One staff seat.*10 minutes.*\+8 morale per hour/i)).toBeInTheDocument();
    expect(screen.getByText('Bed')).toBeInTheDocument();
    expect(screen.getByText(/minimum 7 in-game hours.*restores full morale.*reduces morale drain during recovery/i))
      .toBeInTheDocument();
  });

  it('starts placement for every shop item without charging immediately', () => {
    const startPlacement = vi.fn();
    useGameState.mockReturnValue({ restaurant: { funds: 3000 } });
    useDispatch.mockReturnValue(vi.fn());
    render(<ItemsPanel onStartPlacement={startPlacement} />);

    for (const [name, type] of [
      ['Dining table', 'table'],
      ['Dining chair', 'chair'],
      ['Additional door', 'door'],
      ['Service counter', 'serviceTable'],
      ['Cashier', 'cashierTable'],
      ['Automatic dishwasher', 'automaticDishwasher'],
      ['Couch', 'couch'],
      ['Break bench', 'breakBench'],
      ['Arcade', 'arcade'],
      ['Bed', 'bed'],
    ]) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`Buy ${name}`) }));
    }

    expect(startPlacement.mock.calls).toEqual([
      ['table'],
      ['chair'],
      ['door'],
      ['serviceTable'],
      ['cashierTable'],
      ['automaticDishwasher'],
      ['couch'],
      ['breakBench'],
      ['arcade'],
      ['bed'],
    ]);
  });

  it('starts placement for each staff amenity without charging immediately', () => {
    const startPlacement = vi.fn();
    useGameState.mockReturnValue({ restaurant: { funds: 3000 } });
    useDispatch.mockReturnValue(vi.fn());
    render(<ItemsPanel onStartPlacement={startPlacement} />);

    fireEvent.click(screen.getByRole('button', { name: 'Buy Couch ($400)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buy Break bench ($500)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buy Arcade ($800)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buy Bed ($500)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buy Automatic dishwasher ($2000)' }));

    expect(startPlacement.mock.calls).toEqual([
      ['couch'],
      ['breakBench'],
      ['arcade'],
      ['bed'],
      ['automaticDishwasher'],
    ]);
  });

  it('starts chair placement without charging immediately', () => {
    const startPlacement = vi.fn();
    useGameState.mockReturnValue({ restaurant: { funds: 500 } });
    useDispatch.mockReturnValue(vi.fn());
    render(<ItemsPanel onStartPlacement={startPlacement} />);

    fireEvent.click(screen.getByRole('button', { name: 'Buy Dining chair ($50)' }));

    expect(startPlacement).toHaveBeenCalledWith('chair');
  });

  it('starts additional-door placement without charging immediately', () => {
    const startPlacement = vi.fn();
    useGameState.mockReturnValue({ restaurant: { funds: 500 } });
    useDispatch.mockReturnValue(vi.fn());
    render(<ItemsPanel onStartPlacement={startPlacement} />);

    fireEvent.click(screen.getByRole('button', { name: 'Buy Additional door ($400)' }));

    expect(startPlacement).toHaveBeenCalledWith('door');
  });

  it('lists installed staff amenities in order with canonical labels, ids and slot counts', () => {
    useGameState.mockReturnValue({
      restaurant: { funds: 3000 },
      staffAmenities: [
        {
          id: 'couch-1', type: 'couch', x: 100, y: 100, rotation: 0,
          slots: [
            { index: 0, reservedBy: null, occupiedBy: 'staff-1' },
            { index: 1, reservedBy: 'staff-2', occupiedBy: null },
          ],
        },
        {
          id: 'arcade-1', type: 'arcade', x: 200, y: 100, rotation: 0,
          slots: [{ index: 0, reservedBy: null, occupiedBy: null }],
        },
        {
          id: 'bed-1', type: 'bed', x: 300, y: 100, rotation: 0,
          slots: [{ index: 0, reservedBy: 'staff-3', occupiedBy: null }],
        },
        {
          id: 'bench-1', type: 'breakBench', x: 400, y: 100, rotation: 0,
          slots: [
            { index: 0, reservedBy: null, occupiedBy: null },
            { index: 1, reservedBy: null, occupiedBy: null },
            { index: 2, reservedBy: null, occupiedBy: null },
          ],
        },
      ],
    });
    useDispatch.mockReturnValue(vi.fn());

    render(<ItemsPanel onStartPlacement={vi.fn()} />);

    const rows = within(screen.getByRole('list', { name: 'Installed staff amenities' }))
      .getAllByRole('listitem');

    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('Couch');
    expect(rows[0]).toHaveTextContent('couch-1');
    expect(rows[0]).toHaveTextContent('Occupied 1 · Reserved 1 · Unclaimed 0 · Capacity 2');
    expect(rows[1]).toHaveTextContent('Arcade');
    expect(rows[1]).toHaveTextContent('arcade-1');
    expect(rows[1]).toHaveTextContent('Occupied 0 · Reserved 0 · Unclaimed 1 · Capacity 1');
    expect(rows[2]).toHaveTextContent('Bed');
    expect(rows[2]).toHaveTextContent('bed-1');
    expect(rows[2]).toHaveTextContent('Occupied 0 · Reserved 1 · Unclaimed 0 · Capacity 1');
    expect(rows[3]).toHaveTextContent('Break bench');
    expect(rows[3]).toHaveTextContent('bench-1');
    expect(rows[3]).toHaveTextContent('Occupied 0 · Reserved 0 · Unclaimed 3 · Capacity 3');
    expect(screen.getByText(/Current slot ownership only\. Reserved slots are not yet occupied; unclaimed slots do not guarantee access or immediate use\./))
      .toBeInTheDocument();
    expect(screen.queryByText(/staff-[123]/)).not.toBeInTheDocument();
  });

  it('reports when no staff amenities are installed', () => {
    useGameState.mockReturnValue({ restaurant: { funds: 500 }, staffAmenities: [] });
    useDispatch.mockReturnValue(vi.fn());

    render(<ItemsPanel onStartPlacement={vi.fn()} />);

    expect(screen.getByText('No staff amenities installed.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Installed staff amenities' })).not.toBeInTheDocument();
  });

  it('marks malformed and unknown staff amenities as unavailable', () => {
    useGameState.mockReturnValue({
      restaurant: { funds: 500 },
      staffAmenities: [
        { id: 'couch-bad', type: 'couch', slots: [{ index: 0, reservedBy: null, occupiedBy: null }] },
        { id: 'sauna-1', type: 'sauna', slots: [] },
      ],
    });
    useDispatch.mockReturnValue(vi.fn());

    render(<ItemsPanel onStartPlacement={vi.fn()} />);

    const rows = within(screen.getByRole('list', { name: 'Installed staff amenities' }))
      .getAllByRole('listitem');

    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Couch');
    expect(rows[0]).toHaveTextContent('couch-bad');
    expect(rows[0]).toHaveTextContent('Usage unavailable.');
    expect(rows[1]).toHaveTextContent('Unknown amenity');
    expect(rows[1]).toHaveTextContent('sauna-1');
    expect(rows[1]).toHaveTextContent('Usage unavailable.');
    expect(screen.getAllByText('Usage unavailable.')).toHaveLength(2);
  });

  it('updates the staff amenity rows when game state changes on rerender', () => {
    useDispatch.mockReturnValue(vi.fn());
    useGameState.mockReturnValue({
      restaurant: { funds: 500 },
      staffAmenities: [
        { id: 'bed-1', type: 'bed', slots: [{ index: 0, reservedBy: null, occupiedBy: null }] },
      ],
    });

    const { rerender } = render(<ItemsPanel onStartPlacement={vi.fn()} />);

    expect(within(screen.getByRole('list', { name: 'Installed staff amenities' }))
      .getAllByRole('listitem')[0])
      .toHaveTextContent('Occupied 0 · Reserved 0 · Unclaimed 1 · Capacity 1');

    useGameState.mockReturnValue({
      restaurant: { funds: 500 },
      staffAmenities: [
        { id: 'bed-1', type: 'bed', slots: [{ index: 0, reservedBy: null, occupiedBy: 'staff-9' }] },
        { id: 'arcade-1', type: 'arcade', slots: [{ index: 0, reservedBy: null, occupiedBy: null }] },
      ],
    });
    rerender(<ItemsPanel onStartPlacement={vi.fn()} />);

    const rows = within(screen.getByRole('list', { name: 'Installed staff amenities' }))
      .getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Occupied 1 · Reserved 0 · Unclaimed 0 · Capacity 1');
    expect(rows[1]).toHaveTextContent('Occupied 0 · Reserved 0 · Unclaimed 1 · Capacity 1');
  });

  it('keeps the Buy callbacks unchanged while staff amenities are listed', () => {
    const startPlacement = vi.fn();
    useGameState.mockReturnValue({
      restaurant: { funds: 3000 },
      staffAmenities: [
        {
          id: 'couch-1', type: 'couch',
          slots: [
            { index: 0, reservedBy: null, occupiedBy: null },
            { index: 1, reservedBy: null, occupiedBy: null },
          ],
        },
      ],
    });
    useDispatch.mockReturnValue(vi.fn());

    render(<ItemsPanel onStartPlacement={startPlacement} />);

    fireEvent.click(screen.getByRole('button', { name: 'Buy Couch ($400)' }));

    expect(startPlacement).toHaveBeenCalledWith('couch');
  });

  it('disables Buy for missing, non-finite or negative funds and allows exact funds', () => {
    useDispatch.mockReturnValue(vi.fn());
    const startPlacement = vi.fn();

    for (const restaurant of [
      {},
      { funds: Number.NaN },
      { funds: Number.POSITIVE_INFINITY },
      { funds: Number.NEGATIVE_INFINITY },
      { funds: -5 },
    ]) {
      useGameState.mockReturnValue({ restaurant });
      const { unmount } = render(<ItemsPanel onStartPlacement={startPlacement} />);
      const buttons = screen.getAllByRole('button', { name: /^Buy / });
      expect(buttons).toHaveLength(11);
      for (const button of buttons) {
        expect(button).toBeDisabled();
      }
      unmount();
    }

    useGameState.mockReturnValue({ restaurant: { funds: 50 } });
    render(<ItemsPanel onStartPlacement={startPlacement} />);

    expect(screen.getByRole('button', { name: 'Buy Dining chair ($50)' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Buy Additional door ($400)' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Buy Dining chair ($50)' }));
    expect(startPlacement).toHaveBeenCalledWith('chair');
  });

  it('shows and describes exact item shortfalls, then removes them when funds reach the cost', () => {
    useDispatch.mockReturnValue(vi.fn());
    useGameState.mockReturnValue({ restaurant: { funds: 49.5 } });

    const { rerender } = render(<ItemsPanel onStartPlacement={vi.fn()} />);

    const chair = screen.getByRole('button', { name: 'Buy Dining chair ($50)' });
    const chairReason = within(chair.parentElement).getByText('Needs $0.50 more.');
    const chairDescriptionIds = chair.getAttribute('aria-describedby').split(/\s+/);
    expect(chairDescriptionIds).toContain(chairReason.id);
    expect(chairDescriptionIds).toContain(screen.getByText(/^Buy starts placement\./).id);
    expect(chairDescriptionIds).toContain(
      within(chair.parentElement).getByText('Adds one movable chair next to a table with an available seat.').id,
    );
    expect(chairDescriptionIds).toContain(
      within(chair.parentElement).getByText('Default footprint: 20 × 20 world units.').id,
    );
    expect(chairDescriptionIds).toContain(
      within(chair.parentElement).getByText('Quarter-turn footprint: 20 × 20 world units.').id,
    );
    expect(chairDescriptionIds).toHaveLength(5);
    expect(chairReason.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    for (const id of chairDescriptionIds) {
      expect(document.getElementById(id)).not.toBeNull();
    }

    useGameState.mockReturnValue({ restaurant: { funds: 300 } });
    rerender(<ItemsPanel onStartPlacement={vi.fn()} />);
    expect(within(screen.getByRole('button', { name: 'Buy Couch ($400)' }).parentElement)
      .getByText('Needs $100 more.')).toBeInTheDocument();

    useGameState.mockReturnValue({ restaurant: { funds: 400 } });
    rerender(<ItemsPanel onStartPlacement={vi.fn()} />);
    const exactCouch = screen.getByRole('button', { name: 'Buy Couch ($400)' });
    expect(exactCouch).toBeEnabled();
    expect(within(exactCouch.parentElement).queryByText('Needs $100 more.')).not.toBeInTheDocument();
    expect(document.getElementById(chairReason.id)).toBeNull();
    expect(exactCouch.getAttribute('aria-describedby').split(/\s+/))
      .not.toContain(chairReason.id);
  });

  it('explains unavailable funds without rendering a misleading shortfall amount', () => {
    useDispatch.mockReturnValue(vi.fn());

    for (const state of [
      { restaurant: {} },
      {},
      { restaurant: { funds: Number.NaN } },
      { restaurant: { funds: Number.POSITIVE_INFINITY } },
      { restaurant: { funds: Number.NEGATIVE_INFINITY } },
      { restaurant: { funds: -5 } },
    ]) {
      useGameState.mockReturnValue(state);
      const { unmount } = render(<ItemsPanel onStartPlacement={vi.fn()} />);

      const buttons = screen.getAllByRole('button', { name: /^Buy / });
      expect(buttons).toHaveLength(11);
      const unavailableIds = [];
      for (const button of buttons) {
        expect(button).toBeDisabled();
        const unavailable = within(button.parentElement).getByText('Funds unavailable.');
        expect(button.getAttribute('aria-describedby').split(/\s+/)).toContain(unavailable.id);
        expect(unavailable.textContent).toBe('Funds unavailable.');
        unavailableIds.push(unavailable.id);
      }
      expect(new Set(unavailableIds).size).toBe(11);

      unmount();
    }
  });

  it('shows canonical default and quarter-turn footprints without grid rounding', () => {
    useGameState.mockReturnValue({ restaurant: { funds: 5000 } });
    useDispatch.mockReturnValue(vi.fn());
    render(<ItemsPanel onStartPlacement={vi.fn()} />);

    const expected = [
      ['Buy Dining table', 'Default footprint: 40 × 40 world units.', null],
      ['Buy High top counter', 'Default footprint: 80 × 40 world units.', 'Quarter-turn footprint: 40 × 80 world units.'],
      ['Buy Dining chair', 'Default footprint: 20 × 20 world units.', 'Quarter-turn footprint: 20 × 20 world units.'],
      ['Buy Additional door', 'Default footprint: 6 × 40 world units.', null],
      ['Buy Service counter', 'Default footprint: 120 × 40 world units.', 'Quarter-turn footprint: 40 × 120 world units.'],
      ['Buy Cashier', 'Default footprint: 40 × 40 world units.', null],
      ['Buy Automatic dishwasher', 'Default footprint: 40 × 40 world units.', null],
      ['Buy Couch', 'Default footprint: 40 × 20 world units.', 'Quarter-turn footprint: 20 × 40 world units.'],
      ['Buy Arcade', 'Default footprint: 20 × 20 world units.', 'Quarter-turn footprint: 20 × 20 world units.'],
      ['Buy Bed', 'Default footprint: 20 × 40 world units.', 'Quarter-turn footprint: 40 × 20 world units.'],
    ];

    for (const [buttonName, defaultText, quarterText] of expected) {
      const button = screen.getByRole('button', { name: new RegExp(`^${buttonName} \\(\\$`) });
      const card = button.parentElement;
      expect(within(card).getByText(defaultText)).toBeInTheDocument();
      if (quarterText) {
        expect(within(card).getByText(quarterText)).toBeInTheDocument();
      } else {
        expect(within(card).queryByText(/Quarter-turn footprint:/)).not.toBeInTheDocument();
      }
    }
  });

  it('links placement copy, description and footprint with unique useId targets across two panels', () => {
    useGameState.mockReturnValue({ restaurant: { funds: 5000 } });
    useDispatch.mockReturnValue(vi.fn());
    render(
      <>
        <ItemsPanel onStartPlacement={vi.fn()} />
        <ItemsPanel onStartPlacement={vi.fn()} />
      </>,
    );

    const copyText = 'Buy starts placement. Charged only after valid placement; cancelling costs nothing. Footprints exclude access space and do not guarantee a valid position.';
    const copyNodes = screen.getAllByText(copyText);
    expect(copyNodes).toHaveLength(2);
    const copyIds = copyNodes.map(node => node.id);
    expect(copyIds.every(Boolean)).toBe(true);
    expect(new Set(copyIds).size).toBe(2);

    const buttons = screen.getAllByRole('button', { name: /^Buy / });
    expect(buttons).toHaveLength(22);
    const describedby = buttons.map(button => button.getAttribute('aria-describedby'));
    expect(new Set(describedby).size).toBe(22);
    for (const [index, value] of describedby.entries()) {
      const ids = value.split(/\s+/);
      expect(ids).toContain(copyIds[index < 11 ? 0 : 1]);
      const card = buttons[index].parentElement;
      const quarter = within(card).queryByText(/^Quarter-turn footprint: .* world units\.$/);
      expect(new Set(ids).size).toBe(quarter ? 4 : 3);
      for (const id of ids) {
        expect(document.getElementById(id)).not.toBeNull();
      }
    }
  });

  it('links each visible quarter-turn footprint into the rotatable card aria-describedby', () => {
    useGameState.mockReturnValue({ restaurant: { funds: 5000 } });
    useDispatch.mockReturnValue(vi.fn());
    render(<ItemsPanel onStartPlacement={vi.fn()} />);

    for (const buttonName of ['Buy Dining chair', 'Buy Service counter', 'Buy Couch', 'Buy Break bench', 'Buy Arcade', 'Buy Bed']) {
      const button = screen.getByRole('button', { name: new RegExp(`^${buttonName} \\(\\$`) });
      const quarter = within(button.parentElement).getByText(/^Quarter-turn footprint: .* world units\.$/);
      expect(quarter.id).toBeTruthy();
      expect(button.getAttribute('aria-describedby').split(/\s+/)).toContain(quarter.id);
    }

    for (const buttonName of ['Buy Dining table', 'Buy Additional door', 'Buy Cashier', 'Buy Automatic dishwasher']) {
      const button = screen.getByRole('button', { name: new RegExp(`^${buttonName} \\(\\$`) });
      const card = button.parentElement;
      expect(within(card).queryByText(/^Quarter-turn footprint: .* world units\.$/)).not.toBeInTheDocument();
      const ids = button.getAttribute('aria-describedby').split(/\s+/);
      expect(ids).toHaveLength(3);
      expect(ids.some(id => id.includes('quarter'))).toBe(false);
    }
  });

  it('only starts placement on Buy without dispatching a charge', () => {
    const startPlacement = vi.fn();
    const dispatch = vi.fn();
    useGameState.mockReturnValue({ restaurant: { funds: 50 } });
    useDispatch.mockReturnValue(dispatch);
    render(<ItemsPanel onStartPlacement={startPlacement} />);

    fireEvent.click(screen.getByRole('button', { name: 'Buy Dining chair ($50)' }));

    expect(startPlacement).toHaveBeenCalledTimes(1);
    expect(startPlacement).toHaveBeenCalledWith('chair');
    expect(dispatch).not.toHaveBeenCalled();
  });
});
