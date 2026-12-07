import { createContext, useContext, useReducer, useEffect, useRef, useState, useCallback } from 'react';
import { TYPOGRAPHY } from '../typography';
import { createCareerInitialState, createInitialState } from './initialState';
import { getCareerScenario } from '../data/careerScenarios';
import { continueCareerAsSandbox, isCareerDecisionPending } from '../simulation/careerRun';
import {
  getResolvedDish,
  reconcileCookbookDiscoveries,
  reduceCookbookAction,
} from '../simulation/cookbook';
import { isMenuItemSuspended } from '../simulation/menuEconomy';
import { acceptServiceContract, withdrawServiceContract } from '../simulation/serviceContracts';
import { hydrateState, loadStateResult, saveState } from './persistence';
import { ITEM_PRICES } from '../data/items';
import { createHighTopCounterRecords } from '../data/highTopCounters';
import { MENU_QUALITY_COST } from '../data/menuPricing';
import {
  createEmptyAmenitySlots,
  STAFF_REST_AMENITY_PREFERENCES as STAFF_REST_AMENITY_PREFERENCE_VALUES,
} from '../data/staffAmenities';
import { getDrink, getResolvedDrink, normaliseDrinkOverrides } from '../data/drinks';
import { getPlaceable } from '../data/placeables';
import { getEquipmentLevelMultipliers, getEquipmentUpgradeQuote } from '../data/equipment';
import { getGlobalUpgradeQuote } from '../data/upgrades';
import { getGlobalUpgradeEffectPreview } from '../simulation/globalUpgradePurchase';
import { assignWaiterToStation } from '../simulation/cashiers';
import { prepareCashierAssignment } from '../simulation/cashierAssignment';
import {
  getNextNumericId,
  snapPlacement,
  validatePlacement,
} from '../simulation/placement';
import { getRestaurantWorld } from '../simulation/world';
import { physicalTableCapacity } from '../simulation/tableFit';
import { allocateStaffPositions } from '../simulation/navigation/staffAllocation';
import { normaliseOperatingHour, WALK_IN_PAUSE_DURATION_SECONDS } from '../simulation/clock';
import { normaliseMenuSales } from '../simulation/menuSales';
import { prepareStaffHire } from '../simulation/staffHiring';
import {
  getStaffBonusPreview,
  getStaffTrainingCost,
} from '../simulation/staffProgression';
import { updateAutomaticDishwashers } from '../simulation/dishwashing';
import { getDishwasherStats } from '../simulation/dishwasherProgression';
import {
  WALK_IN_PARTY_LIMIT_MAX, WALK_IN_PARTY_LIMIT_MIN,
} from '../simulation/customerQueue';
import { getExpansionPreview } from '../simulation/expansion';
import { validateStaffSchedule } from '../simulation/staffSchedules';
import {
  getStaffTaskLegacyRate,
  getStaffTaskTiming,
  settleStaffTaskProgress,
} from '../simulation/staffPerformance';
import { getCleaningTarget, isCleaningTask } from '../simulation/cleaningActions';
import { releaseStaffWork } from '../simulation/staffTaskLifecycle';
import { releaseAmenitySlot } from '../simulation/staffWellbeing';
import { copyFixtures } from './fixtureCopies';
import { moveFixtures } from './fixtureMoves';
import { invalidateMovementRuntime, moveStaff } from './staffMoves';
import { getFixtureSaleEligibility, sellFixtures } from './fixtureSales';
import { newSpatialIssues, quarantineNavigation } from '../simulation/navigation/occupancy';
import { moveQueuedPartyUp, prioritiseQueuedParty } from '../simulation/queuePriority';
import { STAFF_CLEANING_FOCUS_VALUES } from '../simulation/cleaningFocus';
import { getRushableDish } from '../simulation/dishRush';
import { purchaseFoodieCampaign } from '../simulation/foodieCampaign';
import { getTableAdmissionMode, TABLE_ADMISSION_MODES } from '../simulation/tableLifecycle';

function canAfford(state, cost) {
  return Number.isFinite(cost)
    && cost >= 0
    && Number.isFinite(state.restaurant.funds)
    && state.restaurant.funds >= cost;
}

function setMenuItemSuspended(state, kind, id, suspended) {
  const key = kind === 'dish' ? 'suspendedDishIds' : 'suspendedDrinkIds';
  const current = Array.isArray(state.restaurant[key]) ? state.restaurant[key] : [];
  if (isMenuItemSuspended(state, kind, id) === suspended) return state;
  return {
    ...state,
    restaurant: {
      ...state.restaurant,
      [key]: suspended ? [...current, id] : current.filter(candidate => candidate !== id),
    },
  };
}

function isValidMenuSalesThresholdPolicy(policy) {
  return policy !== null && typeof policy === 'object' && !Array.isArray(policy)
    && Object.keys(policy).length === 3
    && Object.hasOwn(policy, 'kind') && Object.hasOwn(policy, 'id')
    && Object.hasOwn(policy, 'threshold')
    && (policy.kind === 'dish' || policy.kind === 'drink')
    && typeof policy.id === 'string' && policy.id.length > 0
    && Number.isSafeInteger(policy.threshold) && policy.threshold > 0;
}

function hasUniqueMenuSalesThresholdPolicies(policies) {
  const seenByKind = new Map();
  for (const policy of policies) {
    if (!isValidMenuSalesThresholdPolicy(policy)) return false;
    if (!seenByKind.has(policy.kind)) seenByKind.set(policy.kind, new Set());
    const ids = seenByKind.get(policy.kind);
    if (ids.has(policy.id)) return false;
    ids.add(policy.id);
  }
  return true;
}

function setMenuItemSalesThreshold(state, kind, id, threshold) {
  if ((kind !== 'dish' && kind !== 'drink')
    || typeof id !== 'string' || id.length === 0
    || (threshold !== null && (!Number.isSafeInteger(threshold) || threshold <= 0))) {
    return state;
  }
  const restaurant = state?.restaurant;
  if (!restaurant || typeof restaurant !== 'object' || Array.isArray(restaurant)) return state;

  const targetCount = kind === 'dish'
    ? (Array.isArray(state.dishes) ? state.dishes : []).filter(dish => dish?.id === id).length
    : Array.isArray(state.unlockedDrinkIds)
      ? state.unlockedDrinkIds.filter(unlockedId => unlockedId === id).length
      : 0;
  const validTarget = kind === 'dish'
    ? targetCount === 1
    : targetCount === 1 && getDrink(id) !== null && getResolvedDrink(state, id) !== null;
  if (!validTarget) return state;

  const hasPolicies = Object.hasOwn(restaurant, 'menuSalesThresholds');
  const current = hasPolicies ? restaurant.menuSalesThresholds : [];
  if (!Array.isArray(current) || !hasUniqueMenuSalesThresholdPolicies(current)) return state;
  const index = current.findIndex(policy => policy.kind === kind && policy.id === id);
  if (threshold === null && index < 0) return state;
  if (threshold !== null && index >= 0 && current[index].threshold === threshold) return state;

  const menuSalesThresholds = threshold === null
    ? current.filter(policy => !(policy.kind === kind && policy.id === id))
    : index < 0
      ? [...current, { kind, id, threshold }]
      : current.map((policy, policyIndex) => policyIndex === index
        ? { kind, id, threshold }
        : policy);
  return { ...state, restaurant: { ...restaurant, menuSalesThresholds } };
}

