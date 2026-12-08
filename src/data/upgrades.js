export const UPGRADES = [
  { id: 'u3', name: 'Faster Oven', category: 'kitchen', description: 'Dish preparation work rate +10% per level.', level: 0, costs: [400, 800, 1600, 3200], effects: { type: 'globalSpeed', value: 0.10 } },
  { id: 'u4', name: 'Better Knives', category: 'kitchen', description: 'Dish delivery happiness +5 points per level. Rounded with other delivery bonuses; capped at 100 happiness. Drinks unaffected.', level: 0, costs: [350, 700, 1400, 2800], effects: { type: 'qualityBonus', value: 0.05 } },
  { id: 'u5', name: 'Marketing Campaign', category: 'marketing', description: 'More customers arrive', level: 0, costs: [500, 1000, 2000, 4000], effects: { type: 'customerRate', value: 0.0001 } },
  { id: 'u6', name: 'Social Media', category: 'marketing', description: 'Better reputation gain', level: 0, costs: [300, 600, 1200, 2400], effects: { type: 'reputationGain', value: 0.01 } },
  { id: 'u7', name: 'Wall Art', category: 'decor', description: 'Slight reputation boost', level: 0, costs: [150, 300, 600, 1200], effects: { type: 'reputation', value: 0.1 } },
  { id: 'u8', name: 'Ambient Lighting', category: 'decor', description: 'Happier customers', level: 0, costs: [250, 500, 1000, 2000], effects: { type: 'happiness', value: 5 } },
];

function formatPercentage(value) {
  const percentage = value * 100;
  if (Number.isFinite(percentage)) return Number(percentage.toPrecision(12));

  const [significand, exponent] = value.toExponential(11).split('e');
  return `${Number(significand)}e+${Number(exponent) + 2}`;
}

export function getGlobalUpgradeDescription(upgrade) {
  const effect = upgrade?.effects;
  if (effect?.type === 'qualityBonus' && Number.isFinite(effect.value) && effect.value > 0) {
    const points = effect.value * 100;
    if (Number.isFinite(points)) {
      return `Dish delivery happiness +${Number(points.toPrecision(12))} points per level. Rounded with other delivery bonuses; capped at 100 happiness. Drinks unaffected.`;
    }
  }
  if (effect?.type === 'reputationGain' && Number.isFinite(effect.value) && effect.value > 0) {
    const percentage = formatPercentage(effect.value);
    return `Positive review reputation gains increase by ${percentage}% per level. No immediate stars are awarded; review losses are unchanged.`;
  }
  return upgrade?.description;
}

export function getGlobalUpgradeQuote(upgrade, funds) {
  if (!Array.isArray(upgrade?.costs) || upgrade.costs.length === 0
    || !Number.isInteger(upgrade.level) || upgrade.level < 0 || upgrade.level >= upgrade.costs.length) return null;
  const cost = upgrade.costs[upgrade.level];
  if (!Number.isFinite(cost) || cost < 0) return null;
  return { level: upgrade.level, nextLevel: upgrade.level + 1, cost, affordable: Number.isFinite(funds) && funds >= cost };
}
