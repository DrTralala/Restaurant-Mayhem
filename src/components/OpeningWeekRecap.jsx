import { memo } from 'react';
import { TYPOGRAPHY } from '../typography';
import { hasDailyPartyCounts } from '../simulation/dailyPartyCounts';

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const rows = [
  ['Parties arrived', 'arrivals'], ['Left before seating', 'walkAways'],
  ['Gave up waiting', 'abandoned'], ['Still waiting at closing', 'closed'],
  ['Profit after payroll', 'profit'],
];

function figure(day, field) {
  if (field === 'profit') return Number.isFinite(day.profit) ? currency.format(day.profit) : 'Unavailable';
  if (!hasDailyPartyCounts(day)) return 'Unavailable';
  return field === 'walkAways' ? day.abandoned + day.closed : day[field];
}

export default memo(function OpeningWeekRecap({ careerRun, dailyHistory }) {
  if (careerRun?.scenarioId !== 'opening-week' || careerRun.status !== 'active' || !Array.isArray(dailyHistory)) return null;
  const latest = dailyHistory.at(-1);
  if (!Number.isSafeInteger(latest?.day)) return null;
  const previous = dailyHistory.at(-2);
  const days = previous?.day === latest.day - 1 ? [previous, latest] : [latest];

  return <details open key={latest.day} style={{ ...TYPOGRAPHY.secondary, background: '#16213e',
    padding: '4px 12px', borderBottom: '1px solid #0f3460' }}>
    <summary style={{ cursor: 'pointer' }}>Day {latest.day} service recap</summary>
    <table aria-label="Service comparison" style={{ borderSpacing: '0 2px', fontVariantNumeric: 'tabular-nums' }}>
      <thead><tr><th scope="col" style={{ textAlign: 'left' }}>Service</th>
        {days.map(day => <th key={day.day} scope="col" style={{ textAlign: 'right' }}>Day {day.day}</th>)}
      </tr></thead>
      <tbody>{rows.map(([label, field]) => <tr key={field}>
        <th scope="row" style={{ textAlign: 'left', fontWeight: 'normal',
          paddingLeft: field === 'abandoned' || field === 'closed' ? '1em' : undefined }}>{label}</th>
        {days.map(day => <td key={day.day} style={{ textAlign: 'right', paddingLeft: '1em' }}>{figure(day, field)}</td>)}
      </tr>)}</tbody>
    </table>
    <p style={{ margin: '4px 0' }}>What would you change for the next service?</p>
  </details>;
});
