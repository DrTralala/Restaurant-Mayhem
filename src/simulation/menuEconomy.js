import { getResolvedDrink } from '../data/drinks';
import { getWalkInArchetypeMix } from '../data/customerArchetypes';
import { clampReputation } from './balance';
import { getResolvedDish } from './cookbook';
import { getMenuSalesCount } from './menuSales';
import { getDishBacklogCap, getDishOutstandingCounts } from './dishBacklog';
import { clampDishPrice, getDishValueAcceptance } from './dishPricing';
import { isFoodieCampaignActive } from './foodieCampaign';

export const SPENDING_TIER_RANGES = Object.freeze({
  budget: Object.freeze([6, 18]),
  value: Object.freeze([15, 45]),
  premium: Object.freeze([35, 120]),
});

const MAX_ROLL = 1 - Number.EPSILON;
export const FEATURED_DISH_WEIGHT_MULTIPLIER = 1.5;

function boundedRoll(random) {
  const value = Number(typeof random === 'function' ? random() : 0);
  return Number.isFinite(value) ? Math.min(MAX_ROLL, Math.max(0, value)) : 0;
}

export function getSpendingTierProbabilities(reputation) {
  const rating = clampReputation(reputation);
  const rounded = value => Number(value.toFixed(12));
  return {
    budget: rounded(0.70 - 0.1375 * (rating - 1)),
    value: rounded(0.25 + 0.025 * (rating - 1)),
    premium: rounded(0.05 + 0.1125 * (rating - 1)),
  };
}

export function createSpendingProfile(reputation, random = Math.random) {
  const probabilities = getSpendingTierProbabilities(reputation);
  const tierRoll = boundedRoll(random);
  const spendingTier = tierRoll < probabilities.budget
    ? 'budget'
    : tierRoll < probabilities.budget + probabilities.value ? 'value' : 'premium';
  const [minimum, maximum] = SPENDING_TIER_RANGES[spendingTier];
  const spendingBudget = minimum
    + Math.floor(boundedRoll(random) * (maximum - minimum + 1));
  return { spendingTier, spendingBudget };
}

export function hasValidSpendingProfile(customer) {
  const range = SPENDING_TIER_RANGES[customer?.spendingTier];
  return Boolean(range)
    && Number.isInteger(customer?.spendingBudget)
    && customer.spendingBudget >= range[0]
    && customer.spendingBudget <= range[1];
}

export function ensureSpendingProfile(customer, reputation, random = Math.random) {
  return hasValidSpendingProfile(customer)
    ? customer
    : { ...customer, ...createSpendingProfile(reputation, random) };
}

export function getOrderSnapshotSubtotal(customer) {
  if (customer?.menuOutcome !== 'ordered') return null;
  const itemPrices = [customer.dishPriceAtOrder, customer.drinkPriceAtOrder];
  if (itemPrices.some(price => price !== null
    && !(Number.isFinite(price) && price >= 0))) return null;
  const presentPrices = itemPrices.filter(price => price !== null);
  // Food cancellation can legitimately remove the only bill line. Preserve
  // this explicit zero tuple through normalisation rather than treating it as
  // missing legacy prices (or recharging the retained historical snapshot).
  if (!presentPrices.length && customer.foodOutcome === 'cancelled'
    && customer.dishId === null && customer.drinkId === null && customer.orderSubtotal === 0) return 0;
  if (!presentPrices.length
    || !(Number.isFinite(customer.orderSubtotal) && customer.orderSubtotal >= 0)) return null;
  const subtotal = presentPrices.reduce((sum, price) => sum + price, 0);
  return customer.orderSubtotal === subtotal ? subtotal : null;
}

