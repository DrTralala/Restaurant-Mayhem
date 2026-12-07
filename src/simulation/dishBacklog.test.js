import { describe, expect, it } from 'vitest';
import {
  getDishBacklogCap,
  getDishOutstandingCount,
  getDishOutstandingCounts,
  isDishBacklogCapReached,
} from './dishBacklog';
import { createCustomerOrder, cancelCustomerFood } from './serviceItems';
import { buildAffordableBaskets } from './menuEconomy';
import { withOwnedAuthoredDishes } from './menuTestFixtures';

const dishes = [
  { id: 'toast', cookbookId: 'toast', quality: 1 },
  { id: 'fries', cookbookId: 'fries', quality: 1 },
];

function menuState(overrides = {}) {
  return withOwnedAuthoredDishes({
    restaurant: { gameTime: 42, reputation: 3, dishBacklogCaps: [{ id: 'toast', cap: 2 }] },
    dishes: [], unlockedDrinkIds: [], serviceItems: [], customers: [],
    ...overrides,
  }, dishes);
}

function diner(id, overrides = {}) {
  return {
    id, partyId: 'party-1', tableId: 't1', state: 'seated', archetype: 'regular',
    spendingTier: 'premium', spendingBudget: 120, ...overrides,
  };
}

describe('per-dish backlog caps', () => {
  it('scans kitchen items once for a capped walk-in menu and never for a booked menu', () => {
    const state = menuState();
    state.restaurant.dishBacklogCaps.push({ id: 'fries', cap: 1 });
    state.serviceItems.push({ id: 'a', kind: 'dish', menuItemId: 'fries', state: 'ready' });
    let scans = 0;
    state.serviceItems[Symbol.iterator] = function () {
      scans++;
      return Array.prototype[Symbol.iterator].call(this);
    };
    expect(buildAffordableBaskets(state, diner('A')).map(b => b.dish.id)).toEqual(['toast']);
    expect(scans).toBe(1);
    expect(buildAffordableBaskets(state, diner('B', { serviceContractId: 'booked' }))
      .map(b => b.dish.id)).toEqual(['toast', 'fries']);
    expect(scans).toBe(1);
  });
  it('defaults off and counts each live accepted dish portion once until delivery or cancellation', () => {
    const state = menuState({
      customers: [
        { id: 'cancelled', foodOutcome: 'cancelled', cancelledServiceItemIds: ['cancelled-item'] },
        { id: 'already-delivered', foodOutcome: 'delivered' },
      ],
      serviceItems: [
        { id: 'ordered', kind: 'dish', menuItemId: 'toast', state: 'ordered', customerId: 'a' },
        { id: 'preparing', kind: 'dish', menuItemId: 'toast', state: 'preparing', customerId: 'b' },
        { id: 'ready', kind: 'dish', menuItemId: 'toast', state: 'ready', customerId: 'c' },
        { id: 'on-service', kind: 'dish', menuItemId: 'toast', state: 'on_service', customerId: 'd' },
        { id: 'carried', kind: 'dish', menuItemId: 'toast', state: 'carried', customerId: 'e' },
        { id: 'delivered', kind: 'dish', menuItemId: 'toast', state: 'delivered', customerId: 'f' },
        { id: 'delivered-marker', kind: 'dish', menuItemId: 'toast', state: 'ready', customerId: 'already-delivered' },
        { id: 'cancelled-item', kind: 'dish', menuItemId: 'toast', state: 'preparing', customerId: 'cancelled' },
        { id: 'marked-cancelled', kind: 'dish', menuItemId: 'toast', state: 'ready', customerId: 'g', foodCancelled: true },
        { id: 'other-dish', kind: 'dish', menuItemId: 'fries', state: 'ordered', customerId: 'h' },
        { id: 'ordered', kind: 'dish', menuItemId: 'toast', state: 'ready', customerId: 'a' },
        { id: 'ordered', kind: 'dish', menuItemId: 'fries', state: 'ordered', customerId: 'j' },
        { id: 'drink', kind: 'drink', menuItemId: 'toast', state: 'ordered', customerId: 'i' },
      ],
    });
    const uncapped = { ...state, restaurant: { ...state.restaurant } };
    delete uncapped.restaurant.dishBacklogCaps;

    expect(getDishBacklogCap(uncapped, 'toast')).toBeNull();
    expect(getDishOutstandingCount(state, 'toast')).toBe(5);
    expect(getDishOutstandingCount(state, 'fries')).toBe(2);
    expect(getDishOutstandingCounts(state)).toEqual(new Map([['toast', 5], ['fries', 2]]));
    expect(getDishBacklogCap(state, 'toast')).toBe(2);
    expect(isDishBacklogCapReached(state, 'toast')).toBe(true);
    expect(isDishBacklogCapReached(state, 'fries')).toBe(false);
  });

  it('applies a full walk-in cap to one dish while allowing a same-party diner an alternative', () => {
    let state = menuState();
    const ordered = [];
    const selected = [];
    for (const id of ['A', 'B', 'C']) {
      const result = createCustomerOrder({
        ...state, customers: ordered, serviceItems: state.serviceItems,
      }, diner(id), () => 0);
      ordered.push(result.customer);
      state = { ...state, customers: ordered, serviceItems: result.serviceItems };
      selected.push(result.customer.dishId);
    }

    expect(selected).toEqual(['toast', 'toast', 'fries']);
    expect(getDishOutstandingCount(state, 'toast')).toBe(2);
    expect(state.serviceItems).toHaveLength(3);
  });

  it('reopens one walk-in slot after cancellation without changing another guest commitment', () => {
    let state = menuState();
    for (const id of ['A', 'B']) {
      const result = createCustomerOrder(state, diner(id), () => 0);
      state = {
        ...state,
        customers: [...state.customers, result.customer],
        serviceItems: result.serviceItems,
      };
    }
    const beforeCancel = state.customers[0].dishOrderSnapshot;

    state = cancelCustomerFood(state, 'A', 100);
    const reopened = createCustomerOrder(state, diner('C'), () => 0);

    expect(state.customers[0]).toMatchObject({ foodOutcome: 'cancelled', dishId: null });
    expect(state.customers[1].dishOrderSnapshot).toBeDefined();
    expect(state.customers[1].dishOrderSnapshot).not.toBe(beforeCancel);
    expect(reopened.customer.dishId).toBe('toast');
  });

  it('reopens one walk-in slot after actual dish delivery', () => {
    let state = menuState();
    for (const id of ['A', 'B']) {
      const result = createCustomerOrder(state, diner(id), () => 0);
      state = {
        ...state,
        customers: [...state.customers, result.customer],
        serviceItems: result.serviceItems,
      };
    }
    const deliveredItemId = state.serviceItems.find(item => item.customerId === 'A').id;
    const afterDelivery = {
      ...state,
      customers: state.customers.map(customer => customer.id === 'A'
        ? { ...customer, foodOutcome: 'delivered' } : customer),
      serviceItems: state.serviceItems.map(item => item.id === deliveredItemId
        ? { ...item, state: 'delivered' } : item),
    };

    expect(getDishOutstandingCount(afterDelivery, 'toast')).toBe(1);
    const reopened = createCustomerOrder(afterDelivery, diner('C'), () => 0);
    expect(reopened.customer.dishId).toBe('toast');
  });

  it('lets a booked contract guest order the capped dish without lifting the walk-in cap', () => {
    let state = menuState();
    for (const id of ['A', 'B']) {
      const result = createCustomerOrder(state, diner(id), () => 0);
      state = {
        ...state,
        customers: [...state.customers, result.customer],
        serviceItems: result.serviceItems,
      };
    }

    const booked = createCustomerOrder(state, diner('contract-guest', {
      partyId: 'booked-party', serviceContractId: 'contract-1',
    }), () => 0);

    expect(booked.customer.dishId).toBe('toast');
    expect(getDishOutstandingCount({
      ...state, serviceItems: booked.serviceItems,
    }, 'toast')).toBe(3);
    expect(isDishBacklogCapReached(state, 'toast')).toBe(true);
  });

  it('keeps manual suspension and daily paid-sales threshold independent of backlog caps', () => {
    const base = menuState({
      restaurant: {
        gameTime: 42, reputation: 3, dishBacklogCaps: [{ id: 'toast', cap: 5 }],
        suspendedDishIds: ['toast'],
      },
    });
    const suspendedOrder = createCustomerOrder(base, diner('A'), () => 0);
    const thresholdedState = {
      ...base,
      restaurant: {
        ...base.restaurant, suspendedDishIds: [],
        menuSalesThresholds: [{ kind: 'dish', id: 'fries', threshold: 1 }],
      },
      menuSales: { day: 1, dishes: [{ key: 'fries', count: 1 }], drinks: [] },
    };
    const thresholdedOrder = createCustomerOrder(thresholdedState, diner('B'), () => 0);

    expect(suspendedOrder.customer.dishId).toBe('fries');
    expect(thresholdedOrder.customer.dishId).toBe('toast');
    expect(getDishBacklogCap(base, 'toast')).toBe(5);
    expect(isDishBacklogCapReached(base, 'toast')).toBe(false);
  });
});
