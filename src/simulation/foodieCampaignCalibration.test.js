import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../state/initialState';
import { FOODIE_CAMPAIGN_FEE } from './foodieCampaign';
import { buildPaymentReceipt } from './paymentReceipt';
import { commitPaidVisit } from './paidVisits';
import { createCustomerOrder } from './serviceItems';
import { calculateRevenue } from './revenue';
import { spawnCustomers } from './customers';
import { withOwnedAuthoredDishes } from './menuTestFixtures';

afterEach(() => vi.restoreAllMocks());

const START_AT = 36_000;
const DAY_SECONDS = 24 * 60 * 60;
const MATCHED_PARTIES = 48;
const ARCHETYPE_ROLLS = Array.from({ length: MATCHED_PARTIES }, (_, index) =>
  ((index % 6) + 0.5) / 6);

const MENU_SCENARIOS = Object.freeze([
  {
    menu: 'value',
    dishes: [
      { id: 'value-toast', cookbookId: 'toast', quality: 1, price: 9 },
      { id: 'value-cheese-toast', cookbookId: 'cheese-toast', quality: 1, price: 14 },
    ],
  },
  {
    menu: 'quality',
    dishes: [
      { id: 'quality-toast', cookbookId: 'toast', quality: 1, price: 9 },
      { id: 'quality-cinnamon-toast', cookbookId: 'cinnamon-toast', quality: 10, price: 30 },
    ],
  },
]);

// Matched paid-receipt evidence: 48 one-person walk-ins over a 12-hour service
// window, with identical party, archetype-roll, spending-profile and basket-roll
// streams per menu. The controlled run excludes tips and records committed menu
// charges; it does not model labour, supplies, staffing capacity or profit.
const OBSERVED = {
  fee: 25,
  rows: [
    {
      menu: 'value',
      baseline: { walkInParties: 48, foodieParties: 8, paidReceipts: 48, menuGross: 632,
        paidDishSales: { 'value-cheese-toast': { portions: 40, gross: 560 },
          'value-toast': { portions: 8, gross: 72 } } },
      campaign: { walkInParties: 48, foodieParties: 16, paidReceipts: 48, menuGross: 672,
        paidDishSales: { 'value-cheese-toast': { portions: 48, gross: 672 } } },
      menuGrossChange: 40,
      grossChangeAfterCampaignFee: 15,
    },
    {
      menu: 'quality',
      baseline: { walkInParties: 48, foodieParties: 8, paidReceipts: 48, menuGross: 936,
        paidDishSales: { 'quality-toast': { portions: 24, gross: 216 },
          'quality-cinnamon-toast': { portions: 24, gross: 720 } } },
      campaign: { walkInParties: 48, foodieParties: 16, paidReceipts: 48, menuGross: 1104,
        paidDishSales: { 'quality-toast': { portions: 16, gross: 144 },
          'quality-cinnamon-toast': { portions: 32, gross: 960 } } },
      menuGrossChange: 168,
      grossChangeAfterCampaignFee: 143,
    },
  ],
};

function createMenuState(dishes) {
  const initial = createInitialState();
  return withOwnedAuthoredDishes({
    ...initial,
    restaurant: {
      ...initial.restaurant,
      gameTime: START_AT,
      openHour: 10,
      closeHour: 22,
      reputation: 3,
      funds: 10_000,
      dailyRevenue: 0,
    },
    dishes: [],
    unlockedDrinkIds: [],
    drinkOverrides: {},
    customers: [],
    queue: [],
    serviceItems: [],
    completedCustomers: [],
  }, dishes);
}

function profileRolls(index) {
  const position = index % 3;
  return [
    [0.1, 0.95], // budget guest at the upper budget boundary
    [0.5, 0.5], // value guest
    [0.9, 0.5], // premium guest
  ][position];
}

function choiceRandom(index, menu) {
  const archetypeSensitiveRoll = menu === 'value' ? 0.49 : 0.35;
  const basketRoll = index % 6 === 2 ? archetypeSensitiveRoll : 0.68;
  const rolls = [0.23, basketRoll, 0.44];
  let position = 0;
  return () => rolls[Math.min(position++, rolls.length - 1)];
}

