import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gameReducer, GameProvider, useDispatch, useGameState } from './GameContext';
import { createInitialState } from './initialState';
import { hydrateState } from './persistence';
import { movementSaveSnapshot } from './movementPersistence';
import { getRestaurantWorld } from '../simulation/world';
import { createDishOrderSnapshot } from '../simulation/cookbook';
import { getFixtureSaleExpectation, getSaleSelection } from './fixtureSales';
import SettingsMenu from '../components/SettingsMenu';
import { SAVE_VERSION } from './saveVersion';
import { withOwnedAuthoredDishes } from '../simulation/menuTestFixtures';
import { expireFoodPatience } from '../simulation/foodPatience';

function StaffNameHarness() {
  const state = useGameState();
  const dispatch = useDispatch();

  return (
    <>
      <span>{state.staff[0].name}</span>
      <span>${state.staff[0].salary}</span>
      <button onClick={() => dispatch({ type: 'RENAME_STAFF', id: state.staff[0].id, name: 'Matteo' })}>
        Rename starter
      </button>
      <button onClick={() => dispatch({ type: 'SET_STAFF_SALARY', id: state.staff[0].id, salary: 240 })}>
        Raise starter
      </button>
    </>
  );
}

function ItemHarness() {
  const state = useGameState();
  const dispatch = useDispatch();
  return (
    <>
      <span data-testid="funds">{state.restaurant.funds}</span>
      <span data-testid="table-count">{state.tables.length}</span>
      <span data-testid="chair-count">{state.chairs.length}</span>
      <span data-testid="door-count">{state.doors.length}</span>
      <button onClick={() => dispatch({ type: 'BUY_TABLE', cost: 1 })}>Buy table</button>
      <button onClick={() => dispatch({ type: 'BUY_CHAIR', cost: 1 })}>Buy chair</button>
      <button onClick={() => dispatch({ type: 'SELL_ITEMS', items: [{ type: 'chair', id: 'ch1' }] })}>Sell chair</button>
      <button onClick={() => dispatch({ type: 'BUY_DOOR', cost: 1 })}>Buy door</button>
    </>
  );
}

function ReducerHarness({ current }) {
  const state = useGameState();
  const dispatch = useDispatch();
  current.state = state;
  current.dispatch = dispatch;
  return null;
}

function renderReducer(overrides = {}) {
  const initial = createInitialState();
  const hasExplicitVersion = Object.prototype.hasOwnProperty.call(overrides, 'version');
  const saved = {
    ...initial,
    ...overrides,
    // Most reducer fixtures intentionally contain partial domain records; inject
    // those directly instead of making them pretend to be persisted saves.
    ...(hasExplicitVersion ? {} : { version: undefined }),
    restaurant: { ...initial.restaurant, ...(overrides.restaurant || {}) },
  };
  if (hasExplicitVersion) localStorage.setItem('restaurant-sim-save', JSON.stringify(saved));
  const current = {};
  render(<GameProvider><ReducerHarness current={current} /></GameProvider>);
  if (!hasExplicitVersion) {
    act(() => current.dispatch({ type: 'LOAD_STATE', state: saved }));
  }
  return {
    dispatch(action) {
      act(() => current.dispatch(action));
    },
    get state() {
      return current.state;
    },
  };
}

function makeNoSafeHireState() {
  const state = createInitialState();
  const world = getRestaurantWorld(state.restaurant);
  const blockers = [];
  for (let y = Math.ceil(world.diningY / 20) * 20;
    y <= world.kitchenY + world.floorH; y += 20) {
    for (let x = Math.ceil(world.floorX / 20) * 20; x < world.doorX; x += 20) {
      blockers.push({ id: `blocked-hire-${x}-${y}`, x, y, state: 'idle' });
    }
  }
  return { ...state, customers: blockers };
}

describe('GameProvider operating-hours actions', () => {
  beforeEach(() => localStorage.clear());

  it('updates valid half-hour values atomically', () => {
    const game = renderReducer();

    game.dispatch({ type: 'SET_OPERATING_HOURS', openHour: 18.5, closeHour: 2 });

    expect(game.state.restaurant).toMatchObject({ openHour: 18.5, closeHour: 2 });
  });

  it('leaves both hours unchanged when either value is invalid', () => {
    const game = renderReducer({ restaurant: { openHour: 10, closeHour: 22 } });
    const before = game.state;

    game.dispatch({ type: 'SET_OPERATING_HOURS', openHour: 10.25, closeHour: 2 });

    expect(game.state).toBe(before);
    expect(game.state.restaurant).toMatchObject({ openHour: 10, closeHour: 22 });
  });
});

describe('walk-in party limit action', () => {
  it.each([1, 3])('accepts the valid limit %s', limit => {
    const initial = createInitialState();

    const next = gameReducer(initial, { type: 'SET_WALK_IN_LIMIT', limit });

    expect(next.restaurant.walkInLimit).toBe(limit);
    expect(next).not.toBe(initial);
  });

  it('does not replace state when the valid limit is unchanged', () => {
    const initial = createInitialState();

    expect(gameReducer(initial, { type: 'SET_WALK_IN_LIMIT', limit: 8 })).toBe(initial);
  });

  it('keeps already waiting parties when the limit is reduced below the queue', () => {
    const queue = Array.from({ length: 4 }, (_, index) => ({
      partyId: `p${index + 1}`,
      members: [{ id: `guest-${index + 1}`, state: 'queued' }],
    }));
    const initial = { ...createInitialState(), queue };

    const next = gameReducer(initial, { type: 'SET_WALK_IN_LIMIT', limit: 3 });

    expect(next.restaurant.walkInLimit).toBe(3);
    expect(next.queue).toBe(queue);
    expect(next.queue).toHaveLength(4);
  });

  it.each([0, 9, 1.5, -1, null, '3', NaN, undefined])(
    'rejects the invalid limit %s without changing state', limit => {
      const initial = createInitialState();

      const next = gameReducer(initial, { type: 'SET_WALK_IN_LIMIT', limit });

      expect(next).toBe(initial);
    },
  );
});

describe('one-day foodie campaign purchase', () => {
  const purchase = { type: 'PURCHASE_FOODIE_CAMPAIGN' };

  it('charges once and stores an absolute expiry 24 in-game hours after purchase', () => {
    const initial = createInitialState();

    const started = gameReducer(initial, purchase);

    expect(started).not.toBe(initial);
    expect(initial.restaurant.funds - started.restaurant.funds).toBeGreaterThan(0);
    expect(started.restaurant.foodieCampaignExpiresAt)
      .toBe(initial.restaurant.gameTime + 24 * 60 * 60);
    expect(gameReducer(started, purchase)).toBe(started);
  });

  it('blocks unaffordable or overlapping purchases without spending again', () => {
    const initial = createInitialState();
    const empty = {
      ...initial,
      restaurant: { ...initial.restaurant, funds: 0 },
    };
    const started = gameReducer(initial, purchase);

    expect(gameReducer(empty, purchase)).toBe(empty);
    expect(gameReducer(started, purchase)).toBe(started);
  });

  it('allows a new purchase at the exact prior expiry without extending the old timer', () => {
    const initial = createInitialState();
    const started = gameReducer(initial, purchase);
    const atExpiry = {
      ...started,
      restaurant: {
        ...started.restaurant,
        gameTime: started.restaurant.foodieCampaignExpiresAt,
      },
    };

    const restarted = gameReducer(atExpiry, purchase);

    expect(restarted.restaurant.foodieCampaignExpiresAt)
      .toBe(atExpiry.restaurant.gameTime + 24 * 60 * 60);
    expect(restarted.restaurant.funds).toBeLessThan(atExpiry.restaurant.funds);
  });
});

describe('GameProvider walk-in pause action', () => {
  beforeEach(() => localStorage.clear());

  it('sets only the restaurant flag for a strict boolean and rerenders it', () => {
    const game = renderReducer();
    expect(game.state.restaurant.walkInsPaused === true).toBe(false);

    game.dispatch({ type: 'SET_WALK_INS_PAUSED', paused: true });

    expect(game.state.restaurant).toMatchObject({ walkInsPaused: true });
    expect(game.state.restaurant.openHour).toBe(createInitialState().restaurant.openHour);

    game.dispatch({ type: 'SET_WALK_INS_PAUSED', paused: false });

    expect(game.state.restaurant.walkInsPaused).toBe(false);
  });

  it.each(['yes', 1, 0, null, undefined, {}])('ignores invalid paused value %s', value => {
    const game = renderReducer();
    const before = game.state;

    game.dispatch({ type: 'SET_WALK_INS_PAUSED', paused: value });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.walkInsPaused === true).toBe(false);
  });

  it('no-ops when the effective boolean is unchanged', () => {
    const absent = renderReducer();
    const absentBefore = absent.state;
    absent.dispatch({ type: 'SET_WALK_INS_PAUSED', paused: false });
    expect(absent.state).toBe(absentBefore);

    const paused = renderReducer({ restaurant: { walkInsPaused: true } });
    const pausedBefore = paused.state;
    paused.dispatch({ type: 'SET_WALK_INS_PAUSED', paused: true });
    expect(paused.state).toBe(pausedBefore);
  });

  it('starts a timed pause from the absolute game clock and resumes early', () => {
    const game = renderReducer({ restaurant: { gameTime: 86_300 } });

    game.dispatch({ type: 'SET_WALK_INS_PAUSED', paused: true, mode: 'timed' });

    expect(game.state.restaurant).toMatchObject({
      walkInsPaused: true,
      walkInsPausedUntil: 88_100,
    });

    game.dispatch({ type: 'SET_WALK_INS_PAUSED', paused: false });

    expect(game.state.restaurant.walkInsPaused).toBe(false);
    expect(game.state.restaurant).not.toHaveProperty('walkInsPausedUntil');
  });

  it('lets an indefinite manual pause override a timed pause', () => {
    const game = renderReducer({
      restaurant: { gameTime: 100, walkInsPaused: true, walkInsPausedUntil: 1_900 },
    });

    game.dispatch({ type: 'SET_WALK_INS_PAUSED', paused: true });

    expect(game.state.restaurant.walkInsPaused).toBe(true);
    expect(game.state.restaurant).not.toHaveProperty('walkInsPausedUntil');
  });
});

describe('GameProvider cashier assignment action', () => {
  it('assigns an idle waiter through the shared cashier assignment contract', () => {
    const state = createInitialState();
    const station = state.cashierStations[0];
    const next = gameReducer(state, {
      type: 'ASSIGN_CASHIER', stationId: station.id, staffId: 'starter-waiter',
    });

    expect(next).not.toBe(state);
    expect(next.cashierStations[0]).toEqual({
      ...station, assignedStaffId: 'starter-waiter',
    });
    expect(next.staff).toBe(state.staff);
    expect(next.restaurant).toBe(state.restaurant);
  });

  it('atomically rejects an assignment when a checkout is using the target', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      customers: [
        ...initial.customers,
        { id: 'checkout-1', state: 'checkout_moving', cashierStationId: 'cashier1' },
      ],
    };

    expect(gameReducer(state, {
      type: 'ASSIGN_CASHIER', stationId: 'cashier1', staffId: 'starter-waiter',
    })).toBe(state);
  });

  it('keeps cashier assignment actions behind the career decision gate', () => {
    const state = {
      ...createInitialState(),
      careerRun: { needsDecision: true },
    };

    expect(gameReducer(state, {
      type: 'ASSIGN_CASHIER', stationId: 'cashier1', staffId: 'starter-waiter',
    })).toBe(state);
  });
});

describe('GameProvider menu suspension action', () => {
  beforeEach(() => localStorage.clear());

  it('suspends and resumes a present dish without touching product data or the drink list', () => {
    const game = renderReducer({ restaurant: { suspendedDrinkIds: ['water'] } });
    const beforeDish = game.state.dishes[0];

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: true });

    expect(game.state.restaurant.suspendedDishIds).toEqual(['starter-toast']);
    expect(game.state.restaurant.suspendedDrinkIds).toEqual(['water']);
    expect(game.state.dishes[0]).toEqual(beforeDish);

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: false });

    expect(game.state.restaurant.suspendedDishIds).toEqual([]);
    expect(game.state.restaurant.suspendedDrinkIds).toEqual(['water']);
  });

  it('suspends and resumes an unlocked canonical drink in the drink list only', () => {
    const game = renderReducer({ restaurant: { suspendedDishIds: ['gone-dish'] } });

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'drink', id: 'water', suspended: true });

    expect(game.state.restaurant.suspendedDrinkIds).toEqual(['water']);
    expect(game.state.restaurant.suspendedDishIds).toEqual(['gone-dish']);
    expect(game.state.unlockedDrinkIds).toEqual(['water']);

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'drink', id: 'water', suspended: false });

    expect(game.state.restaurant.suspendedDrinkIds).toEqual([]);
    expect(game.state.restaurant.suspendedDishIds).toEqual(['gone-dish']);
  });

  it.each([
    ['dish', 'starter-toast', 'yes'],
    ['dish', 'starter-toast', 1],
    ['dish', 'starter-toast', null],
    ['side', 'starter-toast', true],
    [undefined, 'starter-toast', true],
    ['dish', 'missing-dish', true],
    ['dish', '', true],
    ['dish', 42, true],
    ['drink', 'tea', true],
    ['drink', 'unknown', true],
    ['drink', '', true],
  ])('ignores invalid suspension request %j %j %j', (kind, id, suspended) => {
    const game = renderReducer();
    const before = game.state;

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind, id, suspended });

    expect(game.state).toBe(before);
  });

  it('no-ops repeated requests and removes only the successfully removed dish suspension', () => {
    const game = renderReducer({ restaurant: { suspendedDishIds: ['stale-dish'] } });

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: true });
    const suspended = game.state;
    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: true });
    expect(game.state).toBe(suspended);
    expect(game.state.restaurant.suspendedDishIds).toEqual(['stale-dish', 'starter-toast']);

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: false });
    const resumed = game.state;
    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: false });
    expect(game.state).toBe(resumed);
    expect(game.state.restaurant.suspendedDishIds).toEqual(['stale-dish']);

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: true });
    game.dispatch({ type: 'REMOVE_DISH', id: 'starter-toast' });
    expect(game.state.dishes).toEqual([]);
    expect(game.state.restaurant.suspendedDishIds).toEqual(['stale-dish']);
  });

  it('cleans a removed authored dish suspension while preserving committed orders and sales semantics', () => {
    const initial = createInitialState();
    const dish = initial.dishes[0];
    const snapshot = createDishOrderSnapshot({ ...dish, masteryPerk: null }, {
      serviceItemId: 'order-toast-suspended', orderedAt: 36000,
    });
    const customer = {
      id: 'ordered-custom-customer', dishId: dish.id, dishOrderSnapshot: snapshot,
    };
    const serviceItem = {
      id: 'order-toast-suspended', customerId: customer.id, kind: 'dish',
      menuItemId: dish.id, dishOrderSnapshot: { ...snapshot },
    };
    const game = renderReducer({
      dishes: [dish],
      restaurant: {
        suspendedDishIds: ['unrelated-dish', dish.id],
        menuSalesThresholds: [
          { kind: 'dish', id: 'unrelated-dish', threshold: 8 },
          { kind: 'dish', id: dish.id, threshold: 2 },
          { kind: 'drink', id: 'water', threshold: 4 },
        ],
      },
      customers: [customer],
      serviceItems: [serviceItem],
      menuSales: {
        day: 1,
        dishes: [
          { key: initial.dishes[0].id, count: 1 },
          { key: dish.id, count: 3 },
        ],
        drinks: [],
      },
    });
    const before = game.state;

    game.dispatch({ type: 'REMOVE_DISH', id: dish.id });

    expect(game.state.dishes).toEqual([]);
    expect(game.state.restaurant.suspendedDishIds).toEqual(['unrelated-dish']);
    expect(game.state.restaurant.menuSalesThresholds).toEqual([
      { kind: 'dish', id: 'unrelated-dish', threshold: 8 },
      { kind: 'drink', id: 'water', threshold: 4 },
    ]);
    expect(game.state.customers).toBe(before.customers);
    expect(game.state.customers[0].dishOrderSnapshot).toBe(snapshot);
    expect(game.state.serviceItems).toBe(before.serviceItems);
    expect(game.state.serviceItems[0].dishOrderSnapshot).toEqual(snapshot);
    expect(game.state.menuSales).toEqual({
      day: 1,
      dishes: [],
      drinks: [],
    });
  });

  it('keeps unknown and blocked dish removals as identity no-ops', () => {
    const unknown = renderReducer({ restaurant: { suspendedDishIds: ['stale-dish'] } });
    const unknownBefore = unknown.state;

    unknown.dispatch({ type: 'REMOVE_DISH', id: 'missing-dish' });

    expect(unknown.state).toBe(unknownBefore);
    expect(unknown.state.restaurant.suspendedDishIds).toEqual(['stale-dish']);

    const blocked = renderReducer({
      careerRun: { needsDecision: true },
      restaurant: { suspendedDishIds: ['starter-toast'] },
    });
    const blockedBefore = blocked.state;

    blocked.dispatch({ type: 'REMOVE_DISH', id: 'starter-toast' });

    expect(blocked.state).toBe(blockedBefore);
    expect(blocked.state.restaurant.suspendedDishIds).toEqual(['starter-toast']);

    const active = renderReducer();
    const activeBefore = active.state;
    active.dispatch({ type: 'REMOVE_DISH', id: 'starter-toast' });
    expect(active.state).not.toBe(activeBefore);
    expect(active.state.restaurant).toBe(activeBefore.restaurant);
  });

  it('is blocked while a career decision is pending', () => {
    const game = renderReducer({ careerRun: { needsDecision: true } });
    const before = game.state;
    expect(before.careerRun.needsDecision).toBe(true);

    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: true });

    expect(game.state).toBe(before);
  });
});

describe('gameReducer featured menu dish action', () => {
  function twoDishState(overrides = {}) {
    const initial = withOwnedAuthoredDishes(createInitialState(), [
      { id: 'featured-toast', cookbookId: 'toast', quality: 1 },
      { id: 'other-fries', cookbookId: 'fries', quality: 1 },
    ]);
    return {
      ...initial,
      ...overrides,
      restaurant: { ...initial.restaurant, ...(overrides.restaurant || {}) },
    };
  }

  it('selects, replaces and clears one active dish by identity', () => {
    const initial = twoDishState();
    const selected = gameReducer(initial, {
      type: 'SET_FEATURED_DISH', id: 'featured-toast',
    });
    expect(selected.restaurant.featuredDishId).toBe('featured-toast');

    const replaced = gameReducer(selected, {
      type: 'SET_FEATURED_DISH', id: 'other-fries',
    });
    expect(replaced.restaurant.featuredDishId).toBe('other-fries');
    expect(gameReducer(replaced, {
      type: 'SET_FEATURED_DISH', id: 'other-fries',
    })).toBe(replaced);

    const cleared = gameReducer(replaced, { type: 'SET_FEATURED_DISH', id: null });
    expect(cleared.restaurant).not.toHaveProperty('featuredDishId');
  });

  it.each([
    ['missing dish', 'missing-dish'],
    ['unlocked drink', 'water'],
    ['empty ID', ''],
    ['non-string ID', 42],
    ['undefined ID', undefined],
  ])('ignores a %s selection without changing state', (_label, id) => {
    const initial = twoDishState();
    expect(gameReducer(initial, { type: 'SET_FEATURED_DISH', id })).toBe(initial);
  });

  it('clears the featured identity when its selected dish is removed', () => {
    const state = twoDishState({ restaurant: { featuredDishId: 'featured-toast' } });

    const next = gameReducer(state, { type: 'REMOVE_DISH', id: 'featured-toast' });

    expect(next.dishes.some(dish => dish.id === 'featured-toast')).toBe(false);
    expect(next.restaurant).not.toHaveProperty('featuredDishId');
  });

  it('allows a suspended or thresholded dish to remain featured and blocks changes at career decision', () => {
    const initial = twoDishState({
      restaurant: {
        suspendedDishIds: ['featured-toast'],
        menuSalesThresholds: [{ kind: 'dish', id: 'featured-toast', threshold: 1 }],
      },
    });
    const selected = gameReducer(initial, {
      type: 'SET_FEATURED_DISH', id: 'featured-toast',
    });
    expect(selected.restaurant.featuredDishId).toBe('featured-toast');

    const pending = { ...selected, careerRun: { needsDecision: true } };
    expect(gameReducer(pending, { type: 'SET_FEATURED_DISH', id: 'other-fries' })).toBe(pending);
  });
});

