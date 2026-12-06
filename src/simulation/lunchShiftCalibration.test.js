import { afterEach, describe, expect, it, vi } from 'vitest';
import { LUNCH_SHIFT_SCENARIO } from '../data/careerScenarios';
import { runRealService, seededRandom } from './realServiceHarness.testSupport';

afterEach(() => vi.restoreAllMocks());

const DURATION_SECONDS = 4 * 3600;
const SEEDS = [1, 2, 3, 4, 5];

// Calibration evidence: five identical seeded, 4-hour real-service runs at
// 8-second game steps from the ordinary $600, one-star starter restaurant.
// Viable setup: open 10:00–20:00; price Toast at $9; upgrade the starter toaster
// once for $100; schedule all five starter employees to Work 09:00–22:00.
// Control: close 09:00–09:30 and fire all five employees before starting at 10:00.
// Targets (5 paid meals, reputation 1.01) sit at/below the lowest viable
// observations while remaining above the no-service control.
const OBSERVED = [
  { seed: 1, viable: { paidMeals: 7, reputation: 1.26875 }, control: { paidMeals: 0, reputation: 1 } },
  { seed: 2, viable: { paidMeals: 10, reputation: 1.02125 }, control: { paidMeals: 0, reputation: 1 } },
  { seed: 3, viable: { paidMeals: 5, reputation: 1.125 }, control: { paidMeals: 0, reputation: 1 } },
  { seed: 4, viable: { paidMeals: 10, reputation: 1.145 }, control: { paidMeals: 0, reputation: 1 } },
  { seed: 5, viable: { paidMeals: 6, reputation: 1.2475 }, control: { paidMeals: 0, reputation: 1 } },
];

function run(strategy, seed) {
  localStorage.clear();
  vi.spyOn(Math, 'random').mockImplementation(seededRandom(seed));
  return runRealService({ mode: 'career', scenarioId: LUNCH_SHIFT_SCENARIO.id, seed,
    strategy, gameStep: 8, duration: DURATION_SECONDS });
}

describe('Lunch Shift calibration evidence', () => {
  it('reproduces viable and no-service outcomes with the committed targets', () => {
    expect(LUNCH_SHIFT_SCENARIO).toMatchObject({ startAt: 36000, durationSeconds: DURATION_SECONDS,
      targets: { paidMeals: 5, reputation: 1.01 } });

    const runs = SEEDS.flatMap(seed => [
      run('career-day-service', seed),
      run('closed', seed),
    ]);
    const evidence = runs.map(({ report }) => ({
      seed: report.seed,
      strategy: report.strategy,
      scenarioId: report.scenarioId,
      startedAt: report.startedAt,
      endAt: report.endAt,
      durationSeconds: report.endAt - report.startedAt,
      paidMeals: report.careerMeals,
      reputation: report.reputation,
      careerStatus: report.careerStatus,
      status: report.status,
    }));

    expect(evidence).toEqual(SEEDS.flatMap((seed, index) => {
      const observed = OBSERVED[index];
      return [
        { seed, strategy: 'career-day-service', scenarioId: 'lunch-shift', startedAt: 36000,
          endAt: 50400, durationSeconds: DURATION_SECONDS, ...observed.viable,
          careerStatus: 'won', status: 'completed' },
        { seed, strategy: 'closed', scenarioId: 'lunch-shift', startedAt: 36000,
          endAt: 50400, durationSeconds: DURATION_SECONDS, ...observed.control,
          careerStatus: 'lost', status: 'completed' },
      ];
    }));

    for (let index = 0; index < runs.length; index += 2) {
      const viable = runs[index].report;
      const control = runs[index + 1].report;
      expect(viable.preparation).toMatchObject({ startingFunds: 600, fundsBeforeAcceptance: 500, cost: 100 });
      expect(viable.preparation.actions.map(entry => entry.action.type)).toEqual([
        'SET_SPEED', 'SET_OPERATING_HOURS', 'UPDATE_DISH', 'UPGRADE_EQUIPMENT',
        'SET_STAFF_SCHEDULE', 'SET_STAFF_SCHEDULE', 'SET_STAFF_SCHEDULE',
        'SET_STAFF_SCHEDULE', 'SET_STAFF_SCHEDULE',
      ]);
      expect(viable.preparation.actions[1].action)
        .toEqual({ type: 'SET_OPERATING_HOURS', openHour: 10, closeHour: 20 });
      expect(viable.preparation.actions[2].action)
        .toEqual({ type: 'UPDATE_DISH', id: 'starter-toast', changes: { price: 9 } });
      expect(viable.preparation.actions[3].action).toEqual({ type: 'UPGRADE_EQUIPMENT', id: 'eq1' });
      const scheduleActions = viable.preparation.actions.slice(4).map(entry => entry.action);
      expect(scheduleActions.map(action => action.id)).toEqual([
        'starter-cook', 'starter-waiter', 'starter-host', 'starter-cashier-waiter', 'starter-janitor',
      ]);
      expect(scheduleActions.every(action => action.schedule.length === 48
        && action.schedule.slice(0, 18).every(slot => slot === 'pto')
        && action.schedule.slice(18, 44).every(slot => slot === 'work')
        && action.schedule.slice(44).every(slot => slot === 'pto'))).toBe(true);
      expect(control.preparation).toMatchObject({ startingFunds: 600, fundsBeforeAcceptance: 600, cost: 0 });
      expect(control.preparation.actions.map(entry => entry.action.type)).toEqual([
        'SET_SPEED', 'SET_OPERATING_HOURS', 'FIRE_STAFF', 'FIRE_STAFF', 'FIRE_STAFF', 'FIRE_STAFF', 'FIRE_STAFF',
      ]);
      expect(control.preparation.actions[1].action)
        .toEqual({ type: 'SET_OPERATING_HOURS', openHour: 9, closeHour: 9.5 });
    }
  }, 40000);
});