function runReceipts(dishes, campaign, menu) {
  let state = createMenuState(dishes);
  if (campaign) {
    state = {
      ...state,
      restaurant: {
        ...state.restaurant,
        foodieCampaignExpiresAt: START_AT + DAY_SECONDS,
      },
    };
  }

  let nextSpawnRolls = [];
  vi.spyOn(Math, 'random').mockImplementation(() => {
    if (nextSpawnRolls.length === 0) throw new Error('unexpected extra walk-in random draw');
    return nextSpawnRolls.shift();
  });

  const receipts = [];
  const archetypes = [];
  for (let index = 0; index < MATCHED_PARTIES; index += 1) {
    const gameTime = START_AT + index * 900;
    state = {
      ...state,
      restaurant: { ...state.restaurant, gameTime },
      queue: [],
    };
    const [tierRoll, budgetRoll] = profileRolls(index);
    nextSpawnRolls = [0, 0, ARCHETYPE_ROLLS[index], index % 2 ? 0.9 : 0.1, tierRoll, budgetRoll];
    const spawned = spawnCustomers(state, 60);
    expect(nextSpawnRolls).toEqual([]);
    const member = spawned.queue[0]?.members[0];
    expect(member).toBeTruthy();
    archetypes.push(member.archetype);

    state = { ...spawned, queue: [] };
    const ordered = createCustomerOrder(state, {
      ...member,
      state: 'waiting_to_order',
      tableId: 'calibration-table',
    }, choiceRandom(index, menu));
    const customer = ordered.customer;
    state = {
      ...state,
      customers: [...state.customers, customer],
      serviceItems: ordered.serviceItems,
    };
    if (customer.menuOutcome !== 'ordered') continue;

    const paidCustomer = {
      ...customer,
      state: 'checkout_processing',
      ...(customer.dishId ? { foodOutcome: 'delivered' } : {}),
    };
    const deliveredItems = state.serviceItems.map(item => item.customerId === customer.id
      ? { ...item, state: 'delivered' }
      : item);
    state = {
      ...state,
      customers: state.customers.map(candidate => candidate.id === customer.id ? paidCustomer : candidate),
      serviceItems: deliveredItems,
    };
    const payment = buildPaymentReceipt({
      customer: paidCustomer,
      subtotal: paidCustomer.orderSubtotal,
      day: Math.floor(gameTime / DAY_SECONDS) + 1,
      gameTime,
      tipRate: 0,
      reviewScore: 80,
    });
    const paid = commitPaidVisit(state, {
      customer: paidCustomer,
      payment,
      paidAt: gameTime,
    });
    expect(paid.outcome).toMatchObject({
      customerId: customer.id,
      subtotal: paidCustomer.orderSubtotal,
      totalPaid: paidCustomer.orderSubtotal,
    });
    receipts.push(paid.outcome);
    state = calculateRevenue({
      ...paid.state,
      completedCustomers: [payment],
    });
  }

  return {
    state,
    archetypes,
    receipts,
    gross: state.restaurant.dailyRevenue,
  };
}

function summarize(run) {
  const paidDishSales = {};
  for (const receipt of run.receipts) {
    if (!receipt.dish?.menuItemId || receipt.dish.chargedAmount <= 0) continue;
    const entry = paidDishSales[receipt.dish.menuItemId] || { portions: 0, gross: 0 };
    entry.portions += 1;
    entry.gross += receipt.dish.chargedAmount;
    paidDishSales[receipt.dish.menuItemId] = entry;
  }
  return {
    walkInParties: run.archetypes.length,
    foodieParties: run.archetypes.filter(archetype => archetype === 'foodie').length,
    paidReceipts: run.receipts.length,
    menuGross: run.gross,
    paidDishSales,
  };
}

describe('one-day foodie campaign paid-receipt calibration', () => {
  it('compares matched receipts on value and quality menus without changing party count', () => {
    const evidence = MENU_SCENARIOS.map(({ menu, dishes }) => {
      const baseline = runReceipts(dishes, false, menu);
      const campaign = runReceipts(dishes, true, menu);
      return {
        menu,
        baseline: summarize(baseline),
        campaign: summarize(campaign),
        menuGrossChange: campaign.gross - baseline.gross,
        grossChangeAfterCampaignFee: campaign.gross - baseline.gross - FOODIE_CAMPAIGN_FEE,
      };
    });

    const report = { fee: FOODIE_CAMPAIGN_FEE, rows: evidence };
    console.info('FOODIE_CAMPAIGN_CALIBRATION', JSON.stringify(report));
    expect(report).toEqual(OBSERVED);
  });
});
