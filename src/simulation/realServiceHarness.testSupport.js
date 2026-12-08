import { createInitialState, createCareerInitialState } from '../state/initialState';
import { gameReducer } from '../state/GameContext';
import { runTick } from './gameLoop';
import { getCharacterMovementStatus } from './movement';
import { hydrateState, saveState, loadState } from '../state/persistence';
import { validateSavedState } from '../state/saveValidation';
import { buildAffordableBaskets } from './menuEconomy';
import { summariseContractDiagnostics } from './contractBalanceDiagnostics.testSupport';

const allowedPreparationActionTypes = new Set([
  'MOVE_STAFF', 'MOVE_FIXTURES', 'MOVE_ITEMS', 'MOVE_CHAIR', 'MOVE_TABLE',
  'MOVE_WASH_STATION', 'MOVE_SERVICE_TABLE', 'PLACE_ITEM', 'UPGRADE_EQUIPMENT',
]);

const diagnosticTimestampFields = ['arrivalAt', 'admittedAt', 'orderedAt', 'foodOrderedAt',
  'foodDeadlineAt', 'foodCancelledAt', 'preparationStartedAt', 'readyAt', 'paidAt'];

const groupSeatingLayoutAction = Object.freeze({
  type: 'MOVE_FIXTURES',
  items: Object.freeze([
    { type: 'table', id: 't3', x: 200, y: 300 },
    { type: 'table', id: 't4', x: 360, y: 300 },
    { type: 'chair', id: 'ch5', x: 210, y: 280, rotation: 2 },
    { type: 'chair', id: 'ch6', x: 210, y: 340, rotation: 0 },
    { type: 'chair', id: 'ch7', x: 180, y: 310, rotation: 1 },
    { type: 'chair', id: 'ch8', x: 240, y: 310, rotation: 3 },
    { type: 'chair', id: 'ch9', x: 370, y: 280, rotation: 2 },
    { type: 'chair', id: 'ch10', x: 370, y: 340, rotation: 0 },
    { type: 'chair', id: 'ch11', x: 340, y: 310, rotation: 1 },
    { type: 'chair', id: 'ch12', x: 400, y: 310, rotation: 3 },
  ].map(item => Object.freeze(item))),
});
const toasterUpgradeAction = Object.freeze({ type: 'UPGRADE_EQUIPMENT', id: 'eq1' });
const rushSeatExpansionActions = Object.freeze([
  { type: 'PLACE_ITEM', itemType: 'chair', x: 180, y: 210, rotation: 1 },
  { type: 'PLACE_ITEM', itemType: 'chair', x: 240, y: 210, rotation: 3 },
  { type: 'PLACE_ITEM', itemType: 'chair', x: 340, y: 210, rotation: 1 },
  { type: 'PLACE_ITEM', itemType: 'chair', x: 400, y: 210, rotation: 3 },
].map(action => Object.freeze(action)));
const preparation = (id, actions) => Object.freeze({ id, actions: Object.freeze(actions) });

// Named, test-only reference setups. They are deliberately made only from
// ordinary accepted reducer actions and keep all starting staff in place.
export const REFERENCE_SERVICE_PREPARATIONS = Object.freeze({
  officeStarter: preparation('office-starter', []),
  // The starter already has two clear four-chair tables for booked groups;
  // keep this practical Family reference free of unnecessary staff/furniture moves.
  familyLayout: preparation('family-layout', []),
  tastingLayout: preparation('tasting-layout', [groupSeatingLayoutAction]),
  tastingUpgrade: preparation('tasting-upgrade', [toasterUpgradeAction]),
  tastingCombined: preparation('tasting-combined', [groupSeatingLayoutAction, toasterUpgradeAction]),
  rushCombined: preparation('rush-combined', [...rushSeatExpansionActions, toasterUpgradeAction]),
});

function contractGuestIds(state) {
  const ledger = state.serviceContracts?.active?.guests
    || state.serviceContracts?.results?.at(-1)?.guestResults || [];
  return new Set(ledger.map(guest => guest.guestId));
}

function contractActors(state) {
  const queueMembers = (state.queue || []).flatMap(entry => Array.isArray(entry?.members) ? entry.members : [entry]);
  return [...queueMembers, ...(state.customers || []), ...(state.queueDepartures || [])].filter(Boolean);
}