describe('gameReducer rushed dish action', () => {
  function rushableState() {
    const initial = createInitialState();
    const dishId = initial.dishes[0].id;
    const serviceItemIds = ['rush-ticket-a', 'rush-ticket-b'];
    return {
      ...initial,
      customers: serviceItemIds.map((serviceItemId, index) => ({
        id: `rush-guest-${index}`,
        dishId,
        foodOutcome: 'pending',
        foodDeadlineAt: 200,
        foodPatienceBudget: 30,
      })),
      serviceItems: serviceItemIds.map((id, index) => ({
        id,
        customerId: `rush-guest-${index}`,
        kind: 'dish',
        menuItemId: dishId,
        state: 'ordered',
      })),
    };
  }

  it('sets a rushable dish ticket by service-item identity', () => {
    const initial = rushableState();

    const selected = gameReducer(initial, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-a',
    });

    expect(selected.restaurant.rushedDishId).toBe('rush-ticket-a');
  });

  it('replaces the selected ticket with another rushable dish', () => {
    const initial = rushableState();
    const selected = gameReducer(initial, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-a',
    });

    const replaced = gameReducer(selected, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-b',
    });

    expect(replaced.restaurant.rushedDishId).toBe('rush-ticket-b');
  });

  it('keeps the current rush selection when a replacement is invalid', () => {
    const initial = rushableState();
    const selected = gameReducer(initial, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-b',
    });

    expect(gameReducer(selected, {
      type: 'SET_RUSH_DISH', serviceItemId: 'missing-ticket',
    })).toBe(selected);
  });

  it('clears the optional rush selection with a null service-item ID', () => {
    const initial = rushableState();
    const selected = gameReducer(initial, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-a',
    });

    const cleared = gameReducer(selected, {
      type: 'SET_RUSH_DISH', serviceItemId: null,
    });

    expect(cleared.restaurant).not.toHaveProperty('rushedDishId');
  });

  it('blocks rush changes while a career decision is pending', () => {
    const state = { ...rushableState(), careerRun: { needsDecision: true } };

    expect(gameReducer(state, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-a',
    })).toBe(state);
  });

  it('clears an expired rush target at the simulation tick boundary without retargeting another guest', () => {
    const startingState = rushableState();
    const initial = {
      ...startingState,
      customers: startingState.customers.map((customer, index) => index === 1
        ? { ...customer, foodDeadlineAt: 300 }
        : customer),
    };
    const selected = gameReducer(initial, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-a',
    });
    const expired = expireFoodPatience(selected, 200);

    expect(expired.restaurant.rushedDishId).toBe('rush-ticket-a');
    expect(expired.customers[0].foodOutcome).toBe('cancelled');
    expect(expired.customers[1].foodOutcome).toBe('pending');

    const reconciled = gameReducer(selected, { type: 'TICK', nextState: expired });

    expect(reconciled.restaurant).not.toHaveProperty('rushedDishId');
    expect(reconciled.customers).toEqual(expired.customers);
    expect(reconciled.serviceItems).toEqual(expired.serviceItems);
    expect(reconciled.serviceItems.some(item => item.id === 'rush-ticket-b')).toBe(true);
  });

  it('reconciles a non-tick state replacement without cancelling food or selecting a different ticket', () => {
    const initial = rushableState();
    const selected = gameReducer(initial, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-a',
    });
    const changed = {
      ...selected,
      serviceItems: selected.serviceItems.map(item => item.id === 'rush-ticket-a'
        ? { ...item, state: 'preparing' }
        : item),
    };

    const reconciled = gameReducer(selected, { type: 'LOAD_STATE', state: changed });

    expect(reconciled.restaurant).not.toHaveProperty('rushedDishId');
    expect(reconciled.customers[0].foodOutcome).toBe('pending');
    expect(reconciled.serviceItems[0]).toMatchObject({ id: 'rush-ticket-a', state: 'preparing' });
    expect(reconciled.serviceItems[1]).toMatchObject({ id: 'rush-ticket-b', state: 'ordered' });
  });

  it('clears a stale rush target when the ticket has entered a batch without mirrored staff assignment', () => {
    const initial = rushableState();
    const selected = gameReducer(initial, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-a',
    });
    const batched = {
      ...selected,
      serviceItems: selected.serviceItems.map(item => item.id === 'rush-ticket-a'
        ? { ...item, batchId: 'batch-1' }
        : item),
    };

    const reconciled = gameReducer(selected, { type: 'LOAD_STATE', state: batched });

    expect(reconciled.restaurant).not.toHaveProperty('rushedDishId');
    expect(reconciled.serviceItems[0]).toMatchObject({
      id: 'rush-ticket-a', state: 'ordered', batchId: 'batch-1',
    });
    expect(reconciled.serviceItems[0].assignedStaffId).toBeUndefined();
  });

  it('clears a stale rush target when an active batch lists the ticket without an item batch marker', () => {
    const initial = rushableState();
    const selected = gameReducer(initial, {
      type: 'SET_RUSH_DISH', serviceItemId: 'rush-ticket-a',
    });
    const batched = {
      ...selected,
      cookingBatches: [{
        id: 'batch-1', serviceItemIds: ['rush-ticket-a'], status: 'reserved',
      }],
    };

    const reconciled = gameReducer(selected, { type: 'LOAD_STATE', state: batched });

    expect(reconciled.restaurant).not.toHaveProperty('rushedDishId');
    expect(reconciled.serviceItems[0]).toMatchObject({
      id: 'rush-ticket-a', state: 'ordered',
    });
    expect(reconciled.serviceItems[0]).not.toHaveProperty('batchId');
  });
});

describe('GameProvider bulk menu resume action', () => {
  it('clears both manual suspension lists atomically without changing menu policy or in-flight state', () => {
    const initial = createInitialState();
    const snapshot = createDishOrderSnapshot({
      ...initial.dishes[0], cookbookId: 'toast', masteryPerk: null,
    }, { serviceItemId: 'resume-order', orderedAt: 100 });
    const customer = { id: 'committed-guest', dishId: 'starter-toast', dishOrderSnapshot: snapshot };
    const customers = [customer];
    const serviceItem = {
      id: 'resume-order', kind: 'dish', dishOrderSnapshot: { ...snapshot },
    };
    const serviceItems = [serviceItem];
    const menuSales = {
      day: 1,
      dishes: [{ key: 'stale-dish', count: 4 }],
      drinks: [{ key: 'water', count: 2 }],
    };
    const menuSalesThresholds = [
      { kind: 'dish', id: 'stale-dish', threshold: 9 },
      { kind: 'drink', id: 'water', threshold: 3 },
    ];
    const navigationFault = { kind: 'existing-navigation-fault' };
    const state = {
      ...initial,
      restaurant: {
        ...initial.restaurant,
        suspendedDishIds: ['stale-dish', 'starter-toast'],
        suspendedDrinkIds: ['water', 'stale-drink'],
        menuSalesThresholds,
        walkInsPaused: true,
      },
      customers,
      serviceItems,
      menuSales,
      navigationFault,
    };

    const next = gameReducer(state, { type: 'RESUME_ALL_MENU_ITEMS' });

    expect(next).not.toBe(state);
    expect(next.restaurant.suspendedDishIds).toEqual([]);
    expect(next.restaurant.suspendedDrinkIds).toEqual([]);
    expect(next.restaurant.menuSalesThresholds).toBe(menuSalesThresholds);
    expect(next.restaurant.walkInsPaused).toBe(true);
    expect(next.dishes).toBe(state.dishes);
    expect(next.unlockedDrinkIds).toBe(state.unlockedDrinkIds);
    expect(next.menuSales).toBe(menuSales);
    expect(next.menuSales.dishes).toEqual([{ key: 'stale-dish', count: 4 }]);
    expect(next.customers).toBe(customers);
    expect(next.customers[0]).toBe(customer);
    expect(next.customers[0].dishOrderSnapshot).toBe(snapshot);
    expect(next.serviceItems).toBe(serviceItems);
    expect(next.serviceItems[0]).toBe(serviceItem);
    expect(next.navigationFault).toBe(navigationFault);
  });

  it('clears only the populated kind and preserves the empty counterpart', () => {
    const initial = createInitialState();
    const emptyDrinkIds = [];
    const state = {
      ...initial,
      restaurant: {
        ...initial.restaurant,
        suspendedDishIds: ['stale-dish'],
        suspendedDrinkIds: emptyDrinkIds,
      },
    };

    const next = gameReducer(state, { type: 'RESUME_ALL_MENU_ITEMS' });

    expect(next.restaurant.suspendedDishIds).toEqual([]);
    expect(next.restaurant.suspendedDrinkIds).toBe(emptyDrinkIds);
    expect(next.dishes).toBe(state.dishes);
  });

  it('returns the identical state when both suspension lists are absent or empty', () => {
    const initial = createInitialState();
    const absent = {
      ...initial,
      restaurant: { ...initial.restaurant },
    };
    const emptyDishIds = [];
    const emptyDrinkIds = [];
    const empty = {
      ...initial,
      restaurant: {
        ...initial.restaurant,
        suspendedDishIds: emptyDishIds,
        suspendedDrinkIds: emptyDrinkIds,
      },
    };

    expect(gameReducer(absent, { type: 'RESUME_ALL_MENU_ITEMS' })).toBe(absent);
    expect(gameReducer(empty, { type: 'RESUME_ALL_MENU_ITEMS' })).toBe(empty);
    expect(empty.restaurant.suspendedDishIds).toBe(emptyDishIds);
    expect(empty.restaurant.suspendedDrinkIds).toBe(emptyDrinkIds);
  });

  it('is blocked while a career decision is pending', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      careerRun: { needsDecision: true },
      restaurant: {
        ...initial.restaurant,
        suspendedDishIds: ['starter-toast'],
        suspendedDrinkIds: ['water'],
      },
    };

    expect(gameReducer(state, { type: 'RESUME_ALL_MENU_ITEMS' })).toBe(state);
  });
});

describe('GameProvider menu sales threshold action', () => {
  beforeEach(() => localStorage.clear());

  it('sets, clears and idempotently preserves policies without reconciling sales or committed orders', () => {
    const initial = createInitialState();
    const snapshot = createDishOrderSnapshot({
      ...initial.dishes[0], cookbookId: 'toast', masteryPerk: null,
    }, { serviceItemId: 'threshold-order', orderedAt: 100 });
    const game = renderReducer({
      restaurant: {
        suspendedDishIds: ['starter-toast'],
        menuSalesThresholds: [
          { kind: 'dish', id: 'stale-dish', threshold: 9 },
        ],
      },
      customers: [{ id: 'committed-guest', dishId: 'starter-toast', dishOrderSnapshot: snapshot }],
      serviceItems: [{ id: 'threshold-order', kind: 'dish', dishOrderSnapshot: { ...snapshot } }],
      menuSales: {
        day: 1, dishes: [{ key: 'starter-toast', count: 2 }], drinks: [],
      },
    });
    const before = game.state;

    game.dispatch({ type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'starter-toast', threshold: 3 });

    expect(game.state.restaurant.menuSalesThresholds).toEqual([
      { kind: 'dish', id: 'stale-dish', threshold: 9 },
      { kind: 'dish', id: 'starter-toast', threshold: 3 },
    ]);
    expect(game.state.restaurant.suspendedDishIds).toBe(before.restaurant.suspendedDishIds);
    expect(game.state.dishes).toBe(before.dishes);
    expect(game.state.menuSales).toBe(before.menuSales);
    expect(game.state.customers).toBe(before.customers);
    expect(game.state.customers[0].dishOrderSnapshot).toBe(snapshot);
    expect(game.state.serviceItems).toBe(before.serviceItems);
    expect(game.state.serviceItems[0].dishOrderSnapshot).toEqual(snapshot);
    const setDish = game.state;

    game.dispatch({ type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'starter-toast', threshold: 3 });
    expect(game.state).toBe(setDish);

    game.dispatch({ type: 'SET_MENU_SALES_THRESHOLD', kind: 'drink', id: 'water', threshold: 3 });
    expect(game.state.restaurant.menuSalesThresholds).toEqual([
      { kind: 'dish', id: 'stale-dish', threshold: 9 },
      { kind: 'dish', id: 'starter-toast', threshold: 3 },
      { kind: 'drink', id: 'water', threshold: 3 },
    ]);
    game.dispatch({ type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'starter-toast', threshold: null });
    expect(game.state.restaurant.menuSalesThresholds).toEqual([
      { kind: 'dish', id: 'stale-dish', threshold: 9 },
      { kind: 'drink', id: 'water', threshold: 3 },
    ]);
    const cleared = game.state;
    game.dispatch({ type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'starter-toast', threshold: null });
    expect(game.state).toBe(cleared);
    expect(game.state.restaurant.suspendedDishIds).toEqual(['starter-toast']);
  });

  it.each([undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1, '3', null].filter(value => value !== null))(
    'rejects invalid non-clear threshold values %s unchanged', threshold => {
      const state = createInitialState();
      expect(gameReducer(state, {
        type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'starter-toast', threshold,
      })).toBe(state);
    },
  );

  it('requires an exact active target and refuses malformed or duplicate existing policy data', () => {
    const state = createInitialState();
    const action = (kind, id) => ({
      type: 'SET_MENU_SALES_THRESHOLD', kind, id, threshold: 2,
    });
    expect(gameReducer(state, action('dish', 'missing'))).toBe(state);
    expect(gameReducer(state, action('side', 'starter-toast'))).toBe(state);
    expect(gameReducer(state, action('drink', 'tea'))).toBe(state);
    const duplicateWater = { ...state, unlockedDrinkIds: ['water', 'water'] };
    expect(gameReducer(duplicateWater, action('drink', 'water'))).toBe(duplicateWater);
    const nonCanonicalDrink = { ...state, unlockedDrinkIds: ['water', 'boba'] };
    expect(gameReducer(nonCanonicalDrink, action('drink', 'boba'))).toBe(nonCanonicalDrink);

    const duplicateDish = {
      ...state,
      dishes: [...state.dishes, { ...state.dishes[0], id: 'starter-toast' }],
    };
    expect(gameReducer(duplicateDish, action('dish', 'starter-toast'))).toBe(duplicateDish);
    const duplicatePolicy = {
      ...state,
      restaurant: {
        ...state.restaurant,
        menuSalesThresholds: [
          { kind: 'dish', id: 'starter-toast', threshold: 2 },
          { kind: 'dish', id: 'starter-toast', threshold: 3 },
        ],
      },
    };
    expect(gameReducer(duplicatePolicy, action('dish', 'starter-toast'))).toBe(duplicatePolicy);
  });

  it('sets independent thresholds for an authored dish and an unlocked drink', () => {
    const initial = createInitialState();
    const dish = gameReducer(initial, {
      type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'starter-toast', threshold: 2,
    });
    const both = gameReducer(dish, {
      type: 'SET_MENU_SALES_THRESHOLD', kind: 'drink', id: 'water', threshold: 2,
    });
    expect(both.restaurant.menuSalesThresholds).toEqual([
      { kind: 'dish', id: 'starter-toast', threshold: 2 },
      { kind: 'drink', id: 'water', threshold: 2 },
    ]);
  });

  it('keeps threshold mutations behind the career gate and out of unrelated navigation repair', () => {
    const locked = {
      ...createInitialState(), careerRun: { needsDecision: true },
    };
    expect(gameReducer(locked, {
      type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'starter-toast', threshold: 2,
    })).toBe(locked);

    const initial = createInitialState();
    const staff = initial.staff.map((worker, index) => index === 0
      ? { ...worker, x: Number.NaN }
      : worker);
    const faulted = { ...initial, staff, navigationFault: { issues: ['existing'] } };
    const next = gameReducer(faulted, {
      type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'starter-toast', threshold: 2,
    });
    expect(next).not.toBe(faulted);
    expect(next.restaurant.menuSalesThresholds).toEqual([
      { kind: 'dish', id: 'starter-toast', threshold: 2 },
    ]);
    expect(next.staff).toBe(staff);
    expect(Number.isNaN(next.staff[0].x)).toBe(true);
  });
});

describe('GameProvider per-dish backlog cap action', () => {
  it('sets, clears and leaves committed orders untouched', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      customers: [
        { id: 'committed', dishId: 'starter-toast', foodOutcome: 'pending' },
        { id: 'committed-2', dishId: 'starter-toast', foodOutcome: 'pending' },
        { id: 'committed-3', dishId: 'starter-toast', foodOutcome: 'pending' },
      ],
      serviceItems: [1, 2, 3].map(index => ({
        id: `order-${index}`, customerId: index === 1 ? 'committed' : `committed-${index}`,
        kind: 'dish', menuItemId: 'starter-toast', state: 'ordered',
      })),
      restaurant: {
        ...initial.restaurant,
        suspendedDishIds: ['starter-toast'],
        dishBacklogCaps: [{ id: 'stale-dish', cap: 7 }],
      },
    };

    const capped = gameReducer(state, {
      type: 'SET_DISH_BACKLOG_CAP', id: 'starter-toast', cap: 2,
    });

    expect(capped.restaurant.dishBacklogCaps).toEqual([
      { id: 'stale-dish', cap: 7 }, { id: 'starter-toast', cap: 2 },
    ]);
    expect(capped.restaurant.suspendedDishIds).toBe(state.restaurant.suspendedDishIds);
    expect(capped.customers).toBe(state.customers);
    expect(capped.serviceItems).toBe(state.serviceItems);
    expect(gameReducer(capped, {
      type: 'SET_DISH_BACKLOG_CAP', id: 'starter-toast', cap: 2,
    })).toBe(capped);

    const cleared = gameReducer(capped, {
      type: 'SET_DISH_BACKLOG_CAP', id: 'starter-toast', cap: null,
    });
    expect(cleared.restaurant.dishBacklogCaps).toEqual([{ id: 'stale-dish', cap: 7 }]);
    expect(gameReducer(cleared, {
      type: 'SET_DISH_BACKLOG_CAP', id: 'starter-toast', cap: null,
    })).toBe(cleared);
  });

  it.each([undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1, '3'])(
    'rejects invalid non-clear cap values %s unchanged', cap => {
      const state = createInitialState();
      expect(gameReducer(state, {
        type: 'SET_DISH_BACKLOG_CAP', id: 'starter-toast', cap,
      })).toBe(state);
    },
  );

  it('requires an exact active dish and refuses malformed or duplicate existing cap data', () => {
    const state = createInitialState();
    const action = (id, cap = 2) => ({ type: 'SET_DISH_BACKLOG_CAP', id, cap });
    expect(gameReducer(state, action('missing'))).toBe(state);
    expect(gameReducer(state, action(''))).toBe(state);
    const duplicateDish = {
      ...state, dishes: [...state.dishes, { ...state.dishes[0] }],
    };
    expect(gameReducer(duplicateDish, action('starter-toast'))).toBe(duplicateDish);

    const malformed = {
      ...state,
      restaurant: { ...state.restaurant, dishBacklogCaps: 'bad' },
    };
    expect(gameReducer(malformed, action('starter-toast'))).toBe(malformed);
    const duplicate = {
      ...state,
      restaurant: {
        ...state.restaurant,
        dishBacklogCaps: [
          { id: 'starter-toast', cap: 2 }, { id: 'starter-toast', cap: 3 },
        ],
      },
    };
    expect(gameReducer(duplicate, action('starter-toast'))).toBe(duplicate);
  });

  it('clears a removed dish cap while preserving caps for unrelated IDs', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      restaurant: {
        ...initial.restaurant,
        dishBacklogCaps: [
          { id: 'starter-toast', cap: 2 }, { id: 'stale-dish', cap: 4 },
        ],
      },
    };

    const removed = gameReducer(state, { type: 'REMOVE_DISH', id: 'starter-toast' });

    expect(removed.restaurant.dishBacklogCaps).toEqual([{ id: 'stale-dish', cap: 4 }]);
  });
});

