import { useDispatch, useGameState } from '../state/GameContext';
import { TYPOGRAPHY } from '../typography';
import { isCareerDecisionPending } from '../simulation/careerRun';
import { normaliseCustomerQueue } from '../simulation/customerQueue';
import { physicalTableCapacity } from '../simulation/tableFit';

const holdRowStyle = {
  ...TYPOGRAPHY.secondary,
  background: '#1a1a2e',
  border: '1px solid #0f3460',
  borderRadius: 6,
  padding: 10,
};

function isValidTableId(id) {
  return (typeof id === 'string' && id.length > 0)
    || (Number.isSafeInteger(id) && id >= 0);
}

export default function TableSeatingHolds() {
  const state = useGameState();
  const dispatch = useDispatch();
  const pending = isCareerDecisionPending(state);
  const tables = Array.isArray(state?.tables) ? state.tables : [];
  const seatingPolicy = state?.restaurant?.seatingPolicy === 'best-fit' ? 'best-fit' : 'automatic';
  const chairs = Array.isArray(state?.chairs) ? state.chairs : [];
  const queuedParties = normaliseCustomerQueue(state?.queue);
  const tableIdCounts = new Map();
  for (const table of tables) {
    const id = table?.id;
    if (id == null) continue;
    const key = String(id);
    tableIdCounts.set(key, (tableIdCounts.get(key) ?? 0) + 1);
  }
  const actionTables = tables.filter(table => {
    const id = table?.id;
    return isValidTableId(id) && tableIdCounts.get(String(id)) === 1;
  });

  return (
    <section aria-label="Table seating holds" style={{ marginTop: 16 }}>
      <h4 style={{ ...TYPOGRAPHY.subheading, marginBottom: 8 }}>Table seating holds</h4>
      <div style={{ marginBottom: 12 }}>
        <label htmlFor="table-seating-policy" style={TYPOGRAPHY.secondary}>
          Seating policy
        </label>
        <select
          id="table-seating-policy"
          value={seatingPolicy}
          disabled={pending}
          onChange={event => {
            const policy = event.target.value;
            if (pending || !['automatic', 'best-fit'].includes(policy)) return;
            dispatch({ type: 'SET_SEATING_POLICY', policy });
          }}
          style={{ ...TYPOGRAPHY.control, marginLeft: 8, padding: '4px 6px' }}
        >
          <option value="automatic">Automatic</option>
          <option value="best-fit">Best fit</option>
        </select>
        <p style={{ ...TYPOGRAPHY.secondary, color: '#888', marginTop: 6 }}>
          Automatic uses the existing table order. Best fit uses the smallest available table that
          fits; solo guests still prefer high-top counters. Applies to walk-in and contract guests.
        </p>
      </div>
      {actionTables.length === 0 ? (
        <p style={TYPOGRAPHY.secondary}>No tables available to control.</p>
      ) : (
        <ul
          aria-label="Tables and seating holds"
          style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}
        >
          {actionTables.map(table => {
            const held = table.admissionHeld === true;
            const disabled = pending || (!held && table.status !== 'empty');
            const status = typeof table.status === 'string' && table.status.length > 0
              ? table.status : 'unavailable';
            const physicalCapacity = physicalTableCapacity(table, chairs);
            const minPartySize = Number.isSafeInteger(table.minPartySize)
              && table.minPartySize >= 2 ? table.minPartySize : 1;
            const excludedPartyCount = queuedParties.filter(party => {
              const size = party.members.length;
              return size > 0 && size <= physicalCapacity && size < minPartySize;
            }).length;
            const minimumExceedsCapacity = minPartySize > physicalCapacity;
            const minimumOptions = Array.from(
              { length: Math.max(0, physicalCapacity - 1) },
              (_value, index) => index + 2,
            );
            if (minimumExceedsCapacity) minimumOptions.push(minPartySize);
            const minimumId = `table-minimum-${String(table.id)}`;
            const minimumWarningId = `${minimumId}-warning`;

            return (
              <li key={String(table.id)} style={holdRowStyle}>
                <div>Table {table.id}</div>
                <div>Status: {status}</div>
                <div>Seating admission: {held ? 'held' : 'not held'}</div>
                {table.highTopCounterId == null && (
                  <div style={{ marginTop: 8 }}>
                    <label htmlFor={minimumId} style={TYPOGRAPHY.secondary}>
                      Minimum party size for table {table.id}
                    </label>
                    <select
                      id={minimumId}
                      value={String(minPartySize)}
                      disabled={pending}
                      aria-describedby={minimumExceedsCapacity ? minimumWarningId : undefined}
                      onChange={event => {
                        const nextMinimum = Number(event.target.value);
                        if (pending || !Number.isSafeInteger(nextMinimum)) return;
                        if (nextMinimum !== 1
                          && (nextMinimum < 2 || nextMinimum > physicalCapacity)) return;
                        dispatch({
                          type: 'SET_TABLE_MIN_PARTY_SIZE', id: table.id,
                          minPartySize: nextMinimum,
                        });
                      }}
                      style={{ ...TYPOGRAPHY.control, marginLeft: 8, padding: '4px 6px' }}
                    >
                      <option value="1">Any</option>
                      {minimumOptions.map(value => (
                        <option key={value} value={value}>
                          {value}+{value > physicalCapacity ? ' (current setting; exceeds capacity)' : ''}
                        </option>
                      ))}
                    </select>
                    {excludedPartyCount > 0 && (
                      <p
                        role="status"
                        style={{ ...TYPOGRAPHY.secondary, marginTop: 6 }}
                      >
                        {excludedPartyCount} queued {excludedPartyCount === 1 ? 'party fits' : 'parties fit'}
                        {' '}this table but {excludedPartyCount === 1 ? 'falls' : 'fall'} below its minimum.
                      </p>
                    )}
                    {minimumExceedsCapacity && (
                      <p
                        id={minimumWarningId}
                        role="status"
                        style={{ ...TYPOGRAPHY.secondary, color: '#f0a500', marginTop: 6 }}
                      >
                        Minimum party size {minPartySize}+ exceeds current physical capacity of {physicalCapacity} chairs. Reduce it or select Any.
                      </p>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    if (pending || (!held && table.status !== 'empty')) return;
                    dispatch({
                      type: 'SET_TABLE_ADMISSION_HOLD', id: table.id, held: !held,
                    });
                  }}
                  style={{
                    ...TYPOGRAPHY.control,
                    marginTop: 8,
                    padding: '6px 8px',
                    cursor: disabled ? 'not-allowed' : 'pointer',
                  }}
                >
                  {held ? `Release seating for table ${table.id}`
                    : `Hold seating for table ${table.id}`}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p style={{ ...TYPOGRAPHY.secondary, color: '#888', marginTop: 8 }}>
        A hold blocks new party seating at that table. Parties already seated, including contract
        guests, and existing reservations are unaffected.
      </p>
    </section>
  );
}