function guestIdFor(actor, guestIds) {
  const guestId = actor?.serviceContractGuestId ?? actor?.id;
  return guestIds.has(guestId) ? guestId : null;
}

function ensureStageFacts(stageFacts, guestId) {
  if (!stageFacts.has(guestId)) {
    stageFacts.set(guestId, Object.fromEntries(diagnosticTimestampFields.map(field => [field, null])));
  }
  return stageFacts.get(guestId);
}

function recordStageTime(stageFacts, guestId, field, value) {
  if (!Number.isFinite(value)) return;
  const row = ensureStageFacts(stageFacts, guestId);
  if (!Number.isFinite(row[field])) row[field] = value;
}

function recordEarliestStageTime(stageFacts, guestId, field, value) {
  if (!Number.isFinite(value)) return;
  const row = ensureStageFacts(stageFacts, guestId);
  row[field] = Number.isFinite(row[field]) ? Math.min(row[field], value) : value;
}

function observeContractStages(state, stageFacts) {
  const guestIds = contractGuestIds(state);
  const parties = state.serviceContracts?.active?.parties || [];
  for (const guestId of guestIds) ensureStageFacts(stageFacts, guestId);
  for (const party of parties) {
    for (const guestId of party.guestIds || []) {
      if (!guestIds.has(guestId)) continue;
      recordStageTime(stageFacts, guestId, 'arrivalAt', party.arrivalAt);
      recordStageTime(stageFacts, guestId, 'admittedAt', party.admittedAt);
    }
  }
  for (const actor of contractActors(state)) {
    const guestId = guestIdFor(actor, guestIds);
    if (!guestId) continue;
    for (const field of ['orderTime', 'foodOrderedAt', 'foodDeadlineAt', 'foodCancelledAt']) {
      const stage = field === 'orderTime' ? 'orderedAt' : field;
      recordStageTime(stageFacts, guestId, stage, actor[field]);
    }
  }
  for (const item of state.serviceItems || []) {
    const guestId = guestIdFor({ id: item.customerId }, guestIds);
    if (!guestId) continue;
    recordEarliestStageTime(stageFacts, guestId, 'preparationStartedAt', item.preparationStartedAt);
    recordEarliestStageTime(stageFacts, guestId, 'readyAt', item.readyAt);
  }
}

function observeOrderFacts(state, previousState, orderFacts) {
  const guestIds = contractGuestIds(state);
  const previousActors = new Map(contractActors(previousState || {}).map(actor => [
    guestIdFor(actor, guestIds), actor,
  ]).filter(([guestId]) => guestId));
  for (const actor of contractActors(state)) {
    const guestId = guestIdFor(actor, guestIds);
    if (!guestId || orderFacts.has(guestId) || actor.menuOutcome == null) continue;
    const previous = previousActors.get(guestId);
    const observedTransition = Boolean(previous && previous.menuOutcome == null);
    // A missed transition has unknown affordability; do not replay current prices against it.
    orderFacts.set(guestId, {
      guestId,
      menuOutcome: actor.menuOutcome,
      dishId: actor.dishId ?? null,
      drinkId: actor.drinkId ?? null,
      drinkOnly: actor.menuOutcome === 'ordered' && actor.dishId == null && actor.drinkId != null,
      affordableFood: observedTransition
        ? buildAffordableBaskets(state, actor).some(basket => basket.dish) : null,
    });
  }
}