function hasUniqueDishBacklogCaps(caps) {
  if (!Array.isArray(caps)) return false;
  const seen = new Set();
  for (const record of caps) {
    if (record === null || typeof record !== 'object' || Array.isArray(record)
      || Object.keys(record).length !== 2
      || !Object.hasOwn(record, 'id') || !Object.hasOwn(record, 'cap')
      || typeof record.id !== 'string' || record.id.length === 0
      || !Number.isSafeInteger(record.cap) || record.cap <= 0
      || seen.has(record.id)) return false;
    seen.add(record.id);
  }
  return true;
}

function setDishBacklogCap(state, id, cap) {
  if (typeof id !== 'string' || id.length === 0
    || (cap !== null && (!Number.isSafeInteger(cap) || cap <= 0))) return state;
  const restaurant = state?.restaurant;
  if (!restaurant || typeof restaurant !== 'object' || Array.isArray(restaurant)) return state;
  if (!Array.isArray(state.dishes)
    || state.dishes.filter(dish => dish?.id === id).length !== 1) return state;

  const hasCaps = Object.hasOwn(restaurant, 'dishBacklogCaps');
  const current = hasCaps ? restaurant.dishBacklogCaps : [];
  if (!hasUniqueDishBacklogCaps(current)) return state;
  const index = current.findIndex(record => record.id === id);
  if (cap === null && index < 0) return state;
  if (cap !== null && index >= 0 && current[index].cap === cap) return state;

  const dishBacklogCaps = cap === null
    ? current.filter(record => record.id !== id)
    : index < 0
      ? [...current, { id, cap }]
      : current.map((record, recordIndex) => recordIndex === index
        ? { id, cap } : record);
  return { ...state, restaurant: { ...restaurant, dishBacklogCaps } };
}

function setFeaturedDish(state, id) {
  const restaurant = state?.restaurant;
  if (!restaurant || typeof restaurant !== 'object' || Array.isArray(restaurant)) return state;
  if (id === null) {
    if (!Object.hasOwn(restaurant, 'featuredDishId')) return state;
    const { featuredDishId: _featuredDishId, ...withoutFeaturedDish } = restaurant;
    return { ...state, restaurant: withoutFeaturedDish };
  }
  if (typeof id !== 'string' || id.length === 0 || !getResolvedDish(state, id)) return state;
  if (restaurant.featuredDishId === id) return state;
  return { ...state, restaurant: { ...restaurant, featuredDishId: id } };
}

function setRushedDish(state, serviceItemId) {
  const restaurant = state?.restaurant;
  if (!restaurant || typeof restaurant !== 'object' || Array.isArray(restaurant)) return state;
  if (serviceItemId === null) {
    if (!Object.hasOwn(restaurant, 'rushedDishId')) return state;
    const { rushedDishId: _rushedDishId, ...withoutRushedDish } = restaurant;
    return { ...state, restaurant: withoutRushedDish };
  }
  const dish = getRushableDish(state, serviceItemId);
  if (!dish || restaurant.rushedDishId === dish.id) return state;
  return { ...state, restaurant: { ...restaurant, rushedDishId: dish.id } };
}

function reconcileRushedDish(state) {
  const serviceItemId = state?.restaurant?.rushedDishId;
  if (serviceItemId == null || getRushableDish(state, serviceItemId)) return state;
  return setRushedDish(state, null);
}

function clearRemovedDishPolicies(state, candidate, dishId) {
  const removed = (state.dishes || []).some(dish => dish.id === dishId)
    && !(candidate.dishes || []).some(dish => dish.id === dishId);
  const suspendedDishIds = candidate.restaurant?.suspendedDishIds;
  const menuSalesThresholds = candidate.restaurant?.menuSalesThresholds;
  const dishBacklogCaps = candidate.restaurant?.dishBacklogCaps;
  if (!removed) return candidate;
  const nextSuspendedDishIds = Array.isArray(suspendedDishIds)
    && suspendedDishIds.includes(dishId)
    ? suspendedDishIds.filter(id => id !== dishId)
    : suspendedDishIds;
  const nextMenuSalesThresholds = Array.isArray(menuSalesThresholds)
    && menuSalesThresholds.some(policy => policy?.kind === 'dish' && policy.id === dishId)
    ? menuSalesThresholds.filter(policy => !(policy?.kind === 'dish' && policy.id === dishId))
    : menuSalesThresholds;
  const nextDishBacklogCaps = Array.isArray(dishBacklogCaps)
    && dishBacklogCaps.some(policy => policy?.id === dishId)
    ? dishBacklogCaps.filter(policy => policy?.id !== dishId)
    : dishBacklogCaps;
  const clearFeaturedDish = candidate.restaurant?.featuredDishId === dishId;
  if (nextSuspendedDishIds === suspendedDishIds
    && nextMenuSalesThresholds === menuSalesThresholds
    && nextDishBacklogCaps === dishBacklogCaps
    && !clearFeaturedDish) return candidate;
  const restaurant = {
    ...candidate.restaurant,
    ...(nextSuspendedDishIds !== suspendedDishIds
      ? { suspendedDishIds: nextSuspendedDishIds } : {}),
    ...(nextMenuSalesThresholds !== menuSalesThresholds
      ? { menuSalesThresholds: nextMenuSalesThresholds } : {}),
    ...(nextDishBacklogCaps !== dishBacklogCaps
      ? { dishBacklogCaps: nextDishBacklogCaps } : {}),
  };
  if (clearFeaturedDish) delete restaurant.featuredDishId;
  return {
    ...candidate,
    restaurant,
  };
}

function getCataloguePrice(itemType, fallback = null) {
  return Number.isFinite(ITEM_PRICES[itemType]) ? ITEM_PRICES[itemType] : fallback;
}

function sameId(left, right) {
  return left != null && right != null && String(left) === String(right);
}

function taskServiceItemIds(state, worker) {
  const task = worker?.task;
  const ids = [
    ...(Array.isArray(task?.serviceItemIds) ? task.serviceItemIds : []),
    task?.serviceItemId,
  ].filter(id => id != null);
  if (task?.type === 'prepare_dish' && task.batchId != null) {
    const batch = (state.cookingBatches || []).find(candidate =>
      sameId(candidate.id, task.batchId));
    ids.push(...(batch?.serviceItemIds || []));
  }
  return [...new Set(ids.map(id => String(id)))];
}

function progressStartForItem(item, task, fallback) {
  return item?.preparationStartedAt
    ?? item?.washStartedAt
    ?? item?.startedAt
    ?? item?.cleaningStartedAt
    ?? task?.preparationStartedAt
    ?? task?.washingStartedAt
    ?? task?.startedAt
    ?? fallback;
}

function orderedGridValues(minimum, maximum, grid, preferred) {
  const values = [];
  const first = Math.ceil(minimum / grid) * grid;
  const last = Math.floor(maximum / grid) * grid;
  for (let value = first; value <= last; value += grid) values.push(value);

  const preferredIndex = values.indexOf(preferred);
  if (preferredIndex < 0) return values;
  return [...values.slice(preferredIndex), ...values.slice(0, preferredIndex)];
}