export function normaliseCustomerEconomy(customer) {
  const normalised = { ...customer };
  if (!hasValidSpendingProfile(normalised)) {
    delete normalised.spendingTier;
    delete normalised.spendingBudget;
  }
  if (!['ordered', 'unaffordable', 'poor_value'].includes(normalised.menuOutcome)) {
    delete normalised.menuOutcome;
    delete normalised.dishPriceAtOrder;
    delete normalised.drinkPriceAtOrder;
    delete normalised.orderSubtotal;
  } else if (normalised.menuOutcome !== 'ordered') {
    normalised.dishPriceAtOrder = null;
    normalised.drinkPriceAtOrder = null;
    normalised.orderSubtotal = null;
  } else {
    if (getOrderSnapshotSubtotal(normalised) === null) {
      delete normalised.dishPriceAtOrder;
      delete normalised.drinkPriceAtOrder;
      delete normalised.orderSubtotal;
    }
  }
  return normalised;
}

const ORDER_KIND_WEIGHTS = Object.freeze({ dish: 0.75, dish_drink: 0.20, drink: 0.05 });
const ARCHETYPE_WEIGHTS = Object.freeze({
  regular: Object.freeze({ price: 4, quality: 2, popularity: 2, speed: 1 }),
  foodie: Object.freeze({ price: 2, quality: 5, popularity: 2, speed: 1 }),
  rusher: Object.freeze({ price: 2, quality: 1, popularity: 1, speed: 6 }),
  influencer: Object.freeze({ price: 1, quality: 2, popularity: 6, speed: 1 }),
});
const TIER_PRICE_SENSITIVITY = Object.freeze({ budget: 1.5, value: 1, premium: 0.5 });

