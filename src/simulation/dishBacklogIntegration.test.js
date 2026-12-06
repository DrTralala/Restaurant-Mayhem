import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../state/initialState';
import { gameReducer } from '../state/GameContext';
import { withOwnedAuthoredDishes } from './menuTestFixtures';
import { createCustomerOrder } from './serviceItems';
import { runTick } from './gameLoop';
import { recordSeatResidency } from './movement/seatedDeparture';

const CUSTOMER_IDS = ['A', 'B', 'C'];
const GAME_STEP = 2;

afterEach(() => vi.restoreAllMocks());

function createRushScenario(cap) {
  const initial = createInitialState();
  let state = withOwnedAuthoredDishes({
    ...initial,
    restaurant: { ...initial.restaurant, walkInsPaused: true },
    dishes: [],
    unlockedDrinkIds: [],
    serviceItems: [],
    customers: [],
    cookingBatches: [],
  }, [
    { id: 'cheese', cookbookId: 'cheese-toast', quality: 1 },
    { id: 'toast', cookbookId: 'toast', quality: 1 },
  ]);
  if (cap !== null) {
    state = gameReducer(state, {
      type: 'SET_DISH_BACKLOG_CAP', id: 'cheese', cap,
    });
  }

  const partyId = 'backlog-rush-party';
  const table = {
    ...state.tables.find(candidate => candidate.id === 't3'),
    x: 200,
    y: 200,
    status: 'occupied',
    diningPartyId: partyId,
    diningCustomerIds: [...CUSTOMER_IDS],
  };
  const chairs = state.chairs
    .filter(chair => chair.tableId === table.id)
    .map(chair => ({ ...chair, y: chair.y - 160 }));
  const chairById = new Map(chairs.map(chair => [chair.id, chair]));
  const seatedCustomers = CUSTOMER_IDS.map((id, index) => {
    const chair = chairById.get(['ch5', 'ch6', 'ch8'][index]);
    const customer = {
      id,
      partyId,
      partyType: 'triple',
      partySize: CUSTOMER_IDS.length,
      state: 'seated',
      tableId: table.id,
      chairId: chair.id,
      x: chair.x + 10,
      y: chair.y + 10,
      happiness: 80,
      patienceMax: id === 'C' ? 1450 : 2400,
      spendingTier: 'premium',
      spendingBudget: 120,
      archetype: 'regular',
    };
    return { ...customer, ...recordSeatResidency(customer, chair, table) };
  });
  const staff = state.staff
    .filter(worker => ['starter-cook', 'starter-waiter', 'starter-cashier-waiter'].includes(worker.id))
    .map(worker => ({
      ...worker,
      ...(worker.id === 'starter-cook' ? { skill: 5 } : {}),
      ...(worker.id === 'starter-waiter' ? { x: 170, y: 160 } : {}),
      task: null,
    }));
  state = {
    ...state,
    tables: [table],
    chairs,
    kitchenStations: [state.kitchenStations.find(station => station.id === 'k1')],
    equipment: state.equipment.map(equipment => equipment.id === 'eq1'
      ? { ...equipment, speedMultiplier: 0.1 }
      : equipment),
    staff,
    cashierStations: state.cashierStations.map(station => ({
      ...station,
      assignedStaffId: 'starter-cashier-waiter',
    })),
    customers: [],
    serviceItems: [],
    cookingBatches: [],
  };

  for (const seated of seatedCustomers) {
    const { customer, serviceItems } = createCustomerOrder(state, seated, () => 0);
    state = {
      ...state,
      customers: [...state.customers, customer],
      serviceItems,
    };
  }
  return state;
}

function runRush(state) {
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const outcomeTimes = new Map();
  for (let tick = 0; tick < 1500; tick += 1) {
    state = runTick(state, { gameDt: GAME_STEP, movementDt: GAME_STEP / 60 });
    if (state.navigationFault) break;
    for (const customer of state.customers) {
      if (['delivered', 'cancelled'].includes(customer.foodOutcome)
        && !outcomeTimes.has(customer.id)) {
        outcomeTimes.set(customer.id, state.restaurant.gameTime);
      }
    }
    if (CUSTOMER_IDS.every(id => {
      const customer = state.customers.find(candidate => candidate.id === id);
      return ['delivered', 'cancelled'].includes(customer?.foodOutcome)
        && customer.paidVisitSequence != null;
    })) break;
  }

  const customers = CUSTOMER_IDS.map(id => state.customers.find(customer => customer.id === id));
  return {
    state,
    summary: {
      cancellations: customers.filter(customer => customer?.foodOutcome === 'cancelled').length,
      gross: state.menuSales.dishes.reduce((sum, record) => sum + record.gross, 0),
      grossComplete: state.menuSales.dishes.every(record => record.grossComplete),
      outcomes: customers.map(customer => customer?.foodOutcome),
      orders: customers.map(customer => customer?.dishId
        ?? (customer?.dishOrderSnapshot?.menuItemId || null)),
      outcomeTimes: customers.map(customer => outcomeTimes.get(customer?.id) ?? null),
      paidVisits: customers.map(customer => customer?.paidVisitSequence ?? null),
    },
  };
}

describe('per-dish backlog cap rush comparison', () => {
  it('repeats a real rush with and without a cap and records food cancellations and gross', () => {
    const baseline = runRush(createRushScenario(null));
    const capped = runRush(createRushScenario(1));
    const baselineRepeat = runRush(createRushScenario(null));
    const cappedRepeat = runRush(createRushScenario(1));

    expect(baseline.state.navigationFault).toBeFalsy();
    expect(capped.state.navigationFault).toBeFalsy();
    expect(baseline.summary).toEqual(baselineRepeat.summary);
    expect(capped.summary).toEqual(cappedRepeat.summary);
    expect(baseline.summary).toMatchObject({ grossComplete: true });
    expect(capped.summary).toMatchObject({ grossComplete: true });
    expect(baseline.summary.paidVisits.every(sequence => sequence != null)).toBe(true);
    expect(capped.summary.paidVisits.every(sequence => sequence != null)).toBe(true);

    // Measurement assertions are kept with the actual service run as the
    // repeatable baseline for subsequent backlog-cap balance changes.
    expect(baseline.summary).toMatchObject({
      cancellations: 1,
      gross: 28,
      outcomes: ['delivered', 'delivered', 'cancelled'],
      orders: ['cheese', 'cheese', 'cheese'],
    });
    expect(baseline.summary.outcomeTimes[2]).toBeGreaterThanOrEqual(36_000 + 1450);
    expect(capped.summary).toMatchObject({
      cancellations: 0,
      gross: 38,
      outcomes: ['delivered', 'delivered', 'delivered'],
      orders: ['cheese', 'toast', 'toast'],
    });
    expect(capped.summary.outcomeTimes[2]).toBeLessThan(36_000 + 1450);
  }, 30000);
});