function getExpansionStationPlacement(state, expansionLevel) {
  const item = getPlaceable('kitchenStation');
  const stations = Array.isArray(state.kitchenStations) ? state.kitchenStations : [];
  const expandedState = {
    ...state,
    restaurant: { ...state.restaurant, expansionLevel },
  };
  const world = getRestaurantWorld(expandedState.restaurant);
  const preferred = snapPlacement('kitchenStation', {
    x: world.floorX + stations.length * 100,
    y: world.diningY + 20,
  }, expandedState);
  if (!item || !preferred) return null;

  const xValues = orderedGridValues(
    world.floorX,
    world.floorX + world.floorW - item.width,
    item.grid,
    preferred.x,
  );
  const yValues = orderedGridValues(
    world.diningY,
    world.kitchenY + world.floorH - item.height,
    item.grid,
    preferred.y,
  );

  for (const y of yValues) {
    for (const x of xValues) {
      const result = validatePlacement(expandedState, {
        itemType: 'kitchenStation', x, y,
      });
      if (result.valid) return { x, y };
    }
  }
  return null;
}

// The lifecycle module exposes release semantics for turnover, while the
// performance module exposes the pure boundary settlement used by rate changes.
// Keep rate changes on the canonical target/item ledgers rather than rerolling a
// task from its old timestamp after morale or skill changes.
function settleStaffWorkBeforeRateChange(state, worker) {
  const now = state.restaurant?.gameTime;
  const timing = getStaffTaskTiming(state, worker);
  if (!timing || !Number.isFinite(now)) return state;

  const task = worker.task;
  const legacyRate = getStaffTaskLegacyRate(state, worker, task);
  const primaryProgress = settleStaffTaskProgress(
    timing.source,
    now,
    timing.rate,
    timing.startedAt,
    legacyRate,
  );
  let next = state;
  let taskProgress = primaryProgress;

  if (isCleaningTask(task) && task.type !== 'wash_item') {
    const target = getCleaningTarget(next, task);
    if (target?.cleaningAction) {
      const collectionKey = task.type === 'clean_floor' ? 'floorDirt' : 'tables';
      const targetId = task.type === 'clean_floor' ? task.dirtId : task.tableId;
      next = {
        ...next,
        [collectionKey]: (next[collectionKey] || []).map(candidate => sameId(candidate.id, targetId)
          ? {
            ...candidate,
            cleaningAction: {
              ...candidate.cleaningAction,
              accumulatedWork: primaryProgress.accumulatedWork,
              lastProgressAt: primaryProgress.lastProgressAt,
            },
          }
          : candidate),
      };
    }
  } else if (Array.isArray(next.serviceItems)) {
    const itemIds = new Set(taskServiceItemIds(next, worker));
    next = {
      ...next,
      serviceItems: next.serviceItems.map(item => {
        if (!itemIds.has(String(item.id))) return item;
        const progress = String(item.id) === String(task.serviceItemId)
          ? primaryProgress
          : settleStaffTaskProgress(
            item,
            now,
            timing.rate,
            progressStartForItem(item, task, timing.startedAt),
            legacyRate,
          );
        if (!Number.isFinite(progress.accumulatedWork)) return item;
        return {
          ...item,
          accumulatedWork: progress.accumulatedWork,
          lastProgressAt: progress.lastProgressAt,
        };
      }),
    };
  }

  if (Number.isFinite(taskProgress.accumulatedWork)) {
    next = {
      ...next,
      staff: next.staff.map(candidate => candidate.id === worker.id
        ? {
          ...candidate,
          task: {
            ...candidate.task,
            accumulatedWork: taskProgress.accumulatedWork,
            lastProgressAt: taskProgress.lastProgressAt,
          },
        }
        : candidate),
    };
  }
  return next;
}

function getLegacyPlacement(state, action, itemType) {
  if (itemType === 'table') {
    const tables = Array.isArray(state.tables) ? state.tables : [];
    const count = tables.length;
    return {
      itemType,
      x: action.x ?? 200 + (count % 2) * 200,
      y: action.y ?? 200 + Math.floor(count / 2) * 200,
      rotation: action.rotation ?? 0,
    };
  }

  if (itemType === 'chair') {
    const tables = Array.isArray(state.tables) ? state.tables : [];
    const chairs = Array.isArray(state.chairs) ? state.chairs : [];
    const table = [...tables].reverse().find(candidate =>
      chairs.filter(chair => chair.tableId === candidate.id).length < candidate.seats);
    if (!table) return null;

    const existing = chairs.filter(chair => chair.tableId === table.id);
    const positions = [
      { x: table.x + 10, y: table.y - 20, rotation: 2 },
      { x: table.x + 10, y: table.y + 40, rotation: 0 },
      { x: table.x - 20, y: table.y + 10, rotation: 1 },
      { x: table.x + 40, y: table.y + 10, rotation: 3 },
    ];
    const position = positions[existing.length];
    if (!position) return null;
    return {
      itemType,
      x: action.x ?? position.x,
      y: action.y ?? position.y,
      rotation: action.rotation ?? position.rotation,
    };
  }

  if (itemType === 'door') {
    const doors = Array.isArray(state.doors) ? state.doors : [];
    const world = getRestaurantWorld(state.restaurant || {});
    const defaultY = 340;
    const offsets = [100, -100, 200, -200, 300, -300];
    const y = offsets
      .map(offset => defaultY + offset)
      .find(candidate => candidate >= 80 && candidate <= 600
        && !doors.some(door => Math.abs(door.y - candidate) < 60));
    if (y == null) return null;
    return {
      itemType,
      x: action.x ?? world.doorX,
      y: action.y ?? y,
      rotation: action.rotation ?? 0,
    };
  }

  if (itemType === 'serviceTable') {
    const serviceTables = Array.isArray(state.serviceTables) ? state.serviceTables : [];
    return {
      itemType,
      x: action.x ?? 140 + serviceTables.length * 140,
      y: action.y ?? 120,
      rotation: action.rotation ?? 0,
    };
  }

  return null;
}

function placeLegacyItem(state, action, itemType) {
  const placement = getLegacyPlacement(state, action, itemType);
  return placement ? placeItem(state, placement) : state;
}