describe('GameProvider staff actions', () => {
  beforeEach(() => localStorage.clear());

  it('starts fresh rather than installing a local save with invalid fixture geometry', () => {
    const saved = createInitialState();
    saved.restaurant.funds = 999;
    saved.cashierStations[0].w = -1;
    const serialized = JSON.stringify(saved);
    localStorage.setItem('restaurant-sim-save', serialized);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      render(<GameProvider><ItemHarness /></GameProvider>);
      expect(screen.getByTestId('funds')).toHaveTextContent('600');
      expect(localStorage.getItem('restaurant-sim-save')).toBe(serialized);
    } finally {
      warning.mockRestore();
    }
  });

  it('shows repository geometry rejection without replacing the current game', async () => {
    const saved = createInitialState();
    saved.restaurant.funds = 999;
    saved.cashierStations[0].w = -1;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true, json: async () => ({ state: saved, filename: 'invalid.json' }),
    });
    const current = {};
    try {
      render(<GameProvider><ReducerHarness current={current} /><SettingsMenu isOpen /></GameProvider>);
      const before = current.state;
      await act(async () => screen.getByRole('button', { name: 'Load game' }).click());
      expect(screen.getByRole('status')).toHaveTextContent('Invalid saved navigation geometry');
      expect(current.state).toBe(before);
      expect(current.state.restaurant.funds).toBe(600);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('hydrates the current version without runtime state', () => {
    const game = renderReducer({ version: createInitialState().version, restaurant: { funds: 999 },
      movementCoordinator: { requests: { counterfeit: true } } });
    expect(game.state.version).toBe(createInitialState().version);
    expect(game.state.restaurant.funds).toBe(999);
    expect(game.state.movementCoordinator.requests).toEqual(new Map());
  });

  it.each([10])('ignores old version %s saves and starts fresh without deleting the saved JSON', version => {
    const saved = { ...createInitialState(), version, restaurant: { funds: 999 } };
    localStorage.setItem('restaurant-sim-save', JSON.stringify(saved));

    render(<GameProvider><ItemHarness /></GameProvider>);

    expect(screen.getByTestId('funds')).toHaveTextContent('600');
    expect(localStorage.getItem('restaurant-sim-save')).toBe(JSON.stringify(saved));
  });

  it('keeps an incompatible-save notice until dismissed despite normal and career autosaves', () => {
    const fresh = createInitialState();
    const saved = { ...fresh, version: SAVE_VERSION - 1,
      restaurant: { ...fresh.restaurant, funds: 999 } };
    const serialized = JSON.stringify(saved);
    localStorage.setItem('restaurant-sim-save', serialized);
    const current = {};

    render(<GameProvider><ReducerHarness current={current} /></GameProvider>);

    expect(current.state.restaurant.funds).toBe(fresh.restaurant.funds);
    expect(current.state.cookbook.entries.toast.owned).toBe(true);
    expect(current.state).not.toHaveProperty('startupNotice');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your previous save is incompatible with the new cookbook progression. A new game has been started.',
    );
    expect(localStorage.getItem('restaurant-sim-save')).toBe(serialized);

    act(() => fireEvent(window, new Event('beforeunload')));
    act(() => current.dispatch({ type: 'START_CAREER', scenarioId: 'opening-week',
      runId: 'notice-test-run', confirmedReplace: true }));

    expect(JSON.parse(localStorage.getItem('restaurant-sim-save')).version).toBe(SAVE_VERSION);
    expect(screen.getByRole('status')).toHaveTextContent(/previous save is incompatible/);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('renames only the selected staff member', () => {
    render(
      <GameProvider>
        <StaffNameHarness />
      </GameProvider>,
    );

    act(() => screen.getByRole('button', { name: 'Rename starter' }).click());

    expect(screen.getByText('Matteo')).toBeInTheDocument();
  });

  it.each([
    ['null', null],
    ['object', {}],
    ['number', 42],
    ['blank', '   '],
    ['empty', ''],
  ])('ignores a %s staff name atomically', (_label, name) => {
    const game = renderReducer();
    const before = game.state;

    game.dispatch({ type: 'RENAME_STAFF', id: 'starter-cook', name });

    expect(game.state).toBe(before);
  });

  it('ignores a rename for an unknown staff target atomically', () => {
    const game = renderReducer();
    const before = game.state;

    game.dispatch({ type: 'RENAME_STAFF', id: 'missing', name: 'Ada' });

    expect(game.state).toBe(before);
  });

  it('trims a valid staff name before storing it', () => {
    const game = renderReducer();

    game.dispatch({ type: 'RENAME_STAFF', id: 'starter-cook', name: ' Ada ' });

    const result = game.state;
    expect(result.staff[0].name).toBe('Ada');
  });

  it('updates only the selected staff salary', () => {
    render(
      <GameProvider>
        <StaffNameHarness />
      </GameProvider>,
    );

    act(() => screen.getByRole('button', { name: 'Raise starter' }).click());

    expect(screen.getByText('$240')).toBeInTheDocument();
  });

  it('rejects invalid salary adjustments and missing staff targets', () => {
    const game = renderReducer();

    game.dispatch({ type: 'SET_STAFF_SALARY', id: 'starter-cook', salary: -1 });
    game.dispatch({ type: 'SET_STAFF_SALARY', id: 'starter-cook', salary: Number.POSITIVE_INFINITY });
    game.dispatch({ type: 'SET_STAFF_SALARY', id: 'missing', salary: 250 });

    expect(game.state.staff.find(staff => staff.id === 'starter-cook').salary).toBe(200);
    expect(game.state.staff).toHaveLength(5);
  });

  it('preserves raise-only salary adjustment semantics', () => {
    const game = renderReducer();

    game.dispatch({ type: 'SET_STAFF_SALARY', id: 'starter-cook', salary: 190 });

    expect(game.state.staff.find(staff => staff.id === 'starter-cook').salary).toBe(200);
  });

  it('hires a janitor through the reducer at the authoritative $120 salary', () => {
    const game = renderReducer({ restaurant: { funds: 500 } });

    game.dispatch({
      type: 'HIRE_STAFF',
      staff: { id: 'janitor-1', name: 'June', role: 'janitor', salary: 999, skill: 1, morale: 80 },
    });

    expect(game.state.restaurant.funds).toBe(380);
    expect(game.state.staff.at(-1)).toMatchObject({ role: 'janitor', salary: 120 });
  });

  it('hires beyond the legacy seven-staff capacity while charging each authoritative salary', () => {
    const game = renderReducer({ restaurant: { funds: 450 } });
    const makeStaff = id => ({ id, name: id, role: 'waiter', skill: 1, morale: 80, salary: 1 });

    game.dispatch({ type: 'HIRE_STAFF', staff: makeStaff('sixth') });
    game.dispatch({ type: 'HIRE_STAFF', staff: makeStaff('seventh') });
    game.dispatch({ type: 'HIRE_STAFF', staff: makeStaff('eighth') });

    expect(game.state.staff).toHaveLength(8);
    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.staff.slice(-3).map(staff => staff.salary)).toEqual([150, 150, 150]);
  });

  it('accepts an exact-salary hire without requiring spare funds', () => {
    const game = renderReducer({ restaurant: { funds: 120 } });

    game.dispatch({
      type: 'HIRE_STAFF',
      staff: { id: 'janitor-exact', name: 'June', role: 'janitor', salary: 0, skill: 1, morale: 80 },
    });

    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.staff.at(-1)).toMatchObject({ role: 'janitor', salary: 120 });
  });

  it('gives every hire fresh all-work duty defaults instead of accepting caller runtime state', () => {
    const game = renderReducer({ restaurant: { funds: 300 } });
    const forgedSchedule = Array.from({ length: 48 }, () => 'rest');

    game.dispatch({
      type: 'HIRE_STAFF',
      staff: {
        id: 'hired-one', name: 'June', role: 'waiter', skill: 1, morale: 80,
        schedule: forgedSchedule, effectiveDuty: 'rest', task: { type: 'fake' },
      },
    });
    game.dispatch({
      type: 'HIRE_STAFF',
      staff: { id: 'hired-two', name: 'Jules', role: 'waiter', skill: 1, morale: 80 },
    });

    const first = game.state.staff.find(staff => staff.id === 'hired-one');
    const second = game.state.staff.find(staff => staff.id === 'hired-two');
    expect(first).toMatchObject({ salary: 150, effectiveDuty: 'work', dutyPhase: 'available', task: null });
    expect(first.schedule).toEqual(Array.from({ length: 48 }, () => 'work'));
    expect(first.schedule).not.toBe(second.schedule);
    first.schedule[0] = 'rest';
    expect(second.schedule[0]).toBe('work');
  });

  it('rejects a hire when every safe floor position is occupied without changing funds or staff', () => {
    const initial = makeNoSafeHireState();
    const game = renderReducer(initial);
    const before = game.state;
    const beforeStaff = before.staff.map(worker => ({ ...worker }));
    const funds = before.restaurant.funds;

    game.dispatch({
      type: 'HIRE_STAFF',
      staff: { id: 'blocked-hire-attempt', name: 'No Space', role: 'cook', salary: 1 },
    });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(funds);
    expect(game.state.staff).toEqual(beforeStaff);
  });

  it('accepts only a complete cyclic staff schedule and copies the caller array', () => {
    const game = renderReducer();
    const validSchedule = Array.from({ length: 48 }, (_, index) =>
      index >= 10 && index < 24 ? 'pto' : 'work');

    game.dispatch({ type: 'SET_STAFF_SCHEDULE', id: 'starter-cook', schedule: validSchedule });

    const worker = game.state.staff.find(staff => staff.id === 'starter-cook');
    expect(worker.schedule).toEqual(validSchedule);
    expect(worker.schedule).not.toBe(validSchedule);
    expect(worker).toMatchObject({ effectiveDuty: 'work', dutyPhase: 'available' });
    validSchedule[0] = 'rest';
    expect(worker.schedule[0]).toBe('work');
  });

  it('rejects invalid staff schedules atomically', () => {
    const game = renderReducer();
    const before = game.state;
    const short = Array.from({ length: 47 }, () => 'work');
    const badMode = Array.from({ length: 48 }, () => 'work');
    badMode[0] = 'break';
    const shortPto = Array.from({ length: 48 }, (_, index) =>
      index < 13 ? 'pto' : 'work');

    for (const schedule of [short, badMode, shortPto]) {
      game.dispatch({ type: 'SET_STAFF_SCHEDULE', id: 'starter-cook', schedule });
      expect(game.state).toBe(before);
    }
    game.dispatch({ type: 'SET_STAFF_SCHEDULE', id: 'missing', schedule: badMode });
    expect(game.state).toBe(before);
  });

  it('moves staff through the guarded reducer action without accepting an invalid destination', () => {
    const game = renderReducer();
    const before = game.state;

    game.dispatch({ type: 'MOVE_STAFF', id: 'starter-cook', x: 500, y: 300 });
    expect(game.state.staff.find(staff => staff.id === 'starter-cook')).toMatchObject({ x: 500, y: 300 });

    const moved = game.state;
    game.dispatch({ type: 'MOVE_STAFF', id: 'starter-cook', x: Number.NaN, y: 300 });
    expect(game.state).toBe(moved);
    expect(game.state).not.toBe(before);
  });

  it('keeps a cashier assignment when its waiter is moved', () => {
    const game = renderReducer();

    game.dispatch({ type: 'MOVE_STAFF', id: 'starter-cashier-waiter', x: 500, y: 300 });

    expect(game.state.cashierStations[0]).toMatchObject({ assignedStaffId: 'starter-cashier-waiter' });
    expect(game.state.staff.find(staff => staff.id === 'starter-cashier-waiter'))
      .toMatchObject({ x: 500, y: 300, role: 'waiter', salary: 150 });
  });
});

describe('GameProvider furniture actions', () => {
  beforeEach(() => localStorage.clear());

  it('rejects the obsolete free table action without changing state', () => {
    const state = createInitialState();

    expect(gameReducer(state, { type: 'ADD_TABLE', x: 100, y: 100 })).toBe(state);
  });

  it('buys tables and chairs while deducting their item prices', () => {
    render(<GameProvider><ItemHarness /></GameProvider>);

    act(() => screen.getByRole('button', { name: 'Buy table' }).click());
    expect(screen.getByTestId('funds')).toHaveTextContent('300');
    expect(screen.getByTestId('table-count')).toHaveTextContent('5');

    act(() => screen.getByRole('button', { name: 'Buy chair' }).click());
    expect(screen.getByTestId('funds')).toHaveTextContent('250');
    expect(screen.getByTestId('chair-count')).toHaveTextContent('13');
  });

  it('refunds half the chair price when selling selected furniture', () => {
    render(<GameProvider><ItemHarness /></GameProvider>);

    act(() => screen.getByRole('button', { name: 'Sell chair' }).click());

    expect(screen.getByTestId('funds')).toHaveTextContent('625');
    expect(screen.getByTestId('chair-count')).toHaveTextContent('11');
  });

  it('moves a free dishwasher, preserves invalid overlaps, and refunds an idle automatic station', () => {
    const game = renderReducer({ washStations: [{ id: 'wash2', type: 'automatic', x: 300, y: 120, w: 40, h: 40 }] });
    game.dispatch({ type: 'MOVE_WASH_STATION', id: 'wash2', x: 500, y: 300 });
    expect(game.state.washStations[0]).toMatchObject({ x: 500, y: 300 });
    game.dispatch({ type: 'MOVE_WASH_STATION', id: 'wash2', x: game.state.tables[0].x, y: game.state.tables[0].y });
    expect(game.state.washStations[0]).toMatchObject({ x: 500, y: 300 });
    game.dispatch({ type: 'SELL_ITEMS', items: [{ type: 'washStation', id: 'wash2' }] });
    expect(game.state.washStations).toEqual([]);
    expect(game.state.restaurant.funds).toBe(1600);
  });

  it('blocks a manual wash station from being sold', () => {
    const station = { id: 'wash2', type: 'manual', x: 300, y: 120, w: 40, h: 40 };
    const game = renderReducer({ washStations: [station] });

    game.dispatch({ type: 'SELL_ITEMS', items: [{ type: 'washStation', id: 'wash2' }] });

    expect(game.state.washStations).toEqual([station]);
    expect(game.state.restaurant.funds).toBe(600);
  });

  it.each(['queued_for_wash', 'washing'])('blocks an automatic wash station with %s work from being sold', state => {
    const station = { id: 'wash2', type: 'automatic', x: 300, y: 120, w: 40, h: 40 };
    const game = renderReducer({
      washStations: [station],
      serviceItems: [{ id: 'dirty', washStationId: 'wash2', state }],
    });

    game.dispatch({ type: 'SELL_ITEMS', items: [{ type: 'washStation', id: 'wash2' }] });

    expect(game.state.washStations).toEqual([station]);
    expect(game.state.restaurant.funds).toBe(600);
  });

  it.each(['queued_for_wash', 'washing'])('rejects moving a busy automatic wash station with %s work', state => {
    const game = renderReducer({
      washStations: [{ id: 'wash2', type: 'automatic', x: 300, y: 120, w: 40, h: 40 }],
      serviceItems: [{ id: 'dirty', washStationId: 'wash2', washStartedAt: 10, state }],
    });
    const before = game.state;

    game.dispatch({ type: 'MOVE_WASH_STATION', id: 'wash2', x: 500, y: 300 });

    expect(game.state).toBe(before);
  });

  it.each([
    ['couch', 400, [
      { index: 0, reservedBy: null, occupiedBy: null },
      { index: 1, reservedBy: null, occupiedBy: null },
    ]],
    ['breakBench', 500, [
      { index: 0, reservedBy: null, occupiedBy: null },
      { index: 1, reservedBy: null, occupiedBy: null },
      { index: 2, reservedBy: null, occupiedBy: null },
    ]],
    ['arcade', 800, [{ index: 0, reservedBy: null, occupiedBy: null }]],
    ['bed', 500, [{ index: 0, reservedBy: null, occupiedBy: null }]],
  ])('sells an idle %s at its canonical half-price refund', (type, price, slots) => {
    const amenity = { id: 'amenity1', type, x: 500, y: 300, rotation: 0, slots };
    const game = renderReducer({ restaurant: { funds: 600 }, staffAmenities: [amenity] });

    game.dispatch({ type: 'SELL_ITEMS', items: [{ type: 'staffAmenity', id: 'amenity1' }] });

    expect(game.state.restaurant.funds).toBe(600 + Math.round(price * 0.5));
    expect(game.state.staffAmenities).toEqual([]);
  });

  it('rejects a sale batch atomically when any selected fixture is protected or stale', () => {
    const staff = createInitialState().staff.map(worker => worker.id === 'starter-cook'
      ? {
          ...worker,
          amenityUse: { amenityId: 'amenity1', slotIndex: 0, phase: 'reserved' },
        }
      : worker);
    const game = renderReducer({
      restaurant: { funds: 600 },
      staff,
      washStations: [{ id: 'auto', type: 'automatic', level: 1, x: 500, y: 120 }],
      staffAmenities: [{
        id: 'amenity1', type: 'couch', x: 500, y: 300, rotation: 0,
        slots: [
          { index: 0, reservedBy: 'starter-cook', occupiedBy: null },
          { index: 1, reservedBy: null, occupiedBy: null },
        ],
      }],
      serviceItems: [{ id: 'dirty', state: 'queued_for_wash', washStationId: 'auto' }],
    });
    const before = game.state;

    game.dispatch({ type: 'SELL_ITEMS', items: [
      { type: 'washStation', id: 'auto' },
      { type: 'staffAmenity', id: 'amenity1' },
    ] });
    expect(game.state).toBe(before);

    game.dispatch({ type: 'SELL_ITEMS', items: [
      { type: 'staffAmenity', id: 'amenity1' },
      { type: 'staffAmenity', id: 'missing' },
    ] });
    expect(game.state).toBe(before);
  });

  it('protects occupied furniture from direct deletion actions', () => {
    const game = renderReducer({
      tables: [{ id: 'table', seats: 1, status: 'occupied', x: 500, y: 300 }],
      chairs: [{ id: 'chair', tableId: 'table', x: 510, y: 280, rotation: 2 }],
      customers: [{ id: 'customer', tableId: 'table', chairId: 'chair', state: 'eating' }],
    });
    const before = game.state;

    game.dispatch({ type: 'DELETE_TABLE', id: 'table' });
    expect(game.state).toBe(before);
    game.dispatch({ type: 'DELETE_CHAIR', id: 'chair' });
    expect(game.state).toBe(before);
  });

  it('allows safe legacy table and chair deletion actions', () => {
    const game = renderReducer({
      tables: [{ id: 'table', seats: 1, status: 'empty', x: 500, y: 300 }],
      chairs: [{ id: 'chair', tableId: 'table', x: 510, y: 280, rotation: 2 }],
    });

    game.dispatch({ type: 'DELETE_CHAIR', id: 'chair' });
    expect(game.state.chairs).toEqual([]);

    game.dispatch({ type: 'DELETE_TABLE', id: 'table' });
    expect(game.state.tables).toEqual([]);
  });

  it('buys an additional door and deducts its item price', () => {
    render(<GameProvider><ItemHarness /></GameProvider>);

    act(() => screen.getByRole('button', { name: 'Buy door' }).click());

    expect(screen.getByTestId('funds')).toHaveTextContent('200');
    expect(screen.getByTestId('door-count')).toHaveTextContent('3');
  });

  it('defaults purchased doors to entrances and supports changing a door role', () => {
    const game = renderReducer();

    game.dispatch({ type: 'BUY_DOOR' });
    expect(game.state.doors.at(-1)).toMatchObject({ role: 'entrance' });

    game.dispatch({ type: 'SET_DOOR_ROLE', id: 'door1', role: 'exit' });
    expect(game.state.doors.find(door => door.id === 'door1')).toMatchObject({ role: 'exit' });
  });

  it('protects doors referenced by active admissions and leavers from sale', () => {
    const game = renderReducer({
      doors: [
        { id: 'door1', y: 340, role: 'entrance' },
        { id: 'door2', y: 440, role: 'exit' },
      ],
      customers: [
        { id: 'entering', state: 'entering', entryDoorId: 'door1', x: 973, y: 340 },
        { id: 'leaving', state: 'leaving', exitPhase: 'to_door', exitDoorId: 'door2', x: 960, y: 460 },
      ],
      queueAdmissionGate: { partyId: 'party', customerIds: ['entering'], tableId: 't1', doorId: 'door1' },
      doorAdmissions: {
        nextSequence: 2,
        requests: { leaving: { doorId: 'door2', sequence: 1 } },
      },
    });

    const before = game.state;
    game.dispatch({ type: 'SELL_ITEMS', items: [{ type: 'door', id: 'door1' }] });
    expect(game.state).toBe(before);
    game.dispatch({ type: 'SELL_ITEMS', items: [{ type: 'door', id: 'door2' }] });
    expect(game.state).toBe(before);
  });

  it('allows a door sale when only a stale entry reference remains on a seated customer', () => {
    const game = renderReducer({
      doors: [
        { id: 'door1', y: 340, role: 'entrance' },
        { id: 'door2', y: 440, role: 'exit' },
      ],
      customers: [{ id: 'seated', state: 'seated', entryDoorId: 'door1', x: 220, y: 190 }],
    });

    game.dispatch({ type: 'SELL_ITEMS', items: [{ type: 'door', id: 'door1' }] });

    expect(game.state.doors).toEqual([{ id: 'door2', y: 440, role: 'exit' }]);
  });
});