// Test-local randomness only; no production seed, actor injection, direct
// progress/reputation changes, movement shortcut or replacement service phase.
export function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function serviceTrace(state) {
  return {
    gameTime: state.restaurant.gameTime, funds: state.restaurant.funds, reputation: state.restaurant.reputation,
    served: state.restaurant.totalServed, sequence: state.paidVisitSequence, careerMeals: state.careerRun?.paidMeals,
    queue: state.queue.map(p => ({ partyId: p.partyId, members: p.members.map(m => ({
      id: m.id, patience: m.queuePatience, contract: m.serviceContractId,
    })) })),
    customers: state.customers.map(c => ({ id: c.id, partyId: c.partyId, state: c.state, x: c.x, y: c.y,
      paymentReady: c.paymentReady, cashierStationId: c.cashierStationId, checkoutQueueIndex: c.checkoutQueueIndex,
      navigationGoal: c.navigationGoal, movementStatus: getCharacterMovementStatus(state, c.id),
      foodOutcome: c.foodOutcome, foodDeadlineAt: c.foodDeadlineAt, paidVisitSequence: c.paidVisitSequence,
      menuOutcome: c.menuOutcome, dishId: c.dishId, dishPriceAtOrder: c.dishPriceAtOrder,
      drinkId: c.drinkId, drinkPriceAtOrder: c.drinkPriceAtOrder, orderSubtotal: c.orderSubtotal,
      foodCancelledAt: c.foodCancelledAt, orderedServiceItemIds: c.orderedServiceItemIds,
      cancelledServiceItemIds: c.cancelledServiceItemIds, consumedServiceItemIds: c.consumedServiceItemIds,
      dishOrderSnapshot: c.dishOrderSnapshot })),
    staff: state.staff.map(s => ({ id: s.id, x: s.x, y: s.y, morale: s.morale,
      task: s.task, duty: s.effectiveDuty, phase: s.dutyPhase, amenityUse: s.amenityUse,
      navigationGoal: s.navigationGoal, movementStatus: getCharacterMovementStatus(state, s.id) })),
    serviceItems: state.serviceItems.map(i => ({ id: i.id, customerId: i.customerId, menuItemId: i.menuItemId, state: i.state,
      kind: i.kind, assignedStaffId: i.assignedStaffId, dishOrderSnapshot: i.dishOrderSnapshot })),
  };
}

function applyAction(state, action, actions) {
  const after = gameReducer(state, action);
  actions.push({ at: state.restaurant.gameTime, action, applied: after !== state,
    fundsBefore: state.restaurant.funds, fundsAfter: after.restaurant.funds });
  if (after === state) throw new Error(`Preparation action rejected: ${action.type}`);
  return after;
}

function validatePreparation(preparation, strategy) {
  if (!preparation || typeof preparation !== 'object' || Array.isArray(preparation)
    || typeof preparation.id !== 'string' || !preparation.id.trim() || !Array.isArray(preparation.actions)) {
    throw new Error('Preparation must have a non-empty id and an actions array');
  }
  for (const action of preparation.actions) {
    const actionType = typeof action?.type === 'string' ? action.type : null;
    if (!actionType || !allowedPreparationActionTypes.has(actionType)
      || (actionType === 'PLACE_ITEM' && action.itemType !== 'chair')) {
      throw new Error(`Preparation action type not permitted: ${actionType || 'unknown'}`);
    }
  }
  if (strategy !== 'starter' && (preparation.id !== 'starter' || preparation.actions.length > 0)) {
    throw new Error(`Explicit preparation cannot be combined with legacy strategy "${strategy}"`);
  }
}