function placeItem(state, action) {
  const item = getPlaceable(action.itemType);
  const equipment = action.itemType === 'equipmentStation'
    ? state.equipment.find(candidate => candidate.id === action.equipmentId)
    : null;
  const requestedPlacement = {
    itemType: action.itemType,
    x: action.x,
    y: action.y,
    rotation: action.rotation ?? 0,
  };
  const snappedDoor = action.itemType === 'door'
    ? snapPlacement(action.itemType, requestedPlacement, state)
    : null;
  const placement = snappedDoor
    ? { ...requestedPlacement, y: snappedDoor.y }
    : requestedPlacement;
  const result = item && validatePlacement(state, placement);
  const price = equipment
    ? equipment.purchaseCost
    : getCataloguePrice(action.itemType, item?.price);
  if (!item || !result?.valid || !canAfford(state, price)
    || (action.itemType === 'equipmentStation' && (!equipment || equipment.owned))) return state;

  const nextState = {
    ...state,
    restaurant: { ...state.restaurant, funds: state.restaurant.funds - price },
  };

  if (action.itemType === 'equipmentStation') {
    return {
      ...nextState,
      equipment: state.equipment.map(candidate => candidate.id === equipment.id
        ? { ...candidate, owned: true }
        : candidate),
      kitchenStations: [...state.kitchenStations, {
        id: getNextNumericId(state.kitchenStations, 'k'),
        equipmentId: equipment.id,
        x: placement.x,
        y: placement.y,
      }],
    };
  }

  if (action.itemType === 'highTopCounter') {
    const counters = state.highTopCounters || [];
    const counter = { id: getNextNumericId(counters, 'htc'),
      x: placement.x, y: placement.y, rotation: placement.rotation };
    const records = createHighTopCounterRecords(counter);
    return { ...nextState, highTopCounters: [...counters, counter],
      tables: [...(state.tables || []), ...records.tables],
      chairs: [...(state.chairs || []), ...records.chairs] };
  }

  if (action.itemType === 'table') {
    const id = getNextNumericId(state.tables, 't');
    return {
      ...nextState,
      tables: [...state.tables, { id, seats: 4, status: 'empty', x: placement.x, y: placement.y }],
    };
  }

  if (action.itemType === 'chair') {
    const id = getNextNumericId(state.chairs, 'ch');
    return {
      ...nextState,
      chairs: [...state.chairs, {
        id,
        tableId: result.tableId,
        x: placement.x,
        y: placement.y,
        rotation: placement.rotation,
      }],
    };
  }

  if (action.itemType === 'door') {
    const doors = state.doors || [];
    const id = getNextNumericId(doors, 'door');
    return {
      ...nextState,
      doors: [...doors, { id, y: placement.y, role: 'entrance' }],
    };
  }

  if (action.itemType === 'serviceTable') {
    const serviceTables = state.serviceTables || [];
    const id = getNextNumericId(serviceTables, 'st');
    return {
      ...nextState,
      serviceTables: [...serviceTables, {
        id, x: placement.x, y: placement.y, rotation: placement.rotation,
      }],
    };
  }

  if (action.itemType === 'cashierTable') {
    const cashierStations = state.cashierStations || [];
    const id = getNextNumericId(cashierStations, 'cashier');
    const station = { id, x: placement.x, y: placement.y, w: item.width, h: item.height };
    return {
      ...nextState,
      cashierStations: assignWaiterToStation(
        [...cashierStations, station],
        state.staff,
        id,
      ),
    };
  }

  if (action.itemType === 'automaticDishwasher') {
    const washStations = state.washStations || [];
    return {
      ...nextState,
      washStations: [...washStations, {
        id: getNextNumericId(washStations, 'wash'), type: 'automatic',
        level: 1, x: placement.x, y: placement.y, w: 40, h: 40,
      }],
    };
  }

  if (item.staffAmenity) {
    const staffAmenities = state.staffAmenities || [];
    return {
      ...nextState,
      staffAmenities: [...staffAmenities, {
        id: getNextNumericId(staffAmenities, 'amenity'),
        type: action.itemType,
        x: placement.x,
        y: placement.y,
        rotation: placement.rotation,
        slots: createEmptyAmenitySlots(action.itemType),
      }],
    };
  }

  return state;
}

const GameContext = createContext(null);
const DispatchContext = createContext(null);
const STAFF_REST_AMENITY_PREFERENCES = new Set(STAFF_REST_AMENITY_PREFERENCE_VALUES);
const STAFF_DISH_BATCH_MODES = new Set(['immediate', 'wait-for-pair']);
const SEATING_POLICIES = new Set(['automatic', 'best-fit']);

function setTableAdmissionMode(state, id, mode) {
  const validId = (typeof id === 'string' && id.length > 0)
    || (Number.isSafeInteger(id) && id >= 0);
  if (!validId || !TABLE_ADMISSION_MODES.includes(mode) || !Array.isArray(state.tables)) {
    return state;
  }
  const matches = state.tables.filter(table => sameId(table?.id, id));
  if (matches.length !== 1) return state;
  const table = matches[0];
  const currentMode = getTableAdmissionMode(table);
  if (currentMode === mode) return state;
  // Match the existing hold control: changes are made while empty, except that
  // a stale full hold can always be released after the table becomes occupied.
  if (table.status !== 'empty' && !(currentMode === 'held' && mode === 'open')) return state;
  return {
    ...state,
    tables: state.tables.map(candidate => candidate === table
      ? { ...candidate, admissionMode: mode, admissionHeld: mode === 'held' }
      : candidate),
  };
}

