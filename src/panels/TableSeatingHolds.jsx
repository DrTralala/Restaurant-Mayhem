import { useState } from 'react';
import { useDispatch, useGameState } from '../state/GameContext';
import { TYPOGRAPHY } from '../typography';
import { isCareerDecisionPending } from '../simulation/careerRun';
import { normaliseCustomerQueue } from '../simulation/customerQueue';
import { physicalTableCapacity } from '../simulation/tableFit';
import { getTableAdmissionMode, TABLE_ADMISSION_MODES } from '../simulation/tableLifecycle';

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

function isRestrictedTable(table) {
  const minPartySize = Number.isSafeInteger(table?.minPartySize)
    && table.minPartySize >= 2 ? table.minPartySize : 1;
  return getTableAdmissionMode(table) !== 'open'
    || (table?.highTopCounterId == null && minPartySize > 1);
}

export default function TableSeatingHolds() {
  const [showRestrictedOnly, setShowRestrictedOnly] = useState(false);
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
  const restrictedTables = actionTables.filter(isRestrictedTable);
  const visibleTables = showRestrictedOnly ? restrictedTables : actionTables;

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
      <div style={{ marginBottom: 12 }}>
        <label style={TYPOGRAPHY.secondary}>
          <input
            type="checkbox"
            checked={showRestrictedOnly}
            onChange={event => setShowRestrictedOnly(event.target.checked)}
            style={{ marginRight: 6 }}
          />
          Show restricted tables only ({restrictedTables.length})
        </label>
      </div>
      {actionTables.length === 0 ? (
        <p style={TYPOGRAPHY.secondary}>
          {tables.length === 0
            ? 'No tables available to control.'
            : 'No valid tables available to control.'}
        </p>
      ) : visibleTables.length === 0 ? (
        <p style={TYPOGRAPHY.secondary}>
          No restricted tables match this filter. Turn off “Show restricted tables only” to view all tables.
        </p>
      ) : (
        <ul
          aria-label="Tables and seating holds"
          style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}
        >
          {visibleTables.map(table => {
            const tableId = table.id;
            const admissionMode = getTableAdmissionMode(table);
            const admissionLabel = admissionMode === 'bookings-only' ? 'bookings only'
              : admissionMode === 'held' ? 'full hold' : 'open';
            const canReleaseStaleHold = admissionMode === 'held' && table.status !== 'empty';
            const admissionDisabled = pending || (table.status !== 'empty' && !canReleaseStaleHold);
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
            const minimumId = `table-minimum-${String(tableId)}`;
            const minimumWarningId = `${minimumId}-warning`;

            return (
              <li key={String(tableId)} style={holdRowStyle}>
                <div>Table {tableId}</div>
                <div>Status: {status}</div>
                <div>Seating admission: {admissionLabel}</div>
                {table.highTopCounterId == null && (
                  <div style={{ marginTop: 8 }}>
                    <label htmlFor={minimumId} style={TYPOGRAPHY.secondary}>
                      Minimum party size for table {tableId}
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
                          type: 'SET_TABLE_MIN_PARTY_SIZE', id: tableId,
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
                <div style={{ marginTop: 8 }}>
                  <label htmlFor={`table-admission-${String(tableId)}`} style={TYPOGRAPHY.secondary}>
                    Seating admission for table {tableId}
                  </label>
                  <select
                    id={`table-admission-${String(tableId)}`}
                    aria-label={`Seating admission for table ${tableId}`}
                    value={admissionMode}
                    disabled={admissionDisabled}
                    onChange={event => {
                      const mode = event.target.value;
                      if (pending || !TABLE_ADMISSION_MODES.includes(mode)
                        || (table.status !== 'empty'
                          && !(canReleaseStaleHold && mode === 'open'))) return;
                      dispatch({ type: 'SET_TABLE_ADMISSION_MODE', id: tableId, mode });
                    }}
                    style={{ ...TYPOGRAPHY.control, marginLeft: 8, padding: '4px 6px' }}
                  >
                    <option value="open">Open</option>
                    <option value="bookings-only" disabled={table.status !== 'empty'}>
                      Bookings only
                    </option>
                    <option value="held">Full hold</option>
                  </select>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p style={{ ...TYPOGRAPHY.secondary, color: '#888', marginTop: 8 }}>
        Open tables admit any compatible party. Bookings only admits booked contract guests and
        leaves walk-ins waiting; a full hold blocks all new parties. Existing reservations and
        parties already seated are unaffected.
      </p>
    </section>
  );
}
