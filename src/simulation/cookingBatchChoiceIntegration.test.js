import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../state/initialState';
import { gameReducer } from '../state/GameContext';
import { hydrateState, loadStateResult, saveState } from '../state/persistence';
import { createCustomerOrder } from './serviceItems';
import { runTick } from './gameLoop';
import { recordSeatResidency } from './movement/seatedDeparture';

const GAME_STEP = 2;
const MOVEMENT_STEP = GAME_STEP / 60;
const STAGGER_BEFORE_PAIR = 20;
const CUSTOMER_IDS = ['A', 'B'];
const PARTY_ID = 'batch-choice-party';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

function seatedCustomer(state, id, chairId, patienceMax = 1_800) {
  const table = state.tables[0];
  const chair = state.chairs.find(candidate => candidate.id === chairId);
  const customer = {
    id,
    partyId: PARTY_ID,
    partyType: 'pair',
    partySize: CUSTOMER_IDS.length,
    state: 'seated',
    tableId: table.id,
    chairId,
    x: chair.x + 10,
    y: chair.y + 10,
    happiness: 80,
    patienceMax,
    spendingTier: 'premium',
    spendingBudget: 120,
    archetype: 'regular',
  };
  return { ...customer, ...recordSeatResidency(customer, chair, table) };
}

function createServiceScenario({ mode = 'immediate', patienceMax = 1_800, rush = false } = {}) {
  const initial = createInitialState();
  const originalTable = initial.tables.find(candidate => candidate.id === 't3');
  const table = {
    ...originalTable,
    x: 200,
    y: 200,
    status: 'occupied',
    diningPartyId: PARTY_ID,
    diningCustomerIds: ['A'],
  };
  const chairs = initial.chairs
    .filter(chair => chair.tableId === table.id)
    .map(chair => ({ ...chair, y: chair.y - 160 }));
  const staff = initial.staff
    .filter(worker => ['starter-cook', 'starter-waiter', 'starter-cashier-waiter'].includes(worker.id))
    .map(worker => ({
      ...worker,
      ...(worker.id === 'starter-cook'
        ? { skill: 5, ...(mode === 'wait-for-pair' ? { dishBatchMode: mode } : {}) }
        : {}),
      ...(worker.id === 'starter-waiter' ? { x: 170, y: 160 } : {}),
      task: null,
    }));
  let state = {
    ...initial,
    restaurant: { ...initial.restaurant, walkInsPaused: true },
    tables: [table],
    chairs,
    kitchenStations: [initial.kitchenStations.find(station => station.id === 'k1')],
    staff,
    cashierStations: initial.cashierStations.map(station => ({
      ...station,
      assignedStaffId: 'starter-cashier-waiter',
    })),
    customers: [],
    serviceItems: [],
    cookingBatches: [],
  };
  const firstSeat = seatedCustomer(state, 'A', 'ch5', patienceMax);
  const firstOrder = createCustomerOrder(state, firstSeat, () => 0);
  state = {
    ...state,
    customers: [firstOrder.customer],
    serviceItems: firstOrder.serviceItems,
  };
  const firstDishId = state.serviceItems.find(item => item.kind === 'dish')?.id;
  if (!firstDishId) throw new Error('The calibration replay did not produce a dish ticket');

  if (rush) {
    state = gameReducer(state, { type: 'SET_RUSH_DISH', serviceItemId: firstDishId });
  }

  return { state, startTime: state.restaurant.gameTime };
}

function addSecondOrder(state) {
  const secondSeat = seatedCustomer(state, 'B', 'ch6');
  const result = createCustomerOrder(state, secondSeat, () => 0);
  const customers = [...state.customers, result.customer];
  const diningCustomerIds = [...state.tables[0].diningCustomerIds, 'B'];
  return {
    ...state,
    tables: state.tables.map(table => table.id === secondSeat.tableId
      ? { ...table, diningCustomerIds }
      : table),
    customers,
    serviceItems: result.serviceItems,
  };
}