function reduceGameAction(state, action) {
  const cookbookResult = reduceCookbookAction(state, action);
  if (cookbookResult !== null) return cookbookResult;
  switch (action.type) {
    case 'ACCEPT_SERVICE_CONTRACT':
      return acceptServiceContract(state, { templateId: action.templateId });
    case 'WITHDRAW_SERVICE_CONTRACT':
      return withdrawServiceContract(state, { instanceId: action.instanceId });
    case 'TICK':
      return action.nextState;
    case 'PRIORITISE_QUEUE_PARTY': {
      const nextQueue = prioritiseQueuedParty(state.queue, action.partyId);
      return nextQueue === state.queue ? state : { ...state, queue: nextQueue };
    }
    case 'MOVE_QUEUE_PARTY_UP': {
      const nextQueue = moveQueuedPartyUp(
        state.queue, action.partyId, action.expectedPredecessorId,
      );
      return nextQueue === state.queue ? state : { ...state, queue: nextQueue };
    }
    case 'ASSIGN_CASHIER': {
      const prepared = prepareCashierAssignment(state, action.stationId, action.staffId);
      return !prepared.ok || prepared.cashierStations === state.cashierStations
        ? state : { ...state, cashierStations: prepared.cashierStations };
    }
    case 'SET_SPEED':
      if (![1, 2, 4].includes(action.speed)) return state;
      return { ...state, speed: action.speed };
    case 'SET_OPERATING_HOURS': {
      const openHour = normaliseOperatingHour(action.openHour, null);
      const closeHour = normaliseOperatingHour(action.closeHour, null);
      if (openHour == null || closeHour == null) return state;
      return {
        ...state,
        restaurant: { ...state.restaurant, openHour, closeHour },
      };
    }
    case 'SET_WALK_IN_LIMIT': {
      if (!Number.isInteger(action.limit)
        || action.limit < WALK_IN_PARTY_LIMIT_MIN
        || action.limit > WALK_IN_PARTY_LIMIT_MAX
        || !state.restaurant || typeof state.restaurant !== 'object'
        || Array.isArray(state.restaurant)) return state;
      if (state.restaurant.walkInLimit === action.limit) return state;
      return { ...state, restaurant: { ...state.restaurant, walkInLimit: action.limit } };
    }
    case 'SET_WALK_INS_PAUSED': {
      if (typeof action.paused !== 'boolean') return state;
      const mode = action.mode ?? 'manual';
      if (mode !== 'manual' && mode !== 'timed') return state;
      if (mode === 'timed' && action.paused !== true) return state;

      if (action.paused === false) {
        if (state.restaurant.walkInsPaused !== true
          && !Object.hasOwn(state.restaurant, 'walkInsPausedUntil')) return state;
        const { walkInsPausedUntil: _expiry, ...restaurant } = state.restaurant;
        return { ...state, restaurant: { ...restaurant, walkInsPaused: false } };
      }

      if (mode === 'timed') {
        const gameTime = Number.isFinite(state.restaurant.gameTime)
          ? state.restaurant.gameTime : 0;
        const walkInsPausedUntil = gameTime + WALK_IN_PAUSE_DURATION_SECONDS;
        if (state.restaurant.walkInsPaused === true
          && state.restaurant.walkInsPausedUntil === walkInsPausedUntil) return state;
        return {
          ...state,
          restaurant: { ...state.restaurant, walkInsPaused: true, walkInsPausedUntil },
        };
      }

      if (state.restaurant.walkInsPaused === true
        && !Object.hasOwn(state.restaurant, 'walkInsPausedUntil')) return state;
      const { walkInsPausedUntil: _expiry, ...restaurant } = state.restaurant;
      return {
        ...state,
        restaurant: { ...restaurant, walkInsPaused: true },
      };
    }
    case 'PURCHASE_FOODIE_CAMPAIGN':
      return purchaseFoodieCampaign(state);
    case 'SET_SEATING_POLICY': {
      if (!SEATING_POLICIES.has(action.policy) || !state.restaurant
        || typeof state.restaurant !== 'object' || Array.isArray(state.restaurant)) return state;
      if ((state.restaurant.seatingPolicy ?? 'automatic') === action.policy) return state;
      return {
        ...state,
        restaurant: { ...state.restaurant, seatingPolicy: action.policy },
      };
    }
    case 'TOGGLE_PAUSE':
      return { ...state, paused: !state.paused };
    case 'UNLOCK_DRINK': {
      const drink = getDrink(action.id);
      const unlockedDrinkIds = Array.isArray(state.unlockedDrinkIds)
        ? state.unlockedDrinkIds
        : [];
      if (!drink || drink.unlockCost == null || unlockedDrinkIds.includes(drink.id)
        || !canAfford(state, drink.unlockCost)) return state;
      return {
        ...state,
        restaurant: {
          ...state.restaurant,
          funds: state.restaurant.funds - drink.unlockCost,
        },
        unlockedDrinkIds: [...unlockedDrinkIds, drink.id],
      };
    }
    case 'SET_MENU_ITEM_SUSPENDED': {
      if (typeof action.suspended !== 'boolean') return state;
      if (action.kind !== 'dish' && action.kind !== 'drink') return state;
      if (typeof action.id !== 'string' || action.id.length === 0) return state;
      const exists = action.kind === 'dish'
        ? (state.dishes || []).some(dish => dish?.id === action.id)
        : Array.isArray(state.unlockedDrinkIds)
          && state.unlockedDrinkIds.includes(action.id)
          && getResolvedDrink(state, action.id) != null;
      if (!exists) return state;
      return setMenuItemSuspended(state, action.kind, action.id, action.suspended);
    }
    case 'RESUME_ALL_MENU_ITEMS': {
      const restaurant = state.restaurant;
      if (!restaurant || typeof restaurant !== 'object' || Array.isArray(restaurant)) return state;
      const hasSuspendedDishIds = Array.isArray(restaurant.suspendedDishIds)
        && restaurant.suspendedDishIds.length > 0;
      const hasSuspendedDrinkIds = Array.isArray(restaurant.suspendedDrinkIds)
        && restaurant.suspendedDrinkIds.length > 0;
      if (!hasSuspendedDishIds && !hasSuspendedDrinkIds) return state;
      return {
        ...state,
        restaurant: {
          ...restaurant,
          ...(hasSuspendedDishIds ? { suspendedDishIds: [] } : {}),
          ...(hasSuspendedDrinkIds ? { suspendedDrinkIds: [] } : {}),
        },
      };
    }
    case 'SET_MENU_SALES_THRESHOLD':
      return setMenuItemSalesThreshold(state, action.kind, action.id, action.threshold);
    case 'SET_DISH_BACKLOG_CAP':
      return setDishBacklogCap(state, action.id, action.cap);
    case 'SET_FEATURED_DISH':
      return setFeaturedDish(state, action.id);
    case 'SET_RUSH_DISH':
      return setRushedDish(state, action.serviceItemId);
    case 'UPDATE_DRINK': {
      const drink = getDrink(action.id);
      const unlockedDrinkIds = Array.isArray(state.unlockedDrinkIds)
        ? state.unlockedDrinkIds
        : [];
      if (!drink || !unlockedDrinkIds.includes(drink.id)
        || !action.changes || !Number.isFinite(action.changes.price)) return state;
      const currentOverrides = normaliseDrinkOverrides(state.drinkOverrides);
      const price = Math.min(100, Math.max(1, Math.round(action.changes.price)));
      const drinkOverrides = normaliseDrinkOverrides({
        ...currentOverrides,
        [drink.id]: { ...currentOverrides[drink.id], price },
      });
      return { ...state, drinkOverrides };
    }
    case 'UPGRADE_DRINK_QUALITY': {
      const drink = getResolvedDrink(state, action.id);
      const unlockedDrinkIds = Array.isArray(state.unlockedDrinkIds)
        ? state.unlockedDrinkIds
        : [];
      const quality = Math.min(10, Math.max(0, Math.floor(drink?.quality)));
      if (!drink || !unlockedDrinkIds.includes(drink.id) || !Number.isFinite(drink.quality)
        || quality >= 10 || !canAfford(state, MENU_QUALITY_COST)) return state;
      const currentOverrides = normaliseDrinkOverrides(state.drinkOverrides);
      const drinkOverrides = normaliseDrinkOverrides({
        ...currentOverrides,
        [drink.id]: { ...currentOverrides[drink.id], quality: quality + 1 },
      });
      return {
        ...state,
        restaurant: { ...state.restaurant, funds: state.restaurant.funds - MENU_QUALITY_COST },
        drinkOverrides,
      };
    }
    case 'BUY_UPGRADE': {
      const upgrade = state.upgrades.find(candidate => candidate.id === action.id);
      const quote = getGlobalUpgradeQuote(upgrade, state.restaurant.funds);
      const effect = getGlobalUpgradeEffectPreview(upgrade, state.restaurant.reputation);
      if (!quote?.affordable || !effect.canApply) return state;
      return {
        ...state,
        restaurant: {
          ...state.restaurant,
          funds: state.restaurant.funds - quote.cost,
          reputation: effect.reputationAfterPurchase,
        },
        upgrades: state.upgrades.map(u =>
          u.id === action.id ? { ...u, level: quote.nextLevel } : u
        ),
      };
    }
    case 'BUY_EQUIPMENT':
      return state;
    case 'UPGRADE_EQUIPMENT': {
      const equipment = state.equipment.find(candidate => candidate.id === action.id);
      const quote = getEquipmentUpgradeQuote(equipment, state.restaurant.funds);
      if (!quote?.affordable) return state;
      return {
        ...state,
        restaurant: { ...state.restaurant, funds: state.restaurant.funds - quote.cost },
        equipment: state.equipment.map(e =>
          e.id === action.id
            ? { ...e, level: quote.nextLevel, ...getEquipmentLevelMultipliers(quote.nextLevel) }
            : e
        ),
      };
    }
    case 'UPGRADE_DISHWASHER': {
      const station = (state.washStations || []).find(candidate => candidate.id === action.id);
      const level = station?.level;
      const stats = getDishwasherStats(level);
      const cost = stats?.nextUpgradeCost;
      if (station?.type !== 'automatic' || !Number.isInteger(level) || level < 1 || level > 9
        || !Number.isFinite(cost) || !canAfford(state, cost)) return state;

      const settled = updateAutomaticDishwashers(state);
      return {
        ...settled,
        restaurant: { ...settled.restaurant, funds: settled.restaurant.funds - cost },
        washStations: (settled.washStations || []).map(candidate => candidate.id === station.id
          ? { ...candidate, level: level + 1 }
          : candidate),
      };
    }
    case 'HIRE_STAFF': {
      const result = prepareStaffHire(state, action.staff);
      if (!result.ok) return state;
      return {
        ...state,
        restaurant: { ...state.restaurant, funds: state.restaurant.funds - result.cost },
        staff: result.staff,
      };
    }
    case 'SET_STAFF_SCHEDULE': {
      const worker = state.staff.find(candidate => candidate.id === action.id);
      const validation = validateStaffSchedule(action.schedule);
      if (!worker || !validation.valid) return state;
      return {
        ...state,
        staff: state.staff.map(candidate => candidate.id === worker.id
          ? { ...candidate, schedule: [...action.schedule] }
          : candidate),
      };
    }
    case 'SET_STAFF_REST_AMENITY_PREFERENCE': {
      const validId = (typeof action.id === 'string' && action.id.length > 0)
        || (Number.isSafeInteger(action.id) && action.id >= 0);
      if (!validId || !STAFF_REST_AMENITY_PREFERENCES.has(action.preference)
        || !Array.isArray(state.staff)) return state;
      const matches = state.staff.filter(worker => sameId(worker?.id, action.id));
      if (matches.length !== 1) return state;
      const worker = matches[0];
      if ((worker.restAmenityPreference ?? 'automatic') === action.preference) return state;
      return {
        ...state,
        staff: state.staff.map(candidate => candidate === worker
          ? { ...candidate, restAmenityPreference: action.preference }
          : candidate),
      };
    }
    case 'SET_STAFF_CLEANING_FOCUS': {
      const validId = (typeof action.id === 'string' && action.id.length > 0)
        || (Number.isSafeInteger(action.id) && action.id >= 0);
      if (!validId || !STAFF_CLEANING_FOCUS_VALUES.has(action.focus)
        || !Array.isArray(state.staff)) return state;
      const matches = state.staff.filter(worker => sameId(worker?.id, action.id));
      if (matches.length !== 1) return state;
      const worker = matches[0];
      if (worker.role !== 'janitor' && action.focus !== 'balanced') return state;
      if ((worker.cleaningFocus ?? 'balanced') === action.focus) return state;
      return {
        ...state,
        staff: state.staff.map(candidate => candidate === worker
          ? { ...candidate, cleaningFocus: action.focus }
          : candidate),
      };
    }
    case 'SET_STAFF_PREFERRED_STATION': {
      const validId = (typeof action.id === 'string' && action.id.length > 0)
        || (Number.isSafeInteger(action.id) && action.id >= 0);
      const validStationId = action.stationId === null
        || (typeof action.stationId === 'string' && action.stationId.length > 0)
        || (Number.isSafeInteger(action.stationId) && action.stationId >= 0);
      if (!validId || !validStationId || !Array.isArray(state.staff)) return state;
      const matches = state.staff.filter(worker => sameId(worker?.id, action.id));
      if (matches.length !== 1) return state;
      const worker = matches[0];
      if (action.stationId !== null && worker.role !== 'cook') return state;

      let preferredStationId = null;
      if (action.stationId !== null) {
        if (!Array.isArray(state.kitchenStations)) return state;
        const stations = state.kitchenStations.filter(station => sameId(station?.id, action.stationId));
        if (stations.length !== 1) return state;
        preferredStationId = stations[0].id;
      }

      const unchanged = preferredStationId === null
        ? worker.preferredStationId == null
        : sameId(worker.preferredStationId, preferredStationId);
      if (unchanged) return state;
      return {
        ...state,
        staff: state.staff.map(candidate => candidate === worker
          ? { ...candidate, preferredStationId }
          : candidate),
      };
    }
    case 'SET_STAFF_DISH_BATCH_MODE': {
      const validId = (typeof action.id === 'string' && action.id.length > 0)
        || (Number.isSafeInteger(action.id) && action.id >= 0);
      if (!validId || !STAFF_DISH_BATCH_MODES.has(action.mode) || !Array.isArray(state.staff)) {
        return state;
      }
      const matches = state.staff.filter(worker => sameId(worker?.id, action.id));
      if (matches.length !== 1 || matches[0].role !== 'cook') return state;
      const worker = matches[0];
      if ((worker.dishBatchMode ?? 'immediate') === action.mode
        && (action.mode !== 'immediate' || !Object.hasOwn(worker, 'dishBatchWait'))) return state;

      return {
        ...state,
        staff: state.staff.map(candidate => {
          if (candidate !== worker) return candidate;
          const { dishBatchWait: _dishBatchWait, ...withoutWait } = candidate;
          return {
            ...(action.mode === 'immediate' ? withoutWait : candidate),
            dishBatchMode: action.mode,
          };
        }),
      };
    }
    case 'FIRE_STAFF': {
      const fired = state.staff.find(staff => staff.id === action.id);
      if (!fired) return state;
      const now = state.restaurant?.gameTime;
      let released = releaseStaffWork(state, action.id, 'fired', now);
      released = releaseAmenitySlot(released, action.id, now, { reason: 'fired', force: true });
      released = {
        ...released,
        serviceItems: (released.serviceItems || []).map(item => {
          if (item.assignedStaffId !== action.id) return item;
          if (item.kind === 'dish' && ['ordered', 'preparing', 'ready'].includes(item.state)) {
            return {
              ...item, state: 'ordered', stationId: null, serviceTableId: null,
              serviceSlotIndex: null, assignedStaffId: null,
              preparationStartedAt: null, readyAt: null,
            };
          }
          if (item.kind === 'drink' && ['ordered', 'preparing'].includes(item.state)) {
            return {
              ...item, serviceTableId: null, serviceSlotIndex: null,
              assignedStaffId: null, preparationStartedAt: null,
            };
          }
          return item;
        }),
        staff: released.staff.filter(staff => staff.id !== action.id),
        cashierStations: (released.cashierStations || []).map(station => {
          if (station.assignedStaffId !== action.id) return station;
          const { assignedStaffId, ...unassigned } = station;
          return unassigned;
        }),
      };
      return invalidateMovementRuntime(released, action.id);
    }
    case 'RENAME_STAFF': {
      if (action.id == null || typeof action.name !== 'string') return state;
      const staff = state.staff.find(candidate => candidate.id === action.id);
      if (!staff) return state;
      const name = action.name.trim();
      if (!name) return state;
      return {
        ...state,
        staff: state.staff.map(candidate =>
          candidate.id === staff.id ? { ...candidate, name } : candidate
        ),
      };
    }
    case 'SET_STAFF_SALARY': {
      const staff = state.staff.find(candidate => candidate.id === action.id);
      if (!staff || !Number.isFinite(action.salary) || action.salary < staff.salary) return state;
      return {
        ...state,
        staff: state.staff.map(s =>
          s.id === action.id ? { ...s, salary: action.salary } : s
        ),
      };
    }
    case 'MOVE_STAFF':
      return moveStaff(state, action.id, { x: action.x, y: action.y });
    case 'TRAIN_STAFF': {
      const staff = state.staff.find(candidate => candidate.id === action.id);
      const cost = getStaffTrainingCost(staff);
      if (!staff || !Number.isFinite(staff.skill) || staff.skill >= 10
        || cost == null || !canAfford(state, cost)) return state;
      const settled = settleStaffWorkBeforeRateChange(state, staff);
      return {
        ...settled,
        restaurant: { ...settled.restaurant, funds: settled.restaurant.funds - cost },
        staff: settled.staff.map(s =>
          s.id === action.id
            ? {
              ...s,
              skill: Math.min(s.skill + 1, 10),
              morale: Math.min((Number.isFinite(s.morale) ? s.morale : 0) + 10, 100),
            }
            : s
        ),
      };
    }
    case 'GIVE_BONUS': {
      const staff = state.staff.find(candidate => candidate.id === action.id);
      const bonus = getStaffBonusPreview(staff);
      if (!bonus || !canAfford(state, bonus.cost)) return state;
      const settled = settleStaffWorkBeforeRateChange(state, staff);
      return {
        ...settled,
        restaurant: { ...settled.restaurant, funds: settled.restaurant.funds - bonus.cost },
        staff: settled.staff.map(s =>
          s.id === action.id ? { ...s, morale: bonus.morale } : s
        ),
      };
    }
    case 'BUY_TABLE': {
      return placeLegacyItem(state, action, 'table');
    }
    case 'BUY_CHAIR': {
      return placeLegacyItem(state, action, 'chair');
    }
    case 'BUY_DOOR': {
      return placeLegacyItem(state, action, 'door');
    }
    case 'SET_DOOR_ROLE': {
      if (!['entrance', 'exit'].includes(action.role)
        || !(state.doors || []).some(door => door.id === action.id)) return state;
      return {
        ...state,
        doors: state.doors.map(door => door.id === action.id
          ? { ...door, role: action.role }
          : door),
      };
    }
    case 'SET_TABLE_ADMISSION_HOLD': {
      if (typeof action.held !== 'boolean') return state;
      return setTableAdmissionMode(state, action.id, action.held ? 'held' : 'open');
    }
    case 'SET_TABLE_ADMISSION_MODE': {
      return setTableAdmissionMode(state, action.id, action.mode);
    }
    case 'SET_TABLE_MIN_PARTY_SIZE': {
      const validId = (typeof action.id === 'string' && action.id.length > 0)
        || (Number.isSafeInteger(action.id) && action.id >= 0);
      if (!validId || !Array.isArray(state.tables)) return state;
      const matches = state.tables.filter(table => sameId(table?.id, action.id));
      if (matches.length !== 1) return state;
      const table = matches[0];
      if (table.highTopCounterId != null) return state;

      if (action.minPartySize === 1) {
        if (!Object.hasOwn(table, 'minPartySize')) return state;
        const { minPartySize: _minPartySize, ...unrestrictedTable } = table;
        return {
          ...state,
          tables: state.tables.map(candidate => candidate === table ? unrestrictedTable : candidate),
        };
      }

      if (!Number.isSafeInteger(action.minPartySize) || action.minPartySize < 2
        || action.minPartySize > physicalTableCapacity(table, state.chairs)
        || table.minPartySize === action.minPartySize) return state;
      return {
        ...state,
        tables: state.tables.map(candidate => candidate === table
          ? { ...candidate, minPartySize: action.minPartySize }
          : candidate),
      };
    }
    case 'PLACE_ITEM':
      return placeItem(state, action);
    case 'MOVE_FIXTURES':
    case 'MOVE_ITEMS':
      return moveFixtures(state, action.items);
    case 'COPY_FIXTURES':
      return copyFixtures(state, action.items);
    case 'SELL_ITEMS':
      return sellFixtures(state, action.items, action.expectedSale);
    case 'MOVE_CHAIR':
      return moveFixtures(state, [{
        type: 'chair', id: action.id, x: action.x, y: action.y,
        ...(action.rotation != null ? { rotation: action.rotation } : {}),
      }]);
    case 'MOVE_TABLE':
      return moveFixtures(state, [
        { type: 'table', id: action.id, x: action.x, y: action.y },
      ]);
    case 'MOVE_WASH_STATION':
      return moveFixtures(state, [
        { type: 'washStation', id: action.id, x: action.x, y: action.y },
      ]);
    case 'DELETE_TABLE':
      if (!getFixtureSaleEligibility(state, { type: 'table', id: action.id }).valid) return state;
      return {
        ...state,
        tables: state.tables.filter(t => t.id !== action.id),
        chairs: state.chairs.filter(ch => ch.tableId !== action.id),
      };
    case 'DELETE_CHAIR':
      if (!getFixtureSaleEligibility(state, { type: 'chair', id: action.id }).valid) return state;
      return {
        ...state,
        chairs: state.chairs.filter(ch => ch.id !== action.id),
      };
    case 'ROTATE_CHAIR':
      if (state.chairs.some(ch => ch.id === action.id && ch.highTopCounterId != null)) return state;
      return {
        ...state,
        chairs: state.chairs.map(ch =>
          ch.id === action.id ? { ...ch, rotation: ((ch.rotation || 0) + 1) % 4 } : ch
        ),
      };
    case 'BUY_SERVICE_TABLE':
      return placeLegacyItem(state, action, 'serviceTable');
    case 'MOVE_SERVICE_TABLE':
      return moveFixtures(state, [
        {
          type: 'serviceTable', id: action.id, x: action.x, y: action.y,
          ...(action.rotation != null ? { rotation: action.rotation } : {}),
        },
      ]);
    case 'DELETE_SERVICE_TABLE': {
      if (!getFixtureSaleEligibility(state, {
        type: 'serviceTable', id: action.id,
      }).valid) return state;
      return {
        ...state,
        serviceTables: state.serviceTables.filter(st => st.id !== action.id),
      };
    }
    case 'EXPAND': {
      const quote = getExpansionPreview(state.restaurant);
      if (!quote?.affordable) return state;
      const cost = quote.cost;
      const newLevel = quote.nextLevel;
      // Add a new kitchen station when expanding
      const newStationId = getNextNumericId(state.kitchenStations, 'k');
      const placement = getExpansionStationPlacement(state, newLevel);
      if (!placement) return state;
      return {
        ...state,
        restaurant: {
          ...state.restaurant,
          funds: state.restaurant.funds - cost,
          expansionLevel: newLevel,
        },
        kitchenStations: [...state.kitchenStations, {
          id: newStationId,
          equipmentId: null,
          ...placement,
        }],
      };
    }
    case 'LOAD_STATE':
      return action.state;
    default:
      return state;
  }
}