describe('table admission holds', () => {
  it.each([
    ['missing table ID', { type: 'SET_TABLE_ADMISSION_HOLD', held: true }],
    ['unknown table ID', { type: 'SET_TABLE_ADMISSION_HOLD', id: 'missing', held: true }],
    ['empty table ID', { type: 'SET_TABLE_ADMISSION_HOLD', id: '', held: true }],
    ['missing held value', { type: 'SET_TABLE_ADMISSION_HOLD', id: 't1' }],
    ['non-boolean held value', { type: 'SET_TABLE_ADMISSION_HOLD', id: 't1', held: 1 }],
  ])('does nothing for a %s', (_label, action) => {
    const state = createInitialState();

    expect(gameReducer(state, action)).toBe(state);
  });

  it('does nothing when the table ID is duplicated', () => {
    const state = {
      ...createInitialState(),
      tables: [
        { id: 't1', status: 'empty', x: 100, y: 100 },
        { id: 't1', status: 'empty', x: 300, y: 100 },
      ],
      chairs: [],
    };

    expect(gameReducer(state, {
      type: 'SET_TABLE_ADMISSION_HOLD', id: 't1', held: true,
    })).toBe(state);
  });

  it('does not accept an empty ID even if a malformed table has one', () => {
    const state = {
      ...createInitialState(),
      tables: [{ id: '', status: 'empty', x: 100, y: 100 }],
      chairs: [],
    };

    expect(gameReducer(state, {
      type: 'SET_TABLE_ADMISSION_HOLD', id: '', held: true,
    })).toBe(state);
  });

  it('does not enable a hold on a non-empty table', () => {
    const state = {
      ...createInitialState(),
      tables: createInitialState().tables.map((table, index) => index === 0
        ? { ...table, status: 'occupied' }
        : table),
    };

    expect(gameReducer(state, {
      type: 'SET_TABLE_ADMISSION_HOLD', id: 't1', held: true,
    })).toBe(state);
  });

  it('holds only an empty table and releases a stale non-empty hold immutably', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      tables: initial.tables.map((table, index) => index === 0
        ? { ...table, admissionHeld: false }
        : index === 1
          ? { ...table, status: 'occupied', admissionHeld: true, diningPartyId: 'stale-party' }
          : table),
    };
    const held = gameReducer(state, {
      type: 'SET_TABLE_ADMISSION_HOLD', id: 't1', held: true,
    });

    expect(held.tables[0]).toEqual({
      ...state.tables[0], admissionMode: 'held', admissionHeld: true,
    });
    expect(held.tables[1]).toBe(state.tables[1]);
    expect(held.chairs).toBe(state.chairs);
    expect(held.restaurant).toBe(state.restaurant);

    const released = gameReducer(held, {
      type: 'SET_TABLE_ADMISSION_HOLD', id: 't2', held: false,
    });

    expect(released.tables[1]).toEqual({
      ...held.tables[1], admissionMode: 'open', admissionHeld: false,
    });
    expect(released.tables[0]).toBe(held.tables[0]);
    expect(released.chairs).toBe(held.chairs);
    expect(released.restaurant).toBe(held.restaurant);
  });

  it('does not trigger unrelated spatial repair when changing only an admission flag', () => {
    const initial = createInitialState();
    const fault = { kind: 'unsafe-navigation-state', issues: [] };
    const state = { ...initial, navigationFault: fault, paused: false };

    const held = gameReducer(state, {
      type: 'SET_TABLE_ADMISSION_HOLD', id: 't1', held: true,
    });

    expect(held.tables[0].admissionHeld).toBe(true);
    expect(held.navigationFault).toBe(fault);
    expect(held.paused).toBe(false);
  });

  it('blocks hold changes while a career decision is pending', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      careerRun: { needsDecision: true },
      tables: initial.tables.map((table, index) => index === 0
        ? { ...table, admissionHeld: true }
        : table),
    };

    expect(gameReducer(state, {
      type: 'SET_TABLE_ADMISSION_HOLD', id: 't1', held: false,
    })).toBe(state);
    expect(gameReducer(state, {
      type: 'SET_TABLE_ADMISSION_HOLD', id: 't2', held: true,
    })).toBe(state);
  });
});

describe('table admission modes', () => {
  const action = (id, mode) => ({ type: 'SET_TABLE_ADMISSION_MODE', id, mode });

  it('sets bookings-only, full hold, and open without changing default settings on other tables', () => {
    const initial = createInitialState();
    const bookingsOnly = gameReducer(initial, action('t1', 'bookings-only'));
    expect(bookingsOnly.tables[0]).toMatchObject({
      status: 'empty', admissionMode: 'bookings-only', admissionHeld: false,
    });
    expect(bookingsOnly.tables[1]).toBe(initial.tables[1]);
    expect(bookingsOnly.restaurant).toBe(initial.restaurant);

    const held = gameReducer(bookingsOnly, action('t1', 'held'));
    expect(held.tables[0]).toMatchObject({ admissionMode: 'held', admissionHeld: true });
    const open = gameReducer(held, action('t1', 'open'));
    expect(open.tables[0]).toMatchObject({ admissionMode: 'open', admissionHeld: false });
  });

  it.each([
    ['missing table ID', undefined, 'bookings-only'],
    ['unknown table ID', 'missing', 'bookings-only'],
    ['non-integer table ID', 1.5, 'bookings-only'],
    ['unsupported mode', 't1', 'closed'],
  ])('ignores a %s', (_label, id, mode) => {
    const state = createInitialState();
    expect(gameReducer(state, action(id, mode))).toBe(state);
  });

  it('only changes an empty table, except that a stale full hold can be released', () => {
    const initial = createInitialState();
    const occupied = {
      ...initial,
      tables: initial.tables.map((table, index) => index === 0
        ? { ...table, status: 'occupied', admissionMode: 'open', admissionHeld: false }
        : table),
    };
    expect(gameReducer(occupied, action('t1', 'bookings-only'))).toBe(occupied);

    const staleHold = {
      ...occupied,
      tables: occupied.tables.map((table, index) => index === 0
        ? { ...table, admissionMode: 'held', admissionHeld: true }
        : table),
    };
    expect(gameReducer(staleHold, action('t1', 'bookings-only'))).toBe(staleHold);
    expect(gameReducer(staleHold, action('t1', 'open')).tables[0])
      .toMatchObject({ admissionMode: 'open', admissionHeld: false, status: 'occupied' });
  });

  it('blocks admission changes during a pending career decision', () => {
    const initial = createInitialState();
    const state = { ...initial, careerRun: { needsDecision: true } };
    expect(gameReducer(state, action('t1', 'bookings-only'))).toBe(state);
  });
});

describe('table minimum party sizes', () => {
  const action = (id, minPartySize) => ({
    type: 'SET_TABLE_MIN_PARTY_SIZE', id, minPartySize,
  });

  it('sets and clears a minimum without disturbing an existing reservation', () => {
    const initial = createInitialState();
    const reservation = {
      ...initial.tables[2],
      status: 'reserved',
      minPartySize: 2,
      diningPartyId: 'existing-party',
      diningCustomerIds: ['one', 'two'],
      seatingAssignments: [{ customerId: 'one', chairId: 'ch5' }, { customerId: 'two', chairId: 'ch6' }],
    };
    const tables = [reservation];
    const chairs = initial.chairs.filter(chair => chair.tableId === reservation.id);
    const customers = [{ id: 'one', partyId: 'existing-party', state: 'entering' }];
    const state = { ...initial, tables, chairs, customers };

    const changed = gameReducer(state, action(reservation.id, 4));

    expect(changed.tables[0]).toMatchObject({
      status: 'reserved', minPartySize: 4, diningPartyId: 'existing-party',
      diningCustomerIds: ['one', 'two'],
      seatingAssignments: reservation.seatingAssignments,
    });
    expect(changed.tables[0]).not.toBe(reservation);
    expect(changed.chairs).toBe(chairs);
    expect(changed.customers).toBe(customers);

    const cleared = gameReducer(changed, action(reservation.id, 1));
    expect(cleared.tables[0]).toMatchObject({
      status: 'reserved', diningPartyId: 'existing-party',
      diningCustomerIds: ['one', 'two'],
    });
    expect(cleared.tables[0]).not.toHaveProperty('minPartySize');
  });

  it.each([
    ['missing table ID', { type: 'SET_TABLE_MIN_PARTY_SIZE', minPartySize: 2 }],
    ['unknown table ID', { type: 'SET_TABLE_MIN_PARTY_SIZE', id: 'missing', minPartySize: 2 }],
    ['empty table ID', { type: 'SET_TABLE_MIN_PARTY_SIZE', id: '', minPartySize: 2 }],
    ['missing minimum', { type: 'SET_TABLE_MIN_PARTY_SIZE', id: 't3' }],
    ['zero', { type: 'SET_TABLE_MIN_PARTY_SIZE', id: 't3', minPartySize: 0 }],
    ['fractional minimum', { type: 'SET_TABLE_MIN_PARTY_SIZE', id: 't3', minPartySize: 2.5 }],
    ['string minimum', { type: 'SET_TABLE_MIN_PARTY_SIZE', id: 't3', minPartySize: '3' }],
    ['minimum above physical capacity', { type: 'SET_TABLE_MIN_PARTY_SIZE', id: 't1', minPartySize: 3 }],
  ])('ignores a %s action', (_label, invalidAction) => {
    const state = createInitialState();
    expect(gameReducer(state, invalidAction)).toBe(state);
  });

  it('does nothing when table IDs are string-equivalent and ambiguous', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      tables: [
        { ...initial.tables[0], id: 'same' },
        { ...initial.tables[1], id: 'same' },
      ],
    };

    expect(gameReducer(state, action('same', 2))).toBe(state);
  });

  it('does not expose counter child tables to minimum-size changes', () => {
    const initial = createInitialState();
    const table = {
      id: 'counter-seat', x: 100, y: 100, seats: 4, status: 'empty',
      highTopCounterId: 'counter',
    };
    const chairs = Array.from({ length: 4 }, (_value, index) => ({
      id: `counter-chair-${index}`, tableId: table.id, x: 100 + index * 20, y: 100,
    }));
    const state = { ...initial, tables: [table], chairs };

    expect(gameReducer(state, action(table.id, 2))).toBe(state);
  });

  it('blocks changes while a career decision is pending', () => {
    const state = { ...createInitialState(), careerRun: { needsDecision: true } };
    expect(gameReducer(state, action('t3', 3))).toBe(state);
  });
});

describe('restaurant seating policy', () => {
  it('changes only the policy and preserves existing reservations', () => {
    const initial = createInitialState();
    const reservation = {
      ...initial.tables[0],
      status: 'reserved',
      diningPartyId: 'existing-party',
      diningCustomerIds: ['existing-guest'],
    };
    const tables = [reservation, ...initial.tables.slice(1)];
    const customers = [{
      id: 'existing-guest', partyId: 'existing-party', state: 'entering',
      tableId: reservation.id, chairId: 'ch1',
    }];
    const state = { ...initial, tables, customers };

    const next = gameReducer(state, { type: 'SET_SEATING_POLICY', policy: 'best-fit' });

    expect(next.restaurant.seatingPolicy).toBe('best-fit');
    expect(next.tables).toBe(tables);
    expect(next.tables[0]).toBe(reservation);
    expect(next.customers).toBe(customers);
    expect(next.restaurant).not.toBe(state.restaurant);
  });

  it('accepts automatic as the default and as a return from best-fit', () => {
    const initial = createInitialState();
    expect(gameReducer(initial, {
      type: 'SET_SEATING_POLICY', policy: 'automatic',
    })).toBe(initial);

    const bestFit = {
      ...initial,
      restaurant: { ...initial.restaurant, seatingPolicy: 'best-fit' },
    };
    const automatic = gameReducer(bestFit, {
      type: 'SET_SEATING_POLICY', policy: 'automatic',
    });

    expect(automatic.restaurant.seatingPolicy).toBe('automatic');
    expect(automatic.tables).toBe(bestFit.tables);
  });

  it.each([undefined, null, '', 'smallest', 1, {}])(
    'ignores invalid seating policy action value %s', policy => {
      const state = createInitialState();
      expect(gameReducer(state, { type: 'SET_SEATING_POLICY', policy })).toBe(state);
    },
  );

  it('blocks policy changes while a career decision is pending', () => {
    const state = { ...createInitialState(), careerRun: { needsDecision: true } };

    expect(gameReducer(state, {
      type: 'SET_SEATING_POLICY', policy: 'best-fit',
    })).toBe(state);
  });
});

describe('staff rest amenity preferences', () => {
  it.each(['reserved', 'occupied'])('changes only preference during an active %s use', phase => {
    const initial = createInitialState();
    const owner = initial.staff[0];
    const amenityUse = {
      amenityId: 'active-couch', slotIndex: 0, phase,
      activityStartedAt: phase === 'occupied' ? 100 : null,
      activityEndsAt: phase === 'occupied' ? 1_000 : null,
      lastRecoveryAt: phase === 'occupied' ? 100 : null,
    };
    const task = { type: 'take_order', customerId: 'customer-1', startedAt: 10 };
    const activeAmenity = {
      id: 'active-couch', type: 'couch', x: 600, y: 500, rotation: 0,
      slots: [
        { index: 0, reservedBy: phase === 'reserved' ? owner.id : null,
          occupiedBy: phase === 'occupied' ? owner.id : null },
        { index: 1, reservedBy: null, occupiedBy: null },
      ],
    };
    const state = {
      ...initial,
      staff: initial.staff.map(worker => worker.id === owner.id
        ? { ...worker, task, amenityUse }
        : worker),
      staffAmenities: [activeAmenity],
      tables: initial.tables.map((table, index) => index === 0
        ? { ...table, admissionHeld: true }
        : table),
    };

    const next = gameReducer(state, {
      type: 'SET_STAFF_REST_AMENITY_PREFERENCE', id: owner.id, preference: 'couch',
    });

    const updated = next.staff.find(worker => worker.id === owner.id);
    expect(updated.restAmenityPreference).toBe('couch');
    expect(updated.task).toBe(task);
    expect(updated.amenityUse).toBe(amenityUse);
    expect(next.staffAmenities).toBe(state.staffAmenities);
    expect(next.staffAmenities[0]).toBe(activeAmenity);
    expect(next.tables).toBe(state.tables);
    expect(next.tables[0].admissionHeld).toBe(true);
  });

  it.each([
    ['missing ID', { preference: 'couch' }],
    ['unknown ID', { id: 'missing', preference: 'couch' }],
    ['missing preference', { id: 'starter-cook' }],
    ['invalid preference', { id: 'starter-cook', preference: 'bed' }],
  ])('does nothing for a %s', (_label, fields) => {
    const state = createInitialState();
    expect(gameReducer(state, {
      type: 'SET_STAFF_REST_AMENITY_PREFERENCE', ...fields,
    })).toBe(state);
  });

  it('does nothing when the staff target is duplicated or a career decision is pending', () => {
    const initial = createInitialState();
    const duplicated = {
      ...initial,
      staff: [...initial.staff, { ...initial.staff[0], id: 'starter-cook' }],
    };
    expect(gameReducer(duplicated, {
      type: 'SET_STAFF_REST_AMENITY_PREFERENCE', id: 'starter-cook', preference: 'arcade',
    })).toBe(duplicated);

    const pending = { ...initial, careerRun: { needsDecision: true } };
    expect(gameReducer(pending, {
      type: 'SET_STAFF_REST_AMENITY_PREFERENCE', id: 'starter-cook', preference: 'arcade',
    })).toBe(pending);
  });
});

describe('staff cleaning focus', () => {
  it('changes a janitor focus without interrupting its active task', () => {
    const initial = createInitialState();
    const janitor = initial.staff.find(worker => worker.role === 'janitor');
    const task = { type: 'clean_floor', dirtId: 'dirt-1', cleaningStartedAt: 10 };
    const state = {
      ...initial,
      floorDirt: [{ id: 'dirt-1', x: 300, y: 200 }],
      staff: initial.staff.map(worker => worker.id === janitor.id
        ? { ...worker, task }
        : worker),
    };

    const next = gameReducer(state, {
      type: 'SET_STAFF_CLEANING_FOCUS', id: janitor.id, focus: 'washing',
    });

    const updated = next.staff.find(worker => worker.id === janitor.id);
    expect(updated.cleaningFocus).toBe('washing');
    expect(updated.task).toBe(task);
    expect(next.staff.find(worker => worker.role === 'cook')).toBe(
      state.staff.find(worker => worker.role === 'cook'),
    );
  });

  it.each([
    ['missing ID', { focus: 'tables' }],
    ['unknown ID', { id: 'missing-janitor', focus: 'tables' }],
    ['invalid ID', { id: -1, focus: 'tables' }],
    ['missing focus', { id: 'starter-janitor' }],
    ['invalid focus', { id: 'starter-janitor', focus: 'automatic' }],
    ['non-janitor target', { id: 'starter-cook', focus: 'tables' }],
  ])('does nothing for a %s', (_label, fields) => {
    const state = createInitialState();

    expect(gameReducer(state, {
      type: 'SET_STAFF_CLEANING_FOCUS', ...fields,
    })).toBe(state);
  });

  it('does nothing for an ambiguous ID or while a career decision is pending', () => {
    const initial = createInitialState();
    const janitor = initial.staff.find(worker => worker.role === 'janitor');
    const duplicated = {
      ...initial,
      staff: [...initial.staff, { ...janitor }],
    };
    expect(gameReducer(duplicated, {
      type: 'SET_STAFF_CLEANING_FOCUS', id: janitor.id, focus: 'floors',
    })).toBe(duplicated);

    const pending = { ...initial, careerRun: { needsDecision: true } };
    expect(gameReducer(pending, {
      type: 'SET_STAFF_CLEANING_FOCUS', id: janitor.id, focus: 'floors',
    })).toBe(pending);
  });
});

