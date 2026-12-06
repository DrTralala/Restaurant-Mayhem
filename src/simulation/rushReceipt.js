function sameId(a, b) {
  return a != null && b != null && String(a) === String(b);
}

export function matchesRushTicket(receipt, item) {
  return item?.kind === 'dish' && sameId(receipt?.serviceItemId, item.id)
    && sameId(receipt.customerId, item.customerId) && sameId(receipt.menuItemId, item.menuItemId);
}

export function resolveRushReceipt(restaurant, item, status) {
  const receipt = restaurant?.lastRush;
  return receipt?.status === 'accepted' && matchesRushTicket(receipt, item)
    ? { ...restaurant, lastRush: { ...receipt, status } }
    : restaurant;
}
