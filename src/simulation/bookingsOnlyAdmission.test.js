import { expect, it } from 'vitest';
import { createInitialState } from '../state/initialState';
import { runTick } from './gameLoop';
import { prepareSelfSeating, reconcileSelfSeatingState } from './selfSeating';
import { reserveTableForParty } from './tableLifecycle';

function party(partyId, contractId = null) {
  const member = {
    id: `${partyId}-guest`, partyId, partySize: 1, archetype: 'regular',
    state: 'queued', queuePatience: 10_000, queuePatienceMax: 10_000,
    patience: 10_000, patienceMax: 10_000, happiness: 80,
    ...(contractId ? { serviceContractId: contractId } : {}),
  };
  return { partyId, members: [member] };
}

function bookingsOnlyState() {
  const fresh = createInitialState();
  const table = fresh.tables.find(candidate => candidate.id === 't1');
  return {
    ...fresh,
    staff: [],
    customers: [],
    restaurant: { ...fresh.restaurant, walkInsPaused: true },
    tables: [{ ...table, admissionMode: 'bookings-only', admissionHeld: false }],
    chairs: fresh.chairs.filter(chair => chair.tableId === table.id),
    queue: [party('walk-in'), party('booked', 'contract-1')],
  };
}

it('passes an earlier walk-in for a booked party and completes a real seating transition', () => {
  let state = runTick(bookingsOnlyState(), { movementDt: 0.25, gameDt: 0 });

  expect(state.queue.map(record => record.partyId)).toEqual(['walk-in']);
  expect(state.customers).toHaveLength(1);
  expect(state.customers[0]).toMatchObject({
    partyId: 'booked', serviceContractId: 'contract-1', state: 'entering', tableId: 't1',
  });
  expect(state.tables[0]).toMatchObject({ status: 'reserved', admissionMode: 'bookings-only' });
  state = reconcileSelfSeatingState(state);
  expect(state.tables[0]).toMatchObject({ status: 'reserved', admissionMode: 'bookings-only' });

  for (let tick = 0; tick < 120 && state.tables[0].status !== 'occupied'; tick += 1) {
    state = runTick(state, { movementDt: 0.25, gameDt: 0 });
  }

  expect(state.tables[0]).toMatchObject({ status: 'occupied', admissionMode: 'bookings-only' });
  expect(state.customers[0]).toMatchObject({ state: 'seated', partyId: 'booked' });
  expect(state.queue.map(record => record.partyId)).toEqual(['walk-in']);
});

it('rechecks party-aware admission when the reservation is committed', () => {
  const table = { id: 't1', status: 'empty', admissionMode: 'bookings-only', admissionHeld: false };
  const walkInAssignment = { customerId: 'walk-in-guest', chairId: 'ch1' };
  const bookedAssignment = { customerId: 'booked-guest', chairId: 'ch1' };

  expect(reserveTableForParty(table, 'walk-in', [walkInAssignment], party('walk-in'))).toBeNull();
  expect(reserveTableForParty(table, 'booked', [bookedAssignment], party('booked', 'contract-1')))
    .toMatchObject({ status: 'reserved', diningPartyId: 'booked' });
});

it('keeps existing admission defaults open and a legacy full hold blocking', () => {
  const fresh = createInitialState();
  const partyState = {
    ...fresh,
    staff: [],
    customers: [],
    queue: [party('walk-in')],
    tables: [{ ...fresh.tables[0], admissionHeld: true }],
    chairs: fresh.chairs.filter(chair => chair.tableId === fresh.tables[0].id),
  };

  expect(prepareSelfSeating(partyState).queue).toHaveLength(1);
  const released = prepareSelfSeating({
    ...partyState,
    tables: [{ ...partyState.tables[0], admissionHeld: false }],
  });
  expect(released.queue).toHaveLength(0);
  expect(released.tables[0].status).toBe('reserved');
});