describe('staff preferred kitchen station', () => {
  it('stores the current station ID without changing active work or unrelated references', () => {
    const initial = createInitialState();
    const cook = initial.staff.find(worker => worker.role === 'cook');
    const task = { type: 'prepare_dish', serviceItemId: 'active-dish', stationId: 'k1' };
    const state = {
      ...initial,
      kitchenStations: [{ ...initial.kitchenStations[0], id: 5 }],
      staff: initial.staff.map(worker => worker.id === cook.id ? { ...worker, task } : worker),
    };

    const next = gameReducer(state, {
      type: 'SET_STAFF_PREFERRED_STATION', id: cook.id, stationId: '5',
    });

    expect(next).not.toBe(state);
    expect(next.staff.find(worker => worker.id === cook.id)).toMatchObject({ preferredStationId: 5 });
    expect(next.staff.find(worker => worker.id === cook.id).task).toBe(task);
    expect(next.staff.find(worker => worker.role === 'waiter'))
      .toBe(state.staff.find(worker => worker.role === 'waiter'));
    expect(next.kitchenStations).toBe(state.kitchenStations);
    expect(next.serviceItems).toBe(state.serviceItems);
    expect(next.cookingBatches).toBe(state.cookingBatches);

    const numericCookState = {
      ...state,
      staff: state.staff.map(worker => worker.id === cook.id ? { ...worker, id: 7 } : worker),
    };
    const numericCookNext = gameReducer(numericCookState, {
      type: 'SET_STAFF_PREFERRED_STATION', id: '7', stationId: '5',
    });
    expect(numericCookNext.staff.find(worker => worker.id === 7).preferredStationId).toBe(5);
  });

  it('clears a stale value, preserves an idempotent state, and honours the career lock', () => {
    const initial = createInitialState();
    const cook = initial.staff.find(worker => worker.role === 'cook');
    const stationId = initial.kitchenStations[0].id;
    const alreadyPreferred = {
      ...initial,
      staff: initial.staff.map(worker => worker.id === cook.id
        ? { ...worker, preferredStationId: stationId }
        : worker),
    };

    expect(gameReducer(alreadyPreferred, {
      type: 'SET_STAFF_PREFERRED_STATION', id: cook.id, stationId,
    })).toBe(alreadyPreferred);

    const stale = {
      ...initial,
      staff: initial.staff.map(worker => worker.id === cook.id
        ? { ...worker, preferredStationId: 'removed-station' }
        : worker),
    };
    expect(gameReducer(stale, {
      type: 'SET_STAFF_PREFERRED_STATION', id: cook.id, stationId: null,
    }).staff.find(worker => worker.id === cook.id).preferredStationId).toBeNull();

    const pending = { ...initial, careerRun: { needsDecision: true } };
    expect(gameReducer(pending, {
      type: 'SET_STAFF_PREFERRED_STATION', id: cook.id, stationId,
    })).toBe(pending);
  });

  it.each([
    ['missing worker ID', { stationId: 'k1' }],
    ['unknown worker ID', { id: 'missing-cook', stationId: 'k1' }],
    ['invalid worker ID', { id: -1, stationId: 'k1' }],
    ['missing station ID', { id: 'starter-cook' }],
    ['empty station ID', { id: 'starter-cook', stationId: '' }],
    ['unknown station ID', { id: 'starter-cook', stationId: 'removed-station' }],
    ['invalid station ID', { id: 'starter-cook', stationId: -1 }],
    ['non-cook target', { id: 'starter-waiter', stationId: 'k1' }],
  ])('ignores a %s', (_label, fields) => {
    const state = createInitialState();

    expect(gameReducer(state, { type: 'SET_STAFF_PREFERRED_STATION', ...fields })).toBe(state);
  });

  it('rejects ambiguous worker or station IDs but allows a non-cook to clear a stale value', () => {
    const initial = createInitialState();
    const cook = initial.staff.find(worker => worker.role === 'cook');
    const station = initial.kitchenStations[0];
    const duplicateWorker = {
      ...initial,
      staff: [
        ...initial.staff.filter(worker => worker !== cook),
        { ...cook, id: 7 },
        { ...cook, id: '7' },
      ],
    };
    expect(gameReducer(duplicateWorker, {
      type: 'SET_STAFF_PREFERRED_STATION', id: 7, stationId: station.id,
    })).toBe(duplicateWorker);

    const duplicateStation = {
      ...initial,
      kitchenStations: [
        { ...station, id: 5 },
        { ...station, id: '5' },
      ],
    };
    expect(gameReducer(duplicateStation, {
      type: 'SET_STAFF_PREFERRED_STATION', id: cook.id, stationId: 5,
    })).toBe(duplicateStation);

    const waiter = initial.staff.find(worker => worker.role === 'waiter');
    const staleWaiter = {
      ...initial,
      staff: initial.staff.map(worker => worker.id === waiter.id
        ? { ...worker, preferredStationId: 'removed-station' }
        : worker),
    };
    expect(gameReducer(staleWaiter, {
      type: 'SET_STAFF_PREFERRED_STATION', id: waiter.id, stationId: null,
    }).staff.find(worker => worker.id === waiter.id).preferredStationId).toBeNull();
  });
});

describe('staff dish batching preference', () => {
  it('stores a per-cook choice without interrupting work and clears a deferral when returning to immediate', () => {
    const initial = createInitialState();
    const cook = initial.staff.find(worker => worker.role === 'cook');
    const task = { type: 'prepare_dish', serviceItemId: 'active-dish', stationId: 'k1' };
    const state = {
      ...initial,
      staff: initial.staff.map(worker => worker.id === cook.id
        ? {
          ...worker,
          dishBatchWait: { serviceItemId: 'waiting-dish', startedAt: 100 },
          task,
        }
        : worker),
    };

    const waiting = gameReducer(state, {
      type: 'SET_STAFF_DISH_BATCH_MODE', id: cook.id, mode: 'wait-for-pair',
    });
    const waitingCook = waiting.staff.find(worker => worker.id === cook.id);
    expect(waitingCook.dishBatchMode).toBe('wait-for-pair');
    expect(waitingCook.dishBatchWait).toEqual({ serviceItemId: 'waiting-dish', startedAt: 100 });
    expect(waitingCook.task).toBe(task);
    expect(waiting.staff.find(worker => worker.role === 'waiter'))
      .toBe(state.staff.find(worker => worker.role === 'waiter'));

    const immediate = gameReducer(waiting, {
      type: 'SET_STAFF_DISH_BATCH_MODE', id: cook.id, mode: 'immediate',
    });
    expect(immediate.staff.find(worker => worker.id === cook.id)).toMatchObject({
      dishBatchMode: 'immediate', task,
    });
    expect(immediate.staff.find(worker => worker.id === cook.id)).not.toHaveProperty('dishBatchWait');
  });

  it.each([
    ['missing worker ID', { mode: 'wait-for-pair' }],
    ['unknown worker ID', { id: 'missing-cook', mode: 'wait-for-pair' }],
    ['invalid worker ID', { id: -1, mode: 'wait-for-pair' }],
    ['missing mode', { id: 'starter-cook' }],
    ['invalid mode', { id: 'starter-cook', mode: 'never' }],
    ['non-cook target', { id: 'starter-waiter', mode: 'wait-for-pair' }],
  ])('ignores a %s', (_label, fields) => {
    const state = createInitialState();

    expect(gameReducer(state, { type: 'SET_STAFF_DISH_BATCH_MODE', ...fields })).toBe(state);
  });

  it('rejects ambiguous worker IDs and changes while a career decision is pending', () => {
    const initial = createInitialState();
    const cook = initial.staff.find(worker => worker.role === 'cook');
    const duplicate = { ...initial, staff: [...initial.staff, { ...cook }] };

    expect(gameReducer(duplicate, {
      type: 'SET_STAFF_DISH_BATCH_MODE', id: cook.id, mode: 'wait-for-pair',
    })).toBe(duplicate);

    const pending = { ...initial, careerRun: { needsDecision: true } };
    expect(gameReducer(pending, {
      type: 'SET_STAFF_DISH_BATCH_MODE', id: cook.id, mode: 'wait-for-pair',
    })).toBe(pending);
  });
});

describe('GameProvider authoritative placement actions', () => {
  beforeEach(() => localStorage.clear());

  const authoritativePlacementCases = [
    {
      itemType: 'automaticDishwasher',
      cost: 2000,
      overrides: { restaurant: { funds: 2500 } },
      action: { x: 500, y: 300, rotation: 0, cost: 1 },
      assertPlacement(state) {
        expect(state.washStations).toContainEqual(expect.objectContaining({
          id: 'wash2', type: 'automatic', level: 1, x: 500, y: 300, w: 40, h: 40,
        }));
      },
    },
    {
      itemType: 'table',
      cost: 300,
      action: { x: 600, y: 300, rotation: 0, cost: 1 },
      assertPlacement(state) {
        expect(state.tables.at(-1)).toMatchObject({
          id: 't5', seats: 4, status: 'empty', x: 600, y: 300,
        });
        expect(state.tables.at(-1)).not.toHaveProperty('admissionHeld');
      },
    },
    {
      itemType: 'chair',
      cost: 50,
      overrides: {
        tables: [{ id: 't1', seats: 2, status: 'empty', x: 200, y: 200 }],
        chairs: [],
      },
      action: { x: 210, y: 180, rotation: 2, cost: 1 },
      assertPlacement(state) {
        expect(state.chairs.at(-1)).toMatchObject({
          id: 'ch1', tableId: 't1', x: 210, y: 180, rotation: 2,
        });
      },
    },
    {
      itemType: 'door',
      cost: 400,
      action: {
        x: getRestaurantWorld(createInitialState().restaurant).doorX,
        y: 181,
        rotation: 0,
        cost: 1,
      },
      assertPlacement(state) {
        expect(state.doors.at(-1)).toEqual({ id: 'door3', y: 180, role: 'entrance' });
      },
    },
    {
      itemType: 'serviceTable',
      cost: 300,
      overrides: { restaurant: { funds: 300 } },
      action: { x: 400, y: 120, rotation: 1, cost: 1 },
      assertPlacement(state) {
        expect(state.serviceTables.at(-1)).toEqual({ id: 'st2', x: 400, y: 120, rotation: 1 });
      },
    },
    {
      itemType: 'cashierTable',
      cost: 300,
      action: { x: 600, y: 300, rotation: 0, cost: 1 },
      assertPlacement(state) {
        expect(state.cashierStations.at(-1)).toMatchObject({
          id: 'cashier2', x: 600, y: 300, w: 40, h: 40,
        });
      },
    },
  ];

  for (const { itemType, cost, overrides, action, assertPlacement } of authoritativePlacementCases) {
    it(`places a valid ${itemType} through the reducer at its catalogue price`, () => {
      const game = renderReducer(overrides);

      game.dispatch({ type: 'PLACE_ITEM', itemType, ...action });

      expect(game.state.restaurant.funds).toBe((overrides?.restaurant?.funds ?? 600) - cost);
      assertPlacement(game.state);
      if (itemType === 'serviceTable') {
        const purchasedState = game.state;
        game.dispatch({ type: 'PLACE_ITEM', itemType, ...action });
        expect(game.state).toBe(purchasedState);
        expect(game.state.restaurant.funds).toBe(0);
        expect(game.state.serviceTables).toHaveLength(2);
      }
    });
  }

  it.each([
    ['couch', 400, 600, 300, 1],
    ['breakBench', 500, 760, 300, 2],
    ['arcade', 800, 700, 300, 2],
    ['bed', 500, 600, 400, 3],
  ])('places a %s with canonical pricing, rotation and empty slots',
    (itemType, price, x, y, rotation) => {
      const game = renderReducer({
        restaurant: { funds: price },
        tables: [], chairs: [], kitchenStations: [], serviceTables: [],
        cashierStations: [], washStations: [], staffAmenities: [],
      });

      game.dispatch({ type: 'PLACE_ITEM', itemType, x, y, rotation, cost: 1 });

      expect(game.state.restaurant.funds).toBe(0);
      const slots = itemType === 'breakBench'
        ? [
          { index: 0, reservedBy: null, occupiedBy: null },
          { index: 1, reservedBy: null, occupiedBy: null },
          { index: 2, reservedBy: null, occupiedBy: null },
        ]
        : itemType === 'couch'
          ? [
            { index: 0, reservedBy: null, occupiedBy: null },
            { index: 1, reservedBy: null, occupiedBy: null },
          ]
          : [{ index: 0, reservedBy: null, occupiedBy: null }];
      expect(game.state.staffAmenities).toContainEqual({
        id: 'amenity1', type: itemType, x, y, rotation, slots,
      });
    });

  it('upgrades an automatic dishwasher at its authoritative cost after settling its old rate', () => {
    const game = renderReducer({
      restaurant: { funds: 100, gameTime: 100 },
      washStations: [{ id: 'auto', type: 'automatic', level: 1, x: 500, y: 120, w: 40, h: 40 }],
      serviceItems: [{
        id: 'dirty', state: 'washing', washStationId: 'auto', washStartedAt: 0,
        accumulatedWork: 0, lastProgressAt: 0,
      }],
    });

    game.dispatch({ type: 'UPGRADE_DISHWASHER', id: 'auto', cost: 1 });

    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.washStations[0]).toMatchObject({ id: 'auto', level: 2 });
    expect(game.state.serviceItems[0]).toMatchObject({
      state: 'washing', washStationId: 'auto', accumulatedWork: 100, lastProgressAt: 100,
    });
  });

  it('rejects invalid, stale, manual, capped and repeated dishwasher upgrades atomically', () => {
    const invalidCases = [
      { id: 'missing', station: null, funds: 100 },
      { id: 'manual', station: { id: 'manual', type: 'manual', x: 500, y: 120 }, funds: 100 },
      { id: 'max', station: { id: 'max', type: 'automatic', level: 10, x: 500, y: 120 }, funds: 100_000 },
      { id: 'fractional', station: { id: 'fractional', type: 'automatic', level: 1.5, x: 500, y: 120 }, funds: 100 },
      { id: 'poor', station: { id: 'poor', type: 'automatic', level: 1, x: 500, y: 120 }, funds: 99 },
    ];

    for (const { id, station, funds } of invalidCases) {
      const game = renderReducer({
        restaurant: { funds }, washStations: station ? [station] : [], serviceItems: [],
      });
      const before = game.state;
      game.dispatch({ type: 'UPGRADE_DISHWASHER', id, cost: -1000 });
      expect(game.state).toBe(before);
    }

    const repeated = renderReducer({
      restaurant: { funds: 100 },
      washStations: [{ id: 'auto', type: 'automatic', level: 1, x: 500, y: 120 }],
      serviceItems: [],
    });
    repeated.dispatch({ type: 'UPGRADE_DISHWASHER', id: 'auto', cost: 0 });
    const afterFirst = repeated.state;
    repeated.dispatch({ type: 'UPGRADE_DISHWASHER', id: 'auto', cost: 0 });
    expect(repeated.state).toBe(afterFirst);
    expect(repeated.state.restaurant.funds).toBe(0);
    expect(repeated.state.washStations[0].level).toBe(2);
  });

  it('rejects an overlapping placement without charging funds or adding the item', () => {
    const game = renderReducer({ restaurant: { funds: 300 } });
    const before = game.state;

    game.dispatch({
      type: 'PLACE_ITEM',
      itemType: 'table',
      x: 200,
      y: 200,
      rotation: 0,
      cost: 1,
    });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(300);
    expect(game.state.tables).toHaveLength(4);
  });

  it('rejects an overlapping service-counter placement without charging funds', () => {
    const game = renderReducer({ restaurant: { funds: 300 } });
    const before = game.state;

    game.dispatch({
      type: 'PLACE_ITEM',
      itemType: 'serviceTable',
      x: 140,
      y: 120,
      rotation: 0,
      cost: 1,
    });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(300);
    expect(game.state.serviceTables).toHaveLength(1);
  });

  it('charges the catalogue price and assigns a free waiter to a cashier station', () => {
    const game = renderReducer();

    game.dispatch({
      type: 'PLACE_ITEM',
      itemType: 'cashierTable',
      x: 600,
      y: 300,
      rotation: 0,
      cost: 1,
    });

    expect(game.state.restaurant.funds).toBe(300);
    expect(game.state.cashierStations.at(-1)).toMatchObject({
      id: 'cashier2',
      x: 600,
      y: 300,
      w: 40,
      h: 40,
      assignedStaffId: 'starter-waiter',
    });
    expect(game.state.staff).toHaveLength(5);
  });

  it('creates an unassigned cashier station when no waiter is available', () => {
    const initial = createInitialState();
    const game = renderReducer({
      staff: initial.staff.filter(staff => staff.role !== 'waiter'),
    });

    game.dispatch({
      type: 'PLACE_ITEM',
      itemType: 'cashierTable',
      x: 600,
      y: 300,
      rotation: 0,
    });

    expect(game.state.restaurant.funds).toBe(300);
    expect(game.state.cashierStations.at(-1)).not.toHaveProperty('assignedStaffId');
    expect(game.state.staff).toHaveLength(2);
  });

  it('assigns a newly placed cashier only to a genuinely available waiter', () => {
    const initial = createInitialState();
    const game = renderReducer({
      cashierStations: [],
      customers: [{ id: 'c2', state: 'waiting_for_items', dishId: 'd1', tableId: 't1' }],
      serviceItems: [{
        id: 'i2', kind: 'dish', menuItemId: 'd1', customerId: 'c2', tableId: 't1', state: 'carried',
      }],
      staff: initial.staff.map(staff => {
        if (staff.id === 'starter-waiter') {
           return { ...staff, task: { type: 'pickup_service_item', serviceItemId: 'i1' } };
        }
        if (staff.id === 'starter-host') {
           return { ...staff, carryingServiceItemIds: ['i2'] };
        }
        return staff;
      }),
    });

    game.dispatch({
      type: 'PLACE_ITEM',
      itemType: 'cashierTable',
      x: 600,
      y: 300,
      rotation: 0,
    });

    expect(game.state.restaurant.funds).toBe(300);
     expect(game.state.cashierStations.at(-1)).toHaveProperty('assignedStaffId', 'starter-cashier-waiter');
  });

  it('stores a snapped y coordinate for an authoritative door placement', () => {
    const initial = createInitialState();
    const game = renderReducer();
    const { doorX } = getRestaurantWorld(initial.restaurant);

    game.dispatch({
      type: 'PLACE_ITEM',
      itemType: 'door',
      x: doorX,
       y: 181,
      rotation: 0,
    });

    expect(game.state.doors.at(-1)).toEqual({ id: 'door3', y: 180, role: 'entrance' });
  });

  it('clears cashier assignments when firing staff', () => {
    const game = renderReducer({
      cashierStations: [
        { id: 'cashier1', x: 800, y: 120, w: 80, h: 40, assignedStaffId: 'starter-waiter' },
        { id: 'cashier2', x: 600, y: 300, w: 80, h: 40, assignedStaffId: 'starter-waiter' },
      ],
    });

    game.dispatch({ type: 'FIRE_STAFF', id: 'starter-waiter' });

    expect(game.state.staff.some(staff => staff.id === 'starter-waiter')).toBe(false);
    expect(game.state.cashierStations).toEqual([
      { id: 'cashier1', x: 800, y: 120, w: 80, h: 40 },
      { id: 'cashier2', x: 600, y: 300, w: 80, h: 40 },
    ]);
  });

  it('forces a sleeping amenity release when firing without granting a recovery reward', () => {
    const game = renderReducer({
      restaurant: { gameTime: 100 },
      staff: [{
        id: 'sleeper', name: 'Pia', role: 'waiter', skill: 1, morale: 42, salary: 150,
        x: 610, y: 520, effectiveDuty: 'pto', dutyPhase: 'active',
        ptoSession: { sleepStartedAt: 100, minimumEndAt: 25_300, startingMorale: 42 },
        amenityUse: {
          amenityId: 'bed', slotIndex: 0, phase: 'occupied', activityStartedAt: 100,
          activityEndsAt: 25_300, lastRecoveryAt: 100,
        },
      }],
      cashierStations: [],
      staffAmenities: [{
        id: 'bed', type: 'bed', x: 600, y: 500, rotation: 0,
        slots: [{ index: 0, reservedBy: null, occupiedBy: 'sleeper' }],
      }],
    });

    game.dispatch({ type: 'FIRE_STAFF', id: 'sleeper' });

    expect(game.state.staff).toEqual([]);
    expect(game.state.staffAmenities[0].slots[0]).toEqual({
      index: 0, reservedBy: null, occupiedBy: null,
    });
  });

  it('releases every member of a cooking batch when firing its cook', () => {
    const game = renderReducer({
      staff: [{ id: 'batch-cook', role: 'cook', skill: 5, morale: 80, x: 200, y: 200 }],
      kitchenStations: [{ id: 'k1', equipmentId: null, x: 100, y: 120 }],
      customers: [
        { id: 'c1', state: 'waiting_for_items', dishId: 'recipe' },
        { id: 'c2', state: 'waiting_for_items', dishId: 'recipe' },
      ],
      dishes: [{ id: 'recipe', prepTime: 60 }],
      serviceItems: [
        {
          id: 'i1', kind: 'dish', menuItemId: 'recipe', customerId: 'c1', state: 'preparing',
          batchId: 'batch-1', stationId: 'k1', assignedStaffId: 'batch-cook', preparationStartedAt: 50,
        },
        {
          id: 'i2', kind: 'dish', menuItemId: 'recipe', customerId: 'c2', state: 'ready',
          batchId: 'batch-1', stationId: 'k1', assignedStaffId: 'batch-cook', readyAt: 80,
        },
      ],
      cookingBatches: [{
        id: 'batch-1', cookId: 'batch-cook', stationId: 'k1', serviceItemIds: ['i1', 'i2'],
        status: 'preparing', startedAt: 50,
      }],
    });

    game.dispatch({ type: 'FIRE_STAFF', id: 'batch-cook' });

    expect(game.state.cookingBatches).toEqual([]);
    expect(game.state.serviceItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'i1', state: 'ordered', assignedStaffId: null }),
      expect.objectContaining({ id: 'i2', state: 'ready', assignedStaffId: null }),
    ]));
    expect(game.state.serviceItems.find(item => item.id === 'i1')).not.toHaveProperty('batchId');
    expect(game.state.serviceItems.find(item => item.id === 'i2')).not.toHaveProperty('batchId');
  });

  it('clears only the fired staff actor from movement runtime bookkeeping', () => {
    const game = renderReducer();
    const coordinator = game.state.movementCoordinator;
    const runtimeMaps = ['requests', 'statuses', 'claims', 'records', 'plans'];
    runtimeMaps.forEach(name => {
      coordinator[name].set('starter-waiter', { id: 'starter-waiter' });
      coordinator[name].set('starter-cook', { id: 'starter-cook' });
    });
    coordinator.diagnostics = {
      ...coordinator.diagnostics,
      waiting: new Map([['starter-waiter', true], ['starter-cook', true]]),
      actorExpansions: new Map([['starter-waiter', 1], ['starter-cook', 1]]),
      recoveries: new Map([['starter-waiter', 1], ['starter-cook', 1]]),
    };

    game.dispatch({ type: 'FIRE_STAFF', id: 'starter-waiter' });

    expect(game.state.staff.some(staff => staff.id === 'starter-waiter')).toBe(false);
    runtimeMaps.forEach(name => {
      expect(game.state.movementCoordinator[name].has('starter-waiter')).toBe(false);
      expect(game.state.movementCoordinator[name].has('starter-cook')).toBe(true);
    });
    ['waiting', 'actorExpansions', 'recoveries'].forEach(name => {
      expect(game.state.movementCoordinator.diagnostics[name].has('starter-waiter')).toBe(false);
      expect(game.state.movementCoordinator.diagnostics[name].has('starter-cook')).toBe(true);
    });
  });
});

