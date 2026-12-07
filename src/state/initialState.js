import { EQUIPMENT } from '../data/equipment';
import { UPGRADES } from '../data/upgrades';
import { MILESTONES } from '../data/milestones';
import { createMovementCoordinator } from '../simulation/navigation/coordinator';
import { createStaffDutyDefaults } from '../simulation/staffSchedules';
import { DEFAULT_OPERATING_HOURS } from '../simulation/clock';
import { WALK_IN_PARTY_LIMIT_MAX } from '../simulation/customerQueue';
import { allocateStaffPositions } from '../simulation/navigation/staffAllocation';
import { SAVE_VERSION } from './saveVersion';
import { createCookbookState } from '../simulation/cookbook';
import { createServiceContractsState } from '../simulation/serviceContracts';
import { createCareerRun } from '../simulation/careerRun';
import { EMPTY_PARTY_COUNTS } from '../simulation/dailyPartyCounts';

export function createInitialState() {
  const state = {
    cookbook: createCookbookState(),
    serviceContracts: createServiceContractsState(),
    paidVisitSequence: 0,
    menuSales: { day: 1, dishes: [], drinks: [] },
    menuRefusals: { day: 1, dishes: [] },
    careerRun: null,
    restaurant: {
      name: 'My Restaurant',
      funds: 600,
      dailyRevenue: 0,
      reputation: 1.0,
      day: 1,
      gameTime: 10 * 3600, // start at 10:00 AM
      totalServed: 0,
      openHour: DEFAULT_OPERATING_HOURS.openHour,
      closeHour: DEFAULT_OPERATING_HOURS.closeHour,
      walkInLimit: WALK_IN_PARTY_LIMIT_MAX,
      expansionLevel: 1,
    },
    highTopCounters: [],
    tables: [
      { id: 't1', seats: 4, status: 'empty', x: 200, y: 200 },
      { id: 't2', seats: 4, status: 'empty', x: 360, y: 200 },
      { id: 't3', seats: 4, status: 'empty', x: 200, y: 360 },
      { id: 't4', seats: 4, status: 'empty', x: 360, y: 360 },
    ],
    chairs: [
      // t1 (2-seat)
      { id: 'ch1', tableId: 't1', x: 210, y: 180, rotation: 2 },
      { id: 'ch2', tableId: 't1', x: 210, y: 240, rotation: 0 },
      // t2 (2-seat)
      { id: 'ch3', tableId: 't2', x: 370, y: 180, rotation: 2 },
      { id: 'ch4', tableId: 't2', x: 370, y: 240, rotation: 0 },
      // t3 (4-seat)
      { id: 'ch5', tableId: 't3', x: 210, y: 340, rotation: 2 },
      { id: 'ch6', tableId: 't3', x: 210, y: 400, rotation: 0 },
      { id: 'ch7', tableId: 't3', x: 180, y: 370, rotation: 1 },
      { id: 'ch8', tableId: 't3', x: 240, y: 370, rotation: 3 },
      // t4 (4-seat)
      { id: 'ch9', tableId: 't4', x: 370, y: 340, rotation: 2 },
      { id: 'ch10', tableId: 't4', x: 370, y: 400, rotation: 0 },
      { id: 'ch11', tableId: 't4', x: 340, y: 370, rotation: 1 },
      { id: 'ch12', tableId: 't4', x: 400, y: 370, rotation: 3 },
    ],
    doors: [
      { id: 'door1', y: 340, role: 'entrance' },
      { id: 'door2', y: 440, role: 'exit' },
    ],
    cashierStations: [{
      id: 'cashier1', x: 800, y: 120, w: 40, h: 40, assignedStaffId: 'starter-cashier-waiter',
    }],
    kitchenStations: [
      { id: 'k1', equipmentId: 'eq1', x: 100, y: 120 },
      { id: 'k2', equipmentId: null, x: 360, y: 120 },
    ],
    floorDirt: [],
    washStations: [{ id: 'wash1', type: 'manual', x: 300, y: 120, w: 40, h: 40 }],
    staffAmenities: [],
    queue: [],              // customers waiting outside for a free table
    queueSlots: [],         // durable exact-position queue leases { memberId, partyId, x, y, slot? }
    queueDepartures: [],    // ordered pending-departure records for hidden overflow members
    queueAdmissionGate: null,
    serviceItems: [],
    cookingBatches: [],
    serviceTables: [
      { id: 'st1', x: 140, y: 120 },
    ],
    customers: [],
    staff: [
      {
        id: 'starter-cook',
        name: 'Marco',
        gender: 'male',
        role: 'cook',
        skill: 3,
        morale: 80,
        salary: 200,
        carryingServiceItemIds: [],
        ...createStaffDutyDefaults(),
      },
      {
        id: 'starter-waiter',
        name: 'Sofia',
        gender: 'female',
        role: 'waiter',
        skill: 3,
        morale: 80,
        salary: 150,
        carryingServiceItemIds: [],
        ...createStaffDutyDefaults(),
      },
      {
        id: 'starter-host',
        name: 'Luca',
        gender: 'male',
        role: 'waiter',
        skill: 2,
        morale: 80,
        salary: 150,
        carryingServiceItemIds: [],
        ...createStaffDutyDefaults(),
      },
      {
        id: 'starter-cashier-waiter',
        name: 'Elena',
        gender: 'female',
        role: 'waiter',
        skill: 2,
        morale: 80,
        salary: 150,
        carryingServiceItemIds: [],
        ...createStaffDutyDefaults(),
      },
      {
        id: 'starter-janitor', name: 'Mia', gender: 'female', role: 'janitor',
        skill: 2, morale: 80, salary: 120, carryingServiceItemIds: [],
        ...createStaffDutyDefaults(),
      },
    ],
    dishes: [
      {
        id: 'starter-toast',
        cookbookId: 'toast',
        name: 'Toasted Bread',
        base: 'Bread',
        method: 'Toasted',
        price: 12,
        prepTime: 60,
        quality: 1,
        popularity: 50,
        cuisine: 'generic',
        requiredEquipmentId: 'eq1',
        unlocked: true,
      },
    ],
    equipment: EQUIPMENT.map(e =>
      e.id === 'eq1' ? { ...e, owned: true } : e
    ),
    upgrades: UPGRADES,
    milestones: MILESTONES,
    recipeSlots: 1,
    unlockedDrinkIds: ['water'],
    drinkOverrides: {},
    completedCustomers: [],
    pendingPartyReviews: [],
    partyReviewHistory: [],
    dailyHistory: [],
    dailyPartyCounts: EMPTY_PARTY_COUNTS,
    notifications: [],
    speed: 1,
    paused: false,
    version: SAVE_VERSION,
    movementCoordinator: createMovementCoordinator(),
  };
  const staff = allocateStaffPositions(state);
  if (!staff) throw new Error('Starter layout has no safe staff allocation');
  return { ...state, staff };
}

export function createCareerInitialState({ scenarioId, runId }) {
  const state = createInitialState();
  return { ...state, careerRun: createCareerRun({
    scenarioId, runId, startedAt: state.restaurant.gameTime, paidVisitSequence: state.paidVisitSequence,
  }) };
}
