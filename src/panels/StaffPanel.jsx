import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useGameState, useDispatch, useGameGeneration } from '../state/GameContext';
import StaffFireButton from '../components/StaffFireButton';
import { getNameGender } from '../canvas/characterAppearance';
import { getStaffBonusPreview, getStaffTrainingCost, STAFF_BONUS_COST, STAFF_SALARIES } from '../simulation/staffProgression';
import { humaniseIdentifier, TYPOGRAPHY } from '../typography';
import { isCareerDecisionPending } from '../simulation/careerRun';
import { prepareStaffHire } from '../simulation/staffHiring';
import StaffScheduleEditor, {
  formatDutyMode,
  formatGameTime,
  getStaffDutyPresentation,
  getStaffSchedule,
} from './StaffScheduleEditor';
import { getStaffHirePreview } from './staffHirePreview';
import { getStaffTaskLabel } from './staffTaskLabel';
import { getStaffTrainingPreview } from './staffTrainingPreview';
import { getNextScheduledDutyChange } from './staffSchedulePreview';
import CashierAssignments from './CashierAssignments';
import { STAFF_CLEANING_FOCUS_OPTIONS } from '../simulation/cleaningFocus';
import { COOKING_BATCH_WAIT_LIMIT_SECONDS, getCookingBatchCapacity } from '../simulation/cookingBatches';
import { STAFF_SCHEDULE_DAY_SECONDS } from '../simulation/staffSchedules';
import {
  getStaffAmenityDefinition,
  STAFF_REST_AMENITY_PREFERENCES,
  STAFF_REST_AMENITY_TYPES,
} from '../data/staffAmenities';

const ROLES = Object.keys(STAFF_SALARIES);
const NAMES = ['Marco', 'Anna', 'Luca', 'Sofia', 'Giovanni', 'Isabella', 'Mario', 'Elena'];
const HIRE_FAILURE_MESSAGES = {
  'invalid-candidate': 'This hire could not be prepared. Close and reopen the hire list, then try again.',
  'unavailable-funds': 'There are not enough available funds to hire this role.',
  'duplicate-identity': 'This hire could not be added because its identity is already in use. Try again.',
  'no-safe-space': 'No safe space is available to place this staff member. Move staff or obstacles to clear a floor tile, then try again.',
};
const ROLE_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'cook', label: 'Cooks' },
  { value: 'waiter', label: 'Waiters' },
  { value: 'janitor', label: 'Janitors' },
];

const smallBtn = {
  ...TYPOGRAPHY.control,
  background: '#333', color: '#ccc', border: '1px solid #555',
  padding: '4px 10px', borderRadius: 4, cursor: 'pointer',
};

const formatFunds = value => (Number.isFinite(value)
  ? `$${Number.isInteger(value) ? value : value.toFixed(2)}`
  : 'Unavailable');