describe('GameProvider guarded economy actions', () => {
  beforeEach(() => localStorage.clear());

  it('rejects the real Wall Art purchase when reputation is already capped', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      restaurant: { ...initial.restaurant, funds: 600, reputation: 5 },
    };

    expect(gameReducer(state, { type: 'BUY_UPGRADE', id: 'u7' })).toBe(state);
  });

  it('uses the selected upgrade state to derive its cost and maximum level', () => {
    const game = renderReducer({ restaurant: { funds: 1000 } });

    game.dispatch({ type: 'BUY_UPGRADE', id: 'u3', cost: 1 });

    expect(game.state.restaurant.funds).toBe(600);
    expect(game.state.upgrades.find(upgrade => upgrade.id === 'u3').level).toBe(1);

    const maxedUpgrades = game.state.upgrades.map(upgrade =>
      upgrade.id === 'u3' ? { ...upgrade, level: upgrade.costs.length } : upgrade);
    game.dispatch({ type: 'LOAD_STATE', state: { ...game.state, upgrades: maxedUpgrades } });
    game.dispatch({ type: 'BUY_UPGRADE', id: 'u3', cost: -1000 });
    expect(game.state.restaurant.funds).toBe(600);
    expect(game.state.upgrades.find(upgrade => upgrade.id === 'u3').level).toBe(4);
  });

  it('applies configured reputation upgrade effects without relying on upgrade identity', () => {
    const reputationUpgrade = {
      id: 'custom-decor',
      name: 'Wall Art',
      level: 0,
      costs: [150],
      effects: { type: 'reputation', value: 0.1 },
    };
    const game = renderReducer({
      restaurant: { funds: 150, reputation: 2 },
      upgrades: [reputationUpgrade],
    });

    game.dispatch({ type: 'BUY_UPGRADE', id: 'custom-decor' });

    expect(game.state.restaurant).toMatchObject({ funds: 0, reputation: 2.1 });
    expect(game.state.upgrades[0].level).toBe(1);

    const capped = renderReducer({
      restaurant: { funds: 150, reputation: 4.95 },
      upgrades: [reputationUpgrade],
    });
    capped.dispatch({ type: 'BUY_UPGRADE', id: 'custom-decor' });
    expect(capped.state.restaurant.reputation).toBe(5);
  });

  it('rejects malformed reputation effect values without charging or advancing the upgrade', () => {
    const game = renderReducer({
      restaurant: { funds: 150, reputation: 2 },
      upgrades: [{
        id: 'broken-decor', level: 0, costs: [150],
        effects: { type: 'reputation', value: Number.NaN },
      }],
    });
    const before = game.state;

    game.dispatch({ type: 'BUY_UPGRADE', id: 'broken-decor' });

    expect(game.state).toBe(before);
    expect(game.state.restaurant).toMatchObject({ funds: 150, reputation: 2 });
    expect(game.state.upgrades[0].level).toBe(0);
  });

  describe('global upgrade quote safety', () => {
    const customUpgrade = (overrides = {}) => ({
      id: 'custom-decor', name: 'Custom decor', level: 0, costs: [150],
      effects: { type: 'reputation', value: 0.1 }, ...overrides,
    });

    it.each([
      ['missing costs', { costs: undefined }],
      ['empty costs', { costs: [] }],
      ['non-array costs', { costs: 'expensive' }],
      ['a negative current cost', { costs: [-150] }],
      ['a NaN current cost', { costs: [Number.NaN] }],
      ['a fractional level', { level: 0.5 }],
      ['a negative level', { level: -1 }],
      ['an above-cap level', { level: 2 }],
      ['an exact-cap level', { level: 1 }],
    ])('returns the original state for %s without throwing', (_label, overrides) => {
      const game = renderReducer({
        restaurant: { funds: 1000 },
        upgrades: [customUpgrade(overrides)],
      });
      const before = game.state;

      game.dispatch({ type: 'BUY_UPGRADE', id: 'custom-decor' });

      expect(game.state).toBe(before);
      expect(game.state.restaurant.funds).toBe(1000);
    });

    it('returns the original state for a sparse cost array at the current level', () => {
      const sparse = [150];
      sparse[2] = 450;
      const game = renderReducer({
        restaurant: { funds: 1000 },
        upgrades: [customUpgrade({ level: 1, costs: sparse })],
      });
      const before = game.state;

      game.dispatch({ type: 'BUY_UPGRADE', id: 'custom-decor' });

      expect(game.state).toBe(before);
    });

    it.each([
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['missing', undefined],
    ])('returns the original state for %s funds', (_label, funds) => {
      const game = renderReducer({
        restaurant: { funds },
        upgrades: [customUpgrade()],
      });
      const before = game.state;

      game.dispatch({ type: 'BUY_UPGRADE', id: 'custom-decor' });

      expect(game.state).toBe(before);
    });

    it('returns the original state for an unknown upgrade id', () => {
      const game = renderReducer({ restaurant: { funds: 1000 } });
      const before = game.state;

      game.dispatch({ type: 'BUY_UPGRADE', id: 'missing-upgrade' });

      expect(game.state).toBe(before);
    });

    it('completes a purchase at exact funds and advances to the quoted nextLevel', () => {
      const game = renderReducer({
        restaurant: { funds: 150, reputation: 2 },
        upgrades: [customUpgrade()],
      });

      game.dispatch({ type: 'BUY_UPGRADE', id: 'custom-decor' });

      expect(game.state.restaurant).toMatchObject({ funds: 0, reputation: 2.1 });
      expect(game.state.upgrades[0]).toMatchObject({ level: 1 });
    });

    it('preserves custom record fields and applies the reputation effect verbatim', () => {
      const game = renderReducer({
        restaurant: { funds: 300, reputation: 2 },
        upgrades: [customUpgrade({ description: 'hand rolled', costs: [150, 300] })],
      });

      game.dispatch({ type: 'BUY_UPGRADE', id: 'custom-decor' });

      expect(game.state.upgrades[0]).toMatchObject({
        id: 'custom-decor',
        description: 'hand rolled',
        level: 1,
        costs: [150, 300],
        effects: { type: 'reputation', value: 0.1 },
      });
      expect(game.state.restaurant.funds).toBe(150);
    });

    it('completes a genuine zero-cost purchase at zero funds while ignoring a forged price', () => {
      const game = renderReducer({
        restaurant: { funds: 0, reputation: 2 },
        upgrades: [customUpgrade({ costs: [0] })],
      });

      game.dispatch({ type: 'BUY_UPGRADE', id: 'custom-decor', cost: 999 });

      expect(game.state.restaurant).toMatchObject({ funds: 0, reputation: 2.1 });
      expect(game.state.upgrades[0].level).toBe(1);
    });
  });

  it('places unowned equipment and charges its canonical purchase cost exactly once', () => {
    const game = renderReducer({ restaurant: { funds: 600 } });

    game.dispatch({
      type: 'PLACE_ITEM', itemType: 'equipmentStation', equipmentId: 'eq2',
      x: 500, y: 120, rotation: 0, cost: 1,
    });

    expect(game.state.restaurant.funds).toBe(100);
    expect(game.state.equipment.find(equipment => equipment.id === 'eq2').owned).toBe(true);
    expect(game.state.kitchenStations.at(-1)).toEqual({
      id: 'k3', equipmentId: 'eq2', x: 500, y: 120,
    });
  });

  it('rejects overlapping equipment placement without charging or adding a station', () => {
    const game = renderReducer({ restaurant: { funds: 600 } });
    const before = game.state;

    game.dispatch({
      type: 'PLACE_ITEM', itemType: 'equipmentStation', equipmentId: 'eq2',
      x: 100, y: 120, rotation: 0,
    });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(600);
    expect(game.state.kitchenStations).toHaveLength(2);
  });

  it('rejects unaffordable equipment placement without charging or adding a station', () => {
    const game = renderReducer({ restaurant: { funds: 499 } });
    const before = game.state;

    game.dispatch({
      type: 'PLACE_ITEM', itemType: 'equipmentStation', equipmentId: 'eq2',
      x: 500, y: 120, rotation: 0,
    });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(499);
    expect(game.state.kitchenStations).toHaveLength(2);
  });

  it('rejects unknown equipment placement without charging or adding a station', () => {
    const game = renderReducer({ restaurant: { funds: 600 } });
    const before = game.state;

    game.dispatch({
      type: 'PLACE_ITEM', itemType: 'equipmentStation', equipmentId: 'missing',
      x: 500, y: 120, rotation: 0,
    });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(600);
    expect(game.state.kitchenStations).toHaveLength(2);
  });

  it('rejects already-owned equipment placement without charging or adding a station', () => {
    const game = renderReducer({ restaurant: { funds: 600 } });
    const before = game.state;

    game.dispatch({
      type: 'PLACE_ITEM', itemType: 'equipmentStation', equipmentId: 'eq1',
      x: 500, y: 120, rotation: 0,
    });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(600);
    expect(game.state.kitchenStations).toHaveLength(2);
  });

  it('rejects a repeated equipment placement action after the first purchase', () => {
    const game = renderReducer({ restaurant: { funds: 600 } });
    const action = {
      type: 'PLACE_ITEM', itemType: 'equipmentStation', equipmentId: 'eq2',
      x: 500, y: 120, rotation: 0,
    };

    game.dispatch(action);
    const afterPurchase = game.state;
    game.dispatch(action);

    expect(game.state).toBe(afterPurchase);
    expect(game.state.restaurant.funds).toBe(100);
    expect(game.state.kitchenStations).toHaveLength(3);
  });

  it('ignores legacy equipment purchase actions without charging or adding a station', () => {
    const game = renderReducer({ restaurant: { funds: 600 } });
    const before = game.state;

    game.dispatch({ type: 'BUY_EQUIPMENT', id: 'eq2', cost: 0 });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(600);
    expect(game.state.kitchenStations).toHaveLength(2);
  });

  it('updates equipment level multipliers using the canonical upgrade cost', () => {
    const game = renderReducer({ restaurant: { funds: 100 } });

    game.dispatch({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 0 });

    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.equipment.find(equipment => equipment.id === 'eq1')).toMatchObject({
      level: 2,
      speedMultiplier: 1.1,
      qualityBonus: 0.05,
    });
  });

  it('applies the canonical forged-cost level 9 to 10 equipment upgrade exactly once', () => {
    const equipment = createInitialState().equipment.map(candidate => candidate.id === 'eq1'
      ? { ...candidate, owned: true, level: 9 }
      : candidate);
    const game = renderReducer({ restaurant: { funds: 25600 }, equipment });

    game.dispatch({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 0 });

    const upgraded = game.state.equipment.find(candidate => candidate.id === 'eq1');
    expect(upgraded.level).toBe(10);
    expect(upgraded.speedMultiplier).toBeCloseTo(1.9);
    expect(upgraded.qualityBonus).toBeCloseTo(0.45);
    expect(game.state.restaurant.funds).toBe(0);

    const capped = game.state;
    game.dispatch({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: -25600 });
    expect(game.state).toBe(capped);
  });

  it.each([
    ['a fractional level', { owned: true, level: 1.5 }],
    ['a missing cost entry', { owned: true, level: 1, upgradeCosts: [] }],
    ['a missing cost array', { owned: true, level: 1, upgradeCosts: undefined }],
    ['a negative cost', { owned: true, level: 1, upgradeCosts: [-100] }],
    ['unowned equipment', { owned: false, level: 1, upgradeCosts: [100] }],
  ])('rejects an equipment upgrade with %s without changing state', (_label, overrides) => {
    const equipment = createInitialState().equipment.map(candidate => candidate.id === 'eq1'
      ? { ...candidate, ...overrides }
      : candidate);
    const game = renderReducer({ restaurant: { funds: 1000 }, equipment });
    const before = game.state;

    game.dispatch({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 0 });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(1000);
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['missing', undefined],
  ])('rejects an equipment upgrade when funds are %s', (_label, funds) => {
    const equipment = createInitialState().equipment.map(candidate => candidate.id === 'eq1'
      ? { ...candidate, owned: true }
      : candidate);
    const game = renderReducer({ restaurant: { funds }, equipment });
    const before = game.state;

    game.dispatch({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 0 });

    expect(game.state).toBe(before);
  });

  it('keeps a canonical zero-cost equipment upgrade working at zero funds', () => {
    const equipment = createInitialState().equipment.map(candidate => candidate.id === 'eq1'
      ? { ...candidate, owned: true, level: 1, upgradeCosts: [0] }
      : candidate);
    const game = renderReducer({ restaurant: { funds: 0 }, equipment });

    game.dispatch({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 999 });

    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.equipment.find(candidate => candidate.id === 'eq1')).toMatchObject({ level: 2 });
  });

  it('stops hiring at the staff slot limit and when salary is unaffordable', () => {
    const game = renderReducer({ restaurant: { funds: 300 } });
    const makeStaff = id => ({ id, name: id, role: 'waiter', skill: 1, morale: 80, salary: 150 });

    game.dispatch({ type: 'HIRE_STAFF', staff: makeStaff('fifth') });
    game.dispatch({ type: 'HIRE_STAFF', staff: makeStaff('sixth') });
    game.dispatch({ type: 'HIRE_STAFF', staff: makeStaff('seventh') });

    expect(game.state.staff).toHaveLength(7);
    expect(game.state.restaurant.funds).toBe(0);

    const unaffordable = renderReducer({ restaurant: { funds: 149 } });
    unaffordable.dispatch({ type: 'HIRE_STAFF', staff: makeStaff('fifth') });
    expect(unaffordable.state.staff).toHaveLength(5);
    expect(unaffordable.state.restaurant.funds).toBe(149);

    const forgedSalary = renderReducer({ restaurant: { funds: 150 } });
    forgedSalary.dispatch({ type: 'HIRE_STAFF', staff: { ...makeStaff('forged'), salary: 0 } });
    expect(forgedSalary.state.restaurant.funds).toBe(0);
    expect(forgedSalary.state.staff.at(-1).salary).toBe(150);

    const unknownRole = renderReducer({ restaurant: { funds: 1000 } });
    unknownRole.dispatch({
      type: 'HIRE_STAFF',
      staff: { ...makeStaff('invalid'), role: 'manager', salary: 0 },
    });
    expect(unknownRole.state.staff).toHaveLength(5);
    expect(unknownRole.state.restaurant.funds).toBe(1000);
  });

  it('does not let staff development or service counters overdraw funds', () => {
    const training = renderReducer({ restaurant: { funds: 100 } });
    training.dispatch({ type: 'TRAIN_STAFF', id: 'starter-cook', cost: 0 });
    expect(training.state.restaurant.funds).toBe(100);
    expect(training.state.staff.find(staff => staff.id === 'starter-cook')).toMatchObject({
      skill: 3, morale: 80, carryingServiceItemIds: [],
    });

    training.dispatch({ type: 'GIVE_BONUS', id: 'starter-cook', cost: -100 });
    expect(training.state.restaurant.funds).toBe(50);
    expect(training.state.staff.find(staff => staff.id === 'starter-cook').morale).toBe(100);

    const service = renderReducer({ restaurant: { funds: 299 } });
    service.dispatch({ type: 'BUY_SERVICE_TABLE', cost: 0 });
    expect(service.state.restaurant.funds).toBe(299);
    expect(service.state.serviceTables).toHaveLength(1);
  });

  it('charges the shared current-skill training price rather than a caller-supplied cost', () => {
    const game = renderReducer({
      restaurant: { funds: 620 },
      staff: createInitialState().staff.map(staff => staff.id === 'starter-cook'
        ? { ...staff, skill: 3 }
        : staff),
    });

    game.dispatch({ type: 'TRAIN_STAFF', id: 'starter-cook', cost: 1 });

    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.staff.find(staff => staff.id === 'starter-cook'))
      .toMatchObject({ skill: 4, morale: 90 });
  });

  it('settles target-owned work before training changes the worker rate', () => {
    const initial = createInitialState();
    const game = renderReducer({
      restaurant: { funds: 620, gameTime: 100 },
      staff: initial.staff.map(staff => staff.id === 'starter-cook'
        ? {
          ...staff,
          task: { type: 'clean_table', tableId: 't1', cleaningStartedAt: 0 },
        }
        : staff),
      tables: initial.tables.map(table => table.id === 't1'
        ? {
          ...table,
          status: 'dirty',
          cleaningAction: {
            staffId: 'starter-cook', startedAt: 0, cleaningStartedAt: 0,
            accumulatedWork: 0, lastProgressAt: 0,
          },
        }
        : table),
    });

    game.dispatch({ type: 'TRAIN_STAFF', id: 'starter-cook', cost: 1 });

    expect(game.state.staff.find(staff => staff.id === 'starter-cook'))
      .toMatchObject({ skill: 4, morale: 90 });
    expect(game.state.tables.find(table => table.id === 't1').cleaningAction)
      .toMatchObject({ staffId: 'starter-cook', accumulatedWork: 130, lastProgressAt: 100 });
  });

  it('settles service-item work before a bonus changes the worker rate', () => {
    const initial = createInitialState();
    const game = renderReducer({
      restaurant: { funds: 50, gameTime: 100 },
      washStations: [{ id: 'wash1', type: 'manual', x: 300, y: 120, w: 40, h: 40 }],
      staff: initial.staff.map(staff => staff.id === 'starter-janitor'
        ? {
          ...staff,
          task: { type: 'wash_item', serviceItemId: 'dirty', washStationId: 'wash1', washingStartedAt: 0 },
        }
        : staff),
      serviceItems: [{
        id: 'dirty', kind: 'dish', state: 'washing', washStationId: 'wash1',
        assignedStaffId: 'starter-janitor', washStartedAt: 0,
        accumulatedWork: 0, lastProgressAt: 0,
      }],
    });

    game.dispatch({ type: 'GIVE_BONUS', id: 'starter-janitor' });

    expect(game.state.serviceItems[0]).toMatchObject({ accumulatedWork: 130, lastProgressAt: 100 });
    expect(game.state.staff.find(staff => staff.id === 'starter-janitor').task)
      .toMatchObject({ accumulatedWork: 130, lastProgressAt: 100 });
  });

  it('ignores a caller-supplied bonus cost in favour of the canonical $50', () => {
    const initial = createInitialState();
    const game = renderReducer({
      restaurant: { funds: 600 },
      staff: initial.staff.map(worker => worker.id === 'starter-cook'
        ? { ...worker, morale: 50 }
        : worker),
    });

    game.dispatch({ type: 'GIVE_BONUS', id: 'starter-cook', cost: -100 });

    expect(game.state.restaurant.funds).toBe(550);
    expect(game.state.staff.find(worker => worker.id === 'starter-cook'))
      .toMatchObject({ morale: 70, salary: 200 });
  });

  it('caps a bonus at full morale and leaves salary and peers unchanged', () => {
    const initial = createInitialState();
    const game = renderReducer({
      restaurant: { funds: 600 },
      staff: initial.staff.map(worker => worker.id === 'starter-cook'
        ? { ...worker, morale: 95 }
        : worker),
    });

    game.dispatch({ type: 'GIVE_BONUS', id: 'starter-cook' });

    expect(game.state.restaurant.funds).toBe(550);
    expect(game.state.staff.find(worker => worker.id === 'starter-cook'))
      .toMatchObject({ morale: 100, salary: 200 });
    expect(game.state.staff.find(worker => worker.id === 'starter-waiter'))
      .toBe(initial.staff.find(worker => worker.id === 'starter-waiter'));
  });

  it.each([
    ['full morale', 100, 600, 'starter-cook'],
    ['nonfinite morale', Number.NaN, 600, 'starter-cook'],
    ['missing worker', 80, 600, 'missing-staff'],
    ['unaffordable funds', 80, 49, 'starter-cook'],
  ])('rejects a %s bonus atomically without changing salary', (_label, morale, funds, id) => {
    const initial = createInitialState();
    const game = renderReducer({
      restaurant: { funds },
      staff: initial.staff.map(worker => worker.id === 'starter-cook'
        ? { ...worker, morale }
        : worker),
    });
    const before = game.state;
    const salaryBefore = before.staff.find(worker => worker.id === 'starter-cook').salary;

    game.dispatch({ type: 'GIVE_BONUS', id, cost: 0 });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(funds);
    expect(game.state.staff.find(worker => worker.id === 'starter-cook').salary).toBe(salaryBefore);
  });

  it('caps trained skill and morale without discarding an existing load', () => {
    const training = renderReducer({
      restaurant: { funds: 17600 },
      staff: createInitialState().staff.map(staff => staff.id === 'starter-cook'
        ? { ...staff, skill: 9, morale: 95, carryingServiceItemIds: ['dish', 'drink'] }
        : staff),
      customers: [
        { id: 'c1', state: 'waiting_for_items', dishId: 'dish' },
        { id: 'c2', state: 'waiting_for_items', drinkId: 'water' },
      ],
      serviceItems: [
        { id: 'dish', kind: 'dish', state: 'carried', customerId: 'c1' },
        { id: 'drink', kind: 'drink', state: 'carried', customerId: 'c2' },
      ],
    });

    training.dispatch({ type: 'TRAIN_STAFF', id: 'starter-cook' });

    expect(training.state.staff.find(staff => staff.id === 'starter-cook')).toMatchObject({
      skill: 10, morale: 100, carryingServiceItemIds: ['dish', 'drink'],
    });
    expect(training.state.restaurant.funds).toBe(0);
  });

  it('uses the canonical expansion cost and rejects expansion at the configured maximum', () => {
    const game = renderReducer({ restaurant: { funds: 20000, expansionLevel: 3 } });
    const initialStationCount = game.state.kitchenStations.length;

    game.dispatch({ type: 'EXPAND', cost: 1 });

    expect(game.state.restaurant).toMatchObject({ funds: 14000, expansionLevel: 4 });
    expect(game.state.kitchenStations).toHaveLength(initialStationCount + 1);

    game.dispatch({ type: 'EXPAND', cost: 1 });

    expect(game.state.restaurant).toMatchObject({ funds: 14000, expansionLevel: 4 });
    expect(game.state.kitchenStations).toHaveLength(initialStationCount + 1);
  });

  it('allocates an expanded kitchen station after the greatest existing suffix', () => {
    const game = renderReducer({
      restaurant: { funds: 1000, expansionLevel: 1 },
      kitchenStations: [
        { id: 'k1', equipmentId: null, x: 100, y: 120 },
        { id: 'k3', equipmentId: null, x: 200, y: 120 },
      ],
    });

    game.dispatch({ type: 'EXPAND' });

    expect(game.state.kitchenStations.at(-1).id).toBe('k4');
    expect(new Set(game.state.kitchenStations.map(station => station.id)).size)
      .toBe(game.state.kitchenStations.length);
  });

  it('places an expanded kitchen station in a save-safe snapped slot', () => {
    const game = renderReducer({ version: SAVE_VERSION, restaurant: { funds: 10000 } });

    game.dispatch({ type: 'EXPAND' });

    expect(game.state.restaurant).toMatchObject({ funds: 9000, expansionLevel: 2 });
    expect(game.state.kitchenStations.at(-1)).toMatchObject({ id: 'k3', x: 260, y: 120 });

    const snapshot = movementSaveSnapshot(game.state);
    const restored = hydrateState(snapshot, createInitialState());

    expect(restored.kitchenStations).toEqual(game.state.kitchenStations);
    expect(restored.restaurant).toMatchObject({ funds: 9000, expansionLevel: 2 });
  });

  it('keeps repeated expansions valid around moved fixtures and kitchen ID gaps', () => {
    const game = renderReducer({
      version: SAVE_VERSION,
      restaurant: { funds: 10000, expansionLevel: 1 },
      kitchenStations: [
        { id: 'k1', equipmentId: 'eq1', x: 100, y: 120 },
        { id: 'k7', equipmentId: null, x: 360, y: 120 },
      ],
      washStations: [{ id: 'wash1', type: 'manual', x: 240, y: 120, w: 40, h: 40 }],
      serviceTables: [{ id: 'st1', x: 500, y: 120 }],
    });

    game.dispatch({ type: 'EXPAND' });
    game.dispatch({ type: 'EXPAND' });
    game.dispatch({ type: 'EXPAND' });

    const snapshot = movementSaveSnapshot(game.state);
    const restored = hydrateState(snapshot, createInitialState());

    expect(game.state.restaurant).toMatchObject({ funds: 0, expansionLevel: 4 });
    expect(game.state.kitchenStations.map(station => station.id)).toEqual([
      'k1', 'k7', 'k8', 'k9', 'k10',
    ]);
    expect(game.state.kitchenStations.slice(2).map(station => ({ x: station.x, y: station.y })))
      .toEqual([{ x: 280, y: 120 }, { x: 400, y: 120 }, { x: 460, y: 120 }]);
    expect(restored.kitchenStations).toEqual(game.state.kitchenStations);
  });

  it('adds a bare Drinks Dispenser at the quoted price without changing equipment ownership', () => {
    const game = renderReducer({ restaurant: { funds: 1000, expansionLevel: 1 } });
    const previousStationCount = game.state.kitchenStations.length;
    const equipmentOwnership = game.state.equipment.map(({ id, owned }) => ({ id, owned }));

    game.dispatch({ type: 'EXPAND' });

    expect(game.state.restaurant).toMatchObject({ funds: 0, expansionLevel: 2 });
    expect(game.state.kitchenStations).toHaveLength(previousStationCount + 1);
    expect(game.state.kitchenStations.at(-1)).toMatchObject({ equipmentId: null });
    expect(game.state.equipment.map(({ id, owned }) => ({ id, owned }))).toEqual(equipmentOwnership);
  });

  it('rejects expansion atomically when a real fixture blocks every post-expansion slot', () => {
    const expandedWorld = getRestaurantWorld({ expansionLevel: 2 });
    const game = renderReducer({
      restaurant: { funds: 10000, expansionLevel: 1 },
      tables: [],
      chairs: [],
      kitchenStations: [],
      serviceTables: [],
      cashierStations: [],
      // This real wash-station footprint intentionally covers the whole
      // level-2 floor, exhausting every candidate without mocking placement.
      washStations: [{
        id: 'blocking-sink',
        type: 'manual',
        x: expandedWorld.floorX,
        y: expandedWorld.diningY,
        w: expandedWorld.floorW,
        h: expandedWorld.floorH - (expandedWorld.diningY - expandedWorld.kitchenY),
      }],
    });
    const before = game.state;
    const beforeStations = before.kitchenStations;

    game.dispatch({ type: 'EXPAND' });

    expect(game.state).toBe(before);
    expect(game.state.restaurant).toMatchObject({ funds: 10000, expansionLevel: 1 });
    expect(game.state.kitchenStations).toBe(beforeStations);
    expect(game.state.kitchenStations).toEqual([]);
  });

  it('charges every expansion transition exactly once and places literal snapped stations', () => {
    const game = renderReducer({ restaurant: { funds: 10000, expansionLevel: 1 } });

    game.dispatch({ type: 'EXPAND' });
    expect(game.state.restaurant).toMatchObject({ funds: 9000, expansionLevel: 2 });

    game.dispatch({ type: 'EXPAND' });
    expect(game.state.restaurant).toMatchObject({ funds: 6000, expansionLevel: 3 });

    game.dispatch({ type: 'EXPAND' });
    expect(game.state.restaurant).toMatchObject({ funds: 0, expansionLevel: 4 });

    expect(game.state.kitchenStations).toEqual([
      { id: 'k1', equipmentId: 'eq1', x: 100, y: 120 },
      { id: 'k2', equipmentId: null, x: 360, y: 120 },
      { id: 'k3', equipmentId: null, x: 260, y: 120 },
      { id: 'k4', equipmentId: null, x: 400, y: 120 },
      { id: 'k5', equipmentId: null, x: 460, y: 120 },
    ]);

    const capped = game.state;
    game.dispatch({ type: 'EXPAND', cost: 0, nextLevel: 9 });
    expect(game.state).toBe(capped);
  });

  it.each([
    ['below cost', 999.5],
    ['NaN funds', Number.NaN],
    ['string funds', '1000'],
  ])('rejects expansion with %s atomically', (_label, funds) => {
    const game = renderReducer({ restaurant: { funds, expansionLevel: 1 } });
    const before = game.state;

    game.dispatch({ type: 'EXPAND' });

    expect(game.state).toBe(before);
    expect(game.state.restaurant.expansionLevel).toBe(1);
  });

  it('recomputes the canonical price for a subsequent expansion instead of reusing a stale quote', () => {
    const game = renderReducer({ restaurant: { funds: 4000, expansionLevel: 1 } });

    game.dispatch({ type: 'EXPAND' });
    expect(game.state.restaurant).toMatchObject({ funds: 3000, expansionLevel: 2 });

    game.dispatch({ type: 'EXPAND' });
    expect(game.state.restaurant).toMatchObject({ funds: 0, expansionLevel: 3 });
  });

  it('ignores caller-supplied expansion level and price fields', () => {
    const game = renderReducer({ restaurant: { funds: 2000, expansionLevel: 1 } });

    game.dispatch({ type: 'EXPAND', level: 4, nextLevel: 4, newLevel: 4, cost: 0, price: 0 });

    expect(game.state.restaurant).toMatchObject({ funds: 1000, expansionLevel: 2 });
    expect(game.state.kitchenStations).toHaveLength(3);
  });

  it('enforces authored price bounds and paid dish quality', () => {
    const game = renderReducer({ restaurant: { funds: 50 } });

    game.dispatch({ type: 'UPDATE_DISH', id: 'starter-toast', changes: { price: -20, quality: 10 } });
    expect(game.state.dishes[0]).toMatchObject({ price: 9, quality: 1 });

    game.dispatch({ type: 'UPDATE_DISH', id: 'starter-toast', changes: { price: 101 } });
    expect(game.state.dishes[0].price).toBe(15);

    game.dispatch({ type: 'UPGRADE_DISH_QUALITY', id: 'starter-toast', cost: 0 });
    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.dishes[0].quality).toBe(2);

    game.dispatch({ type: 'UPGRADE_DISH_QUALITY', id: 'starter-toast', cost: -50 });
    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.dishes[0].quality).toBe(2);

    game.dispatch({ type: 'UPDATE_DISH', id: 'starter-toast', changes: { price: Number.POSITIVE_INFINITY } });
    expect(game.state.dishes[0].price).toBe(15);
  });

  it('pins the authored-dish quality cost boundary, cap and forged cost', () => {
    const initial = createInitialState();
    const exact = renderReducer({ restaurant: { funds: 50 } });
    exact.dispatch({ type: 'UPGRADE_DISH_QUALITY', id: 'starter-toast', cost: 1 });
    expect(exact.state.restaurant.funds).toBe(0);
    expect(exact.state.dishes[0].quality).toBe(2);

    const short = renderReducer({ restaurant: { funds: 49.99 } });
    const shortState = short.state;
    short.dispatch({ type: 'UPGRADE_DISH_QUALITY', id: 'starter-toast', cost: -50 });
    expect(short.state).toBe(shortState);

    const cappedDish = { ...initial.dishes[0], quality: 10 };
    const cappedCookbook = { ...initial.cookbook, entries: { ...initial.cookbook.entries,
      toast: { ...initial.cookbook.entries.toast, menuSettings: {
        ...initial.cookbook.entries.toast.menuSettings, quality: 10,
      } },
    } };
    const capped = renderReducer({ restaurant: { funds: 50 }, dishes: [cappedDish], cookbook: cappedCookbook });
    const cappedState = capped.state;
    capped.dispatch({ type: 'UPGRADE_DISH_QUALITY', id: 'starter-toast', cost: 1 });
    expect(capped.state).toBe(cappedState);
    expect(capped.state.restaurant.funds).toBe(50);
  });

  it('does not allow generic dish creation even beyond legacy recipe slots', () => {
    const game = renderReducer({ recipeSlots: 1 });
    const extraDish = { ...game.state.dishes[0], id: 'extra-dish' };
    const before = game.state;

    game.dispatch({ type: 'ADD_DISH', dish: extraDish });

    expect(game.state).toBe(before);
    expect(game.state.dishes).toHaveLength(1);
  });

  it('unlocks a canonical drink once at its catalogue cost', () => {
    const game = renderReducer({ restaurant: { funds: 500 } });

    game.dispatch({ type: 'UNLOCK_DRINK', id: 'tea', cost: 1 });
    game.dispatch({ type: 'UNLOCK_DRINK', id: 'tea', cost: 1 });

    expect(game.state.restaurant.funds).toBe(350);
    expect(game.state.unlockedDrinkIds).toEqual(['water', 'tea']);
  });

  it('rejects unknown and unaffordable drink unlocks', () => {
    const game = renderReducer({ restaurant: { funds: 149 } });

    game.dispatch({ type: 'UNLOCK_DRINK', id: 'tea' });
    game.dispatch({ type: 'UNLOCK_DRINK', id: 'unknown' });

    expect(game.state.restaurant.funds).toBe(149);
    expect(game.state.unlockedDrinkIds).toEqual(['water']);
  });

  it('unlocks Iced Tea only at its exact 150 cost and only once', () => {
    expect(createInitialState().unlockedDrinkIds).toEqual(['water']);

    const poor = renderReducer({ restaurant: { funds: 149 } });
    poor.dispatch({ type: 'UNLOCK_DRINK', id: 'iced-tea' });
    expect(poor.state.restaurant.funds).toBe(149);
    expect(poor.state.unlockedDrinkIds).toEqual(['water']);

    const game = renderReducer({ restaurant: { funds: 150 } });
    game.dispatch({ type: 'UNLOCK_DRINK', id: 'iced-tea' });
    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.unlockedDrinkIds).toEqual(['water', 'iced-tea']);

    game.dispatch({ type: 'UNLOCK_DRINK', id: 'iced-tea' });
    expect(game.state.restaurant.funds).toBe(0);
    expect(game.state.unlockedDrinkIds).toEqual(['water', 'iced-tea']);
  });

  it('unlocks Premium Lemonade only at its exact 450 cost and only once', () => {
    expect(createInitialState().unlockedDrinkIds).toEqual(['water']);

    const poor = renderReducer({ restaurant: { funds: 449 } });
    poor.dispatch({ type: 'UNLOCK_DRINK', id: 'premium-lemonade' });
    expect(poor.state.restaurant.funds).toBe(449);
    expect(poor.state.unlockedDrinkIds).toEqual(['water']);

    const exact = renderReducer({ restaurant: { funds: 450 } });
    exact.dispatch({ type: 'UNLOCK_DRINK', id: 'premium-lemonade' });
    expect(exact.state.restaurant.funds).toBe(0);
    expect(exact.state.unlockedDrinkIds).toEqual(['water', 'premium-lemonade']);

    exact.dispatch({ type: 'UNLOCK_DRINK', id: 'premium-lemonade' });
    expect(exact.state.restaurant.funds).toBe(0);
    expect(exact.state.unlockedDrinkIds).toEqual(['water', 'premium-lemonade']);
  });

  it('updates only an unlocked known drink price', () => {
    const game = renderReducer({
      unlockedDrinkIds: ['water', 'tea'], drinkOverrides: {},
      restaurant: { funds: 200 },
    });
    game.dispatch({ type: 'UPDATE_DRINK', id: 'tea', changes: { price: 19.6, popularity: 100 } });
    expect(game.state.drinkOverrides).toEqual({ tea: { price: 20 } });
    game.dispatch({ type: 'UPDATE_DRINK', id: 'coffee', changes: { price: 10 } });
    expect(game.state.drinkOverrides).toEqual({ tea: { price: 20 } });
  });

  it('upgrades unlocked drink quality once for $50 and caps level ten', () => {
    const game = renderReducer({
      unlockedDrinkIds: ['water'], drinkOverrides: {},
      restaurant: { funds: 100 },
    });
    game.dispatch({ type: 'UPGRADE_DRINK_QUALITY', id: 'water' });
    expect(game.state.restaurant.funds).toBe(50);
    expect(game.state.drinkOverrides.water).toEqual({ quality: 2 });
  });

  it('rejects malformed, locked, unknown, unaffordable, and capped drink actions', () => {
    const missingChanges = renderReducer({ unlockedDrinkIds: ['water'] });
    const missingChangesState = missingChanges.state;
    missingChanges.dispatch({ type: 'UPDATE_DRINK', id: 'water' });
    expect(missingChanges.state).toBe(missingChangesState);

    const invalidPrice = renderReducer({ unlockedDrinkIds: ['water'] });
    const invalidPriceState = invalidPrice.state;
    invalidPrice.dispatch({ type: 'UPDATE_DRINK', id: 'water', changes: { price: Number.NaN } });
    expect(invalidPrice.state).toBe(invalidPriceState);
    invalidPrice.dispatch({ type: 'UPDATE_DRINK', id: 'water', changes: {} });
    expect(invalidPrice.state).toBe(invalidPriceState);

    const locked = renderReducer({ unlockedDrinkIds: ['water'] });
    const lockedState = locked.state;
    locked.dispatch({ type: 'UPDATE_DRINK', id: 'tea', changes: { price: 10 } });
    expect(locked.state).toBe(lockedState);

    const unknown = renderReducer({ unlockedDrinkIds: ['water'] });
    const unknownState = unknown.state;
    unknown.dispatch({ type: 'UPGRADE_DRINK_QUALITY', id: 'missing' });
    expect(unknown.state).toBe(unknownState);

    const insufficient = renderReducer({
      unlockedDrinkIds: ['water'], restaurant: { funds: 49 },
    });
    const insufficientState = insufficient.state;
    insufficient.dispatch({ type: 'UPGRADE_DRINK_QUALITY', id: 'water' });
    expect(insufficient.state).toBe(insufficientState);
    expect(insufficient.state.restaurant.funds).toBe(49);

    const capped = renderReducer({
      unlockedDrinkIds: ['water'], drinkOverrides: { water: { quality: 10 } },
    });
    const cappedState = capped.state;
    capped.dispatch({ type: 'UPGRADE_DRINK_QUALITY', id: 'water' });
    expect(capped.state).toBe(cappedState);
    expect(capped.state.restaurant.funds).toBe(600);
  });

  it('pins the drink quality cost boundary, cap and forged cost', () => {
    const exact = renderReducer({
      unlockedDrinkIds: ['water'], drinkOverrides: {},
      restaurant: { funds: 50 },
    });
    exact.dispatch({ type: 'UPGRADE_DRINK_QUALITY', id: 'water', cost: 1 });
    expect(exact.state.restaurant.funds).toBe(0);
    expect(exact.state.drinkOverrides.water).toEqual({ quality: 2 });

    const short = renderReducer({ unlockedDrinkIds: ['water'], restaurant: { funds: 49.99 } });
    const shortState = short.state;
    short.dispatch({ type: 'UPGRADE_DRINK_QUALITY', id: 'water', cost: -50 });
    expect(short.state).toBe(shortState);

    const capped = renderReducer({
      unlockedDrinkIds: ['water'], drinkOverrides: { water: { quality: 10 } },
      restaurant: { funds: 50 },
    });
    const cappedState = capped.state;
    capped.dispatch({ type: 'UPGRADE_DRINK_QUALITY', id: 'water' });
    expect(capped.state).toBe(cappedState);
    expect(capped.state.restaurant.funds).toBe(50);
  });

  it('rejects generic creation and cannot mutate an unowned or missing authored recipe', () => {
    const initial = createInitialState();
    expect(gameReducer(initial, { type: 'ADD_DISH', dish: { ...initial.dishes[0], id: 'custom' } })).toBe(initial);
    expect(gameReducer(initial, { type: 'UPDATE_DISH', id: 'missing', changes: { name: 'Fake' } })).toBe(initial);

    const unownedDish = { ...initial.dishes[0], id: 'cookbook:cheese-toast', cookbookId: 'cheese-toast' };
    const unownedState = { ...initial, dishes: [unownedDish] };
    for (const action of [
      { type: 'UPDATE_DISH', id: unownedDish.id, changes: { name: 'Forged' } },
      { type: 'REMOVE_DISH', id: unownedDish.id },
      { type: 'UPGRADE_DISH_QUALITY', id: unownedDish.id },
    ]) expect(gameReducer(unownedState, action)).toBe(unownedState);
  });
});

