import { useGameState } from '../state/GameContext';
import {
  CAREER_SCENARIOS, formatCareerDuration, getCareerScenarioTimeRange,
} from '../data/careerScenarios';
import { getCareerSummary } from '../simulation/careerRun';
import { TYPOGRAPHY } from '../typography';

const buttonStyle = {
  ...TYPOGRAPHY.control, background: '#f0a500', color: '#111',
  border: '1px solid #0f3460', borderRadius: 4, padding: '8px 12px', cursor: 'pointer',
};

function remainingTime(seconds) {
  if (seconds <= 0) return 'Deadline reached';
  if (seconds < 60) return 'Under 1 minute';
  const minutes = Math.ceil(seconds / 60);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return `${days} ${days === 1 ? 'day' : 'days'} ${hours} ${hours === 1 ? 'hour' : 'hours'} ${rest} ${rest === 1 ? 'minute' : 'minutes'}`;
}

function criterionText(criterion) {
  const isReputation = criterion.id === 'reputation';
  // Do not round a just-below-target reputation up into apparent success.
  const actual = isReputation
    ? (!criterion.passed && Number(criterion.actual.toFixed(2)) >= criterion.target
      ? String(criterion.actual) : criterion.actual.toFixed(2)) : criterion.actual;
  const target = isReputation ? criterion.target.toFixed(2) : criterion.target;
  const label = isReputation ? 'Reputation' : 'Paid meals';
  const status = criterion.passed ? 'met' : isReputation ? 'below target' : 'not met';
  return `${label}: ${actual} / ${target} — ${status}${criterion.provisional ? ' (provisional)' : ''}`;
}

export default function CareerPanel({ onStartRequested, onShowResult }) {
  const state = useGameState();
  const summary = getCareerSummary(state.careerRun, state.restaurant);
  const active = summary?.status === 'active';
  const continued = summary?.status === 'continued';
  const canStart = !summary || continued;
  const paidMeals = summary?.criteria?.find(criterion => criterion.id === 'paid-meals');
  const mealsStillNeeded = paidMeals ? paidMeals.target - paidMeals.actual : 0;
  const showMealGuidance = active && summary.remainingSeconds > 0 && mealsStillNeeded > 0;
  const mealRateUnitSeconds = summary?.durationSeconds >= 86400 ? 86400 : 3600;
  const mealRateUnit = mealRateUnitSeconds === 86400 ? 'simulated day' : 'hour';
  const elapsedSeconds = summary ? summary.durationSeconds - summary.remainingSeconds : 0;

  return (
    <section style={{ ...TYPOGRAPHY.body, color: '#ccc', overflowWrap: 'anywhere' }}>
      <h3 style={{ ...TYPOGRAPHY.heading, color: '#f0a500', marginTop: 0 }}>
        {summary?.title ?? 'Career'}
      </h3>
      {summary && <p>{formatCareerDuration(summary.durationSeconds)}: {summary.startLabel}
        {' → '}{summary.deadlineLabel}.</p>}
      {continued && <p>Playing as sandbox after {summary.title}</p>}

      {canStart && <div role="group" aria-label="Career scenarios" style={{ display: 'grid', gap: 12 }}>
        {CAREER_SCENARIOS.map(scenario => <section key={scenario.id} style={{
          background: '#1a1a2e', border: '1px solid #0f3460', borderRadius: 8, padding: 12,
        }}>
          <h4 style={{ ...TYPOGRAPHY.heading, color: '#f0a500', margin: '0 0 8px' }}>{scenario.title}</h4>
          <p style={{ marginTop: 0 }}>{formatCareerDuration(scenario.durationSeconds)}:
            {' '}{getCareerScenarioTimeRange(scenario)}.</p>
          <ul>
            <li>Serve at least {scenario.targets.paidMeals} fulfilled, paid meals.</li>
            <li>Finish with at least {scenario.targets.reputation.toFixed(2)} reputation.</li>
          </ul>
          <button type="button" style={buttonStyle}
            onClick={() => onStartRequested?.(scenario.id)}>
            Start {scenario.title}
          </button>
        </section>)}
      </div>}

      {summary?.criteria && <div style={{
        background: '#1a1a2e', border: '1px solid #0f3460', borderRadius: 8, padding: 12,
      }}>
        {!active && <p style={{ marginTop: 0 }}>Archived result: {summary.criteria.every(c => c.passed)
          ? 'both targets met' : 'target missed'}</p>}
        <ul aria-label={active ? `Provisional ${summary.title} goals` : `${summary.title} results`}
          style={{ margin: 0, paddingLeft: 20 }}>
          {summary.criteria.map(criterion => <li key={criterion.id}>{criterionText(criterion)}</li>)}
        </ul>
        {showMealGuidance && <p>
          Paid meals still needed: {mealsStillNeeded}.
          {summary.remainingSeconds >= 3600 && <>
            {' '}Average needed: {(mealsStillNeeded / (summary.remainingSeconds / mealRateUnitSeconds)).toFixed(1)} per {mealRateUnit}.
            {elapsedSeconds > 0 && <> Average so far: {(paidMeals.actual / (elapsedSeconds / mealRateUnitSeconds)).toFixed(1)} per {mealRateUnit}.</>}
          </>}
        </p>}
        {active && <p>Remaining: {remainingTime(summary.remainingSeconds)}</p>}
        <p style={{ marginBottom: 0 }}>{active ? 'Deadline' : 'Evaluated'}: {summary.deadlineLabel}</p>
      </div>}

      {summary?.issue && <p>
        {summary.title} progress cannot be verified. This is not a win or loss.
        {!continued && ' Continue this restaurant as sandbox, or start a new run.'}
      </p>}

      <p>One meal counts per customer when a dish was delivered, not cancelled, and checked out
        with a positive dish charge by the deadline. Delivery alone is not payment.</p>
      <p>Drinks, free dishes, tips and bonuses do not count.</p>
      <p>Reputation is checked at the end using the game’s existing reputation score.
        No early victory: reaching either target early is provisional.</p>
      <p>Debt and profit are not scored. Negative funds or one star do not end the run.</p>
      {active && <p>Closing this panel does not pause. Your pause and speed controls remain available.
        Closing the restaurant does not pause the deadline.</p>}

      {summary?.needsDecision && <button type="button" style={buttonStyle}
        onClick={() => onShowResult?.()}>
        {summary.issue ? 'Show recovery options' : 'Show result'}
      </button>}

      {canStart && <>
        <p>Each scenario starts with the normal restaurant: $600, one star, starter staff, fixtures, menu and equipment,
          open 24/7. Play starts immediately, unpaused at 1×.</p>
        <p style={TYPOGRAPHY.secondary}>
          Starting replaces your current restaurant and its local autosave. No backup is created.
          Repository Save game is available only on the development server; if available,
          cancel and save first to keep a separate copy. Cancel keeps this restaurant.
        </p>
      </>}
    </section>
  );
}
