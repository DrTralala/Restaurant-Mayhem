import { useDispatch, useGameState } from '../state/GameContext';
import {
  formatOperatingHour, getOperatingHoursReadout, secondsToGameTime,
} from '../simulation/clock';
import { getRushSchedulePreview } from './rushSchedulePreview';
import RushBreakSwap from './RushBreakSwap';
import { TYPOGRAPHY } from '../typography';

const HOUR_OPTIONS = Array.from({ length: 48 }, (_, index) => index / 2);

function scheduleSummary(openHour, closeHour) {
  if (openHour === closeHour) return 'Open 24 hours';
  const summary = `${formatOperatingHour(openHour)}–${formatOperatingHour(closeHour)}`;
  return openHour > closeHour ? `${summary} (next day)` : summary;
}

function formatSimulatedTime(seconds) {
  let remaining = Math.ceil(seconds);
  const units = [];
  const hours = Math.floor(remaining / 3600);
  remaining %= 3600;
  const minutes = Math.floor(remaining / 60);
  remaining %= 60;

  if (hours > 0) units.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (minutes > 0) units.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  if (remaining > 0 || units.length === 0) {
    units.push(`${remaining} ${remaining === 1 ? 'second' : 'seconds'}`);
  }
  return units.join(' ');
}

export default function HoursPanel() {
  const state = useGameState();
  const dispatch = useDispatch();
  const operatingHours = getOperatingHoursReadout(state.restaurant);
  const { openHour, closeHour } = operatingHours;
  const paused = state.restaurant.walkInsPaused === true;
  const pauseExpiry = Number.isFinite(state.restaurant.walkInsPausedUntil)
    ? state.restaurant.walkInsPausedUntil : null;
  const currentGameTime = Number.isFinite(state.restaurant.gameTime)
    ? state.restaurant.gameTime : 0;
  const pauseExpiryDay = pauseExpiry == null
    ? null
    : (Number.isInteger(state.restaurant.day) ? state.restaurant.day : 1)
      + Math.max(0, Math.floor(pauseExpiry / 86400) - Math.floor(currentGameTime / 86400));
  const rushPreview = getRushSchedulePreview(
    state.restaurant,
    Array.isArray(state.staff) ? state.staff : [],
  );
  const selectStyle = {
    ...TYPOGRAPHY.control,
    width: '100%',
    marginTop: 6,
    padding: '9px 10px',
    color: '#ddd',
    background: '#16213e',
    border: '1px solid #0f3460',
    borderRadius: 4,
  };

  return (
    <section style={{ ...TYPOGRAPHY.body, color: '#ccc' }}>
      <h3 style={{ ...TYPOGRAPHY.heading, color: '#f0a500', margin: '0 0 6px' }}>Operating hours</h3>
      <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '0 0 14px' }}>
        At closing, new arrivals stop, waiting queue members depart, and seated guests finish their visit.
      </p>

      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12,
      }}>
        <label style={TYPOGRAPHY.secondary}>
          Opening time
          <select
            aria-label="Opening time"
            value={openHour}
            onChange={event => dispatch({
              type: 'SET_OPERATING_HOURS',
              openHour: Number(event.target.value),
              closeHour,
            })}
            style={selectStyle}
          >
            {HOUR_OPTIONS.map(hour => (
              <option key={hour} value={hour}>{formatOperatingHour(hour)}</option>
            ))}
          </select>
        </label>

        <label style={TYPOGRAPHY.secondary}>
          Closing time
          <select
            aria-label="Closing time"
            value={closeHour}
            onChange={event => dispatch({
              type: 'SET_OPERATING_HOURS',
              openHour,
              closeHour: Number(event.target.value),
            })}
            style={selectStyle}
          >
            {HOUR_OPTIONS.map(hour => (
              <option key={hour} value={hour}>{formatOperatingHour(hour)}</option>
            ))}
          </select>
        </label>
      </div>

      <div style={{
        marginTop: 16,
        padding: '14px 16px',
        background: '#1a1a2e',
        border: '1px solid #0f3460',
        borderLeft: '4px solid #f0a500',
        borderRadius: 6,
      }}>
         <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#888', marginBottom: 4 }}>
           Current schedule
         </span>
         <strong style={{ ...TYPOGRAPHY.subheading, color: '#f0a500' }}>
          {scheduleSummary(openHour, closeHour)}
        </strong>
      </div>

      <section
        aria-label="Next operating-hours transition"
        style={{
          marginTop: 10,
          padding: '12px 16px',
          background: '#1a1a2e',
          border: '1px solid #0f3460',
          borderRadius: 6,
        }}
      >
        <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#888', marginBottom: 4 }}>
          Next operating-hours change
        </span>
        {operatingHours.nextBoundary ? (
          <>
            <strong style={{ ...TYPOGRAPHY.subheading, display: 'block', color: '#f0a500' }}>
              {`${operatingHours.nextBoundary.type === 'closing' ? 'Closes' : 'Opens'} ${operatingHours.nextBoundary.dayOffset === 0 ? 'today' : 'tomorrow'} at ${formatOperatingHour(operatingHours.nextBoundary.hour)}`}
            </strong>
            <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#ddd', marginTop: 4 }}>
              {`${formatSimulatedTime(operatingHours.nextBoundary.secondsRemaining)} of simulated time remaining`}
            </span>
            {operatingHours.nextBoundary.type === 'closing' && (
              <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '8px 0 0' }}>
                At closing, guests still waiting in the queue depart; seated guests finish their visit.
              </p>
            )}
          </>
        ) : (
          <strong style={{ ...TYPOGRAPHY.subheading, display: 'block', color: '#f0a500' }}>
            Open 24 hours — no opening or closing transition.
          </strong>
        )}
        {paused && (
          <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '8px 0 0' }}>
            Walk-ins remain paused independently of opening hours; opening hours do not resume them automatically.
          </p>
        )}
      </section>

      <h3 style={{ ...TYPOGRAPHY.heading, color: '#f0a500', margin: '20px 0 6px' }}>Walk-in arrivals</h3>
      <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '0 0 10px' }}>
        {paused
          ? pauseExpiry == null ? 'Paused' : `Paused until ${secondsToGameTime(pauseExpiry)} on Day ${pauseExpiryDay}`
          : 'Accepting walk-ins during opening hours'}
      </p>
      <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '0 0 12px' }}>
        {'Pausing stops only new walk-in arrivals. Queued guests continue service while open; any still waiting at closing depart. Seated guests finish their visit. Booked contract guests still arrive during opening hours.'}
      </p>
      {paused && pauseExpiry != null && (
        <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '0 0 12px' }}>
          The 30-minute pause follows the game clock through midnight. Resume early, or keep it paused manually.
        </p>
      )}
      <button
        type="button"
        aria-pressed={paused}
        onClick={() => dispatch({ type: 'SET_WALK_INS_PAUSED', paused: !paused })}
        style={{
          ...TYPOGRAPHY.control,
          padding: '9px 14px',
          color: '#ddd',
          background: '#16213e',
          border: '1px solid #0f3460',
          borderRadius: 4,
          cursor: 'pointer',
        }}
      >
        {paused ? 'Resume walk-ins' : 'Pause walk-ins'}
      </button>
      {paused && pauseExpiry != null && (
        <button
          type="button"
          onClick={() => dispatch({ type: 'SET_WALK_INS_PAUSED', paused: true, mode: 'manual' })}
          style={{
            ...TYPOGRAPHY.control,
            marginLeft: 8,
            padding: '9px 14px',
            color: '#ddd',
            background: '#16213e',
            border: '1px solid #0f3460',
            borderRadius: 4,
            cursor: 'pointer',
          }}
        >
          Keep paused manually
        </button>
      )}
      <button
        type="button"
        onClick={() => dispatch({ type: 'SET_WALK_INS_PAUSED', paused: true, mode: 'timed' })}
        style={{
          ...TYPOGRAPHY.control,
          marginLeft: 8,
          padding: '9px 14px',
          color: '#ddd',
          background: '#16213e',
          border: '1px solid #0f3460',
          borderRadius: 4,
          cursor: 'pointer',
        }}
      >
        Pause for 30 game minutes
      </button>

      <section aria-label="Rush periods">
        <h3 style={{ ...TYPOGRAPHY.heading, color: '#f0a500', margin: '20px 0 6px' }}>Rush periods</h3>
        <ul
          aria-label="Rush-period coverage"
          style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}
        >
          {rushPreview.map(period => {
            const duration = period.endHour - period.startHour;
            const roleCounts = period.roleCounts;
            const coverage = period.openHours === 0
              ? 'Closed throughout'
              : period.openHours === duration ? 'Open throughout' : 'Partly open';
            return (
              <li key={period.name} style={{
                padding: '10px 12px',
                background: '#1a1a2e',
                border: '1px solid #0f3460',
                borderRadius: 6,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ ...TYPOGRAPHY.subheading, color: '#f0a500' }}>
                    {period.name}
                  </strong>
                  <span style={{ ...TYPOGRAPHY.secondary, color: '#888' }}>
                    {`${formatOperatingHour(period.startHour)}–${formatOperatingHour(period.endHour)}`}
                  </span>
                </div>
                <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#888', marginTop: 4 }}>
                  {`Full-window peak: ${period.peakMultiplier}× at ${formatOperatingHour(period.peakHour)}.`}
                </span>
                <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#ddd', marginTop: 4 }}>
                  {period.peakOpen ? 'Open at peak time.' : 'Closed at peak time.'}
                </span>
                {roleCounts && (
                  <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#ddd', marginTop: 4 }}>
                    {`Scheduled Work at peak: Cooks ${roleCounts.cook} · Waiters ${roleCounts.waiter} · Janitors ${roleCounts.janitor}`}
                  </span>
                )}
                <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#888', marginTop: 4 }}>
                  {`Open for ${period.openHours} of ${duration} hours.`}
                </span>
                <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#ddd', marginTop: 4 }}>
                  {coverage}
                </span>
                <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#888', marginTop: 8 }}>
                  Staffing gaps
                </span>
                {period.openHours === 0 ? (
                  <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#888', marginTop: 4 }}>
                    No open half-hour intervals.
                  </span>
                ) : period.staffingGaps.length > 0 ? (
                  <ul
                    aria-label={`${period.name} staffing gaps`}
                    style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }}
                  >
                    {period.staffingGaps.map(gap => (
                      <li key={`${gap.startHour}-${gap.endHour}-${gap.missingRoles.join('-')}`}>
                        {`${formatOperatingHour(gap.startHour)}–${formatOperatingHour(gap.endHour)}: No scheduled ${gap.missingRoles.join(' or ')}`}
                        <RushBreakSwap gap={gap} staff={Array.isArray(state.staff) ? state.staff : []} dispatch={dispatch} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span style={{ ...TYPOGRAPHY.secondary, display: 'block', color: '#ddd', marginTop: 4 }}>
                    No cook or waiter staffing gaps in open half-hour intervals.
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '10px 0 0' }}>
          These multipliers affect random walk-in arrival rates, not guaranteed guests or sales. Full-window peaks may fall outside your opening hours. Booked contract arrivals follow their own schedule.
        </p>
        <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '8px 0 0' }}>
          Scheduled Work counts use saved schedules only, not unsaved editor drafts, actual availability, capacity or staffing requirements.
        </p>
        {paused && (
          <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '8px 0 0' }}>
            Walk-ins are paused; this opening-hours preview does not resume them.
          </p>
        )}
      </section>
    </section>
  );
}