describe('GameProvider service counter actions', () => {
  beforeEach(() => localStorage.clear());

  it('blocks deletion for a unified on-service item on the counter', () => {
    const game = renderReducer({
      serviceTables: [
        { id: 'st1', x: 140, y: 120 },
        { id: 'st2', x: 400, y: 120 },
      ],
      customers: [{ id: 'c1', state: 'waiting_for_items', dishId: 'd1' }],
       serviceItems: [{ id: 'i1', kind: 'dish', customerId: 'c1', serviceTableId: 'st1', state: 'on_service' }],
    });

    game.dispatch({ type: 'DELETE_SERVICE_TABLE', id: 'st1' });

     expect(game.state.serviceTables.map(table => table.id)).toEqual(['st1', 'st2']);
  });

  it('allows deletion when an item is carried away from the counter', () => {
    const game = renderReducer({
      serviceTables: [
        { id: 'st1', x: 140, y: 120 },
        { id: 'st2', x: 400, y: 120 },
      ],
       serviceItems: [{ id: 'i1', kind: 'dish', customerId: 'c1', serviceTableId: 'st1', state: 'carried' }],
    });

    game.dispatch({ type: 'DELETE_SERVICE_TABLE', id: 'st1' });
     expect(game.state.serviceTables.map(table => table.id)).toEqual(['st2']);
  });

  it('blocks deletion for an exact valid drink reservation', () => {
    const game = renderReducer({
      serviceTables: [{ id: 'st1', x: 140, y: 120 }],
      customers: [{ id: 'c1', state: 'waiting_for_items', drinkId: 'water' }],
      serviceItems: [{ id: 'i1', kind: 'drink', menuItemId: 'water', customerId: 'c1', state: 'preparing', serviceTableId: 'st1', serviceSlotIndex: 2, assignedStaffId: 'w1' }],
       staff: [{ id: 'w1', role: 'cook', task: { type: 'prepare_drink', serviceItemId: 'i1', serviceTableId: 'st1', serviceSlotIndex: 2 } }],
    });
    game.dispatch({ type: 'DELETE_SERVICE_TABLE', id: 'st1' });
    expect(game.state.serviceTables).toHaveLength(1);
  });

  it('blocks deletion for a cancelled physical counter occupant', () => {
    const game = renderReducer({
      serviceTables: [{ id: 'st1', x: 140, y: 120 }],
      serviceItems: [{
        id: 'waste', kind: 'dish', serviceTableId: 'st1', serviceSlotIndex: 0,
        state: 'to_clean', foodCancelled: true, deliveryProhibited: true,
        cancelledAt: 100, x: 150, y: 130,
        wasteOrigin: { state: 'on_service', serviceTableId: 'st1', serviceSlotIndex: 0,
          x: 150, y: 130 },
      }],
    });

    game.dispatch({ type: 'DELETE_SERVICE_TABLE', id: 'st1' });

    expect(game.state.serviceTables).toEqual([{ id: 'st1', x: 140, y: 120 }]);
  });

  it('blocks deletion for a cook-carried dish reserved for a counter slot', () => {
    const initial = createInitialState();
    const game = renderReducer({
      serviceTables: [{ id: 'st1', x: 140, y: 120 }],
      staff: [
        ...initial.staff.filter(worker => worker.id !== 'starter-cook'),
        {
          ...initial.staff.find(worker => worker.id === 'starter-cook'),
          id: 'cook', x: 220, y: 220, carryingServiceItemIds: ['carried-dish'],
        },
      ],
      serviceItems: [{
        id: 'carried-dish', kind: 'dish', serviceTableId: 'st1', serviceSlotIndex: 0,
        state: 'carried', assignedStaffId: 'cook', customerId: 'c1', x: 220, y: 220,
      }],
      customers: [{ id: 'c1', state: 'waiting_for_items', dishId: 'starter-toast' }],
    });

    game.dispatch({ type: 'DELETE_SERVICE_TABLE', id: 'st1' });

    expect(game.state.serviceTables).toEqual([{ id: 'st1', x: 140, y: 120 }]);
  });

  it('allows deletion for a malformed drink reservation', () => {
    const game = renderReducer({
      serviceTables: [{ id: 'st1', x: 140, y: 120 }],
      customers: [{ id: 'c1', state: 'waiting_for_items', drinkId: 'water' }],
      serviceItems: [{ id: 'i1', kind: 'drink', menuItemId: 'water', customerId: 'c1', state: 'preparing', serviceTableId: 'st1', serviceSlotIndex: 2, assignedStaffId: 'w1' }],
       staff: [{ id: 'w1', role: 'waiter', task: { type: 'prepare_drink', serviceItemId: 'i1', serviceTableId: 'st1', serviceSlotIndex: 2 } }],
    });
    game.dispatch({ type: 'DELETE_SERVICE_TABLE', id: 'st1' });
    expect(game.state.serviceTables).toEqual([]);
  });

  it('preserves cleanup items when deleting an unoccupied counter', () => {
    const cleanupItem = {
      id: 'service-item-1', kind: 'dish', menuItemId: 'starter-toast', customerId: 'c1',
      serviceTableId: 'st1', state: 'to_clean',
    };
    const game = renderReducer({
      serviceTables: [{ id: 'st1', x: 140, y: 120 }],
      serviceItems: [cleanupItem],
    });
    game.dispatch({ type: 'DELETE_SERVICE_TABLE', id: 'st1' });
    expect(game.state.serviceTables).toEqual([]);

    game.dispatch({ type: 'DELETE_SERVICE_TABLE', id: 'st2' });
    expect(game.state.serviceTables).toEqual([]);
    expect(game.state.serviceItems).toEqual([cleanupItem]);
  });
});