export default function StaffPanel({ onLocateStaff, locateDisabled = false, locateMessage = '' }) {
  const state = useGameState();
  const dispatch = useDispatch();
  const generation = useGameGeneration();
  const decisionPending = isCareerDecisionPending(state);
  const locateHandler = typeof onLocateStaff === 'function' ? onLocateStaff : null;
  const bonusExplanationId = useId();
  const hireChooserId = useId();
  const hireButtonRef = useRef(null);
  const [showHire, setShowHire] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');
  const [editingIdentity, setEditingIdentity] = useState(null);
  const [roleFilter, setRoleFilter] = useState('all');
  const [scheduleDrafts, setScheduleDrafts] = useState({});
  const [editingScheduleId, setEditingScheduleId] = useState(null);
  const [hireError, setHireError] = useState(null);
  const rawFunds = state.restaurant?.funds;
  const staff = Array.isArray(state.staff) ? state.staff : [];
  const scheduleToggleRef = useRef(null);

  const sortedStaff = [...staff].sort((left, right) => {
    const leftSkill = Number.isFinite(Number(left.skill)) ? Number(left.skill) : Number.NEGATIVE_INFINITY;
    const rightSkill = Number.isFinite(Number(right.skill)) ? Number(right.skill) : Number.NEGATIVE_INFINITY;
    if (rightSkill !== leftSkill) return rightSkill - leftSkill;
    const leftId = String(left.id ?? '');
    const rightId = String(right.id ?? '');
    if (leftId < rightId) return -1;
    if (leftId > rightId) return 1;
    return 0;
  });
  const displayedStaff = roleFilter === 'all'
    ? sortedStaff
    : sortedStaff.filter(worker => worker.role === roleFilter);
  const gameTime = state.restaurant?.gameTime;
  const renameIdentityRef = useRef(null);
  const staffRef = useRef(staff);
  const roleFilterRef = useRef(roleFilter);
  const generationRef = useRef(generation);
  const decisionRef = useRef(decisionPending);

  // Latest committed values for the synchronous rename guard; layout effects
  // run before the browser processes the next interaction.
  useLayoutEffect(() => {
    staffRef.current = staff;
    roleFilterRef.current = roleFilter;
    generationRef.current = generation;
    decisionRef.current = decisionPending;
  });

  const clearRenameDraft = () => {
    renameIdentityRef.current = null;
    setEditingId(null);
    setEditingName('');
    setEditingIdentity(null);
  };

  useEffect(() => {
    if (!editingIdentity) return;
    const worker = staff.find(candidate => candidate.id === editingIdentity.id);
    if (!worker
      || worker.name !== editingIdentity.name
      || worker.role !== editingIdentity.role
      || generation !== editingIdentity.generation) {
      clearRenameDraft();
    }
  }, [editingIdentity, staff, generation]);

  useEffect(() => {
    if (decisionPending) setEditingScheduleId(null);
  }, [decisionPending]);

  useEffect(() => {
    setHireError(null);
  }, [generation]);

  const handleRoleFilter = (nextFilter) => {
    const identity = renameIdentityRef.current;
    if (identity) {
      const worker = staffRef.current.find(candidate => candidate.id === identity.id);
      const included = worker != null
        && (nextFilter === 'all' || worker.role === nextFilter);
      if (!included) clearRenameDraft();
    }
    setRoleFilter(nextFilter);
  };

  const handleHire = (role) => {
    if (decisionRef.current) return;
    const preview = getStaffHirePreview({ funds: rawFunds, staff }, role);
    if (!preview || !preview.canHire) return;
    const usedNames = new Set(staff
      .filter(worker => typeof worker?.name === 'string')
      .map(worker => worker.name.toLowerCase()));
    const availableNames = NAMES.filter(name => !usedNames.has(name.toLowerCase()));
    const namePool = availableNames.length > 0 ? availableNames : NAMES;
    const name = namePool[Math.floor(Math.random() * namePool.length)];
    const skill = 1 + Math.floor(Math.random() * 3);
    const salary = STAFF_SALARIES[role];
    const candidate = {
      id: `staff-${Date.now()}`,
      name,
      gender: getNameGender(name),
      role,
      skill,
      morale: 80,
      salary,
    };
    const result = prepareStaffHire(state, candidate);
    if (!result.ok) {
      setHireError(HIRE_FAILURE_MESSAGES[result.reason]
        || 'This hire could not be completed. Check the restaurant and try again.');
      return;
    }
    dispatch({ type: 'HIRE_STAFF', staff: candidate });
    setHireError(null);
    setShowHire(false);
    hireButtonRef.current?.focus();
  };

  const startRename = (worker) => {
    if (decisionRef.current) return;
    const identity = {
      id: worker.id,
      name: worker.name,
      role: worker.role,
      generation,
    };
    renameIdentityRef.current = identity;
    setEditingIdentity(identity);
    setEditingId(worker.id);
    setEditingName(typeof worker.name === 'string' ? worker.name : '');
  };

  const cancelRename = () => {
    clearRenameDraft();
  };

  const saveRename = (id) => {
    if (decisionRef.current) {
      cancelRename();
      return;
    }
    const identity = renameIdentityRef.current;
    const worker = staffRef.current.find(candidate => candidate.id === id);
    const displayed = roleFilterRef.current === 'all'
      ? worker != null
      : worker != null && worker.role === roleFilterRef.current;
    if (!identity
      || identity.id !== id
      || !worker
      || worker.name !== identity.name
      || worker.role !== identity.role
      || generationRef.current !== identity.generation
      || !displayed
      || decisionRef.current) {
      cancelRename();
      return;
    }
    const name = editingName.trim();
    if (!name) return;
    dispatch({ type: 'RENAME_STAFF', id, name });
    cancelRename();
  };

  const startScheduleEdit = (worker) => {
    if (decisionRef.current) return;
    setScheduleDrafts(current => Object.prototype.hasOwnProperty.call(current, worker.id)
      ? current
      : { ...current, [worker.id]: getStaffSchedule(worker) });
    cancelRename();
    setEditingScheduleId(worker.id);
  };

  const cancelSchedule = (id) => {
    const scheduleToggle = scheduleToggleRef.current;
    if (scheduleToggle?.isConnected && !scheduleToggle.disabled) scheduleToggle.focus();
    setScheduleDrafts(current => {
      if (!Object.prototype.hasOwnProperty.call(current, id)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setEditingScheduleId(current => current === id ? null : current);
  };

  const applySchedule = (id, schedule) => {
    if (decisionRef.current) return;
    const scheduleToggle = scheduleToggleRef.current;
    if (scheduleToggle?.isConnected && !scheduleToggle.disabled) scheduleToggle.focus();
    dispatch({ type: 'SET_STAFF_SCHEDULE', id, schedule });
    setScheduleDrafts(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setEditingScheduleId(current => current === id ? null : current);
  };

  const handleTrain = (id, cost) => {
    if (decisionRef.current) return;
    if (cost == null || !Number.isFinite(cost) || cost < 0) return;
    if (!Number.isFinite(rawFunds) || rawFunds < cost) return;
    dispatch({ type: 'TRAIN_STAFF', id, cost });
  };

  const handleBonus = (id) => {
    if (decisionRef.current) return;
    dispatch({ type: 'GIVE_BONUS', id });
  };

  return (
    <div style={{ ...TYPOGRAPHY.body, color: '#ccc' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 style={{ ...TYPOGRAPHY.heading, color: '#f0a500', margin: 0 }}>Staff ({staff.length})</h3>
        <button ref={hireButtonRef} type="button" disabled={decisionPending}
          aria-expanded={showHire}
          aria-controls={hireChooserId}
          onClick={() => {
            if (decisionRef.current) return;
            setHireError(null);
            setShowHire(current => !current);
          }} style={{
            ...TYPOGRAPHY.control,
            background: '#f0a500', color: '#111', border: 'none',
            padding: '6px 14px', borderRadius: 4,
            cursor: decisionPending ? 'not-allowed' : 'pointer',
            opacity: decisionPending ? 0.5 : 1,
          }}>
          + Hire
        </button>
      </div>

      {decisionPending && (
        <p style={{ ...TYPOGRAPHY.secondary, color: '#f2d08a', margin: '0 0 10px' }}>
          Resolve the career decision before changing staff.
        </p>
      )}

      {Array.isArray(state.cashierStations) && state.cashierStations.length > 0
        && <CashierAssignments />}

      <div role="group" aria-label="Filter staff by role" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {ROLE_FILTERS.map(filter => {
          const selected = roleFilter === filter.value;
          return (
            <button
              type="button"
              key={filter.value}
              aria-pressed={selected}
              onClick={() => handleRoleFilter(filter.value)}
              style={{
                ...TYPOGRAPHY.control,
                background: selected ? '#f0a500' : '#333', color: selected ? '#111' : '#ccc',
                border: `1px solid ${selected ? '#f0a500' : '#555'}`,
                borderRadius: 4, padding: '5px 10px', cursor: 'pointer',
              }}
            >
              {filter.label}
            </button>
          );
        })}
      </div>

      {locateMessage && (
        <p style={{ ...TYPOGRAPHY.secondary, color: '#f2d08a', margin: '0 0 10px' }}>{locateMessage}</p>
      )}

      {showHire && (
        <div id={hireChooserId} role="region" aria-label="Hire staff"
          style={{ background: '#1a1a2e', borderRadius: 8, padding: 12, marginBottom: 12 }}>
          <h4 style={{ ...TYPOGRAPHY.subheading, marginBottom: 8 }}>Hire staff</h4>
          <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '0 0 8px' }}>
            Hiring is charged immediately. Daily salaries are paid at midnight.
          </p>
          <p style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '0 0 8px' }}>
            Assumes unchanged staff and salaries. Full payroll is charged at the next midnight without proration. Excludes all other receipts and spending.
          </p>
          {hireError && (
            <p role="alert" style={{ ...TYPOGRAPHY.secondary, color: '#f2d08a', margin: '0 0 8px' }}>
              {hireError}
            </p>
          )}
          <div data-testid="hire-role-list" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {ROLES.map(role => {
              const salary = STAFF_SALARIES[role];
              const preview = getStaffHirePreview({ funds: rawFunds, staff }, role);
              const projectionDescriptionId = `${bonusExplanationId}-hire-${role}`;
              const negativeAfterPayroll = Number.isFinite(preview?.fundsAfterPayroll)
                && preview.fundsAfterPayroll < 0;
              return (
                <div key={role} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', flex: '1 1 180px', minWidth: 0 }}>
                  <button type="button" onClick={() => handleHire(role)}
                    disabled={decisionPending || !preview?.canHire}
                    aria-describedby={`hire-cost-${role} ${projectionDescriptionId}`} style={{
                    ...TYPOGRAPHY.control,
                    background: '#333', color: '#ccc', border: '1px solid #555',
                    padding: '8px 14px', borderRadius: 4,
                    cursor: decisionPending || !preview?.canHire ? 'not-allowed' : 'pointer',
                    opacity: decisionPending ? 0.5 : 1,
                  }}>
                    {humaniseIdentifier(role)}
                  </button>
                  <p id={`hire-cost-${role}`} style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '4px 0 0' }}>
                    {`$${salary} to hire · $${salary}/day`}
                  </p>
                  <div id={projectionDescriptionId} style={{ ...TYPOGRAPHY.secondary, color: '#888', margin: '4px 0 0' }}>
                    <div>{`Funds after hiring: ${formatFunds(preview?.fundsAfterHire)}`}</div>
                    <div>{`Daily payroll after hiring: ${formatFunds(preview?.dailyPayrollAfterHire)}`}</div>
                    <div>{`Balance after that payroll only: ${formatFunds(preview?.fundsAfterPayroll)}`}</div>
                    {negativeAfterPayroll && (
                      <div style={{ color: '#f2d08a' }}>This hire would leave current funds short of the next payroll.</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {displayedStaff.map((s, index) => {
        const trainingCost = getStaffTrainingCost(s);
        const trainingReason = decisionPending
          ? 'Resolve the career decision before training.'
          : Number.isFinite(s.skill) && s.skill >= 10
            ? 'Maximum skill reached.'
            : trainingCost == null || !Number.isFinite(trainingCost) || trainingCost < 0
              ? 'Training unavailable.'
              : !Number.isFinite(rawFunds)
                ? 'Funds unavailable.'
                : rawFunds < trainingCost
                  ? `Needs $${trainingCost} in available funds.`
                  : null;
        const trainingDisabled = Boolean(trainingReason);
        const trainingPreview = getStaffTrainingPreview(s);
        const duty = getStaffDutyPresentation(s, gameTime);
        const nextDutyChange = getNextScheduledDutyChange(s, gameTime);
        const nextDutyChangeDay = nextDutyChange
          ? Math.floor(nextDutyChange.startsAt / STAFF_SCHEDULE_DAY_SECONDS)
            - Math.floor(gameTime / STAFF_SCHEDULE_DAY_SECONDS)
          : null;
        const nextDutyChangeText = nextDutyChange
          ? `Next scheduled change: ${formatDutyMode(nextDutyChange.nextMode)} at ${formatGameTime(
            nextDutyChange.startsAt,
          )} (${nextDutyChangeDay > 0 ? 'next day' : 'today'}).`
          : Number.isFinite(gameTime)
            ? 'No scheduled duty change in the repeating day.'
            : 'Scheduled duty change unavailable.';
        const skill = Number.isFinite(Number(s.skill)) ? Number(s.skill) : 0;
        const scheduleDraft = scheduleDrafts[s.id];
        const bonus = getStaffBonusPreview(s);
        const bonusReason = !Number.isFinite(s.morale) ? 'Morale unavailable.'
          : s.morale >= 100 ? 'Morale is already full.'
            : !Number.isFinite(rawFunds) ? 'Funds unavailable.'
              : rawFunds < STAFF_BONUS_COST ? `Needs $${STAFF_BONUS_COST} in available funds.` : null;
        const bonusDisabled = decisionPending || !bonus || !Number.isFinite(rawFunds) || rawFunds < STAFF_BONUS_COST;
        const bonusDescriptionId = `${bonusExplanationId}-bonus-${index}`;
        const trainingDescriptionId = `${bonusExplanationId}-training-${index}`;
        const restPreferenceId = `${bonusExplanationId}-rest-amenity-${index}`;
        const restPreferenceDescriptionId = `${restPreferenceId}-description`;
        const cleaningFocusId = `${bonusExplanationId}-cleaning-focus-${index}`;
        const cleaningFocusDescriptionId = `${cleaningFocusId}-description`;
        const preferredStationId = s.preferredStationId == null
          ? '' : String(s.preferredStationId);
        const kitchenStations = Array.isArray(state.kitchenStations) ? state.kitchenStations : [];
        const hasPreferredStation = preferredStationId !== '' && kitchenStations.some(station =>
          station?.id != null && String(station.id) === preferredStationId);
        const unavailablePreferredStation = preferredStationId !== '' && !hasPreferredStation;
        const preferredStationIdControl = `${bonusExplanationId}-preferred-station-${index}`;
        const preferredStationDescriptionId = `${preferredStationIdControl}-description`;
        const dishBatchModeControl = `${bonusExplanationId}-dish-batch-${index}`;
        const dishBatchModeDescriptionId = `${dishBatchModeControl}-description`;
        const dishBatchMode = s.dishBatchMode === 'wait-for-pair' ? 'wait-for-pair' : 'immediate';
        const canWaitForPair = getCookingBatchCapacity(s) >= 2;
        const restPreference = STAFF_REST_AMENITY_PREFERENCES.includes(s.restAmenityPreference)
          ? s.restAmenityPreference : 'automatic';
        const cleaningFocus = STAFF_CLEANING_FOCUS_OPTIONS.some(option => option.value === s.cleaningFocus)
          ? s.cleaningFocus : 'balanced';
        const locateUnavailable = !locateHandler || locateDisabled || decisionPending
          || !Number.isFinite(s.x) || !Number.isFinite(s.y);
        const scheduleEditorOpen = editingScheduleId === s.id && !decisionPending;
        return (
        <div key={s.id} data-testid="staff-card" data-staff-id={s.id} style={{ background: '#1a1a2e', borderRadius: 8, padding: 12, marginBottom: 8, border: '1px solid #0f3460' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            {editingId === s.id ? (
              <input
                aria-label={`Rename ${s.name}`}
                value={editingName}
                disabled={decisionPending}
                onChange={event => setEditingName(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') saveRename(s.id);
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelRename();
                  }
                }}
                autoFocus
                style={{ ...TYPOGRAPHY.body, background: '#111', color: '#ccc', border: '1px solid #555', borderRadius: 4, padding: '3px 6px' }}
              />
            ) : (
              <strong>{s.name}</strong>
            )}
              <span style={{ ...TYPOGRAPHY.secondary, color: '#888' }}>{humaniseIdentifier(s.role)} · ${s.salary}/day</span>
            </div>
          <div style={{ ...TYPOGRAPHY.secondary, margin: '4px 0' }}>
            Skill: {skill}/10
            <span style={{ marginLeft: 16 }}>Morale: {Number.isFinite(s.morale) ? `${Math.round(s.morale)}%` : 'Unavailable'}</span>
          </div>
          <div style={{ ...TYPOGRAPHY.secondary, margin: '4px 0', overflowWrap: 'anywhere' }}>
            Current task: {getStaffTaskLabel(s, state.cashierStations)}
          </div>
          <div style={{ margin: '6px 0' }}>
            <label htmlFor={restPreferenceId} style={{ ...TYPOGRAPHY.secondary, display: 'block', marginBottom: 4 }}>
              Rest amenity preference
            </label>
            <select
              id={restPreferenceId}
              value={restPreference}
              disabled={decisionPending}
              aria-label={`Rest amenity preference for ${s.name}`}
              aria-describedby={restPreferenceDescriptionId}
              onChange={event => dispatch({
                type: 'SET_STAFF_REST_AMENITY_PREFERENCE',
                id: s.id,
                preference: event.target.value,
              })}
              style={{ ...TYPOGRAPHY.control, background: '#111', color: '#ccc', border: '1px solid #555', borderRadius: 4, padding: '4px 6px' }}
            >
              <option value="automatic">Automatic</option>
              {STAFF_REST_AMENITY_TYPES.map(type => (
                <option key={type} value={type}>{getStaffAmenityDefinition(type).label}</option>
              ))}
            </select>
            <p id={restPreferenceDescriptionId} style={{ ...TYPOGRAPHY.secondary, color: '#8fa4c8', margin: '4px 0 0' }}>
              Applies to the next rest-amenity selection only. The selector falls back if the preferred type is unavailable or unreachable. It is not a reservation and does not change an active reservation.
            </p>
          </div>
          {s.role === 'janitor' && (
            <div style={{ margin: '6px 0' }}>
              <label htmlFor={cleaningFocusId} style={{ ...TYPOGRAPHY.secondary, display: 'block', marginBottom: 4 }}>
                Cleaning focus
              </label>
              <select
                id={cleaningFocusId}
                value={cleaningFocus}
                disabled={decisionPending}
                aria-label={`Cleaning focus for ${s.name}`}
                aria-describedby={cleaningFocusDescriptionId}
                onChange={event => {
                  if (decisionRef.current) return;
                  dispatch({
                    type: 'SET_STAFF_CLEANING_FOCUS', id: s.id, focus: event.target.value,
                  });
                }}
                style={{ ...TYPOGRAPHY.control, background: '#111', color: '#ccc', border: '1px solid #555', borderRadius: 4, padding: '4px 6px' }}
              >
                {STAFF_CLEANING_FOCUS_OPTIONS.map(option => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              <p id={cleaningFocusDescriptionId} style={{ ...TYPOGRAPHY.secondary, color: '#8fa4c8', margin: '4px 0 0' }}>
                A modest preference that affects new tasks only. Other cleaning work remains eligible if the focused work is absent, claimed or unreachable; a current task is not interrupted.
              </p>
            </div>
          )}
          {s.role === 'cook' && (
            <>
            <div style={{ margin: '6px 0' }}>
              <label htmlFor={preferredStationIdControl} style={{ ...TYPOGRAPHY.secondary, display: 'block', marginBottom: 4 }}>
                Preferred food station
              </label>
              <select
                id={preferredStationIdControl}
                value={preferredStationId}
                disabled={decisionPending}
                aria-label={`Preferred food station for ${s.name}`}
                aria-describedby={preferredStationDescriptionId}
                onChange={event => {
                  if (decisionRef.current) return;
                  const stationId = event.target.value === '' ? null : event.target.value;
                  if (stationId !== null && !kitchenStations.some(station =>
                    station?.id != null && String(station.id) === stationId)) return;
                  dispatch({ type: 'SET_STAFF_PREFERRED_STATION', id: s.id, stationId });
                }}
                style={{ ...TYPOGRAPHY.control, background: '#111', color: '#ccc', border: '1px solid #555', borderRadius: 4, padding: '4px 6px' }}
              >
                <option value="">Automatic</option>
                {kitchenStations.map((station, stationIndex) => {
                  const equipment = (state.equipment || []).find(candidate =>
                    station.equipmentId != null && String(candidate.id) === String(station.equipmentId));
                  const equipmentName = station.equipmentId == null
                    ? 'Open station'
                    : equipment?.name || humaniseIdentifier(station.equipmentId);
                  return (
                    <option key={`${String(station.id)}-${stationIndex}`} value={String(station.id)}>
                      {`${equipmentName} · station ${String(station.id)}`}
                    </option>
                  );
                })}
                {unavailablePreferredStation && (
                  <option value={preferredStationId} disabled>
                    {`Unavailable station · ${preferredStationId}`}
                  </option>
                )}
              </select>
              <p id={preferredStationDescriptionId} style={{ ...TYPOGRAPHY.secondary, color: '#8fa4c8', margin: '4px 0 0' }}>
                Applies to new food batches only, not drinks or active work. If this station is busy, incompatible or its route is blocked, another compatible station remains eligible; this is not a reservation.
              </p>
            </div>
            <div style={{ margin: '6px 0' }}>
              <label htmlFor={dishBatchModeControl} style={{ ...TYPOGRAPHY.secondary, display: 'block', marginBottom: 4 }}>
                Dish batching preference
              </label>
              <select
                id={dishBatchModeControl}
                value={dishBatchMode}
                disabled={decisionPending}
                aria-label={`Dish batching preference for ${s.name}`}
                aria-describedby={dishBatchModeDescriptionId}
                onChange={event => {
                  if (decisionRef.current) return;
                  dispatch({
                    type: 'SET_STAFF_DISH_BATCH_MODE', id: s.id, mode: event.target.value,
                  });
                }}
                style={{ ...TYPOGRAPHY.control, background: '#111', color: '#ccc', border: '1px solid #555', borderRadius: 4, padding: '4px 6px' }}
              >
                <option value="immediate">Start immediately</option>
                <option value="wait-for-pair">Wait briefly for a compatible pair</option>
              </select>
              <p id={dishBatchModeDescriptionId} style={{ ...TYPOGRAPHY.secondary, color: '#8fa4c8', margin: '4px 0 0' }}>
                {canWaitForPair
                  ? `Waits up to ${COOKING_BATCH_WAIT_LIMIT_SECONDS} in-game seconds for a compatible second dish. `
                  : 'Waiting takes effect once this cook can carry two dishes (skill 5); until then, dishes start immediately. '}
                Does not reserve a ticket or station; a player rush starts immediately, and food deadlines and cancellations still apply.
              </p>
            </div>
            </>
          )}
          {trainingPreview && (
            <div style={{ ...TYPOGRAPHY.secondary, margin: '4px 0' }}>
              <div>{`After training: Skill ${trainingPreview.skill}/10 · Morale ${Math.round(trainingPreview.morale)}%`}</div>
              <div>{`Carry capacity: ${trainingPreview.carryBefore} → ${trainingPreview.carryAfter} items`}</div>
              {trainingPreview.batchBefore != null && (
                <>
                  <div>{`Cooking batch capacity: ${trainingPreview.batchBefore} → ${trainingPreview.batchAfter} orders`}</div>
                  <div>Maximum orders cooked per batch depend on eligible orders, compatible stations and service capacity; this is not guaranteed throughput.</div>
                </>
              )}
              <div>{`${trainingPreview.rateLabel}: ${trainingPreview.rateBefore.toFixed(2)}× → ${trainingPreview.rateAfter.toFixed(2)}×`}</div>
              {trainingPreview.unlocks.length > 0 && (
                <ul aria-label="Skill unlocks" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {trainingPreview.unlocks.map(unlock => <li key={unlock}>{unlock}</li>)}
                </ul>
              )}
              {trainingPreview.capacityMilestone && (
                <div role="group" aria-label="Next capacity milestone" style={{ marginTop: 6 }}>
                  <strong>Next capacity milestone</strong>
                  <div>{`Skill ${trainingPreview.capacityMilestone.threshold} threshold · ${trainingPreview.capacityMilestone.purchases} training purchase${trainingPreview.capacityMilestone.purchases === 1 ? '' : 's'} · $${trainingPreview.capacityMilestone.totalCost.toLocaleString('en-US')} total at current prices`}</div>
                  <div>{`Milestone carry capacity: ${trainingPreview.capacityMilestone.carryBefore} → ${trainingPreview.capacityMilestone.carryAfter} items`}</div>
                  {trainingPreview.capacityMilestone.batchBefore != null && (
                    <div>{`Milestone cooking batch capacity: ${trainingPreview.capacityMilestone.batchBefore} → ${trainingPreview.capacityMilestone.batchAfter} orders`}</div>
                  )}
                  <div>Train buys one level at a time.</div>
                </div>
              )}
            </div>
          )}
          <div
            data-testid={`staff-status-${s.id}`}
            style={{ ...TYPOGRAPHY.secondary, color: '#aab8cf', background: '#121c35', borderRadius: 4, padding: '6px 8px', marginTop: 7 }}
          >
            <div>Effective duty: <strong style={{ color: '#e8eef8' }}>{formatDutyMode(duty.effectiveDuty)}</strong></div>
            <div>Duty phase: <strong style={{ color: '#e8eef8' }}>{humaniseIdentifier(duty.dutyPhase)}</strong></div>
            <div>
              Requested duty: <strong style={{ color: '#e8eef8' }}>{formatDutyMode(duty.requestedDuty)}</strong>
              {duty.requestedDuty !== duty.effectiveDuty && ` (currently ${formatDutyMode(duty.effectiveDuty)})`}
            </div>
            <div>{nextDutyChangeText}</div>
            <div>Task completion, handoffs and PTO minimums may delay effective changes.</div>
            {duty.reason && <div>Status: <strong style={{ color: '#f2d08a' }}>{duty.reason}</strong></div>}
            {Number.isFinite(Number(duty.minimumEndAt)) && (
              <div>PTO minimum ends at {formatGameTime(duty.minimumEndAt)} ({duty.minimumEndAt}s)</div>
            )}
            {Number.isFinite(Number(duty.activityEndsAt)) && (
              <div>Activity ends at {formatGameTime(duty.activityEndsAt)} ({duty.activityEndsAt}s)</div>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            {editingId === s.id ? (
              <>
                <button type="button" onClick={() => saveRename(s.id)} disabled={decisionPending || !editingName.trim()}
                  style={{ ...smallBtn, opacity: decisionPending || !editingName.trim() ? 0.5 : 1 }}>
                  Save
                </button>
                <button type="button" onClick={cancelRename} style={smallBtn}>Cancel</button>
              </>
            ) : (
              <button type="button" onClick={() => startRename(s)} disabled={decisionPending}
                style={{ ...smallBtn, opacity: decisionPending ? 0.5 : 1 }}>Rename</button>
            )}
            <button type="button" onClick={() => handleTrain(s.id, trainingCost)} disabled={trainingDisabled}
              aria-describedby={trainingReason ? trainingDescriptionId : undefined}
              style={{ ...smallBtn, opacity: trainingDisabled ? 0.5 : 1 }}>
              Train ({trainingCost == null ? 'Unavailable' : `$${trainingCost}`})
            </button>
            <button type="button" onClick={() => handleBonus(s.id)} disabled={bonusDisabled}
              aria-describedby={bonusDescriptionId}
              style={{ ...smallBtn, opacity: bonusDisabled ? 0.5 : 1 }}>
              {`Bonus ($${STAFF_BONUS_COST})`}
            </button>
            <StaffFireButton worker={s} onConfirm={id => {
              dispatch({ type: 'FIRE_STAFF', id });
              // The fired row unmounts; keep focus on the stable Hire control.
              hireButtonRef.current?.focus();
            }}
              style={{ ...smallBtn, background: '#633', borderColor: '#844', color: '#d44' }}>
              Fire
            </StaffFireButton>
            <button
              type="button"
              onClick={() => locateHandler?.(s.id)}
              disabled={locateUnavailable}
              aria-label={`Locate ${s.name}`}
              style={{ ...smallBtn, opacity: locateUnavailable ? 0.5 : 1 }}
            >
              Locate
            </button>
          </div>
          {trainingReason && (
            <p id={trainingDescriptionId} style={{ ...TYPOGRAPHY.secondary, color: '#f2d08a', margin: '4px 0 0', overflowWrap: 'anywhere' }}>
              {trainingReason}
            </p>
          )}
          <div id={bonusDescriptionId} style={{ ...TYPOGRAPHY.secondary, color: '#8fa4c8', marginTop: 4 }}>
            {bonus && <div>{`After bonus: morale ${Math.round(bonus.morale)}%.`}</div>}
            <div>One-time payment. Daily salary stays unchanged.</div>
            {bonusReason && <div style={{ color: '#f2d08a' }}>{bonusReason}</div>}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              ref={scheduleEditorOpen ? scheduleToggleRef : null}
              type="button"
              aria-label={`${scheduleEditorOpen ? 'Hide' : 'Edit'} schedule for ${s.name}`}
              aria-expanded={scheduleEditorOpen}
              disabled={decisionPending}
              onClick={() => {
                if (decisionRef.current) return;
                if (scheduleEditorOpen) cancelSchedule(s.id);
                else startScheduleEdit(s);
              }}
              style={{
                ...smallBtn, background: '#253b59', color: '#dbe9ff',
                cursor: decisionPending ? 'not-allowed' : 'pointer',
                opacity: decisionPending ? 0.5 : 1,
              }}
            >
              {scheduleEditorOpen ? 'Hide schedule' : 'Edit schedule'}
            </button>
          </div>
          {scheduleEditorOpen && (
            <StaffScheduleEditor
              staff={s}
              staffList={staff}
              staffAmenities={state.staffAmenities}
              schedule={scheduleDraft || getStaffSchedule(s)}
              openHour={state.restaurant?.openHour}
              closeHour={state.restaurant?.closeHour}
              onChange={nextSchedule => setScheduleDrafts(current => ({ ...current, [s.id]: nextSchedule }))}
              onApply={nextSchedule => applySchedule(s.id, nextSchedule)}
              onCancel={() => cancelSchedule(s.id)}
            />
          )}
        </div>
        );
      })}

      {staff.length === 0 && (
        <p style={{ ...TYPOGRAPHY.secondary, color: '#666' }}>No staff yet. Hire your first employee!</p>
      )}
      {staff.length > 0 && displayedStaff.length === 0 && (
        <p style={{ ...TYPOGRAPHY.secondary, color: '#888' }}>No staff match this role.</p>
      )}
    </div>
  );
}
