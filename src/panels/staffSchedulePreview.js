import {
  getNormalisedStaffSchedule,
  getScheduledDuty,
  getStaffScheduleBoundary,
  STAFF_DUTY_MODES,
  STAFF_SCHEDULE_SLOT_COUNT,
  STAFF_SCHEDULE_SLOT_SECONDS,
} from '../simulation/staffSchedules';
import { getAmenityCapacity, STAFF_REST_AMENITY_TYPES } from '../data/staffAmenities';

const STAFF_DUTIES = new Set(STAFF_DUTY_MODES);
const STAFF_REST_AMENITY_TYPE_SET = new Set(STAFF_REST_AMENITY_TYPES);

export function getNextScheduledDutyChange(worker, gameTime) {
  if (!Number.isFinite(gameTime)) return null;

  const schedule = getNormalisedStaffSchedule(worker);
  const boundary = getStaffScheduleBoundary(gameTime);
  const currentMode = schedule[boundary.slotIndex];

  for (let offset = 1; offset <= STAFF_SCHEDULE_SLOT_COUNT; offset += 1) {
    const slotIndex = (boundary.slotIndex + offset) % STAFF_SCHEDULE_SLOT_COUNT;
    const nextMode = schedule[slotIndex];
    if (nextMode !== currentMode) {
      return {
        nextMode,
        startsAt: boundary.startsAt + offset * STAFF_SCHEDULE_SLOT_SECONDS,
        slotIndex,
      };
    }
  }

  return null;
}

export function createScheduledRoleCounter(staffList) {
  const scheduledStaff = [];
  if (Array.isArray(staffList)) {
    for (const worker of staffList) {
      const role = worker?.role;
      if (!['cook', 'waiter', 'janitor'].includes(role)) continue;
      scheduledStaff.push({ role, schedule: getNormalisedStaffSchedule(worker) });
    }
  }

  return gameTime => {
    if (!Number.isFinite(gameTime)) return null;

    const counts = { cook: 0, waiter: 0, janitor: 0 };
    for (const { role, schedule } of scheduledStaff) {
      if (getScheduledDuty(schedule, gameTime) === 'work') counts[role] += 1;
    }

    return counts;
  };
}

export function getScheduledRoleCounts(staffList, gameTime) {
  if (!Number.isFinite(gameTime)) return null;
  return createScheduledRoleCounter(staffList)(gameTime);
}

/**
 * Compare applied and draft half-hour duties with the installed capacity of
 * rest-eligible amenities. This is scheduled demand, not live occupancy.
 */
export function getBreakSpaceForecast({
  staffList = [],
  staff,
  schedule,
  staffAmenities = [],
} = {}) {
  const matches = worker => (staff?.id != null
    ? worker?.id === staff.id
    : worker === staff);
  const workers = (Array.isArray(staffList) ? staffList : []).filter(Boolean);
  if (staff && !workers.some(matches)) workers.push(staff);

  const draftSchedule = Array.isArray(schedule)
    ? Array.from({ length: STAFF_SCHEDULE_SLOT_COUNT }, (_, index) =>
      STAFF_DUTIES.has(schedule[index]) ? schedule[index] : 'work')
    : null;
  const planned = workers.map(worker => {
    const applied = getNormalisedStaffSchedule(worker);
    return {
      applied,
      draft: matches(worker) && draftSchedule ? draftSchedule : applied,
    };
  });

  const capacity = (Array.isArray(staffAmenities) ? staffAmenities : [])
    .reduce((total, amenity) => STAFF_REST_AMENITY_TYPE_SET.has(amenity?.type)
      ? total + getAmenityCapacity(amenity.type)
      : total, 0);
  const slots = Array.from({ length: STAFF_SCHEDULE_SLOT_COUNT }, (_, slotIndex) => {
    let appliedRestDemand = 0;
    let draftRestDemand = 0;
    let appliedWorkCount = 0;
    let draftWorkCount = 0;
    for (const worker of planned) {
      const appliedDuty = worker.applied[slotIndex];
      const draftDuty = worker.draft[slotIndex];
      if (appliedDuty === 'rest') appliedRestDemand += 1;
      if (draftDuty === 'rest') draftRestDemand += 1;
      if (appliedDuty === 'work') appliedWorkCount += 1;
      if (draftDuty === 'work') draftWorkCount += 1;
    }
    return {
      slotIndex,
      appliedRestDemand,
      draftRestDemand,
      appliedShortfall: Math.max(0, appliedRestDemand - capacity),
      draftShortfall: Math.max(0, draftRestDemand - capacity),
      appliedWorkCount,
      draftWorkCount,
    };
  });

  return { capacity, slots };
}