function clamp01(value) {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function toBasket(kind, dish = null, drink = null) {
  const items = [dish, drink].filter(Boolean);
  const price = items.reduce((sum, item) => sum + (Number.isFinite(item.price) ? item.price : 0), 0);
  return {
    kind, dish: dish || undefined, drink: drink || undefined, price,
    quality: clamp01(items.reduce((sum, item) => sum + (Number(item.quality) || 0), 0) / items.length / 10),
    popularity: clamp01(items.reduce((sum, item) => sum + (Number(item.popularity) || 0), 0) / items.length / 100),
    speed: clamp01(1 - Math.min(600, Math.max(...items.map(item => Number(item.prepTime) || 600))) / 600),
  };
}

function isValidPriceOverride(priceOverride) {
  return priceOverride !== null
    && typeof priceOverride === 'object'
    && !Array.isArray(priceOverride)
    && (priceOverride.kind === 'dish' || priceOverride.kind === 'drink')
    && typeof priceOverride.id === 'string'
    && priceOverride.id.length > 0
    && Number.isFinite(priceOverride.price);
}

function applyPriceOverride(item, kind, priceOverride) {
  if (!item || !isValidPriceOverride(priceOverride)
    || priceOverride.kind !== kind || priceOverride.id !== item.id) return item;
  const price = kind === 'dish'
    ? clampDishPrice(item.cookbookId, item.quality, priceOverride.price)
    : priceOverride.price;
  if (price == null || (kind === 'drink'
    && (!Number.isInteger(price) || price < 1 || price > 100))) return item;
  return { ...item, price };
}

function buildMenuBaskets(state, customer, priceOverride = null) {
  const contractBypass = typeof customer?.serviceContractId === 'string'
    && customer.serviceContractId.length > 0;
  let outstandingCounts;
  function belowBacklogCap(dish) {
    const cap = getDishBacklogCap(state, dish.id);
    if (cap === null) return true;
    outstandingCounts ??= getDishOutstandingCounts(state);
    return (outstandingCounts.get(dish.id) ?? 0) < cap;
  }
  const dishes = (state?.dishes || []).map(dish => applyPriceOverride(
    getResolvedDish(state, dish.id), 'dish', priceOverride,
  ))
    .filter(dish => Number.isFinite(dish?.price))
    .filter(dish => contractBypass || (!isMenuItemSuspended(state, 'dish', dish.id)
      && !isMenuItemSalesThresholdReached(state, 'dish', dish.id)
      && belowBacklogCap(dish)));
  const drinks = (state?.unlockedDrinkIds || [])
    .map(id => applyPriceOverride(getResolvedDrink(state, id), 'drink', priceOverride)).filter(Boolean)
    .filter(drink => contractBypass || (!isMenuItemSuspended(state, 'drink', drink.id)
      && !isMenuItemSalesThresholdReached(state, 'drink', drink.id)));
  return [
    ...dishes.map(dish => toBasket('dish', dish)),
    ...drinks.map(drink => toBasket('drink', null, drink)),
    ...dishes.flatMap(dish => drinks.map(drink => toBasket('dish_drink', dish, drink))),
  ];
}

export function isMenuItemSuspended(state, kind, id) {
  const list = kind === 'dish'
    ? state?.restaurant?.suspendedDishIds
    : kind === 'drink' ? state?.restaurant?.suspendedDrinkIds : null;
  return Array.isArray(list) && list.includes(id);
}

export function getMenuItemSalesThreshold(state, kind, id) {
  if ((kind !== 'dish' && kind !== 'drink') || typeof id !== 'string' || id.length === 0) {
    return null;
  }
  const policies = state?.restaurant?.menuSalesThresholds;
  if (!Array.isArray(policies)) return null;
  const matching = policies.filter(policy => policy !== null
    && typeof policy === 'object' && !Array.isArray(policy)
    && policy.kind === kind && policy.id === id);
  if (matching.length !== 1) return null;
  const threshold = matching[0].threshold;
  return Number.isSafeInteger(threshold) && threshold > 0 ? threshold : null;
}

export function isMenuItemSalesThresholdReached(state, kind, id) {
  const threshold = getMenuItemSalesThreshold(state, kind, id);
  return threshold !== null && getMenuSalesCount(state, kind, id) >= threshold;
}

export function hasAvailableWalkInMenu(state) {
  return buildMenuBaskets(state).length > 0;
}

export function buildAffordableBaskets(state, customer) {
  const budget = Number(customer?.spendingBudget);
  if (!Number.isFinite(budget) || budget < 0) return [];
  return buildMenuBaskets(state, customer).filter(basket => basket.price <= budget);
}

export function getBasketWeight(basket, customer) {
  const coefficients = ARCHETYPE_WEIGHTS[customer?.archetype] || ARCHETYPE_WEIGHTS.regular;
  const priceSensitivity = TIER_PRICE_SENSITIVITY[customer?.spendingTier] || 1;
  const budget = Math.max(1, Number(customer?.spendingBudget) || 1);
  const priceFit = clamp01(1 - (Number(basket?.price) || 0) / budget);
  return 0.1
    + coefficients.price * priceSensitivity * priceFit
    + coefficients.quality * clamp01(basket?.quality)
    + coefficients.popularity * clamp01(basket?.popularity)
    + coefficients.speed * clamp01(basket?.speed);
}

function chooseByWeight(entries, getWeight, roll) {
  if (!entries.length) return null;
  const { weights, total } = getWeightDistribution(entries, getWeight);
  return chooseByWeights(entries, weights, total, roll);
}

function getWeightDistribution(entries, getWeight) {
  const weights = entries.map(entry => Math.max(0, Number(getWeight(entry)) || 0));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return { weights, total };
}

function chooseByWeights(entries, weights, total, roll) {
  if (!entries.length) return null;
  if (total <= 0) return entries[0];
  let target = clamp01(Number(roll)) * total;
  for (let index = 0; index < entries.length; index += 1) {
    if (target < weights[index]) return entries[index];
    target -= weights[index];
  }
  return entries.at(-1);
}

function groupBasketsByKind(baskets) {
  const groups = new Map();
  for (const basket of baskets) {
    if (!groups.has(basket.kind)) groups.set(basket.kind, []);
    groups.get(basket.kind).push(basket);
  }
  return groups;
}

function getBasketWeightDistribution(baskets, customer, featuredDishId = null) {
  return getWeightDistribution(baskets, basket => {
    const weight = getBasketWeight(basket, customer);
    return basket.dish?.id === featuredDishId
      ? weight * FEATURED_DISH_WEIGHT_MULTIPLIER
      : weight;
  });
}

export function chooseAffordableBasket(state, customer, random = Math.random) {
  const profiledCustomer = ensureSpendingProfile(
    customer,
    state?.restaurant?.reputation,
    random,
  );
  const baskets = buildAffordableBaskets(state, profiledCustomer);
  if (!baskets.length) {
    return { customer: profiledCustomer, basket: null, menuOutcome: 'unaffordable' };
  }
  const contractBypass = typeof profiledCustomer?.serviceContractId === 'string'
    && profiledCustomer.serviceContractId.length > 0;
  const groups = groupBasketsByKind(baskets);
  const kinds = Object.keys(ORDER_KIND_WEIGHTS)
    .filter(kind => groups.has(kind));
  const kind = chooseByWeight(
    kinds,
    candidate => ORDER_KIND_WEIGHTS[candidate],
    boundedRoll(random),
  );
  const candidates = groups.get(kind);
  const featuredDishId = contractBypass ? null : state?.restaurant?.featuredDishId;
  const { weights, total } = getBasketWeightDistribution(
    candidates, profiledCustomer, featuredDishId,
  );
  const basket = chooseByWeights(candidates, weights, total, boundedRoll(random));
  const acceptance = contractBypass ? 1
    : getDishValueAcceptance(basket?.dish, profiledCustomer?.spendingTier);
  if (acceptance < 1 && boundedRoll(random) >= acceptance) {
    return {
      customer: profiledCustomer,
      basket: null,
      menuOutcome: 'poor_value',
      declinedDish: { dishId: basket.dish.id, price: basket.dish.price },
    };
  }
  return { customer: profiledCustomer, basket, menuOutcome: 'ordered' };
}

function estimateDemandFromBaskets(state, baskets) {
  const dishes = new Map();
  const drinks = new Map();
  const dishProbabilities = new Map();
  const drinkProbabilities = new Map();
  const tierMix = getSpendingTierProbabilities(state?.restaurant?.reputation);
  const archetypeMix = getWalkInArchetypeMix(isFoodieCampaignActive(state?.restaurant));
  let expectedGross = 0;
  const addProbability = (map, id, probability) => {
    map.set(id, (map.get(id) || 0) + probability);
  };
  for (const [spendingTier, tierProbability] of Object.entries(tierMix)) {
    const [minimum, maximum] = SPENDING_TIER_RANGES[spendingTier];
    for (let spendingBudget = minimum; spendingBudget <= maximum; spendingBudget += 1) {
      const candidates = baskets.filter(basket => basket.price <= spendingBudget);
      if (!candidates.length) continue;
      const groups = groupBasketsByKind(candidates);
      let kindWeightTotal = 0;
      for (const kind of groups.keys()) kindWeightTotal += ORDER_KIND_WEIGHTS[kind];
      if (!(kindWeightTotal > 0)) continue;
      for (const [archetype, archetypeProbability] of Object.entries(archetypeMix)) {
        const customer = { spendingTier, spendingBudget, archetype };
        for (const [kind, group] of groups) {
          const { weights, total: basketWeightTotal } = getBasketWeightDistribution(
            group, customer, state?.restaurant?.featuredDishId,
          );
          if (!(basketWeightTotal > 0)) continue;
          group.forEach((basket, index) => {
            const probability = tierProbability / (maximum - minimum + 1)
              * archetypeProbability * ORDER_KIND_WEIGHTS[kind] / kindWeightTotal
              * weights[index] / basketWeightTotal;
            const acceptance = basket.dish
              ? getDishValueAcceptance(basket.dish, spendingTier)
              : 1;
            const acceptedProbability = probability * acceptance;
            if (basket.dish) {
              addProbability(dishes, basket.dish.id, acceptedProbability);
              addProbability(dishProbabilities, basket.dish.id, acceptedProbability);
            }
            if (basket.drink) {
              addProbability(drinks, basket.drink.id, acceptedProbability);
              addProbability(drinkProbabilities, basket.drink.id, acceptedProbability);
            }
            expectedGross += acceptedProbability * basket.price;
          });
        }
      }
    }
  }
  const rounded = map => new Map([...map].map(
    ([id, probability]) => [id, Math.round(clamp01(probability) * 100)],
  ));
  return {
    demand: { dishes: rounded(dishes), drinks: rounded(drinks) },
    demandProbabilities: { dishes: dishProbabilities, drinks: drinkProbabilities },
    expectedGrossPer100: expectedGross * 100,
  };
}

export function estimateMenuDemand(state) {
  return estimateDemandFromBaskets(state, buildMenuBaskets(state)).demand;
}

export function estimateMenuItemDemand(state, kind, itemId) {
  if (kind !== 'dish' && kind !== 'drink') return 0;
  const demand = estimateMenuDemand(state);
  return (kind === 'dish' ? demand.dishes : demand.drinks).get(itemId) ?? 0;
}

function affordabilityFromBaskets(state, menuBaskets) {
  const probabilities = getSpendingTierProbabilities(state.restaurant?.reputation);
  let dishShare = 0;
  let anyOrderShare = 0;
  let dishTotal = 0;
  let anyOrderTotal = 0;
  let budgetTotal = 0;
  const affordabilityByTier = {};
  for (const [tier, [min, max]] of Object.entries(SPENDING_TIER_RANGES)) {
    let dishCount = 0;
    let anyCount = 0;
    for (let budget = min; budget <= max; budget += 1) {
      const baskets = menuBaskets.filter(basket => basket.price <= budget);
      if (baskets.length > 0) anyCount += 1;
      if (baskets.some(basket => basket.dish)) dishCount += 1;
    }
    const tierBudgetTotal = max - min + 1;
    affordabilityByTier[tier] = {
      dishShare: dishCount / tierBudgetTotal,
      anyOrderShare: anyCount / tierBudgetTotal,
    };
    dishShare += probabilities[tier] * dishCount / tierBudgetTotal;
    anyOrderShare += probabilities[tier] * anyCount / tierBudgetTotal;
    dishTotal += dishCount;
    anyOrderTotal += anyCount;
    budgetTotal += tierBudgetTotal;
  }
  return {
    affordabilityByTier,
    dishShare: dishTotal === budgetTotal ? 1 : Math.min(1, Math.max(0, dishShare)),
    anyOrderShare: anyOrderTotal === budgetTotal ? 1 : Math.min(1, Math.max(0, anyOrderShare)),
  };
}

export function getMenuAffordabilitySummary(state) {
  const { dishShare, anyOrderShare } = affordabilityFromBaskets(state, buildMenuBaskets(state));
  return { dishShare, anyOrderShare };
}

/** Convert per-walk-in drink order probabilities and base prep seconds to work minutes per 100 walk-ins. */
export function getExpectedDrinkPreparationMinutesPer100(drinks, drinkDemandProbabilities) {
  if (!Array.isArray(drinks) || !(drinkDemandProbabilities instanceof Map)) return 0;
  const expectedSecondsPerWalkIn = drinks.reduce((total, drink) => {
    const probability = drinkDemandProbabilities.get(drink.id);
    return Number.isFinite(probability) && probability > 0
      && Number.isFinite(drink.prepTime) && drink.prepTime >= 0
      ? total + probability * drink.prepTime
      : total;
  }, 0);
  return expectedSecondsPerWalkIn * 100 / 60;
}

export function getMenuAnalysis(state, priceOverride = null) {
  const baskets = buildMenuBaskets(state, undefined, priceOverride);
  const { demand, demandProbabilities, expectedGrossPer100 } = estimateDemandFromBaskets(state, baskets);
  const { affordabilityByTier, dishShare, anyOrderShare } = affordabilityFromBaskets(state, baskets);
  return {
    affordability: { dishShare, anyOrderShare },
    affordabilityByTier,
    demand,
    demandProbabilities,
    hasAvailableMenu: baskets.length > 0,
    expectedGrossPer100,
  };
}