export function createServiceFixture({ mode = 'contract', templateId = 'office-lunch', seed = 1, strategy = 'starter',
  scenarioId = 'opening-week', speed = 4, preparation = { id: 'starter', actions: [] } } = {}) {
  validatePreparation(preparation, strategy);
  let state = mode === 'career'
    ? createCareerInitialState({ scenarioId, runId: `real-career-${scenarioId}-${seed}` }) : createInitialState();
  const startingFunds = state.restaurant.funds;
  const actions = [];
  state = applyAction(state, { type: 'SET_SPEED', speed }, actions);
  if (['compact-service', 'compact-capacity'].includes(strategy)) {
    // Chosen only after the recorded seed-1 preparation comparison demonstrated
    // four genuine Office payments. Every relocation is a normal player action.
    state = applyAction(state, { type: 'UPDATE_DISH', id: 'starter-toast', changes: { price: 9 } }, actions);
    state = applyAction(state, { type: 'UPDATE_DRINK', id: 'water', changes: { price: 100 } }, actions);
    for (const [id, x, y] of [['starter-cook', 390, 100], ['starter-waiter', 460, 480],
      ['starter-host', 500, 480], ['starter-janitor', 540, 480]]) {
      state = applyAction(state, { type: 'MOVE_STAFF', id, x, y }, actions);
    }
    state = applyAction(state, { type: 'MOVE_FIXTURES', items: [
      ...state.tables.map(table => ({ type: 'table', id: table.id, x: table.x + 300, y: table.y })),
      ...state.chairs.map(chair => ({ type: 'chair', id: chair.id, x: chair.x + 300, y: chair.y, rotation: chair.rotation })),
      { type: 'kitchenStation', id: 'k1', x: 400, y: 120 },
      { type: 'serviceTable', id: 'st1', x: 440, y: 120 },
      { type: 'washStation', id: 'wash1', x: 600, y: 120 },
    ] }, actions);
    for (const worker of state.staff) state = applyAction(state, { type: 'GIVE_BONUS', id: worker.id }, actions);
    state = applyAction(state, { type: 'UPGRADE_EQUIPMENT', id: 'eq1' }, actions);
    if (strategy === 'compact-capacity') {
      for (const [x, y, rotation] of [[480, 210, 1], [540, 210, 3], [640, 210, 1], [700, 210, 3]]) {
        state = applyAction(state, { type: 'PLACE_ITEM', itemType: 'chair', x, y, rotation }, actions);
      }
      if (mode === 'career') {
        // Full-week seed-1 probe passed with the unchanged all-work schedules:
        // bought morale reserves stayed above 82, without amenity handoffs.
        state = applyAction(state, { type: 'SET_OPERATING_HOURS', openHour: 10, closeHour: 20 }, actions);
      }
    }
  }
  if (['career-day-service', 'career-lunch-only'].includes(strategy)) {
    const closeHour = strategy === 'career-lunch-only' ? 14 : 20;
    state = applyAction(state, { type: 'SET_OPERATING_HOURS', openHour: 10, closeHour }, actions);
    state = applyAction(state, { type: 'UPDATE_DISH', id: 'starter-toast', changes: { price: 9 } }, actions);
    state = applyAction(state, { type: 'UPGRADE_EQUIPMENT', id: 'eq1' }, actions);
    const schedule = Array.from({ length: 48 }, (_, slot) => slot >= 18 && slot < 44 ? 'work' : 'pto');
    for (const worker of state.staff) state = applyAction(state, { type: 'SET_STAFF_SCHEDULE', id: worker.id, schedule }, actions);
  }
  if (strategy === 'closed') {
    // Open only 09:00–09:30; a contract accepted at 10:00 has no open arrivals.
    state = applyAction(state, { type: 'SET_OPERATING_HOURS', openHour: 9, closeHour: 9.5 }, actions);
    if (mode === 'career') {
      for (const worker of [...state.staff]) state = applyAction(state, { type: 'FIRE_STAFF', id: worker.id }, actions);
    }
  }
  for (const action of preparation.actions) state = applyAction(state, action, actions);
  const fundsBeforeAcceptance = state.restaurant.funds;
  // Keep the complete accepted setup slice, excluding the contract advance.
  const preparationReport = {
    id: preparation.id,
    startingFunds,
    fundsBeforeAcceptance,
    cost: startingFunds - fundsBeforeAcceptance,
    actions: actions.slice(),
  };
  if (mode === 'contract') state = applyAction(state, { type: 'ACCEPT_SERVICE_CONTRACT', templateId }, actions);
  return { state, actions, preparation: preparationReport };
}

