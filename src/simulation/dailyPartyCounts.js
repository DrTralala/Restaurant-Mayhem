export const EMPTY_PARTY_COUNTS = Object.freeze({ arrivals: 0, walkAways: 0 });

export function hasDailyPartyCounts(value) {
  return Number.isSafeInteger(value?.arrivals) && value.arrivals >= 0
    && Number.isSafeInteger(value.walkAways) && value.walkAways >= 0;
}

export function addDailyPartyCounts(counts, arrivals, walkAways) {
  // Missing counters mean tracking began part-way through a legacy day.
  if (!counts || (!arrivals && !walkAways)) return counts;
  return { arrivals: counts.arrivals + arrivals, walkAways: counts.walkAways + walkAways };
}
