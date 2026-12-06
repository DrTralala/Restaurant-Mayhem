const OUTSTANDING_DISH_STATES = new Set([
  'ordered',
  'preparing',
  'ready',
  'on_service',
  'carried',
]);

function sameId(left, right) {
  return left != null && right != null && String(left) === String(right);
}

function validDishId(id) {
  return typeof id === 'string' && id.length > 0;
}

/** Return the configured positive whole-portion cap, or null when it is off. */
export function getDishBacklogCap(state, dishId) {
  if (!validDishId(dishId)) return null;
  const caps = state?.restaurant?.dishBacklogCaps;
  if (!Array.isArray(caps)) return null;
  const matching = caps.filter(record => record !== null
    && typeof record === 'object' && !Array.isArray(record)
    && record.id === dishId);
  if (matching.length !== 1) return null;
  const cap = matching[0].cap;
  return Number.isSafeInteger(cap) && cap > 0 ? cap : null;
}

/** Count each accepted, undelivered and uncancelled portion of this dish once. */
export function getDishOutstandingCount(state, dishId) {
  if (!validDishId(dishId)) return 0;
  const customers = new Map((Array.isArray(state?.customers) ? state.customers : [])
    .filter(customer => customer?.id != null)
    .map(customer => [String(customer.id), customer]));
  const seen = new Set();
  let count = 0;

  for (const item of Array.isArray(state?.serviceItems) ? state.serviceItems : []) {
    if (item?.kind !== 'dish' || item.menuItemId !== dishId
      || !OUTSTANDING_DISH_STATES.has(item.state) || item.id == null) continue;
    const itemId = String(item.id);
    if (seen.has(itemId)) continue;
    seen.add(itemId);

    const customer = customers.get(String(item.customerId));
    const cancelledIds = Array.isArray(customer?.cancelledServiceItemIds)
      ? customer.cancelledServiceItemIds : [];
    if (item.foodCancelled === true || item.deliveryProhibited === true
      || customer?.foodOutcome === 'delivered' || customer?.foodOutcome === 'cancelled'
      || cancelledIds.some(id => sameId(id, item.id))) continue;
    count += 1;
  }

  return count;
}

export function isDishBacklogCapReached(state, dishId) {
  const cap = getDishBacklogCap(state, dishId);
  return cap !== null && getDishOutstandingCount(state, dishId) >= cap;
}
