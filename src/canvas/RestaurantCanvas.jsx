import { useRef, useEffect, useLayoutEffect, useCallback, useState } from 'react';
import { useGameState, useDispatch, useGameGeneration } from '../state/GameContext';
import { useRenderState, useRuntimeFault } from '../state/SimulationRuntime';
import { isCareerDecisionPending } from '../simulation/careerRun';
import { getTableAdmissionMode, TABLE_ADMISSION_MODES } from '../simulation/tableLifecycle';
import { calculateFitCamera, createCamera, screenToWorld, adjustCameraZoom } from './camera';
import { getTableLocatePoint } from './tableLocatePoint';
import { loadSprites } from './sprites';
import { drawFloorLayer, drawFurnitureLayer, drawObjectLabel, drawPlacementPreview, drawStaffLayer, drawCustomerLayer, drawQueueLayer, drawSelectionLayer } from './layers';
import { findClickedEntity } from './interaction';
import {
  GRID_SIZE,
  getDefaultStaffPosition,
  getMissingDoorWarnings,
  getRestaurantWorld,
} from '../simulation/world';
import StaffDetailsPanel from '../components/StaffDetailsPanel';
import { normaliseSelectionRect, selectFurnitureInRect } from './selection';
import { getFixture, getFixtureDescriptor, getFixtureLabel } from '../data/fixtures';
import { getPlaceable } from '../data/placeables';
import { repositionHighTopCounterRecords } from '../data/highTopCounters';
import { ITEM_PRICES } from '../data/items';
import { snapPlacement, validateFixtureCopies, validateFixtureMoves } from '../simulation/placement';
import { getServiceSlotPosition } from '../simulation/serviceItems';
import { getDishwasherStats } from '../simulation/dishwasherProgression';
import { getWashStationUsage } from '../simulation/dishwashing';
import { validateStaffMove } from '../state/staffMoves';
import { projectFixtureActors } from '../simulation/navigation/occupancy';
import { useAnimationFrameLoop } from '../hooks/useAnimationFrameLoop';
import {
  getFixtureCopyEligibility,
  getFixtureCopyReasonMessage,
} from '../state/fixtureCopies';
import { getFixtureSaleEligibility, getFixtureSaleExpectation, getSaleSelection } from '../state/fixtureSales';
import { humaniseIdentifier, TYPOGRAPHY } from '../typography';
import { createRenderIndexes } from './renderIndexes';
import FixtureSaleReview from './FixtureSaleReview';
import {
  createCharacterAnimationClock,
  createCharacterTransitionHistory,
} from './characterAnimation';

import {
  buildPlacement,
  getPlacementLabel,
  samePlacement,
} from './placementInteraction';
import { getContextMenuPosition } from './contextMenuPosition';
import {
  buildCopyItems,
  buildMoveItems,
  expandSelectedFixtures,
  getFixturePlacementType,
  getMoveItem,
  isRotatableMoveItem,
} from './fixtureTransforms';

function copyValidation(state, items) {
  const eligibility = getFixtureCopyEligibility(state, items);
  if (!eligibility.valid) return eligibility;
  if (!Number.isFinite(state?.restaurant?.funds)
    || state.restaurant.funds < eligibility.price) {
    return {
      valid: false,
      reason: 'insufficient-funds',
      message: getFixtureCopyReasonMessage('insufficient-funds'),
      price: eligibility.price,
      totalPrice: eligibility.totalPrice,
      items: eligibility.items,
    };
  }
  const validation = validateFixtureCopies(state, items);
  return {
    ...validation,
    message: validation.valid ? null : getFixtureCopyReasonMessage(validation.reason),
    price: eligibility.price,
    totalPrice: eligibility.totalPrice,
    items: eligibility.items,
  };
}

export function drawCustomCashierPreview(ctx, camera, item, valid, width, height) {
  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.fillStyle = valid ? 'rgba(70,200,110,0.45)' : 'rgba(220,70,70,0.45)';
  ctx.strokeStyle = valid ? 'rgba(70,200,110,0.9)' : 'rgba(220,70,70,0.9)';
  ctx.lineWidth = 2 / camera.zoom;
  ctx.fillRect(item.x, item.y, width, height);
  ctx.strokeRect(item.x, item.y, width, height);
  drawObjectLabel(ctx, 'Cashier', { x: item.x, y: item.y, w: width, h: height });
  ctx.restore();
}

export function drawCopyPreview(ctx, state, camera, copy) {
  const valid = copy.validation?.valid === true;
  for (const item of copy.items || []) {
    const fixture = getFixture(state, item.type, item.id);
    const itemType = fixture && getFixturePlacementType(fixture);
    if (!itemType) continue;
    if (itemType === 'cashierTable') {
      const placeable = getPlaceable(itemType);
      drawCustomCashierPreview(ctx, camera, item, valid, placeable.width, placeable.height);
      continue;
    }
    drawPlacementPreview(ctx, state, camera, {
      itemType,
      x: item.x,
      y: item.y,
      rotation: item.rotation ?? 0,
      valid,
    });
  }
}

function applyMovePreview(renderState, state, move) {
  if (!move) return renderState;
  let preview = { ...renderState };
  const movesByCollection = new Map();

  for (const item of move.items || []) {
    const descriptor = getFixtureDescriptor(item.type);
    if (!descriptor) continue;
    const collectionMoves = movesByCollection.get(descriptor.collection) || [];
    collectionMoves.push(item);
    movesByCollection.set(descriptor.collection, collectionMoves);
  }

  for (const [collection, collectionMoves] of movesByCollection) {
    if (!Array.isArray(renderState?.[collection])) continue;
    const byId = new Map(collectionMoves.map(item => [item.id, item]));
    preview[collection] = renderState[collection].map(record => {
      const item = byId.get(record.id);
      if (!item) return record;
      return {
        ...record,
        ...(item.type === 'door' ? {} : { x: item.x }),
        y: item.y,
        ...(item.type === 'chair' && item.tableId != null ? { tableId: item.tableId } : {}),
        ...(Object.prototype.hasOwnProperty.call(item, 'rotation')
          ? { rotation: item.rotation }
          : {}),
      };
    });
  }

  if (movesByCollection.has('highTopCounters')) preview = repositionHighTopCounterRecords(preview);
  const projected = projectFixtureActors(state, preview, move.items || []);
  preview.customers = projected.customers;

  const movedServiceTableIds = new Set((move.items || [])
    .filter(item => item.type === 'serviceTable')
    .map(item => item.id));
  const movedServiceTables = new Map((Array.isArray(preview.serviceTables) ? preview.serviceTables : [])
    .filter(serviceTable => movedServiceTableIds.has(serviceTable.id))
    .map(serviceTable => [serviceTable.id, serviceTable]));
  if (Array.isArray(renderState?.serviceItems) && movedServiceTables.size > 0) {
    preview.serviceItems = renderState.serviceItems.map(serviceItem => {
      if (serviceItem.state !== 'on_service') return serviceItem;
      const serviceTable = movedServiceTables.get(serviceItem.serviceTableId);
      if (!serviceTable || !Number.isInteger(serviceItem.serviceSlotIndex)) {
        return serviceItem;
      }
      return { ...serviceItem, ...getServiceSlotPosition(serviceTable, serviceItem.serviceSlotIndex) };
    });
  }

  return preview;
}

function applyStaffMovePreview(renderState, move) {
  if (!move || !Array.isArray(renderState?.staff)) return renderState;
  return {
    ...renderState,
    staff: renderState.staff.map(worker => worker.id === move.id
      ? { ...worker, x: move.point.x, y: move.point.y }
      : worker),
  };
}

function sameStaffMove(first, second) {
  return first?.id === second?.id
    && first?.point?.x === second?.point?.x
    && first?.point?.y === second?.point?.y
    && first?.validation?.valid === second?.validation?.valid
    && first?.validation?.reason === second?.validation?.reason;
}

