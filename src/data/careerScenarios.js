import { secondsToGameTime } from '../simulation/clock';

export const OPENING_WEEK_SCENARIO = Object.freeze({
  id: 'opening-week',
  revision: 1,
  title: 'Opening Week',
  startAt: 36000,
  durationSeconds: 604800,
  targets: Object.freeze({ paidMeals: 80, reputation: 2 }),
});

export const LUNCH_SHIFT_SCENARIO = Object.freeze({
  id: 'lunch-shift',
  revision: 1,
  title: 'Lunch Shift',
  startAt: 36000,
  durationSeconds: 14400,
  targets: Object.freeze({ paidMeals: 5, reputation: 1.01 }),
});

export const FIRST_24_HOURS_SCENARIO = Object.freeze({
  id: 'first-24-hours',
  revision: 1,
  title: 'First 24 Hours',
  startAt: 36000,
  durationSeconds: 86400,
  targets: Object.freeze({ paidMeals: 15, reputation: 1.25 }),
});

export const CAREER_SCENARIOS = Object.freeze([
  OPENING_WEEK_SCENARIO,
  LUNCH_SHIFT_SCENARIO,
  FIRST_24_HOURS_SCENARIO,
]);

const durationWords = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

export function formatCareerDuration(durationSeconds) {
  const days = durationSeconds / 86400;
  if (Number.isInteger(days)) {
    const count = durationWords[days] ?? String(days);
    return `${count} full ${days === 1 ? 'day' : 'days'}`;
  }
  const hours = durationSeconds / 3600;
  if (Number.isInteger(hours)) {
    const count = durationWords[hours] ?? String(hours);
    return `${count} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  const minutes = durationSeconds / 60;
  if (Number.isInteger(minutes)) {
    const count = durationWords[minutes] ?? String(minutes);
    return `${count} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
  return `${durationSeconds} seconds`;
}

export function getCareerScenario(scenarioId, revision = 1) {
  return CAREER_SCENARIOS.find(scenario => scenario.id === scenarioId && scenario.revision === revision) ?? null;
}

export function formatCareerDateTime(gameTime) {
  const day = Math.floor(gameTime / 86400) + 1;
  return `Day ${day}, ${secondsToGameTime(gameTime)}`;
}

export function getCareerScenarioTimeRange(scenario) {
  return `${formatCareerDateTime(scenario.startAt)} → ${formatCareerDateTime(scenario.startAt + scenario.durationSeconds)}`;
}
