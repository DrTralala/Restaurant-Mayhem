export const WALK_IN_ARCHETYPES = Object.freeze([
  'regular', 'regular', 'regular', 'foodie', 'rusher', 'influencer',
]);

// The campaign swaps one existing regular slot for a foodie; party count,
// rusher share and influencer share stay fixed.
export const FOODIE_CAMPAIGN_ARCHETYPES = Object.freeze(
  WALK_IN_ARCHETYPES.map((archetype, index) => index === 2 ? 'foodie' : archetype),
);

function mixForSlots(slots) {
  const counts = slots.reduce((totals, archetype) => {
    totals[archetype] = (totals[archetype] || 0) + 1;
    return totals;
  }, {});
  return Object.freeze(Object.fromEntries(
    Object.entries(counts).map(([archetype, count]) => [archetype, count / slots.length]),
  ));
}

export const WALK_IN_ARCHETYPE_MIX = mixForSlots(WALK_IN_ARCHETYPES);
export const FOODIE_CAMPAIGN_ARCHETYPE_MIX = mixForSlots(FOODIE_CAMPAIGN_ARCHETYPES);

export function getWalkInArchetypes(foodieCampaignActive = false) {
  return foodieCampaignActive ? FOODIE_CAMPAIGN_ARCHETYPES : WALK_IN_ARCHETYPES;
}

export function getWalkInArchetypeMix(foodieCampaignActive = false) {
  return foodieCampaignActive ? FOODIE_CAMPAIGN_ARCHETYPE_MIX : WALK_IN_ARCHETYPE_MIX;
}

export function drawWalkInArchetype(random = Math.random, foodieCampaignActive = false) {
  const slots = getWalkInArchetypes(foodieCampaignActive);
  const sample = Number(typeof random === 'function' ? random() : 0);
  const roll = Number.isFinite(sample)
    ? Math.min(1 - Number.EPSILON, Math.max(0, sample))
    : 0;
  return slots[Math.floor(roll * slots.length)];
}