export function runRealService({ mode = 'contract', templateId = 'office-lunch', seed = 1,
  strategy = 'starter', scenarioId = 'opening-week', gameStep = 8, duration = null, maxWallMs = 120000, reloadAt = null,
  finishPaidAtDeadline = false, acceptAtCareerEnd = false, preparation = { id: 'starter', actions: [] } } = {}) {
  let { state, actions, preparation: preparationReport } = createServiceFixture({ mode, templateId, seed,
    strategy, scenarioId, preparation, speed: gameStep / 2 });
  const startedAt = state.restaurant.gameTime;
  const deadlineAt = mode === 'career' ? state.careerRun.deadlineAt : state.serviceContracts.active.deadlineAt;
  const endAt = duration === null ? deadlineAt : Math.min(deadlineAt, startedAt + duration);
  const startedWall = performance.now();
  const paid = [];
  const seenSequences = new Set();
  const orderFacts = new Map();
  const stageFacts = new Map();
  observeOrderFacts(state, null, orderFacts);
  observeContractStages(state, stageFacts);
  const samples = [];
  let ticks = 0;
  let queuePeak = 0;
  let nextSample = startedAt;
  let reloaded = false;
  let reloadFacts = null;
  let boundaryPaymentStep = null;
  let lateBookingAccepted = false;
  let firstSnapshotMismatch = null;
  let status = 'completed';
  let diagnostic = null;
  while (state.restaurant.gameTime < endAt && !state.careerRun?.needsDecision) {
    if (performance.now() - startedWall > maxWallMs) { status = 'wall_budget'; break; }
    if (state.paused || state.navigationFault) { status = 'navigation_stop'; break; }
    const now = state.restaurant.gameTime;
    const nextAcceptance = mode === 'career' && acceptAtCareerEnd && !lateBookingAccepted ? deadlineAt - 900 : Infinity;
    if (now === nextAcceptance) {
      state = applyAction(state, { type: 'ACCEPT_SERVICE_CONTRACT', templateId: 'office-lunch' }, actions);
      lateBookingAccepted = true;
    }
    const nextReload = !reloaded && reloadAt !== null ? startedAt + reloadAt : Infinity;
    let gameDt = Math.min(gameStep, endAt - now, nextReload > now ? nextReload - now : gameStep,
      nextAcceptance > now ? nextAcceptance - now : gameStep);
    const active = state.serviceContracts.active;
    if (finishPaidAtDeadline && !boundaryPaymentStep && active
      && active.guests.filter(g => g.status === 'fulfilled_paid').length === active.target - 1) {
      const cashier = state.staff.find(worker => worker.task?.type === 'take_payment'
        && state.customers.some(customer => customer.id === worker.task.customerId
          && customer.serviceContractId === active.instanceId && customer.foodOutcome === 'delivered'
          && customer.dishPriceAtOrder > 0 && customer.state === 'checkout_processing'));
      if (cashier) {
        // Boundary test only: real prepared checkout, real remaining work and
        // real movement ratio in one authorised large final runTick. This is
        // not used in the native-fixed-step balance studies.
        gameDt = endAt - now;
        boundaryPaymentStep = { at: now, customerId: cashier.task.customerId, gameDt, movementDt: gameDt / 60 };
      }
    }
    try {
      const beforeTick = state;
      state = runTick(state, { gameDt, movementDt: gameDt / 60 });
      ticks++;
      observeOrderFacts(state, beforeTick, orderFacts);
      if (!firstSnapshotMismatch) {
        const mismatch = state.customers.find(customer => customer.dishOrderSnapshot
          && customer.dishId !== customer.dishOrderSnapshot.menuItemId
          && !(customer.dishId == null && customer.foodOutcome === 'cancelled'));
        if (mismatch) firstSnapshotMismatch = { at: state.restaurant.gameTime, customerId: mismatch.id,
          before: serviceTrace(beforeTick).customers.find(customer => customer.id === mismatch.id),
          after: serviceTrace(state).customers.find(customer => customer.id === mismatch.id),
          beforeItems: serviceTrace(beforeTick).serviceItems.filter(item => item.customerId === mismatch.id),
          afterItems: serviceTrace(state).serviceItems.filter(item => item.customerId === mismatch.id) };
      }
      queuePeak = Math.max(queuePeak, state.queue.length);
      const diagnosticGuestIds = contractGuestIds(state);
      for (const customer of state.customers) {
        const sequence = customer.paidVisitSequence;
        if (!sequence || seenSequences.has(sequence)) continue;
        seenSequences.add(sequence);
        const visit = { sequence, at: state.restaurant.gameTime, id: customer.id, contractId: customer.serviceContractId ?? null,
          foodOutcome: customer.foodOutcome, dishPrice: customer.dishPriceAtOrder,
          snapshot: Boolean(customer.dishOrderSnapshot) };
        paid.push(visit);
        const guestId = guestIdFor(customer, diagnosticGuestIds);
        if (guestId) recordStageTime(stageFacts, guestId, 'paidAt', visit.at);
      }
      observeContractStages(state, stageFacts);
      if (state.restaurant.gameTime >= nextSample) {
        samples.push({ at: state.restaurant.gameTime, meals: state.careerRun?.paidMeals ?? null,
          reputation: state.restaurant.reputation, funds: state.restaurant.funds,
          sequence: state.paidVisitSequence, queue: state.queue.length, customers: state.customers.length,
          morale: state.staff.map(s => Math.round(s.morale * 10) / 10) });
        nextSample += 3600;
      }
      if (!reloaded && state.restaurant.gameTime >= nextReload) {
        if (!saveState(state)) throw new Error('saveState refused the live state');
        const saved = loadState();
        if (!saved) throw new Error('loadState rejected the live save');
        validateSavedState(saved);
        const before = state;
        state = hydrateState(saved, createInitialState());
        if (!state) throw new Error('hydrateState returned no state');
        reloadFacts = { at: state.restaurant.gameTime, sequenceBefore: before.paidVisitSequence,
          sequenceAfter: state.paidVisitSequence, mealsBefore: before.careerRun?.paidMeals ?? null,
          mealsAfter: state.careerRun?.paidMeals ?? null,
          contractLedgerEqual: JSON.stringify(before.serviceContracts) === JSON.stringify(state.serviceContracts),
          cookbookEqual: JSON.stringify(before.cookbook) === JSON.stringify(state.cookbook) };
        reloaded = true;
      }
    } catch (error) {
      status = 'runtime_error';
      diagnostic = { message: error.message, stack: error.stack, at: state.restaurant.gameTime,
        nextGameDt: gameDt, trace: serviceTrace(state) };
      break;
    }
  }
  if (status === 'completed' && (state.paused || state.navigationFault)) status = 'navigation_stop';
  observeOrderFacts(state, null, orderFacts);
  observeContractStages(state, stageFacts);
  const result = state.serviceContracts.results.at(-1) || null;
  const contractDiagnostics = summariseContractDiagnostics({ active: state.serviceContracts.active, result,
    orderFacts: [...orderFacts.values()], stageFacts, paidVisits: paid,
    parties: state.serviceContracts.active?.parties || [], serviceItems: state.serviceItems || [] });
  const breakdown = {};
  for (const guest of result?.guestResults || state.serviceContracts.active?.guests || []) {
    const key = guest.reason || guest.status;
    breakdown[key] = (breakdown[key] || 0) + 1;
  }
  const revenue = state.dailyHistory.reduce((sum, day) => sum + day.revenue, 0) + state.restaurant.dailyRevenue;
  const contractCash = state.serviceContracts.results.reduce((sum, row) => sum + row.bonusPaid
    - (row.compensationPaid ?? 0), 0) + (state.serviceContracts.active?.depositPaid ?? 0);
  return { state, report: {
    mode, templateId: mode === 'contract' ? templateId : null, scenarioId: mode === 'career' ? scenarioId : null,
    seed, strategy, gameStep, movementRatio: 60,
    status, navigationFault: state.navigationFault ?? null, ticks, wallMs: Math.round(performance.now() - startedWall),
    startedAt, endAt, gameTime: state.restaurant.gameTime,
    rulesVersion: result?.rulesVersion ?? state.serviceContracts.active?.rulesVersion ?? null,
    contractStatus: result?.status ?? null, fulfilled: result?.fulfilledCount
      ?? state.serviceContracts.active?.guests.filter(g => g.status === 'fulfilled_paid').length ?? null,
    target: result?.target ?? state.serviceContracts.active?.target ?? null, bonus: result?.bonusPaid ?? 0, breakdown,
    contractDiagnostics,
    careerStatus: state.careerRun?.status ?? null, careerMeals: state.careerRun?.paidMeals ?? null,
    reputation: state.restaurant.reputation, funds: state.restaurant.funds, sequence: state.paidVisitSequence,
    ordinaryRevenue: revenue - contractCash, contractCash, queuePeak, reloaded, reloadFacts, boundaryPaymentStep,
    preparation: preparationReport, actions, samples, paid,
    firstSnapshotMismatch, diagnostic,
    finalTrace: mode === 'career' ? serviceTrace(state) : null,
  } };
}