describe('GameProvider fixture movement actions', () => {
  beforeEach(() => localStorage.clear());

  it('delegates the unified action while preserving station equipment', () => {
    const game = renderReducer();

    game.dispatch({
      type: 'MOVE_FIXTURES',
      items: [{ type: 'kitchenStation', id: 'k1', x: 500, y: 120 }],
    });

    expect(game.state.kitchenStations.find(station => station.id === 'k1')).toEqual({
      id: 'k1', equipmentId: 'eq1', x: 500, y: 120,
    });
  });

  it('retains accepted legacy table, chair, wash, counter, and grouped payloads', () => {
    const tableGame = renderReducer();
    tableGame.dispatch({ type: 'MOVE_TABLE', id: 't1', x: 300, y: 240 });
    expect(tableGame.state.tables[0]).toMatchObject({ x: 300, y: 240 });
    expect(tableGame.state.chairs.slice(0, 2)).toEqual([
      { id: 'ch1', tableId: 't1', x: 310, y: 220, rotation: 2 },
      { id: 'ch2', tableId: 't1', x: 310, y: 280, rotation: 0 },
    ]);

    const chairGame = renderReducer();
    chairGame.dispatch({ type: 'MOVE_CHAIR', id: 'ch1', x: 180, y: 210, rotation: 1 });
    expect(chairGame.state.chairs[0]).toMatchObject({ x: 180, y: 210, rotation: 1 });

    const washGame = renderReducer({
      washStations: [{ id: 'wash2', type: 'automatic', x: 300, y: 120, w: 40, h: 40 }],
    });
    washGame.dispatch({ type: 'MOVE_WASH_STATION', id: 'wash2', x: 500, y: 300 });
    expect(washGame.state.washStations[0]).toMatchObject({ x: 500, y: 300 });

    const counterGame = renderReducer();
    counterGame.dispatch({ type: 'MOVE_SERVICE_TABLE', id: 'st1', x: 500, y: 120 });
    expect(counterGame.state.serviceTables[0]).toMatchObject({ x: 500, y: 120 });

    const groupedGame = renderReducer();
    groupedGame.dispatch({
      type: 'MOVE_ITEMS',
      items: [
        { type: 'table', id: 't1', x: 300, y: 240 },
        { type: 'chair', id: 'ch1', x: 310, y: 220, rotation: 2 },
        { type: 'chair', id: 'ch2', x: 310, y: 280, rotation: 0 },
      ],
    });
    expect(groupedGame.state.tables[0]).toMatchObject({ x: 300, y: 240 });
    expect(groupedGame.state.chairs.slice(0, 2).map(chair => [chair.x, chair.y])).toEqual([
      [310, 220], [310, 280],
    ]);
  });
});

describe('GameProvider pause toggles', () => {
  beforeEach(() => localStorage.clear());

  it.each([1, 2, 4])('preserves the original speed %s across two pause toggles', speed => {
    const game = renderReducer();

    game.dispatch({ type: 'SET_SPEED', speed });
    expect(game.state).toMatchObject({ speed, paused: false });

    game.dispatch({ type: 'TOGGLE_PAUSE' });
    expect(game.state).toMatchObject({ speed, paused: true });

    game.dispatch({ type: 'TOGGLE_PAUSE' });
    expect(game.state).toMatchObject({ speed, paused: false });
  });
});

describe('gameReducer speed actions', () => {
  const state = createInitialState();

  it.each([0, 3, -1, Number.NaN, Number.POSITIVE_INFINITY, '2', null, undefined])(
    'ignores unsupported speed payload %s',
    speed => {
      expect(gameReducer(state, { type: 'SET_SPEED', speed })).toBe(state);
    },
  );

  it.each([1, 2, 4])('accepts supported speed %s', speed => {
    const result = gameReducer(state, { type: 'SET_SPEED', speed });

    expect(result).not.toBe(state);
    expect(result.speed).toBe(speed);
  });
});

describe('GameProvider menu sales telemetry', () => {
  beforeEach(() => localStorage.clear());

  it('removes a deleted cookbook dish ID without disturbing unrelated counters', () => {
    const initial = createInitialState();
    const game = renderReducer({
      menuSales: {
        day: 1,
        dishes: [
          { key: 'starter-toast', count: 1 },
        ],
        drinks: [],
      },
    });

    game.dispatch({ type: 'REMOVE_DISH', id: 'starter-toast' });

    expect(game.state.dishes).toEqual([]);
    expect(game.state.menuSales).toEqual({ day: 1, dishes: [], drinks: [] });
  });

  it('preserves counters through price, name, quality and suspension changes', () => {
    const game = renderReducer({
      menuSales: {
        day: 1,
        dishes: [{ key: 'starter-toast', count: 4 }],
        drinks: [{ key: 'water', count: 2 }],
      },
    });
    const expectedSales = {
      day: 1,
      dishes: [{ key: 'starter-toast', count: 4, gross: 0, grossComplete: false }],
      drinks: [{ key: 'water', count: 2, gross: 0, grossComplete: false }],
    };

    game.dispatch({ type: 'UPDATE_DISH', id: 'starter-toast', changes: { price: 15 } });
    expect(game.state.menuSales).toEqual(expectedSales);
    game.dispatch({ type: 'UPDATE_DISH', id: 'starter-toast', changes: { name: 'Renamed' } });
    expect(game.state.menuSales).toEqual(expectedSales);
    game.dispatch({ type: 'UPGRADE_DISH_QUALITY', id: 'starter-toast' });
    expect(game.state.dishes[0].quality).toBe(2);
    expect(game.state.menuSales).toEqual(expectedSales);
    game.dispatch({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'starter-toast', suspended: true });
    expect(game.state.menuSales).toEqual(expectedSales);
  });
});

describe('GameProvider fixture sale expectations', () => {
  beforeEach(() => localStorage.clear());

  it('forwards the expected descriptor through SELL_ITEMS', () => {
    const game = renderReducer({
      restaurant: { funds: 600 },
      tables: [{ id: 't1', seats: 1, status: 'empty', x: 100, y: 100 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 100, y: 80, rotation: 0 }],
    });
    const requestedItems = [{ type: 'table', id: 't1' }];
    const expectedSale = getFixtureSaleExpectation(
      getSaleSelection(game.state, requestedItems),
    );

    game.dispatch({ type: 'SELL_ITEMS', items: requestedItems, expectedSale });

    expect(game.state.tables).toEqual([]);
    expect(game.state.chairs).toEqual([]);
    expect(game.state.restaurant.funds).toBe(600 + expectedSale.refund);
  });

  it('rejects stale or forged expected descriptors atomically', () => {
    const game = renderReducer({
      restaurant: { funds: 600 },
      tables: [{ id: 't1', seats: 1, status: 'empty', x: 100, y: 100 }],
      chairs: [],
    });
    const requestedItems = [{ type: 'table', id: 't1' }];
    const expectedSale = getFixtureSaleExpectation(
      getSaleSelection(game.state, requestedItems),
    );
    const before = game.state;

    game.dispatch({ type: 'SELL_ITEMS', items: requestedItems,
      expectedSale: { ...expectedSale, refund: expectedSale.refund + 1 } });
    expect(game.state).toBe(before);
    expect(game.state.restaurant.funds).toBe(600);

    game.dispatch({ type: 'SELL_ITEMS', items: requestedItems,
      expectedSale: { refund: expectedSale.refund } });
    expect(game.state).toBe(before);

    game.dispatch({ type: 'SELL_ITEMS', items: requestedItems,
      expectedSale: null });
    expect(game.state).toBe(before);

    game.dispatch({ type: 'SELL_ITEMS', items: requestedItems, expectedSale });
    expect(game.state.tables).toEqual([]);
    expect(game.state.restaurant.funds).toBe(600 + expectedSale.refund);
  });

  it('keeps the legacy SELL_ITEMS path without a descriptor', () => {
    const game = renderReducer({
      restaurant: { funds: 600 },
      tables: [{ id: 't1', seats: 1, status: 'empty', x: 100, y: 100 }],
      chairs: [],
    });

    game.dispatch({ type: 'SELL_ITEMS', items: [{ type: 'table', id: 't1' }] });

    expect(game.state.tables).toEqual([]);
    expect(game.state.restaurant.funds).toBe(750);
  });

  it('prioritises a queued party without changing physical or restaurant state', () => {
    const first = {
      partyId: 'first', members: [{ id: 'first-member', partyId: 'first', state: 'queued' }],
    };
    const selected = {
      partyId: 'selected', members: [{ id: 'selected-member', partyId: 'selected', state: 'queued' }],
    };
    const queueSlots = [
      { memberId: 'first-member', partyId: 'first', x: 973, y: 390, slot: 0 },
      { memberId: 'selected-member', partyId: 'selected', x: 973, y: 420, slot: 1 },
    ];
    const queueDepartures = [{ id: 'departing', partyId: 'older', departureReason: 'closed' }];
    const queueAdmissionGate = {
      partyId: 'entering', customerIds: ['entering-member'], tableId: 't1', doorId: 'door1',
    };
    const state = {
      ...createInitialState(),
      queue: [first, selected],
      queueSlots,
      queueDepartures,
      queueAdmissionGate,
    };

    const next = gameReducer(state, { type: 'PRIORITISE_QUEUE_PARTY', partyId: 'selected' });

    expect(next).not.toBe(state);
    expect(next.queue).toEqual([selected, first]);
    expect(next.queue[0]).toBe(selected);
    expect(next.queue[1]).toBe(first);
    expect(state.queue).toEqual([first, selected]);
    expect(next.queueSlots).toBe(queueSlots);
    expect(next.queueSlots[0]).toBe(queueSlots[0]);
    expect(next.queueSlots[1]).toBe(queueSlots[1]);
    expect(next.queueSlots.map(({ memberId, x, y }) => [memberId, x, y])).toEqual([
      ['first-member', 973, 390], ['selected-member', 973, 420],
    ]);
    expect(next.queueDepartures).toBe(queueDepartures);
    expect(next.customers).toBe(state.customers);
    expect(next.tables).toBe(state.tables);
    expect(next.queueAdmissionGate).toBe(queueAdmissionGate);
    expect(next.restaurant).toBe(state.restaurant);
  });

  it('blocks queue prioritisation while a career decision is pending', () => {
    const state = {
      ...createInitialState(),
      queue: [
        { partyId: 'first', members: [{ id: 'first-member', partyId: 'first' }] },
        { partyId: 'selected', members: [{ id: 'selected-member', partyId: 'selected' }] },
      ],
      careerRun: { needsDecision: true },
    };

    expect(gameReducer(state, {
      type: 'PRIORITISE_QUEUE_PARTY', partyId: 'selected',
    })).toBe(state);
  });

  it('moves one party up only when its rendered predecessor is still current', () => {
    const queue = ['a', 'b', 'c', 'd'].map(partyId => ({
      partyId,
      members: [{ id: `${partyId}-member`, partyId, queuePatience: 12, patience: 30 }],
    }));
    const queueSlots = [{ memberId: 'c-member', partyId: 'c', x: 973, y: 420, slot: 2 }];
    const state = { ...createInitialState(), queue, queueSlots };

    const next = gameReducer(state, {
      type: 'MOVE_QUEUE_PARTY_UP', partyId: 'c', expectedPredecessorId: 'b',
    });

    expect(next.queue.map(party => party.partyId)).toEqual(['a', 'c', 'b', 'd']);
    expect(next.queue[1]).toBe(queue[2]);
    expect(next.queue[2]).toBe(queue[1]);
    expect(next.queue[1].members).toBe(queue[2].members);
    expect(next.queue[1].members[0]).toMatchObject({ queuePatience: 12, patience: 30 });
    expect(queue.map(party => party.partyId)).toEqual(['a', 'b', 'c', 'd']);
    expect(next.queueSlots).toBe(queueSlots);

    const stale = gameReducer(state, {
      type: 'MOVE_QUEUE_PARTY_UP', partyId: 'c', expectedPredecessorId: 'a',
    });
    expect(stale).toBe(state);
  });

  it('rejects ambiguous queue IDs and a move during a pending career decision', () => {
    const ambiguous = {
      ...createInitialState(),
      queue: [
        { partyId: 'a', members: [{ id: 'a-member' }] },
        { partyId: 'b', members: [{ id: 'b-member' }] },
        { partyId: 'b', members: [{ id: 'other-b-member' }] },
      ],
    };
    expect(gameReducer(ambiguous, {
      type: 'MOVE_QUEUE_PARTY_UP', partyId: 'b', expectedPredecessorId: 'a',
    })).toBe(ambiguous);

    const pending = {
      ...createInitialState(),
      queue: [
        { partyId: 'a', members: [{ id: 'a-member' }] },
        { partyId: 'b', members: [{ id: 'b-member' }] },
      ],
      careerRun: { needsDecision: true },
    };
    expect(gameReducer(pending, {
      type: 'MOVE_QUEUE_PARTY_UP', partyId: 'b', expectedPredecessorId: 'a',
    })).toBe(pending);
  });
});
