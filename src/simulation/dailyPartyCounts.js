export const EMPTY_PARTY_COUNTS = Object.freeze({ arrivals: 0, abandoned: 0, closed: 0 });

export function hasDailyPartyCounts(value) {
  return Number.isSafeInteger(value?.arrivals) && value.arrivals >= 0
    && Number.isSafeInteger(value.abandoned) && value.abandoned >= 0
    && Number.isSafeInteger(value.closed) && value.closed >= 0;
}

export function addDailyPartyCounts(counts, field, amount = 1) {
  // Missing counters mean tracking began part-way through a legacy day.
  if (!counts || amount === 0) return counts;
  return { ...counts, [field]: counts[field] + amount };
}