export function gameReducer(state, action) {
  // Recovery actions are deliberately handled before the ordinary mutation gate
  // and spatial repair: Continue must not clear or repair another stop reason.
  if (action.type === 'START_CAREER' || action.type === 'RETRY_CAREER') {
    const retry = action.type === 'RETRY_CAREER';
    const scenarioId = retry ? state.careerRun?.scenarioId : action.scenarioId;
    if (action.confirmedReplace !== true || typeof action.runId !== 'string' || !action.runId.trim()
      || action.runId === state.careerRun?.runId
      || !getCareerScenario(scenarioId, retry ? state.careerRun?.scenarioRevision ?? null : 1)
      || (retry && (!['won', 'lost'].includes(state.careerRun?.status)
        || action.expectedRunId !== state.careerRun.runId))) return state;
    return createCareerInitialState({ scenarioId, runId: action.runId });
  }
  if (action.type === 'CONTINUE_CAREER_AS_SANDBOX') {
    if (!state.careerRun || action.expectedRunId !== state.careerRun.runId) return state;
    const careerRun = continueCareerAsSandbox(state.careerRun);
    return careerRun === state.careerRun
      ? state
      : reconcileRushedDish({ ...state, careerRun });
  }
  if (isCareerDecisionPending(state) && action.type !== 'LOAD_STATE') return state;
  if (state.navigationFault && action.type === 'TOGGLE_PAUSE') return state;
  let candidate = reduceGameAction(state, action);
  if (action.type === 'REMOVE_DISH' && candidate !== state) {
    candidate = clearRemovedDishPolicies(state, candidate, action.id);
  }
  candidate = reconcileRushedDish(candidate);
  if (candidate === state || action.type === 'TICK' || action.type === 'LOAD_STATE'
    || action.type === 'PRIORITISE_QUEUE_PARTY'
    || action.type === 'MOVE_QUEUE_PARTY_UP'
    || action.type === 'SET_TABLE_ADMISSION_HOLD'
    || action.type === 'SET_TABLE_ADMISSION_MODE'
    || action.type === 'SET_TABLE_MIN_PARTY_SIZE'
    || action.type === 'SET_MENU_SALES_THRESHOLD'
    || action.type === 'SET_DISH_BACKLOG_CAP'
    || action.type === 'RESUME_ALL_MENU_ITEMS'
    || action.type === 'SET_STAFF_REST_AMENITY_PREFERENCE'
    || action.type === 'SET_STAFF_CLEANING_FOCUS'
    || action.type === 'SET_STAFF_PREFERRED_STATION'
    || action.type === 'SET_STAFF_DISH_BATCH_MODE') return candidate;
  if (candidate.dishes !== state.dishes) {
    candidate = {
      ...candidate,
      menuSales: normaliseMenuSales(candidate.menuSales, candidate),
    };
  }
  if (candidate.equipment !== state.equipment && candidate.cookbook) {
    candidate = { ...candidate, cookbook: reconcileCookbookDiscoveries(candidate) };
  }
  if (state.navigationFault && (candidate.staff || []).some(worker =>
    !Number.isFinite(worker.x) || !Number.isFinite(worker.y))) {
    const positioned = allocateStaffPositions(candidate);
    if (positioned) candidate = { ...candidate, staff: positioned };
  }
  const spatialKeys = ['staff', 'customers', 'queue', 'queueSlots', 'tables', 'chairs',
    'doors', 'kitchenStations', 'serviceTables', 'cashierStations', 'washStations', 'staffAmenities', 'highTopCounters'];
  const changed = spatialKeys.some(key => candidate[key] !== state[key])
    || candidate.restaurant?.expansionLevel !== state.restaurant?.expansionLevel;
  if (!changed) return candidate;
  if (newSpatialIssues(state, candidate).length) return state;
  return state.navigationFault ? quarantineNavigation(candidate) : candidate;
}