function runReplay({ mode = 'immediate', staggerSeconds = null, patienceMax = 1_800,
  rush = false, saveAtElapsed = null } = {}) {
  const { state: initial, startTime } = createServiceScenario({ mode, patienceMax, rush });
  let state = initial;
  let secondAdded = false;
  let savedAt = null;
  let savedWaitStartedAt = null;
  const expectedCustomerIds = staggerSeconds == null ? ['A'] : CUSTOMER_IDS;
  const deliveries = {};
  const batchGroups = [];
  const batchedItemIds = new Set();
  const rushStatuses = [];
  const rushTimes = {};

  for (let tick = 0; tick < 1_500; tick += 1) {
    if (!secondAdded && staggerSeconds != null
      && state.restaurant.gameTime - startTime >= staggerSeconds) {
      state = addSecondOrder(state);
      secondAdded = true;
    }

    state = runTick(state, { gameDt: GAME_STEP, movementDt: MOVEMENT_STEP });
    if (state.navigationFault) break;

    const cook = state.staff.find(worker => worker.id === 'starter-cook');
    if (cook?.dishBatchWait && savedWaitStartedAt == null) {
      savedWaitStartedAt = cook.dishBatchWait.startedAt;
    }
    for (const batch of state.cookingBatches || []) {
      const memberIds = batch.serviceItemIds || [];
      const newItemIds = memberIds.filter(id => !batchedItemIds.has(String(id)));
      if (newItemIds.length > 0) {
        const members = memberIds.map(id => state.serviceItems.find(item => String(item.id) === String(id)))
          .filter(Boolean)
          .map(item => item.customerId)
          .sort();
        batchGroups.push(members);
        memberIds.forEach(id => batchedItemIds.add(String(id)));
      }
    }
    const receipt = state.restaurant.lastRush;
    if (receipt && !rushStatuses.includes(receipt.status)) {
      rushStatuses.push(receipt.status);
      rushTimes[receipt.status] = state.restaurant.gameTime - startTime;
    }
    for (const customer of state.customers) {
      if (['delivered', 'cancelled'].includes(customer.foodOutcome)
        && !Object.hasOwn(deliveries, customer.id)) {
        deliveries[customer.id] = {
          outcome: customer.foodOutcome,
          elapsed: state.restaurant.gameTime - startTime,
        };
      }
    }

    if (saveAtElapsed != null && savedAt == null
      && state.restaurant.gameTime - startTime >= saveAtElapsed) {
      const wait = cook?.dishBatchWait;
      if (!wait || !saveState(state)) throw new Error('Could not save the active cook wait');
      savedAt = state.restaurant.gameTime - startTime;
      const loaded = loadStateResult();
      if (loaded.reason !== null) throw new Error(`Wait save did not reload: ${loaded.reason}`);
      state = hydrateState(loaded.state, createInitialState());
      const restoredCook = state.staff.find(worker => worker.id === 'starter-cook');
      expect(restoredCook.dishBatchWait).toEqual(wait);
    }

    if (expectedCustomerIds.every(id => Object.hasOwn(deliveries, id))) break;
  }

  return {
    state,
    startTime,
    deliveries,
    batchGroups,
    rushStatuses,
    rushTimes,
    savedAt,
    savedWaitStartedAt,
  };
}

describe('cook dish-batching choice in live service', () => {
  it('uses a 30-second hold for a staggered pair, with earlier first delivery under immediate start', () => {
    const immediate = runReplay({ staggerSeconds: STAGGER_BEFORE_PAIR });
    const paired = runReplay({ mode: 'wait-for-pair', staggerSeconds: STAGGER_BEFORE_PAIR });

    expect(immediate.state.navigationFault).toBeFalsy();
    expect(paired.state.navigationFault).toBeFalsy();
    expect(immediate.deliveries).toMatchObject({
      A: { outcome: 'delivered' }, B: { outcome: 'delivered' },
    });
    expect(paired.deliveries).toMatchObject({
      A: { outcome: 'delivered' }, B: { outcome: 'delivered' },
    });
    expect(immediate.deliveries.A.elapsed).toBeLessThan(paired.deliveries.A.elapsed);
    expect(immediate.batchGroups).toEqual([['A'], ['B']]);
    expect(paired.batchGroups).toEqual([['A', 'B']]);
  }, 30_000);

  it('starts a lone rushed ticket immediately and records its real service outcome', () => {
    const result = runReplay({ mode: 'wait-for-pair', rush: true });

    expect(result.state.navigationFault).toBeFalsy();
    expect(result.deliveries.A.outcome).toBe('delivered');
    expect(result.rushStatuses).toEqual(['accepted', 'served']);
    expect(result.rushTimes.accepted).toBe(GAME_STEP);
    expect(result.batchGroups).toEqual([['A']]);
  }, 30_000);

  it('clears an unstarted waiting ticket on food expiry without ever reserving a batch', () => {
    const result = runReplay({ mode: 'wait-for-pair', patienceMax: 8 });

    expect(result.state.navigationFault).toBeFalsy();
    expect(result.deliveries.A.outcome).toBe('cancelled');
    expect(result.batchGroups).toEqual([]);
    expect(result.state.serviceItems).toEqual([]);
    expect(result.state.staff.find(worker => worker.id === 'starter-cook'))
      .not.toHaveProperty('dishBatchWait');
  });

  it('keeps the original wait age across successive ticks and a mid-wait save/load', () => {
    const result = runReplay({
      mode: 'wait-for-pair', staggerSeconds: 36, saveAtElapsed: 24,
    });

    expect(result.savedAt).toBe(24);
    expect(result.savedWaitStartedAt).toBe(result.startTime + GAME_STEP);
    expect(result.state.navigationFault).toBeFalsy();
    expect(result.deliveries).toMatchObject({
      A: { outcome: 'delivered' }, B: { outcome: 'delivered' },
    });
    expect(result.batchGroups).toEqual([['A'], ['B']]);
  }, 30_000);
});
