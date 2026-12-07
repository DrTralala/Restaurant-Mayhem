function isCanonicalParty(party) {
  return party !== null
    && typeof party === 'object'
    && !Array.isArray(party)
    && typeof party.partyId === 'string'
    && party.partyId.trim().length > 0
    && Array.isArray(party.members);
}

function isCanonicalQueue(queue) {
  if (!Array.isArray(queue)) return false;
  const seenPartyIds = new Set();
  for (const party of queue) {
    if (!isCanonicalParty(party) || seenPartyIds.has(party.partyId)) return false;
    seenPartyIds.add(party.partyId);
  }
  return true;
}

/**
 * Move one canonical queued party to the front without changing any party data.
 * Invalid, ambiguous, missing and already-first requests are identity no-ops.
 */
export function prioritiseQueuedParty(queue, partyId) {
  if (typeof partyId !== 'string' || partyId.trim().length === 0 || !isCanonicalQueue(queue)) {
    return queue;
  }

  const selectedIndex = queue.findIndex(party => party.partyId === partyId);
  if (selectedIndex <= 0) return queue;

  return [
    queue[selectedIndex],
    ...queue.slice(0, selectedIndex),
    ...queue.slice(selectedIndex + 1),
  ];
}

/**
 * Swap one canonical queued party with its immediate predecessor, but only if
 * the predecessor still matches the ID observed by the caller. Invalid,
 * ambiguous, missing and stale requests are identity no-ops.
 */
export function moveQueuedPartyUp(queue, partyId, expectedPredecessorId) {
  if (typeof partyId !== 'string' || partyId.trim().length === 0
    || typeof expectedPredecessorId !== 'string' || expectedPredecessorId.trim().length === 0
    || !isCanonicalQueue(queue)) return queue;

  const selectedIndex = queue.findIndex(party => party.partyId === partyId);
  if (selectedIndex <= 0 || queue[selectedIndex - 1].partyId !== expectedPredecessorId) return queue;

  const nextQueue = [...queue];
  [nextQueue[selectedIndex - 1], nextQueue[selectedIndex]] = [
    nextQueue[selectedIndex], nextQueue[selectedIndex - 1],
  ];
  return nextQueue;
}