const CANVAS_SELL_TYPES = new Set([
  'table',
  'highTopCounter',
  'chair',
  'door',
  'washStation',
  'staffAmenity',
]);

function canOfferFixtureSale(state, item) {
  return CANVAS_SELL_TYPES.has(item?.type)
    && getFixtureSaleEligibility(state, item).valid;
}

function getNewlyMissingDoorWarnings(state, eligibleItems) {
  const soldDoorIds = new Set((eligibleItems || [])
    .filter(item => item.type === 'door')
    .map(item => String(item.id)));
  if (soldDoorIds.size === 0) return [];

  const currentWarnings = new Set(getMissingDoorWarnings(state));
  const doorsAfterSale = (Array.isArray(state?.doors) ? state.doors : [])
    .filter(door => !soldDoorIds.has(String(door?.id)));
  return getMissingDoorWarnings({ ...state, doors: doorsAfterSale })
    .filter(warning => !currentWarnings.has(warning));
}

function buildSaleReview(state, requestedItems) {
  const entries = [];
  const seen = new Set();

  for (const item of requestedItems || []) {
    if (!item || item.type == null || item.id == null) continue;
    const key = `${item.type}:${String(item.id)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const eligibility = getFixtureSaleEligibility(state, item);
    entries.push({
      type: item.type,
      id: item.id,
      eligible: eligibility.valid === true,
      reason: eligibility.reason ?? null,
    });
  }

  const eligibleItems = entries
    .filter(entry => entry.eligible)
    .map(entry => ({ type: entry.type, id: entry.id }));
  const selection = eligibleItems.length > 0 ? getSaleSelection(state, eligibleItems) : null;
  const expectedSale = getFixtureSaleExpectation(selection);
  const doorWarnings = getNewlyMissingDoorWarnings(state, eligibleItems);

  return {
    requestedItems: entries.map(entry => ({ type: entry.type, id: entry.id })),
    entries,
    eligibleItems,
    expectedSale,
    refund: expectedSale ? expectedSale.refund : null,
    affectedChairIds: selection ? [...selection.removedChairs].map(String).sort() : [],
    doorWarnings,
  };
}

function sameSaleReviewFacts(current, next) {
  const facts = review => JSON.stringify({
    entries: review.entries,
    expectedSale: review.expectedSale,
    affectedChairIds: review.affectedChairIds,
    doorWarnings: review.doorWarnings,
  });
  return facts(current) === facts(next);
}

function formatNominalSeconds(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
}

const PLACEMENT_HINT = 'Arrow keys move when the canvas is focused. '
  + 'Enter or click to buy. R rotates supported items. Right click or Escape cancels.';
const PLACEMENT_ROTATED_STATUS = 'Placement rotated. Arrow keys move when the canvas is '
  + 'focused. Enter or click to buy. Escape to cancel.';
const FIXTURE_MOVE_HINT = 'Moving fixtures. Click to place, R to rotate when available, '
  + 'or press Escape to cancel.';
const FIXTURE_MOVE_ROTATED_STATUS = 'Fixture move rotated.';
const FIXTURE_MOVE_SUBMITTED_STATUS = 'Fixture move submitted.';
const FIXTURE_MOVE_CANCELLED_STATUS = 'Fixture move cancelled.';
const FIXTURE_COPY_HINT = 'Copying fixtures. Click to purchase the copy or press Escape to cancel.';
const FIXTURE_COPY_SUBMITTED_STATUS = 'Fixture copy submitted.';
const FIXTURE_COPY_CANCELLED_STATUS = 'Fixture copy cancelled.';
const FIXTURE_COPY_DESTINATION_FALLBACK = 'Destination is invalid';
const STAFF_MOVE_HINT = 'Moving employee. Click a destination or press Escape to cancel.';
const STAFF_MOVE_SUBMITTED_STATUS = 'Employee move submitted.';
const STAFF_MOVE_CANCELLED_STATUS = 'Employee move cancelled.';
const STAFF_MOVE_DESTINATION_FALLBACK = 'Destination is invalid';

function getCataloguePrice(itemType, fallback = null) {
  return Number.isFinite(ITEM_PRICES[itemType]) ? ITEM_PRICES[itemType] : fallback;
}

// Mirrors the reducer's purchase gate before the placement is consumed.
function getPlacementPurchase(state, placement) {
  const item = getPlaceable(placement?.itemType);
  if (!item) return { valid: false, reason: 'Purchase unavailable' };

  const equipment = placement.itemType === 'equipmentStation'
    ? (Array.isArray(state?.equipment) ? state.equipment : [])
      .find(candidate => candidate.id === placement.equipmentId)
    : null;
  if (placement.itemType === 'equipmentStation' && (!equipment || equipment.owned)) {
    return { valid: false, reason: 'Purchase unavailable' };
  }

  const price = equipment
    ? equipment.purchaseCost
    : getCataloguePrice(placement.itemType, item.price);
  if (!Number.isFinite(price) || price < 0) {
    return { valid: false, reason: 'Purchase unavailable' };
  }

  const funds = state?.restaurant?.funds;
  if (!Number.isFinite(funds) || funds < price) {
    return { valid: false, reason: 'Insufficient funds' };
  }

  return { valid: true, reason: null, price };
}

function getArmedPlacementStatus(state, placement) {
  return `Placing ${getPlacementLabel(state, placement)}. ${PLACEMENT_HINT}`;
}

function DishwasherControls({ state, station, dispatch }) {
  if (!station || station.type !== 'automatic') return null;
  const level = Number.isInteger(station.level) && station.level >= 1 && station.level <= 10
    ? station.level : 1;
  const stats = getDishwasherStats(level);
  if (!stats) return null;
  const { deposited: occupancy, incoming } = getWashStationUsage(state, station);
  const nextCost = stats.nextUpgradeCost;
  const maxed = nextCost == null;
  const funds = state.restaurant?.funds;
  const insufficientFunds = !Number.isFinite(funds) || funds < nextCost;
  const disabled = maxed || insufficientFunds;
  const buttonLabel = maxed
    ? 'Dishwasher max level'
    : `Upgrade dishwasher ($${nextCost})`;

  return (
    <div style={{
      borderTop: '1px solid #333', marginTop: 2, padding: '6px 8px 4px',
      ...TYPOGRAPHY.secondary, color: '#ccc',
    }}>
      <div style={{ color: '#f0a500' }}>Dishwasher controls</div>
      <div>Level {level} / 10</div>
      <div>Occupancy {occupancy} / {stats.capacity}</div>
      {incoming > 0 && <div>Incoming reservations: {incoming}</div>}
      <div>Occupancy counts deposited items. Incoming reservations also use capacity.</div>
      <div>Nominal {formatNominalSeconds(stats.secondsPerDish)} seconds per dish</div>
      <div>{maxed ? 'Maximum level' : `Next upgrade $${nextCost}`}</div>
      <button
        type="button"
        onClick={() => dispatch({ type: 'UPGRADE_DISHWASHER', id: station.id })}
        disabled={disabled}
        style={{
          ...menuBtn,
          marginTop: 5,
          color: disabled ? '#666' : '#111',
          background: disabled ? '#333' : '#f0a500',
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}
        aria-label={buttonLabel}
      >
        {buttonLabel}
      </button>
    </div>
  );
}

export default function RestaurantCanvas({
  managementOpen = false,
  fitRequest = 0,
  placementRequest = null,
  locateRequest = null,
  onLocateResult,
  onPlacementComplete,
  onEmptySpaceClick,
}) {
  const canvasRef = useRef(null);
  const forceContextResetRef = useRef(false);
  const cameraRef = useRef(createCamera());
  const spritesRef = useRef(null);
  if (spritesRef.current === null) spritesRef.current = loadSprites();
  const viewportRef = useRef({ w: 0, h: 0 });
  const reducedMotionRef = useRef(false);
  const state = useGameState();
  const generation = useGameGeneration();
  const simulationRenderState = useRenderState();
  const { fault, reportFault } = useRuntimeFault();
  const animationClockRef = useRef(null);
  if (animationClockRef.current === null) {
    animationClockRef.current = createCharacterAnimationClock();
  }
  const transitionHistoryRef = useRef(null);
  if (transitionHistoryRef.current === null) {
    transitionHistoryRef.current = createCharacterTransitionHistory();
  }
  const lastCanvasTimestampRef = useRef(null);
  const dispatch = useDispatch();
  const [placement, setPlacement] = useState(null);
  const [placementStatus, setPlacementStatus] = useState('');
  const [fixtureMoveStatus, setFixtureMoveStatus] = useState('');
  const [fixtureCopyStatus, setFixtureCopyStatus] = useState('');
  const [staffMoveStatus, setStaffMoveStatus] = useState('');
  const placementRef = useRef(null);
  const statusGenerationRef = useRef(generation);
  const consumedLocateTokenRef = useRef(null);

  // Context menu state
  const [menu, setMenu] = useState(null); // { x, y, type, data }
  const [menuPosition, setMenuPosition] = useState(null);
  const wrapperRef = useRef(null);
  const menuRef = useRef(null);
  const [selectedStaffId, setSelectedStaffId] = useState(null);
  const [selectedItems, setSelectedItems] = useState([]);
  const [selectionRect, setSelectionRect] = useState(null);
  const [, setMoveRevision] = useState(0);
  const [saleReview, setSaleReview] = useState(null);
  const [saleNotice, setSaleNotice] = useState('');
  const saleReviewRef = useRef(null);
  const saleSubmittedRef = useRef(false);
  const selectedStaff = state.staff.find(staff => staff.id === selectedStaffId) || null;
  const doorWarnings = getMissingDoorWarnings(state);

  // Move mode: object follows the cursor until the next click places it.
  const moveRef = useRef(null); // { originalItems, items, anchor, validation }
  const copyRef = useRef(null); // { originalItems, items, anchor, validation, price }
  const staffMoveRef = useRef(null); // { id, point, validation }
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);

  const cancelSelectionDrag = useCallback(() => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setSelectionRect(null);
  }, []);

  useEffect(() => {
    const handleWindowMouseUp = (event) => {
      if (event.target === canvasRef.current) return;
      cancelSelectionDrag();
    };
    const handleWindowBlur = () => cancelSelectionDrag();
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [cancelSelectionDrag]);

  // DOM overlays share the canvas wrapper's origin, not the viewport's.
  const getCanvasPos = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const getWorldPos = (e) => {
    const point = getCanvasPos(e);
    const camera = cameraRef.current;
    return screenToWorld(camera, point.x, point.y);
  };

  const updateMenuPosition = useCallback(() => {
    const wrapper = wrapperRef.current;
    const panel = menuRef.current;
    if (!menu || !wrapper || !panel) return;
    const bounds = wrapper.getBoundingClientRect();
    const size = panel.getBoundingClientRect();
    const next = getContextMenuPosition(
      { x: menu.x, y: menu.y },
      { width: bounds.width, height: bounds.height },
      { width: size.width, height: size.height },
    );
    setMenuPosition(current => (
      current && current.x === next.x && current.y === next.y ? current : next
    ));
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu) {
      setMenuPosition(current => (current === null ? current : null));
      return;
    }
    updateMenuPosition();
  });

  useEffect(() => {
    if (!menu) return undefined;
    const wrapper = wrapperRef.current;
    const panel = menuRef.current;
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(updateMenuPosition);
      if (wrapper) observer.observe(wrapper);
      if (panel) observer.observe(panel);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateMenuPosition);
    return () => window.removeEventListener('resize', updateMenuPosition);
  }, [menu, updateMenuPosition]);

  const draw = useCallback((timestamp = 0) => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.clientWidth === 0) return;
    const ctx = canvas.getContext('2d');
    const camera = cameraRef.current;
    const sprites = spritesRef.current;
    const vp = viewportRef.current;
    const cssWidth = canvas.clientWidth;
    const cssHeight = canvas.clientHeight;

    if (cssWidth !== vp.w || cssHeight !== vp.h) {
      vp.w = cssWidth;
      vp.h = cssHeight;
      camera.manual = false;
    }

    if (!camera.manual) {
      const world = getRestaurantWorld(state.restaurant);
      const fitted = calculateFitCamera({
        viewportWidth: cssWidth,
        viewportHeight: cssHeight,
        worldX: world.worldX,
        worldY: world.worldY,
        worldWidth: world.contentW,
        worldHeight: world.contentH,
        padding: 0,
        maxZoom: camera.maxZoom,
      });
      camera.x = fitted.x;
      camera.y = fitted.y;
      camera.zoom = fitted.zoom;
    }

    const dpr = Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;
    const backingWidth = Math.trunc(cssWidth * dpr);
    const backingHeight = Math.trunc(cssHeight * dpr);
    if (canvas.width !== backingWidth) canvas.width = backingWidth;
    if (canvas.height !== backingHeight) canvas.height = backingHeight;
    if (forceContextResetRef.current) {
      canvas.width = backingWidth;
      forceContextResetRef.current = false;
    }
    // Keep the JSX percentage sizing intact so client dimensions continue to
    // follow the responsive flex parent after a viewport resize.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    let renderState = simulationRenderState;
    if (moveRef.current) renderState = applyMovePreview(renderState, state, moveRef.current);
    if (staffMoveRef.current) renderState = applyStaffMovePreview(renderState, staffMoveRef.current);
    const indexes = createRenderIndexes(renderState);
    lastCanvasTimestampRef.current = timestamp;
    const timeMs = animationClockRef.current.update(timestamp, {
      paused: state.paused === true || Boolean(state.navigationFault) || Boolean(fault)
        || isCareerDecisionPending(state),
      speed: state.speed,
      generation,
      gameTime: state.restaurant?.gameTime,
    });
    const gestures = transitionHistoryRef.current.update(renderState.staff, timeMs, {
      generation,
      gameTime: state.restaurant?.gameTime,
      serviceItems: state.serviceItems,
    });

    drawFloorLayer(ctx, renderState, camera, sprites);
    drawFurnitureLayer(ctx, renderState, camera, sprites, indexes);
    if (placement) drawPlacementPreview(ctx, state, camera, placement);
    if (copyRef.current) drawCopyPreview(ctx, state, camera, copyRef.current);
    const characterRenderOptions = {
      timeMs, reducedMotion: reducedMotionRef.current, gestures,
    };
    const indexedCharacterRenderOptions = { ...characterRenderOptions, indexes };
    drawStaffLayer(ctx, renderState, camera, indexedCharacterRenderOptions);
    drawCustomerLayer(ctx, renderState, camera, indexedCharacterRenderOptions);
    drawQueueLayer(ctx, renderState, camera, characterRenderOptions);
    drawSelectionLayer(ctx, renderState, camera, selectedItems);
  }, [state, generation, fault, simulationRenderState, selectedItems, placement]);

  useEffect(() => {
    const mediaQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mediaQuery) {
      reducedMotionRef.current = false;
      return undefined;
    }

    reducedMotionRef.current = mediaQuery.matches === true;
    const onChange = event => {
      reducedMotionRef.current = event.matches === true;
    };
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onChange);
      return () => mediaQuery.removeEventListener('change', onChange);
    }
    mediaQuery.addListener?.(onChange);
    return () => mediaQuery.removeListener?.(onChange);
  }, []);

  useEffect(() => {
    if (!fault) return;
    animationClockRef.current.update(lastCanvasTimestampRef.current, {
      paused: true,
      speed: state.speed,
      generation,
      gameTime: state.restaurant?.gameTime,
    });
  }, [fault]);

  useEffect(() => {
    if (placementRequest) {
      setFixtureMoveStatus('');
      setFixtureCopyStatus('');
      setStaffMoveStatus('');
      if (moveRef.current) {
        moveRef.current = null;
        setMoveRevision(revision => revision + 1);
      }
      if (copyRef.current) {
        copyRef.current = null;
        setMoveRevision(revision => revision + 1);
      }
      if (staffMoveRef.current) {
        staffMoveRef.current = null;
        setMoveRevision(revision => revision + 1);
      }
    }
    if (!placementRequest) {
      if (placementRef.current) {
        placementRef.current = null;
        setPlacement(null);
        // A withdrawn request is a real cancellation only while the current
        // generation still owns the placement; a reset clears status instead.
        if (statusGenerationRef.current === generation) {
          setPlacementStatus('Placement cancelled.');
        }
        return;
      }
      placementRef.current = null;
      setPlacement(null);
      return;
    }

    const origin = snapPlacement(placementRequest.itemType, { x: 200, y: 200 }, state);
    if (!origin) {
      const invalidPlacement = buildPlacement(state, placementRequest, { x: 200, y: 200 });
      placementRef.current = invalidPlacement;
      setPlacement(invalidPlacement);
      setPlacementStatus(getArmedPlacementStatus(state, invalidPlacement));
      return;
    }

    const initialPlacement = buildPlacement(state, placementRequest, origin);
    placementRef.current = initialPlacement;
    setPlacement(initialPlacement);
    setPlacementStatus(getArmedPlacementStatus(state, initialPlacement));
  }, [placementRequest]);

  useEffect(() => {
    const current = placementRef.current;
    if (!placementRequest || !current || current.itemType !== placementRequest.itemType) return;

    const next = buildPlacement(state, current, current, current.rotation);
    if (!samePlacement(current, next)) {
      placementRef.current = next;
      setPlacement(next);
    }
  }, [state, placementRequest]);

  useEffect(() => {
    const current = copyRef.current;
    if (!current) return;
    const validation = copyValidation(state, current.items);
    const next = {
      ...current,
      validation,
      price: validation.price ?? current.price,
    };
    if (current.validation?.valid !== validation.valid
      || current.validation?.reason !== validation.reason
      || current.price !== next.price) {
      copyRef.current = next;
      setMoveRevision(revision => revision + 1);
    } else {
      copyRef.current = next;
    }
  }, [state]);

  useEffect(() => {
    const current = staffMoveRef.current;
    if (!current) return;
    const validation = validateStaffMove(state, current.id, current.point);
    const next = { ...current, validation };
    if (!sameStaffMove(current, next)) {
      staffMoveRef.current = next;
      setMoveRevision(revision => revision + 1);
    }
  }, [state]);

  useEffect(() => {
    cameraRef.current.manual = false;
  }, [fitRequest]);

  useEffect(() => {
    if (!managementOpen) return;
    setMenu(null);
    setSelectedStaffId(null);
    setSelectedItems([]);
    setSelectionRect(null);
    moveRef.current = null;
    staffMoveRef.current = null;
    dragRef.current = null;
    copyRef.current = null;
    saleReviewRef.current = null;
    saleSubmittedRef.current = false;
    setSaleReview(null);
    setSaleNotice('');
    setFixtureMoveStatus('');
    setFixtureCopyStatus('');
    setStaffMoveStatus('');
    setMoveRevision(revision => revision + 1);
  }, [managementOpen]);

  useEffect(() => {
    saleReviewRef.current = null;
    saleSubmittedRef.current = false;
    setSaleReview(null);
    setSaleNotice('');
    if (statusGenerationRef.current !== generation) {
      statusGenerationRef.current = generation;
      setPlacementStatus('');
      setFixtureMoveStatus('');
      setFixtureCopyStatus('');
      setStaffMoveStatus('');
      if (staffMoveRef.current) {
        staffMoveRef.current = null;
        setMoveRevision(revision => revision + 1);
      }
    }
  }, [generation]);

  // Locate consumes each request token at most once. The effect tracks only the
  // request identity and its guard inputs, so ordinary tick-driven state
  // rerenders never re-run it; the canonical coordinates are resolved from the
  // state snapshot at consumption time.
  useEffect(() => {
    if (!locateRequest) return;
    const token = locateRequest.token;
    if (token == null || consumedLocateTokenRef.current === token) return;
    consumedLocateTokenRef.current = token;

    const report = success => onLocateResult?.({ token, success });
    const canvas = canvasRef.current;
    const camera = cameraRef.current;
    const width = canvas?.clientWidth;
    const height = canvas?.clientHeight;
    const point = locateRequest.kind === 'table'
      ? getTableLocatePoint(state.tables, locateRequest.id)
      : locateRequest.kind == null || locateRequest.kind === 'staff'
        ? state.staff.find(candidate => candidate.id === locateRequest.id) : null;
    const canLocate = locateRequest.generation === generation
      && !placementRequest
      && !isCareerDecisionPending(state)
      && Boolean(point)
      && Number.isFinite(point?.x)
      && Number.isFinite(point?.y)
      && Number.isFinite(width) && width > 0
      && Number.isFinite(height) && height > 0
      && Number.isFinite(camera.zoom) && camera.zoom > 0;

    if (!canLocate) {
      report(false);
      return;
    }

    camera.x = width / 2 - point.x * camera.zoom;
    camera.y = height / 2 - point.y * camera.zoom;
    camera.manual = true;
    viewportRef.current = { w: width, h: height };
    canvas.focus();
    report(true);
  }, [locateRequest, generation, placementRequest]);

  useAnimationFrameLoop(timeMs => {
    try {
      draw(timeMs);
      return true;
    } catch (error) {
      forceContextResetRef.current = true;
      reportFault(error, 'drawing');
      return false;
    }
  }, { enabled: !fault });

  // R key to rotate during move or placement
  useEffect(() => {
    const onKey = (e) => {
      if (managementOpen) return;
      if (e.defaultPrevented || e.isComposing || e.repeat
        || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target;
      if (target?.isContentEditable || target?.closest?.(
        'input, textarea, select, [role="textbox"], [role="combobox"], [role="spinbutton"], '
        + '[contenteditable]:not([contenteditable="false"])',
      )) return;
      const currentPlacement = placementRef.current;
      if (currentPlacement && e.key.toLowerCase() === 'r'
        && getPlaceable(currentPlacement.itemType)?.rotatable) {
        e.preventDefault();
        const rotation = ((currentPlacement.rotation ?? 0) + 1) % 4;
        const point = snapPlacement(
          currentPlacement.itemType,
          currentPlacement,
          state,
          rotation,
        ) || currentPlacement;
        const next = buildPlacement(state, currentPlacement, point, rotation);
        placementRef.current = next;
        setPlacement(next);
        setPlacementStatus(PLACEMENT_ROTATED_STATUS);
        return;
      }
      const moving = moveRef.current;
      if (e.key.toLowerCase() === 'r'
        && moving?.originalItems?.length === 1
        && isRotatableMoveItem(state, moving.originalItems[0])) {
        e.preventDefault();
        const rotation = ((moving.items[0].rotation ?? 0) + 1) % 4;
        moving.originalItems = moving.originalItems.map(item => ({ ...item, rotation }));
        moving.items = moving.items.map(item => ({ ...item, rotation }));
        moving.validation = validateFixtureMoves(state, moving.items);
        if (moving.validation.valid) moving.items = moving.validation.moves;
        setFixtureMoveStatus(FIXTURE_MOVE_ROTATED_STATUS);
        setMoveRevision(revision => revision + 1);
      }
      if (e.key === 'Escape') {
        const hadFixtureMove = Boolean(moveRef.current);
        const hadFixtureCopy = Boolean(copyRef.current);
        const hadStaffMove = Boolean(staffMoveRef.current);
        if (saleReviewRef.current) {
          saleReviewRef.current = null;
          saleSubmittedRef.current = false;
          setSaleReview(null);
          setSaleNotice('');
        }
        if (placementRef.current) {
          placementRef.current = null;
          setPlacement(null);
          setPlacementStatus('Placement cancelled.');
          onPlacementComplete?.();
        }
        copyRef.current = null;
        setMenu(null);
        setSelectedItems([]);
        setSelectionRect(null);
        moveRef.current = null;
        staffMoveRef.current = null;
        dragRef.current = null;
        if (hadFixtureMove) setFixtureMoveStatus(FIXTURE_MOVE_CANCELLED_STATUS);
        if (hadFixtureCopy) setFixtureCopyStatus(FIXTURE_COPY_CANCELLED_STATUS);
        if (hadStaffMove) {
          setStaffMoveStatus(STAFF_MOVE_CANCELLED_STATUS);
          canvasRef.current?.focus();
        }
        setMoveRevision(revision => revision + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [managementOpen, state, onPlacementComplete]);

  useEffect(() => {
    const cancelPlacement = (event) => {
      if (!placementRef.current && !copyRef.current) return;
      event.preventDefault();
      const hadPlacement = Boolean(placementRef.current);
      const hadCopy = Boolean(copyRef.current);
      placementRef.current = null;
      setPlacement(null);
      copyRef.current = null;
      setMoveRevision(revision => revision + 1);
      if (hadCopy) setFixtureCopyStatus(FIXTURE_COPY_CANCELLED_STATUS);
      if (hadPlacement) {
        setPlacementStatus('Placement cancelled.');
        onPlacementComplete?.();
      }
    };
    window.addEventListener('contextmenu', cancelPlacement);
    return () => window.removeEventListener('contextmenu', cancelPlacement);
  }, [onPlacementComplete]);

  // --- Mouse handlers ---

  const handleMouseMove = (e) => {
    if (dragRef.current && (e.buttons & 1) !== 1) {
      cancelSelectionDrag();
      return;
    }
    const currentPlacement = placementRef.current;
    if (currentPlacement) {
      const world = getWorldPos(e);
      const snapped = snapPlacement(
        currentPlacement.itemType,
        world,
        state,
        currentPlacement.rotation,
      );
      if (snapped) {
        const next = buildPlacement(state, currentPlacement, snapped, currentPlacement.rotation);
        if (!samePlacement(currentPlacement, next)) {
          placementRef.current = next;
          setPlacement(next);
        }
      }
      return;
    }
    if (copyRef.current) {
      const copying = copyRef.current;
      if (copying.originalItems.length === 0) return;
      if (!copying.anchor) {
        const primary = copying.originalItems[0];
        copying.anchor = { x: primary.x, y: primary.y };
      }
      copying.items = buildCopyItems(state, copying.originalItems, copying.anchor, getWorldPos(e));
      copying.validation = copyValidation(state, copying.items);
      copying.price = copying.validation.price ?? copying.price;
      setMoveRevision(revision => revision + 1);
      return;
    }
    if (moveRef.current) {
      const world = getWorldPos(e);
      const moving = moveRef.current;
      if (!moving.anchor) moving.anchor = world;
      const proposedItems = buildMoveItems(state, moving.originalItems, moving.anchor, world);
      const validation = validateFixtureMoves(state, proposedItems);
      moving.items = validation.valid ? validation.moves : proposedItems;
      moving.validation = validation;
      setMoveRevision(revision => revision + 1);
      return;
    }
    if (staffMoveRef.current) {
      const world = getWorldPos(e);
      const moving = staffMoveRef.current;
      const next = {
        ...moving,
        point: world,
        validation: validateStaffMove(state, moving.id, world),
      };
      if (!sameStaffMove(moving, next)) {
        staffMoveRef.current = next;
        setMoveRevision(revision => revision + 1);
      }
      return;
    }
    if (dragRef.current) {
      const world = getWorldPos(e);
      const screen = getCanvasPos(e);
      dragRef.current.currentWorld = world;
      dragRef.current.currentScreen = screen;
      const distance = Math.hypot(
        screen.x - dragRef.current.startScreen.x,
        screen.y - dragRef.current.startScreen.y,
      );
      if (distance >= 4) {
        dragRef.current.dragging = true;
        setSelectionRect({
          x1: dragRef.current.startScreen.x,
          y1: dragRef.current.startScreen.y,
          x2: screen.x,
          y2: screen.y,
        });
      }
      return;
    }
  };

  const placeMovingEntity = () => {
    const moving = moveRef.current;
    if (!moving) return;

    const validation = validateFixtureMoves(state, moving.items);
    moving.validation = validation;
    if (!validation.valid) {
      const reason = validation.reason || 'Destination is invalid';
      setFixtureMoveStatus(`Cannot move fixtures: ${reason}.`);
      setMoveRevision(revision => revision + 1);
      return;
    }

    dispatch({ type: 'MOVE_FIXTURES', items: validation.moves });
    setSelectedItems([]);
    moveRef.current = null;
    setFixtureMoveStatus(FIXTURE_MOVE_SUBMITTED_STATUS);
    setMoveRevision(revision => revision + 1);
  };

  const placeCopy = (world = null) => {
    const copying = copyRef.current;
    if (!copying) return;

    if (world && copying.originalItems.length > 0) {
      const primary = copying.originalItems[0];
      const anchor = copying.anchor || { x: primary.x, y: primary.y };
      copying.anchor = anchor;
      copying.items = buildCopyItems(state, copying.originalItems, anchor, world);
    }

    const validation = copyValidation(state, copying.items);
    copying.validation = validation;
    copying.price = validation.price ?? copying.price;
    if (!validation.valid) {
      const reason = validation.reason || FIXTURE_COPY_DESTINATION_FALLBACK;
      setFixtureCopyStatus(`Cannot copy fixtures: ${reason}.`);
      setMoveRevision(revision => revision + 1);
      return;
    }

    dispatch({ type: 'COPY_FIXTURES', items: validation.copies });
    copyRef.current = null;
    setSelectedItems([]);
    setFixtureCopyStatus(FIXTURE_COPY_SUBMITTED_STATUS);
    setMoveRevision(revision => revision + 1);
  };

  const placeMovingStaff = () => {
    const moving = staffMoveRef.current;
    if (!moving) return;

    const validation = validateStaffMove(state, moving.id, moving.point);
    moving.validation = validation;
    if (!validation.valid) {
      const reason = validation.reason || STAFF_MOVE_DESTINATION_FALLBACK;
      setStaffMoveStatus(`Cannot move employee: ${reason}.`);
      setMoveRevision(revision => revision + 1);
      return;
    }

    dispatch({ type: 'MOVE_STAFF', id: moving.id, x: moving.point.x, y: moving.point.y });
    staffMoveRef.current = null;
    setSelectedStaffId(null);
    setStaffMoveStatus(STAFF_MOVE_SUBMITTED_STATUS);
    canvasRef.current?.focus();
    setMoveRevision(revision => revision + 1);
  };

  // Click and Enter share one submission path so both revalidate the currently
  // displayed point against the latest state before consuming the placement.
  const submitPlacement = () => {
    const currentPlacement = placementRef.current;
    if (!currentPlacement) return false;

    const next = buildPlacement(
      state,
      currentPlacement,
      { x: currentPlacement.x, y: currentPlacement.y },
      currentPlacement.rotation,
    );
    if (!samePlacement(currentPlacement, next)) {
      placementRef.current = next;
      setPlacement(next);
    }
    if (!next.valid) {
      const label = getPlacementLabel(state, next);
      const reason = next.reason ?? 'Placement is invalid';
      setPlacementStatus(`Cannot place ${label}: ${reason}.`);
      return false;
    }

    const purchase = getPlacementPurchase(state, next);
    if (!purchase.valid) {
      const label = getPlacementLabel(state, next);
      setPlacementStatus(`Cannot place ${label}: ${purchase.reason}.`);
      return false;
    }

    const payload = {
      type: 'PLACE_ITEM',
      itemType: next.itemType,
      ...(next.equipmentId ? { equipmentId: next.equipmentId } : {}),
      x: next.x,
      y: next.y,
      rotation: next.rotation,
    };
    // Consume the ref before dispatch so a synchronous reentry cannot repeat it.
    placementRef.current = null;
    setPlacement(null);
    dispatch(payload);
    setPlacementStatus('Placement submitted.');
    onPlacementComplete?.();
    return true;
  };

  const handleClick = (e) => {
    if (saleReviewRef.current) return;
    const currentPlacement = placementRef.current;
    if (currentPlacement) {
      submitPlacement();
      return;
    }
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (moveRef.current) {
      placeMovingEntity();
      return;
    }
    if (copyRef.current) {
      placeCopy(getWorldPos(e));
      return;
    }
    if (staffMoveRef.current) {
      placeMovingStaff();
      return;
    }
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const hit = findClickedEntity(state, cameraRef.current, e.clientX - rect.left, e.clientY - rect.top);

    if (hit?.type === 'staff') {
      setMenu(null);
      setSelectedStaffId(hit.data.id);
      setSelectedItems([]);
    } else if (hit) {
      // Show context menu at click position
      setSelectedStaffId(null);
      setSelectedItems([]);
      setMenuPosition(null);
      setMenu({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        type: hit.type,
        data: hit.data,
      });
    } else {
      // Clicked empty space — dismiss
      setMenu(null);
      setSelectedStaffId(null);
      setSelectedItems([]);
      if (!hit) onEmptySpaceClick?.();
    }
  };

  const handleCanvasKeyDown = (e) => {
    const canvas = canvasRef.current;
    if (!canvas || e.target !== canvas || document.activeElement !== canvas) return;
    if (managementOpen || saleReviewRef.current) return;
    if (e.defaultPrevented || e.isComposing || e.nativeEvent?.isComposing || e.repeat
      || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const currentPlacement = placementRef.current;
    if (!currentPlacement) return;

    if (e.key === 'Enter') {
      e.preventDefault();
      submitPlacement();
      return;
    }

    const offset = {
      ArrowLeft: { x: -GRID_SIZE, y: 0 },
      ArrowRight: { x: GRID_SIZE, y: 0 },
      ArrowUp: { x: 0, y: -GRID_SIZE },
      ArrowDown: { x: 0, y: GRID_SIZE },
    }[e.key];
    if (!offset) return;

    e.preventDefault();
    const snapped = snapPlacement(
      currentPlacement.itemType,
      {
        x: currentPlacement.x + offset.x,
        y: currentPlacement.y + offset.y,
      },
      state,
      currentPlacement.rotation,
    );
    if (!snapped) return;

    const next = buildPlacement(
      state,
      currentPlacement,
      snapped,
      currentPlacement.rotation,
    );
    placementRef.current = next;
    setPlacement(next);
  };

  // Closing the panel (normal close or a confirmed fire) hands focus back to
  // the canvas so it never strands on the unmounting trigger/row.
  const closeStaffDetails = () => {
    setSelectedStaffId(null);
    canvasRef.current?.focus();
  };

  const handleMouseDown = (e) => {
    if (saleReviewRef.current) return;
    if (e.button !== 0 || moveRef.current || copyRef.current || staffMoveRef.current || placementRef.current) return;
    const world = getWorldPos(e);
    const screen = getCanvasPos(e);
    dragRef.current = {
      startWorld: world,
      currentWorld: world,
      startScreen: screen,
      currentScreen: screen,
      dragging: false,
    };
  };

  const handleMouseUp = () => {
    if (saleReviewRef.current) return;
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag?.dragging) return;
    const items = selectFurnitureInRect(state, {
      x1: drag.startWorld.x,
      y1: drag.startWorld.y,
      x2: drag.currentWorld.x,
      y2: drag.currentWorld.y,
    });
    setSelectedItems(items);
    setSelectionRect(null);
    setMenu(null);
    setSelectedStaffId(null);
    suppressClickRef.current = true;
  };

  const handleWheel = (e) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.9 : 1.1;
    adjustCameraZoom(cameraRef.current, factor, getCanvasPos(e));
  };

  // Context menu actions
  const handleMoveEntity = () => {
    if (!menu) return;
    const originalItems = expandSelectedFixtures(state, [{ type: menu.type, id: menu.data.id }]);
    if (originalItems.length === 0) return;
    const primary = originalItems.find(item => item.type === menu.type && item.id === menu.data.id)
      || originalItems[0];
    moveRef.current = {
      originalItems,
      items: originalItems.map(item => ({ ...item })),
      anchor: { x: primary.x, y: primary.y },
      validation: null,
    };
    setFixtureMoveStatus(FIXTURE_MOVE_HINT);
    setFixtureCopyStatus('');
    copyRef.current = null;
    staffMoveRef.current = null;
    setStaffMoveStatus('');
    setMenu(null);
    setMoveRevision(revision => revision + 1);
  };

  const handleMoveStaff = staffId => {
    const worker = state.staff.find(candidate => candidate.id === staffId);
    if (!worker) return;
    const index = state.staff.indexOf(worker);
    const point = Number.isFinite(worker.x) && Number.isFinite(worker.y)
      ? { x: worker.x, y: worker.y }
      : getDefaultStaffPosition(worker.role, index, state, worker.id);
    staffMoveRef.current = {
      id: worker.id,
      point,
      validation: validateStaffMove(state, worker.id, point),
    };
    moveRef.current = null;
    setFixtureMoveStatus('');
    setFixtureCopyStatus('');
    copyRef.current = null;
    setStaffMoveStatus(STAFF_MOVE_HINT);
    dragRef.current = null;
    suppressClickRef.current = false;
    setMenu(null);
    setSelectedStaffId(null);
    setSelectedItems([]);
    setMoveRevision(revision => revision + 1);
    canvasRef.current?.focus();
  };

  const handleCancelSale = () => {
    saleReviewRef.current = null;
    saleSubmittedRef.current = false;
    setSaleReview(null);
    setSaleNotice('');
  };

  const openFixtureSaleReview = (requestedItems) => {
    const review = buildSaleReview(state, requestedItems);
    if (review.entries.length === 0) return;
    saleSubmittedRef.current = false;
    saleReviewRef.current = review;
    setSaleReview(review);
    setSaleNotice('');
    setMenu(null);
  };

  const handleConfirmSale = () => {
    const current = saleReviewRef.current;
    if (!current || saleSubmittedRef.current) return;

    const next = buildSaleReview(state, current.requestedItems);
    if (!sameSaleReviewFacts(current, next)) {
      saleSubmittedRef.current = false;
      saleReviewRef.current = next;
      setSaleReview(next);
      setSaleNotice('Sale details changed. Review them before confirming again.');
      return;
    }

    if (next.eligibleItems.length === 0 || !next.expectedSale) return;
    saleSubmittedRef.current = true;
    dispatch({
      type: 'SELL_ITEMS',
      items: next.eligibleItems,
      expectedSale: next.expectedSale,
    });
    saleReviewRef.current = null;
    setSaleReview(null);
    setSaleNotice('');
    setSelectedItems([]);
  };

  const handleDeleteEntity = () => {
    if (!menu) return;
    openFixtureSaleReview([{ type: menu.type, id: menu.data.id }]);
  };

  const handleCopySelected = () => {
    const eligibility = getFixtureCopyEligibility(state, selectedItems);
    const originalItems = eligibility.valid
      ? eligibility.items
        .map(item => getFixture(state, item.type, item.id))
        .filter(Boolean)
        .map(fixture => getMoveItem(state, fixture))
        .filter(Boolean)
      : [];
    copyRef.current = {
      originalItems,
      items: originalItems.map(item => ({ ...item })),
      anchor: null,
      validation: eligibility.valid ? copyValidation(state, originalItems) : eligibility,
      price: eligibility.price ?? 0,
    };
    moveRef.current = null;
    setFixtureMoveStatus('');
    setFixtureCopyStatus(FIXTURE_COPY_HINT);
    staffMoveRef.current = null;
    setStaffMoveStatus('');
    dragRef.current = null;
    suppressClickRef.current = false;
    setMenu(null);
    setSelectedStaffId(null);
    setMoveRevision(revision => revision + 1);
  };

  const handleMoveSelected = () => {
    const items = expandSelectedFixtures(state, selectedItems);
    if (items.length === 0) return;
    moveRef.current = {
      originalItems: items,
      items: items.map(item => ({ ...item })),
      anchor: { x: items[0].x, y: items[0].y },
      validation: null,
    };
    setFixtureMoveStatus(FIXTURE_MOVE_HINT);
    setFixtureCopyStatus('');
    copyRef.current = null;
    staffMoveRef.current = null;
    setStaffMoveStatus('');
    suppressClickRef.current = false;
    setMoveRevision(revision => revision + 1);
  };

  const handleSellSelected = () => {
    const requestedItems = selectedItems
      .filter(item => CANVAS_SELL_TYPES.has(item?.type))
      .map(item => ({ type: item.type, id: item.id }));
    if (requestedItems.length === 0) return;
    openFixtureSaleReview(requestedItems);
  };

  const canMoveMenuEntity = Boolean(menu);
  const menuDoor = menu?.type === 'door' ? menu.data : null;
  const canSellMenuEntity = Boolean(menu && canOfferFixtureSale(state, {
    type: menu.type,
    id: menu.data.id,
  }));
  const sellableSelectedItems = selectedItems.filter(item =>
    canOfferFixtureSale(state, item));
  const currentCopy = copyRef.current;
  const selectedDishwasher = menu?.type === 'washStation' && menu.data?.type === 'automatic'
    ? (state.washStations || []).find(station => station.id === menu.data.id) || menu.data
    : null;
  const menuTable = menu?.type === 'table'
    ? (state.tables || []).find(table => String(table?.id) === String(menu.data?.id)) || null
    : null;
  const menuTableAdmissionMode = getTableAdmissionMode(menuTable);
  const careerDecisionPending = isCareerDecisionPending(state);
  const menuTableCanReleaseStaleHold = menuTableAdmissionMode === 'held'
    && menuTable?.status !== 'empty';
  const menuTableAdmissionDisabled = careerDecisionPending
    || (menuTable?.status !== 'empty' && !menuTableCanReleaseStaleHold);

  const handleTableAdmissionMode = mode => {
    if (!menuTable || careerDecisionPending || !TABLE_ADMISSION_MODES.includes(mode)) return;
    if (menuTable.status !== 'empty'
      && !(menuTableCanReleaseStaleHold && mode === 'open')) return;
    dispatch({ type: 'SET_TABLE_ADMISSION_MODE', id: menuTable.id, mode });
    setMenu(null);
  };

  return (
    <div ref={wrapperRef} style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label="Restaurant canvas"
        style={{ width: '100%', height: '100%', cursor: placement || currentCopy ? 'crosshair' : (moveRef.current || staffMoveRef.current) ? 'none' : 'default' }}
        onMouseMove={handleMouseMove}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onWheel={handleWheel}
        onClick={handleClick}
        onKeyDown={handleCanvasKeyDown}
      />

      {/* Context menu */}
      {menu && !saleReview && (
        <div
          ref={menuRef}
          role="region"
          aria-label="Fixture actions"
          style={{
            position: 'absolute',
            left: menuPosition ? menuPosition.x : menu.x + 8,
            top: menuPosition ? menuPosition.y : menu.y + 8,
            zIndex: 300,
            background: '#16213e', border: '1px solid #0f3460', borderRadius: 8,
            padding: 6, display: 'flex', flexDirection: 'column', gap: 4,
            boxSizing: 'border-box',
            minWidth: 'min(100px, 100%)',
            maxWidth: '100%',
            maxHeight: '100%',
            overflowY: 'auto',
            boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
          }}
        >
          <div style={{ ...TYPOGRAPHY.secondary, color: '#888', padding: '2px 8px' }}>
            {getFixtureLabel(state, { type: menu.type, data: menuTable || menu.data }) || humaniseIdentifier(menu.type)}
          </div>
          <DishwasherControls state={state} station={selectedDishwasher} dispatch={dispatch} />
          {menu.type === 'highTopCounter' && state.tables
            .filter(table => table.highTopCounterId === menu.data.id)
            .sort((a, b) => a.counterSeatIndex - b.counterSeatIndex)
            .map(table => (
              <div key={table.id} style={{ ...TYPOGRAPHY.secondary, color: '#ccc', padding: '2px 8px' }}>
                Place {table.counterSeatIndex + 1}: {humaniseIdentifier(table.status)}
              </div>
            ))}
          {menu?.type === 'table' && menuTable && (
            <>
              <div style={{ ...TYPOGRAPHY.secondary, color: '#f1c66a', padding: '2px 8px' }}>
                A full hold blocks seating for all parties, including active contract guests.
                Bookings only admits booked contract guests; existing reservations are unaffected.
              </div>
              <label htmlFor={`canvas-table-admission-${String(menuTable.id)}`} style={menuBtn}>
                Seating admission
              </label>
              <select
                id={`canvas-table-admission-${String(menuTable.id)}`}
                aria-label={`Seating admission for table ${menuTable.id}`}
                value={menuTableAdmissionMode}
                disabled={menuTableAdmissionDisabled}
                onChange={event => handleTableAdmissionMode(event.target.value)}
                style={menuBtn}
              >
                <option value="open">Open</option>
                <option value="bookings-only" disabled={menuTable.status !== 'empty'}>
                  Bookings only
                </option>
                <option value="held">Full hold</option>
              </select>
            </>
          )}
          {menuDoor && (
            <>
              {canMoveMenuEntity && (
                <button onClick={handleMoveEntity} style={menuBtn}>
                  Move
                </button>
              )}
              {menuDoor.role !== 'entrance' && (
                <button
                  onClick={() => {
                    dispatch({ type: 'SET_DOOR_ROLE', id: menuDoor.id, role: 'entrance' });
                    setMenu(null);
                  }}
                  style={menuBtn}
                >
                  Mark as entrance
                </button>
              )}
              {menuDoor.role !== 'exit' && (
                <button
                  onClick={() => {
                    dispatch({ type: 'SET_DOOR_ROLE', id: menuDoor.id, role: 'exit' });
                    setMenu(null);
                  }}
                  style={menuBtn}
                >
                  Mark as exit
                </button>
              )}
            </>
          )}
          {!menuDoor && canMoveMenuEntity && (
            <button onClick={handleMoveEntity} style={menuBtn}>
              Move
            </button>
          )}
          {canSellMenuEntity && (
            <button onClick={handleDeleteEntity} style={{ ...menuBtn, color: '#d44' }}>
              Sell
            </button>
          )}
        </div>
      )}

      {selectedStaff && (
        <StaffDetailsPanel
          staff={selectedStaff}
          cashierStations={state.cashierStations}
          dispatch={dispatch}
          onMove={handleMoveStaff}
          onClose={closeStaffDetails}
        />
      )}

      {selectionRect && (() => {
        const rect = normaliseSelectionRect(selectionRect);
        return <div style={{
          position: 'absolute', pointerEvents: 'none', zIndex: 250,
          left: rect.left, top: rect.top,
          width: rect.right - rect.left, height: rect.bottom - rect.top,
          border: '1px solid #f0a500', background: 'rgba(240,165,0,0.12)',
        }} />;
      })()}

      {selectedItems.length > 0 && !moveRef.current && !currentCopy && !saleReview && (
        <div style={{
          position: 'absolute', left: '50%', bottom: 16, transform: 'translateX(-50%)', zIndex: 300,
          display: 'flex', alignItems: 'center', gap: 8,
          background: '#16213e', border: '1px solid #f0a500', borderRadius: 8,
          ...TYPOGRAPHY.secondary, padding: '7px 10px', color: '#ddd',
        }}>
          <strong style={TYPOGRAPHY.control}>{selectedItems.length} selected</strong>
          <button onClick={handleCopySelected} style={menuBtn}>Copy</button>
          <button onClick={handleMoveSelected} style={menuBtn}>Move selected</button>
          {sellableSelectedItems.length > 0 && (
            <button onClick={handleSellSelected} style={{ ...menuBtn, color: '#ef7777' }}>Sell selected</button>
          )}
          <button aria-label="Clear selection" onClick={() => setSelectedItems([])} style={menuBtn}>✕</button>
        </div>
      )}

      {saleReview && (
        <FixtureSaleReview
          review={saleReview}
          notice={saleNotice}
          onCancel={handleCancelSale}
          onConfirm={handleConfirmSale}
        />
      )}

      {/* Move mode indicator */}
      {moveRef.current && (
        <div style={{
          position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 300,
          background: '#f0a500', color: '#111', padding: '8px 20px', borderRadius: 8,
          ...TYPOGRAPHY.control, boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
          textAlign: 'center', width: 'calc(100% - 32px)', boxSizing: 'border-box',
          overflowWrap: 'break-word',
        }}>
          Click to place · {moveRef.current.originalItems.length === 1
            && isRotatableMoveItem(state, moveRef.current.originalItems[0]) ? 'R to rotate · ' : ''}Esc to cancel
          {moveRef.current.validation && !moveRef.current.validation.valid && (
            <div style={{
              ...TYPOGRAPHY.secondary, marginTop: 4, color: '#b00000',
            }}>
              Invalid: {moveRef.current.validation.reason}
            </div>
          )}
        </div>
      )}

      {currentCopy && (
        <div style={{
          position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 300,
          background: '#f0a500', color: '#111', padding: '8px 20px', borderRadius: 8,
          ...TYPOGRAPHY.control, boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
          textAlign: 'center', width: 'calc(100% - 32px)', boxSizing: 'border-box',
          overflowWrap: 'break-word',
        }}>
          <div>Click to place copy · ${currentCopy.price} · Esc to cancel</div>
          {currentCopy.validation && !currentCopy.validation.valid && (
            <div style={{ ...TYPOGRAPHY.secondary, marginTop: 4, color: '#b00000' }}>
              Invalid: {currentCopy.validation.message || getFixtureCopyReasonMessage(currentCopy.validation.reason)}
            </div>
          )}
        </div>
      )}

      {staffMoveRef.current && (
        <div style={{
          position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 300,
          background: '#f0a500', color: '#111', padding: '8px 20px', borderRadius: 8,
          ...TYPOGRAPHY.control, boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
          textAlign: 'center', width: 'calc(100% - 32px)', boxSizing: 'border-box',
          overflowWrap: 'break-word',
        }}>
          Click to place staff · Esc to cancel
          {staffMoveRef.current.validation && !staffMoveRef.current.validation.valid && (
            <div style={{ ...TYPOGRAPHY.secondary, marginTop: 4, color: '#b00000' }}>
              Invalid: {staffMoveRef.current.validation.reason}
            </div>
          )}
        </div>
      )}

      {placement && (
        <div style={{
          position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 300,
          background: '#f0a500', color: '#111', padding: '8px 20px', borderRadius: 8,
          ...TYPOGRAPHY.control, boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
          textAlign: 'center', width: 'calc(100% - 32px)', boxSizing: 'border-box',
          overflowWrap: 'break-word',
        }}>
          <div>Place {getPlacementLabel(state, placement)} · Arrow keys move · Enter/Click to buy · R to rotate · Right click/Esc to cancel</div>
          {!placement.valid && (
            <div style={{ ...TYPOGRAPHY.secondary, color: '#b00000', marginTop: 4 }}>Invalid: {placement.reason}</div>
          )}
        </div>
      )}

      {doorWarnings.length > 0 && (
        <div
          role="alert"
          aria-live="polite"
          style={{
            position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 300,
            background: '#5b1f1f', color: '#ffd6d6', border: '1px solid #ef7777',
            ...TYPOGRAPHY.secondary, borderRadius: 6, padding: '8px 14px',
            display: 'flex', flexDirection: 'column', gap: 3,
          }}
        >
          {doorWarnings.map(warning => <div key={warning}>{warning}</div>)}
        </div>
      )}

      {/* Zoom controls */}
      <div style={{
        position: 'absolute', bottom: 12, right: 12, zIndex: 200,
        display: 'flex', flexDirection: 'column', gap: 4,
      }}>
        <button
          onClick={() => adjustCameraZoom(cameraRef.current, 1.2)}
          style={zoomBtn}
          title="Zoom in"
          aria-label="Zoom in"
        >+</button>
        <button
          onClick={() => adjustCameraZoom(cameraRef.current, 1 / 1.2)}
          style={zoomBtn}
          title="Zoom out"
          aria-label="Zoom out"
        >-</button>
      </div>

      {/* Persistent discrete placement announcements; the visual banner may
          disappear on submission/cancellation while this region remains. */}
      <div
        role="status"
        aria-label="Placement feedback"
        aria-live="polite"
        aria-atomic="true"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          whiteSpace: 'nowrap',
          border: 0,
          pointerEvents: 'none',
        }}
      >
        {placementStatus}
      </div>
      <div
        role="status"
        aria-label="Fixture move feedback"
        aria-live="polite"
        aria-atomic="true"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          whiteSpace: 'nowrap',
          border: 0,
          pointerEvents: 'none',
        }}
      >
        {fixtureMoveStatus}
      </div>
      <div
        role="status"
        aria-label="Fixture copy feedback"
        aria-live="polite"
        aria-atomic="true"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          whiteSpace: 'nowrap',
          border: 0,
          pointerEvents: 'none',
        }}
      >
        {fixtureCopyStatus}
      </div>
      <div
        role="status"
        aria-label="Staff move feedback"
        aria-live="polite"
        aria-atomic="true"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          whiteSpace: 'nowrap',
          border: 0,
          pointerEvents: 'none',
        }}
      >
        {staffMoveStatus}
      </div>
    </div>
  );
}

const zoomBtn = {
  ...TYPOGRAPHY.control,
  background: 'rgba(22,33,62,0.85)',
  color: '#ccc',
  border: '1px solid #0f3460',
  padding: '4px 10px',
  borderRadius: 4,
  cursor: 'pointer',
  lineHeight: 1,
  userSelect: 'none',
};

const menuBtn = {
  ...TYPOGRAPHY.control,
  background: '#1a1a2e', color: '#ccc', border: '1px solid #333',
  padding: '6px 12px', borderRadius: 4, cursor: 'pointer', textAlign: 'left',
};
