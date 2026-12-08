import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIRST_24_HOURS_SCENARIO } from '../data/careerScenarios';

afterEach(() => vi.restoreAllMocks());

const SEEDS = [1, 2, 3, 4, 5];

// Five matched runs from the normal $600, one-star starter state at 8-second
// game steps. Both strategies set Toast to $9, upgrade eq1 for $100, and
// schedule all five starter employees to work 09:00–22:00. The only difference
// is closing time: 20:00 for day service, 14:00 for the lunch-only control.
// Paid meals separate the strategies (15 is above the lunch-only maximum of 14
// and below the day-service minimum of 24). Reputation overlaps, so 1.25 is
// below the day-service minimum of 1.31875; the combined goal is met by every
// viable seed and missed by every lunch-only seed on meals.
const OBSERVED = [
  { seed: 1, viable: { paidMeals: 28, reputation: 1.3737499999999996 },
    lunchOnly: { paidMeals: 12, reputation: 1.415 } },
  { seed: 2, viable: { paidMeals: 24, reputation: 1.3187499999999999 },
    lunchOnly: { paidMeals: 13, reputation: 1.105 } },
  { seed: 3, viable: { paidMeals: 24, reputation: 1.4887499999999998 },
    lunchOnly: { paidMeals: 8, reputation: 1.25 } },
  { seed: 4, viable: { paidMeals: 29, reputation: 1.5487499999999998 },
    lunchOnly: { paidMeals: 11, reputation: 1.18625 } },
  { seed: 5, viable: { paidMeals: 39, reputation: 1.7665499999999994 },
    lunchOnly: { paidMeals: 14, reputation: 1.3752799999999998 } },
];

async function run(strategy, seed) {
  localStorage.clear();
  vi.resetModules();
  const harness = await import('./realServiceHarness.testSupport');
  const random = vi.spyOn(Math, 'random').mockImplementation(harness.seededRandom(seed));
  try {
    return harness.runRealService({ mode: 'career', scenarioId: FIRST_24_HOURS_SCENARIO.id,
      strategy, seed, gameStep: 8, maxWallMs: 120000 });
  } finally {
    random.mockRestore();
  }
}

describe('First 24 Hours calibration evidence', () => {
  it.skipIf(process.env.FIRST_24_HOURS_CALIBRATION !== '1')(
    'reproduces matched day-service and lunch-only runs on the same five seeds', async () => {
      const runs = [];
      for (const seed of SEEDS) {
        runs.push({
          viable: await run('career-day-service', seed),
          lunchOnly: await run('career-lunch-only', seed),
        });
      }
      const evidence = runs.flatMap(({ viable, lunchOnly }) => [viable, lunchOnly]
        .map(({ report }) => ({ seed: report.seed, strategy: report.strategy,
          scenarioId: report.scenarioId, startedAt: report.startedAt, endAt: report.endAt,
          paidMeals: report.careerMeals, reputation: report.reputation,
          careerStatus: report.careerStatus, status: report.status })));
      console.info('FIRST_24_HOURS_CALIBRATION', JSON.stringify(evidence));

      expect(FIRST_24_HOURS_SCENARIO).toMatchObject({ durationSeconds: 86400,
        targets: { paidMeals: 15, reputation: 1.25 } });
      expect(evidence).toEqual(SEEDS.flatMap((seed, index) => {
        const observed = OBSERVED[index];
        return [
          { seed, strategy: 'career-day-service', scenarioId: 'first-24-hours', startedAt: 36000,
            endAt: 122400, ...observed.viable, careerStatus: 'won', status: 'completed' },
          { seed, strategy: 'career-lunch-only', scenarioId: 'first-24-hours', startedAt: 36000,
            endAt: 122400, ...observed.lunchOnly, careerStatus: 'lost', status: 'completed' },
        ];
      }));

      for (const { viable, lunchOnly } of runs) {
        expect(viable.report).toMatchObject({ status: 'completed', strategy: 'career-day-service',
          scenarioId: 'first-24-hours', startedAt: 36000, endAt: 122400, gameTime: 122400,
          careerStatus: 'won', careerMeals: expect.any(Number) });
        expect(lunchOnly.report).toMatchObject({ status: 'completed', strategy: 'career-lunch-only',
          scenarioId: 'first-24-hours', startedAt: 36000, endAt: 122400, gameTime: 122400,
          careerStatus: 'lost' });
        expect(viable.report.careerMeals).toBeGreaterThanOrEqual(FIRST_24_HOURS_SCENARIO.targets.paidMeals);
        expect(viable.report.reputation).toBeGreaterThanOrEqual(FIRST_24_HOURS_SCENARIO.targets.reputation);
        expect(lunchOnly.report.careerMeals).toBeLessThan(FIRST_24_HOURS_SCENARIO.targets.paidMeals);
        expect(viable.report.preparation).toMatchObject({ startingFunds: 600, fundsBeforeAcceptance: 500, cost: 100 });
        expect(lunchOnly.report.preparation).toMatchObject({ startingFunds: 600, fundsBeforeAcceptance: 500, cost: 100 });
        expect(viable.report.preparation.actions[1].action)
          .toEqual({ type: 'SET_OPERATING_HOURS', openHour: 10, closeHour: 20 });
        expect(lunchOnly.report.preparation.actions[1].action)
          .toEqual({ type: 'SET_OPERATING_HOURS', openHour: 10, closeHour: 14 });
        const withoutHours = preparation => preparation.actions.map(({ action }) =>
          action.type === 'SET_OPERATING_HOURS' ? { ...action, closeHour: null } : action);
        expect(withoutHours(viable.report.preparation)).toEqual(withoutHours(lunchOnly.report.preparation));
      }
    }, 900000,
  );
});