const GameGenerationContext = createContext(0);
const INCOMPATIBLE_SAVE_NOTICE = 'Your previous save is incompatible with the new cookbook progression. A new game has been started.';

function createInitialGameSession() {
  const result = loadStateResult();
  const fresh = createInitialState();
  return {
    state: result.state ? hydrateState(result.state, fresh) : fresh,
    generation: 0,
    startupNotice: result.reason === 'incompatible' ? INCOMPATIBLE_SAVE_NOTICE : null,
  };
}

function reduceGameSession(session, action) {
  if (action.type === 'DISMISS_STARTUP_NOTICE') {
    return session.startupNotice ? { ...session, startupNotice: null } : session;
  }
  const state = gameReducer(session.state, action);
  if (action.type === 'LOAD_STATE' || (state !== session.state
    && ['START_CAREER', 'RETRY_CAREER'].includes(action.type))) {
    return { ...session, state, generation: session.generation + 1 };
  }
  return state === session.state ? session : { ...session, state };
}

export function GameProvider({ children }) {
  const [{ state, generation, startupNotice }, dispatch] = useReducer(
    reduceGameSession, null, createInitialGameSession,
  );
  const stateRef = useRef(state);
  stateRef.current = state;
  const [saveMessage, setSaveMessage] = useState('');
  const saveNow = useCallback(current => {
    const saved = saveState(current);
    setSaveMessage(saved ? '' : current.navigationFault
      ? 'Progress could not be saved: automatic saving is disabled until layout conflicts are resolved.'
      : 'Progress could not be saved. This session is still available, but reloading may lose progress.');
  }, []);
  const savedTransition = useRef(null);
  const careerTransition = state.careerRun
    ? JSON.stringify([generation, state.careerRun.runId, state.careerRun.status, state.careerRun.issue]) : null;

  useEffect(() => {
    if (careerTransition === null) {
      savedTransition.current = null;
      setSaveMessage('');
    } else if (savedTransition.current !== careerTransition) {
      savedTransition.current = careerTransition;
      saveNow(stateRef.current);
    }
  }, [careerTransition, saveNow]);

  useEffect(() => {
    const interval = setInterval(() => {
      saveNow(stateRef.current);
    }, 30000);
    const handleBeforeUnload = () => saveNow(stateRef.current);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [saveNow]);

  return (
    <GameContext.Provider value={state}>
      <DispatchContext.Provider value={dispatch}>
        <GameGenerationContext.Provider value={generation}>
          {children}
          {startupNotice && <div role="status" style={{ ...TYPOGRAPHY.secondary,
            position: 'fixed', top: 8, left: '50%', transform: 'translateX(-50%)',
            zIndex: 210, maxWidth: '90vw', padding: '8px 12px', display: 'flex',
            alignItems: 'center', gap: 12, background: '#16213e', color: '#f0a500',
            border: '1px solid #0f3460', borderRadius: 4,
          }}>
            <span>{startupNotice}</span>
            <button type="button" aria-label="Dismiss notice"
              onClick={() => dispatch({ type: 'DISMISS_STARTUP_NOTICE' })}
              style={{ ...TYPOGRAPHY.control, background: 'transparent', border: 0,
                color: 'inherit', cursor: 'pointer', padding: 0 }}>
              ×
            </button>
          </div>}
          {saveMessage && <div role="status" style={{ ...TYPOGRAPHY.secondary,
            position: 'fixed', top: startupNotice ? 58 : 8, left: '50%', transform: 'translateX(-50%)',
            zIndex: 210, maxWidth: '90vw', padding: '8px 12px', background: '#16213e',
            color: '#f0a500', border: '1px solid #0f3460', borderRadius: 4,
          }}>{saveMessage}</div>}
        </GameGenerationContext.Provider>
      </DispatchContext.Provider>
    </GameContext.Provider>
  );
}

export function useGameState() {
  return useContext(GameContext);
}

export function useDispatch() {
  return useContext(DispatchContext);
}

export function useGameGeneration() {
  return useContext(GameGenerationContext);
}
