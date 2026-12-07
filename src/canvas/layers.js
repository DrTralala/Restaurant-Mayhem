import { getDoors, getRestaurantWorld, getDefaultStaffPosition } from '../simulation/world';
import { getPlacementRect } from '../simulation/placement';
import { getCharacterPalette } from './characterAppearance';
import { getServiceItemEmoji } from './serviceItemEmoji';
import { getPlaceSettingPositions } from './tableGeometry';
import { getServiceCounterItemPosition } from './serviceCounterGeometry';
import { getSeatedDisplayGeometry } from './seatedGeometry';
import { getRemainingFraction } from '../simulation/activity';
import { getWashStationCapacity, getWashStationOccupancy, getWashStationUsage } from '../simulation/dishwashing';
import { getDishwasherStats } from '../simulation/dishwasherProgression';
import { getQueueDisplayLayout } from '../simulation/customerQueue';
import { getCustomerConsumptionRemainingFraction } from '../simulation/consumption';
import { getPlaceableDimensions } from '../data/placeables';
import { getCharacterMovementStatus } from '../simulation/movement';
import { getCarriedServiceItemIds } from '../simulation/staffInventory';
import { getStaffVisualActivity, getCustomerVisualActivity } from './characterActivity';
import { drawStickFigure } from './characterFigure';
import { getServiceItemProgress, getStaffTaskRemainingFraction } from '../simulation/staffPerformance';
import { getFoodPatienceFraction } from '../simulation/foodPatience';
import {
  getAmenityGeometry,
  getStaffAmenityDefinition,
  hasStaffAmenityAnchoredResidency,
  isStaffAmenityType,
} from '../data/staffAmenities';
import { getCanvasFont } from '../typography';
import { drawSprite } from './sprites';
import { createRenderIndexes } from './renderIndexes';
import { drawHighTopCounter } from './highTopCounterDrawing';
import { getTableAdmissionMode } from '../simulation/tableLifecycle';

export { drawStickFigure };

const CANVAS_LABEL_FONT = getCanvasFont('compact');
// Counter items sit in two 14px rows, so keep the glyphs within that spacing.
const SERVICE_COUNTER_ITEM_FONT = getCanvasFont('item', 12);
const HIGH_TOP_PLACE_ITEM_FONT = getCanvasFont('item', 10);
const HIGH_TOP_SEATED_FIGURE_SCALE = 0.5;
const HIGH_TOP_MENU = Object.freeze({ width: 18, height: 12, insetX: 1, insetY: 4 });

function labelRect(rect) {
  if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) return null;
  const width = Number.isFinite(rect.w) ? rect.w : rect.width;
  const height = Number.isFinite(rect.h) ? rect.h : rect.height;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { x: rect.x, y: rect.y, w: width, h: height };
}

function labelTextWidth(ctx, text) {
  const measured = typeof ctx.measureText === 'function' ? ctx.measureText(text)?.width : null;
  return Number.isFinite(measured) ? measured : String(text).length * 5;
}

function splitLabelWord(ctx, word, maxWidth) {
  if (labelTextWidth(ctx, word) <= maxWidth) return [word];
  const pieces = [];
  let piece = '';
  for (const character of String(word)) {
    const candidate = piece + character;
    if (piece && labelTextWidth(ctx, candidate) > maxWidth) {
      pieces.push(piece);
      piece = character;
    } else {
      piece = candidate;
    }
  }
  if (piece) pieces.push(piece);
  return pieces.length > 0 ? pieces : [''];
}

function wrapLabelText(ctx, label, maxWidth) {
  const paragraphs = String(label ?? '').split('\n');
  const lines = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.trim() ? paragraph.trim().split(/\s+/) : [''];
    let current = '';
    for (const word of words) {
      for (const piece of splitLabelWord(ctx, word, maxWidth)) {
        const candidate = current ? `${current} ${piece}` : piece;
        if (current && labelTextWidth(ctx, candidate) > maxWidth) {
          lines.push(current);
          current = piece;
        } else {
          current = candidate;
        }
      }
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

/** Draw one readable, centred object label without leaking canvas state. */
export function drawObjectLabel(ctx, label, rect, options = {}) {
  const target = labelRect(rect);
  if (!target || label == null || String(label).trim() === '') return null;

  const padding = Number.isFinite(options.padding) ? Math.max(0, options.padding) : 2;
  const lineHeight = Number.isFinite(options.lineHeight) ? Math.max(9, options.lineHeight) : 10;
  const font = options.font || CANVAS_LABEL_FONT;
  const contrast = options.contrast === 'light';
  const textColour = options.color || options.textColor || (contrast ? '#111' : '#fff');
  ctx.save();
  ctx.font = font;
  const maxWidth = Number.isFinite(options.maxWidth)
    ? Math.max(1, options.maxWidth)
    : options.allowOverflow
      ? Number.POSITIVE_INFINITY
      : Math.max(1, target.w - padding * 2);
  const lines = wrapLabelText(ctx, label, maxWidth);
  const measuredWidth = Math.max(...lines.map(line => labelTextWidth(ctx, line)), 1);
  const boxWidth = options.allowOverflow
    ? Math.max(target.w, measuredWidth + padding * 2)
    : Math.min(target.w, measuredWidth + padding * 2);
  const boxHeight = lines.length * lineHeight + padding * 2;
  const centreX = target.x + target.w / 2;
  const centreY = target.y + target.h / 2;

  ctx.fillStyle = textColour;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const firstLineY = centreY - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, index) => ctx.fillText(line, centreX, firstLineY + index * lineHeight));
  ctx.restore();

  return { lines, x: centreX, y: centreY, width: boxWidth, height: boxHeight };
}

function drawVerticalProgress(ctx, x, y, remaining, {
  fill = '#ffd400',
  track = '#8a6a00',
  height = 14,
} = {}) {
  if (!Number.isFinite(remaining)) return;
  const width = 3;
  const filled = height * Math.min(1, Math.max(0, remaining));
  ctx.save(); ctx.strokeStyle = track; ctx.strokeRect(x, y, width, height);
  ctx.fillStyle = fill; ctx.fillRect(x + 1, y + height - filled, 1, filled); ctx.restore();
}

function drawFoodPatienceMeter(ctx, x, y, remaining, { width = 14, height = 3 } = {}) {
  if (!Number.isFinite(remaining)) return;
  const filled = width * Math.min(1, Math.max(0, remaining));
  ctx.save();
  ctx.fillStyle = '#5a2d20';
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = '#ff9f43';
  ctx.fillRect(x, y, filled, height);
  ctx.restore();
}

function staffProgress(state, staff, movement) {
  const travellingToTask = staff.navigationGoal
    && movement.plan !== 'arrived';
  if (!staff.task || travellingToTask || staff.task.type === 'wash_item') return null;
  return getStaffTaskRemainingFraction(state, staff);
}

function drawMenu(ctx, { x, y, width, height }) {
  const centreX = x + width / 2;
  ctx.save();
  ctx.fillStyle = '#f3e6bd';
  ctx.strokeStyle = '#4d3a1f';
  ctx.lineWidth = 1.5;
  ctx.fillRect(x, y, width, height);
  ctx.strokeRect(x, y, width, height);
  ctx.beginPath();
  ctx.moveTo(centreX, y + 1);
  ctx.lineTo(centreX, y + height - 1);
  ctx.moveTo(x + 3, y + 5);
  ctx.lineTo(centreX - 3, y + 5);
  ctx.moveTo(centreX + 3, y + 5);
  ctx.lineTo(x + width - 3, y + 5);
  ctx.stroke();
  ctx.restore();
}

function getStaffAmenity(residency, indexes) {
  if (residency?.kind !== 'staff_amenity' || residency.amenityId == null) return null;
  return indexes.staffAmenitiesByStringId.get(String(residency.amenityId)) || null;
}

function getStaffAmenityById(amenityId, indexes) {
  if (amenityId == null) return null;
  return indexes.staffAmenitiesByStringId.get(String(amenityId)) || null;
}

function getStaffAmenityAnchor(staff, indexes) {
  const amenity = getStaffAmenity(staff?.movementResidency, indexes);
  if (!amenity) return null;
  const geometry = getAmenityGeometry(amenity);
  const slotIndex = staff.movementResidency.slotIndex;
  const anchor = geometry?.slotAnchors?.[slotIndex] || geometry?.slotAnchors?.[0];
  return anchor ? { amenity, geometry, anchor } : null;
}

function getAmenityActivityRemaining(state, staff, amenity) {
  if (staff?.amenityUse?.phase !== 'occupied') return null;
  const startedAt = staff.amenityUse.activityStartedAt;
  const endAt = getStaffAmenityDefinition(amenity?.type)?.duty === 'pto'
    ? staff.ptoSession?.minimumEndAt ?? staff.amenityUse.activityEndsAt
    : staff.amenityUse.activityEndsAt;
  if (![startedAt, endAt, state.restaurant?.gameTime].every(Number.isFinite)
    || endAt <= startedAt) return null;
  return getRemainingFraction(state.restaurant.gameTime, startedAt, endAt - startedAt);
}

function drawStaffAmenity(ctx, amenity) {
  const geometry = getAmenityGeometry(amenity);
  if (!geometry) return;
  const { x, y, w, h } = geometry.footprint;
  const colours = {
    couch: { fill: '#6d4e71', stroke: '#c18ac6' },
    breakBench: { fill: '#596b45', stroke: '#a7c986' },
    arcade: { fill: '#365b70', stroke: '#74c7d9' },
    bed: { fill: '#8b604e', stroke: '#d6a07c' },
  };
  const colour = colours[amenity.type] || { fill: '#555', stroke: '#aaa' };
  ctx.fillStyle = colour.fill;
  ctx.fillRect(x, y, w, h);
  ctx.save();
  ctx.strokeStyle = colour.stroke;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
  ctx.restore();

  // A small visual cue differentiates the two-seat couch without adding a
  // second fixture record or altering the simulation geometry.
  if (amenity.type === 'couch' && w >= 40 && h >= 20) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y + 2);
    ctx.lineTo(x + w / 2, y + h - 2);
    ctx.stroke();
    ctx.restore();
  }

  if (amenity.type === 'breakBench') {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.beginPath();
    if (w >= h) {
      ctx.moveTo(x + w / 3, y + 2);
      ctx.lineTo(x + w / 3, y + h - 2);
      ctx.moveTo(x + (w * 2) / 3, y + 2);
      ctx.lineTo(x + (w * 2) / 3, y + h - 2);
    } else {
      ctx.moveTo(x + 2, y + h / 3);
      ctx.lineTo(x + w - 2, y + h / 3);
      ctx.moveTo(x + 2, y + (h * 2) / 3);
      ctx.lineTo(x + w - 2, y + (h * 2) / 3);
    }
    ctx.stroke();
    ctx.restore();
  }

  const label = getStaffAmenityDefinition(amenity.type)?.label || amenity.type;
  drawObjectLabel(ctx, label, geometry.footprint, {
    allowOverflow: true,
  });
}

export function drawFloorLayer(ctx, state, camera, sprites = {}) {
  const { restaurant } = state;
  const world = getRestaurantWorld(restaurant);

  ctx.fillStyle = '#2d1f0e';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  // Dining area
  ctx.fillStyle = '#2d1f0e';
  ctx.fillRect(world.floorX, world.diningY, world.floorW, world.areaH + 50);

  // Grid lines in dining area
  ctx.strokeStyle = 'rgba(80,80,80,0.3)';
  ctx.lineWidth = 0.5;
  for (let gx = world.floorX + 10; gx < world.floorX + world.floorW; gx += 20) {
    ctx.beginPath();
    ctx.moveTo(gx, world.diningY);
    ctx.lineTo(gx, world.diningY + world.areaH + 50);
    ctx.stroke();
  }
  for (let gy = world.diningY; gy < world.diningY + world.areaH + 50; gy += 20) {
    ctx.beginPath();
    ctx.moveTo(world.floorX + 10, gy);
    ctx.lineTo(world.floorX + world.floorW - 10, gy);
    ctx.stroke();
  }

  // Kitchen area
  ctx.fillStyle = '#333';
  ctx.fillRect(world.floorX, world.kitchenY, world.floorW, 50);

  // Wall
  ctx.strokeStyle = '#555';
  ctx.lineWidth = 3;
  ctx.strokeRect(world.floorX, world.kitchenY, world.floorW, world.floorH);

  // Door gaps in the right wall.
  ctx.fillStyle = '#000000';
  for (const door of getDoors(state)) ctx.fillRect(world.doorX, door.y, 6, 40);

  // Cashier station at the top-right of the dining room.
  for (const cashier of state.cashierStations || []) {
    const dimensions = getPlaceableDimensions('cashierTable');
    const drewSprite = drawSprite(
      ctx, sprites, 'cashier', cashier.x, cashier.y, dimensions.width, dimensions.height, 2,
    );
    if (!drewSprite) {
      ctx.fillStyle = '#5a4a3a';
      ctx.fillRect(cashier.x, cashier.y, dimensions.width, dimensions.height);
      ctx.strokeStyle = '#8a7a6a';
      ctx.strokeRect(cashier.x, cashier.y, dimensions.width, dimensions.height);
      drawObjectLabel(ctx, 'Cashier', {
        x: cashier.x,
        y: cashier.y,
        w: dimensions.width,
        h: dimensions.height,
      });
    }
  }

  // Queue area outside the door.
  ctx.fillStyle = '#252530';
  ctx.fillRect(world.queueX, world.queueY, world.queueW, world.queueH);
  ctx.strokeStyle = '#444';
  ctx.strokeRect(world.queueX, world.queueY, world.queueW, world.queueH);

  ctx.restore();
}

export function drawQueueLayer(ctx, state, camera, renderOptions = {}) {
  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  const layout = getQueueDisplayLayout(state, state.queue || []);
  for (const member of layout.visibleMembers) {
    drawStickFigure(ctx, member.x, member.y - 4, getCharacterPalette(member).figure, {
      id: member.id,
      activity: 'waiting',
      timeMs: renderOptions.timeMs,
      reducedMotion: renderOptions.reducedMotion,
    });
  }

  if (layout.hiddenCount > 0) {
    ctx.fillStyle = '#f0a500';
    ctx.font = getCanvasFont('heading');
    ctx.textAlign = 'center';
    ctx.fillText(`+${layout.hiddenCount}`, layout.overflowLabelPosition.x, layout.overflowLabelPosition.y);
  }

  ctx.restore();
}

export function drawFurnitureLayer(ctx, state, camera, sprites = {}, indexes = createRenderIndexes(state)) {
  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  for (const table of state.tables) {
    if (table.highTopCounterId != null) continue;
    const tx = table.x;
    const ty = table.y;
    const spriteKey = table.status === 'dirty' ? 'tableDirty' : 'table';
    const drewSprite = drawSprite(ctx, sprites, spriteKey, tx, ty, 40, 40);
    if (!drewSprite) {
      const tableColor = table.status === 'dirty' ? '#663333' : '#6b5b3a';
      ctx.fillStyle = tableColor;
      ctx.fillRect(tx, ty, 40, 40);
    }
  }

  for (const counter of state.highTopCounters || []) {
    drawHighTopCounter(ctx, counter, state.tables, sprites);
  }

  // Standalone chairs are independently movable and rotatable.
  for (const chair of state.chairs) {
    if (chair.highTopCounterId != null) continue;
    const rot = Number.isInteger(chair.rotation)
      ? ((chair.rotation % 4) + 4) % 4
      : 0;
    const drewSprite = drawSprite(
      ctx, sprites, 'chair', chair.x, chair.y, 20, 20, rot + 2,
    );
    if (!drewSprite) {
      ctx.fillStyle = '#5a4a30';
      ctx.fillRect(chair.x, chair.y, 20, 20);
    }
  }

  // Keep the admission status visible above linked chairs that can overlap its label.
  for (const table of state.tables) {
    const admissionMode = getTableAdmissionMode(table);
    if (admissionMode === 'open') continue;
    const marker = admissionMode === 'held' ? 'Hold' : 'Book';
    const label = admissionMode === 'held' ? 'Seating held' : 'Bookings only';
    const colour = admissionMode === 'held' ? '#ffd166' : '#9ed5ff';
    if (table.highTopCounterId != null) {
      ctx.save();
      ctx.fillStyle = '#2b2116';
      ctx.fillRect(table.x, table.y, 20, 20);
      drawObjectLabel(ctx, marker, { x: table.x, y: table.y, w: 20, h: 20 }, {
        font: getCanvasFont('compact', 7),
        lineHeight: 8,
        padding: 1,
        color: colour,
      });
      ctx.restore();
      continue;
    }
    ctx.save();
    ctx.fillStyle = '#2b2116';
    ctx.fillRect(table.x - 12, table.y - 12, 64, 12);
    ctx.fillStyle = colour;
    ctx.font = getCanvasFont('compact');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, table.x + 20, table.y - 6);
    ctx.restore();
  }

  for (const station of state.kitchenStations || []) {
    const eq = station.equipmentId
      ? indexes.equipmentById.get(station.equipmentId)
      : null;
    const stationHasFood = indexes.foodKitchenStationIds.has(station.id);
    const spriteKey = eq?.type === 'toaster'
      ? 'toaster'
      : eq?.type === 'oven'
        ? (stationHasFood ? 'ovenInUse' : 'oven')
        : !eq ? 'drinksDispenser' : null;
    const drewSprite = spriteKey
      ? drawSprite(ctx, sprites, spriteKey, station.x, station.y, 40, 40,
        spriteKey === 'drinksDispenser' ? 2 : 0)
      : false;

    if (!drewSprite) {
      ctx.fillStyle = '#555';
      ctx.fillRect(station.x, station.y, 40, 40);
      if (eq) {
        ctx.fillStyle = '#888';
        ctx.fillRect(station.x + 5, station.y + 5, 30, 30);
        drawObjectLabel(ctx, eq.name, { x: station.x + 2, y: station.y + 2, w: 36, h: 36 }, {
          allowOverflow: true,
        });
      } else {
        drawObjectLabel(ctx, 'Drinks\nDispenser', { x: station.x, y: station.y, w: 40, h: 40 });
      }
    }
  }

  // Service tables (long counter between kitchen and dining)
  for (const st of state.serviceTables || []) {
    const dimensions = getPlaceableDimensions('serviceTable', st.rotation);
    const drewSprite = drawSprite(
      ctx,
      sprites,
      'serviceCounter',
      st.x,
      st.y,
      dimensions.width,
      dimensions.height,
      (Number.isInteger(st.rotation) ? st.rotation : 0) + 2,
    );
    if (!drewSprite) {
      ctx.fillStyle = '#4a6a4a';
      ctx.fillRect(st.x, st.y, dimensions.width, dimensions.height);
      drawObjectLabel(ctx, 'Service counter', {
        x: st.x,
        y: st.y,
        w: dimensions.width,
        h: dimensions.height,
      });
    }
  }

  for (const amenity of state.staffAmenities || []) drawStaffAmenity(ctx, amenity);

  ctx.font = getCanvasFont('label');
  for (const dirt of state.floorDirt || []) {
    if (Number.isFinite(dirt.x) && Number.isFinite(dirt.y)) ctx.fillText('💦', dirt.x - 5, dirt.y + 5);
  }
  for (const station of state.washStations || []) {
    const w = station.w || 40, h = station.h || 40;
    const items = (indexes.serviceItemsByWashStationId.get(station.id) || [])
      .filter(item => ['queued_for_wash', 'washing'].includes(item.state));
    const spriteKey = station.type === 'automatic'
      ? 'dishwasher'
      : items.length > 0 ? 'sinkWithDirtyDishes' : 'sink';
    const drewSprite = drawSprite(ctx, sprites, spriteKey, station.x, station.y, w, h);

    if (!drewSprite) {
      ctx.fillStyle = station.type === 'automatic' ? '#536b75' : '#466b62';
      ctx.fillRect(station.x, station.y, w, h);
      ctx.save();
      ctx.strokeStyle = '#9ab0aa';
      ctx.lineWidth = 1;
      ctx.strokeRect(station.x + 0.5, station.y + 0.5, w - 1, h - 1);
      ctx.restore();
      drawObjectLabel(ctx, station.type === 'automatic' ? 'Dish\nwasher' : 'Sink', {
        x: station.x, y: station.y, w, h,
      });
    }

    ctx.save();
    ctx.fillStyle = '#fff';
    ctx.font = getCanvasFont('compact');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const usage = station.type === 'automatic' ? getWashStationUsage(state, station) : null;
    const occupancy = usage
      ? usage.deposited
      : getWashStationOccupancy(state, station, {
        includeReservations: station.type !== 'automatic',
      });
    ctx.fillText(`${occupancy} / ${getWashStationCapacity(station)}`,
      station.x + w / 2, station.y + h + 10);
    if (usage?.incoming > 0) {
      ctx.fillText(`+${usage.incoming} incoming`, station.x + w / 2, station.y + h + 20);
    }
    ctx.restore();
    const active = items.find(item => item.state === 'washing');
    if (active) {
      const remaining = station.type === 'automatic'
        ? getRemainingFraction(
          state.restaurant?.gameTime,
          active.washStartedAt,
          getDishwasherStats(Number.isInteger(station.level) ? station.level : 1)?.secondsPerDish,
        )
        : getServiceItemProgress(state, active)?.remaining;
      drawVerticalProgress(ctx, station.x + w + 2, station.y + 18, remaining);
    }
  }

  for (const item of Array.isArray(state.serviceItems) ? state.serviceItems : []) {
    if (item.kind === 'drink' && item.state === 'preparing') {
      const station = indexes.kitchenStationsById.get(item.stationId);
      if (!station || station.equipmentId != null
        || !Number.isFinite(station.x) || !Number.isFinite(station.y)) continue;
      ctx.fillStyle = '#fff';
      ctx.font = getCanvasFont('item');
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        getServiceItemEmoji(item, state.dishes || [], indexes.dishesById),
        station.x + 20,
        station.y - 10,
      );
      ctx.restore();
      continue;
    }
    const kitchenDish = item.kind === 'dish'
      && ['preparing', 'ready'].includes(item.state)
      && indexes.kitchenStationIds.has(item.stationId);
    if (!kitchenDish && !['on_service', 'delivered', 'dirty_at_table'].includes(item.state)
      || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    ctx.fillStyle = '#fff';
    ctx.font = getCanvasFont('item');
    if (kitchenDish) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(getServiceItemEmoji(item, state.dishes || [], indexes.dishesById), item.x, item.y);
      ctx.restore();
      continue;
    }
    if (['delivered', 'dirty_at_table'].includes(item.state)) {
      const customer = indexes.customersById.get(item.customerId);
      const chair = customer
        && indexes.chairsByIdAndTableId.get(customer.chairId)?.get(customer.tableId);
      const table = customer && indexes.tablesById.get(customer.tableId);
      if (!customer || !chair || !table) continue;
      const kinds = indexes.deliveredKindsByCustomerId.get(item.customerId) || [];
      const position = getPlaceSettingPositions(table, chair, kinds)[item.kind];
      if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
        ctx.save();
        if (table.highTopCounterId != null) ctx.font = HIGH_TOP_PLACE_ITEM_FONT;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(getServiceItemEmoji(item, state.dishes || [], indexes.dishesById), position.x, position.y);
        ctx.restore();
      }
      continue;
    }
    const counter = indexes.serviceTablesById.get(item.serviceTableId);
    const position = getServiceCounterItemPosition(counter, item.serviceSlotIndex) || item;
    ctx.save();
    ctx.font = SERVICE_COUNTER_ITEM_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getServiceItemEmoji(item, state.dishes || [], indexes.dishesById), position.x, position.y);
    ctx.restore();
  }

  ctx.restore();
}

export function drawPlacementPreview(ctx, state, camera, placement) {
  const rect = getPlacementRect(
    placement?.itemType,
    placement?.x,
    placement?.y,
    placement?.rotation,
  );
  if (!rect) return;

  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  const valid = placement.valid;
  if (placement.itemType === 'highTopCounter') drawHighTopCounter(ctx, placement);
  ctx.fillStyle = valid ? 'rgba(70,200,110,0.45)' : 'rgba(220,70,70,0.45)';
  ctx.strokeStyle = valid ? 'rgba(70,200,110,0.9)' : 'rgba(220,70,70,0.9)';
  ctx.lineWidth = 2 / camera.zoom;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

  if (placement.itemType === 'cashierTable') {
    drawObjectLabel(ctx, 'Cashier', rect);
  } else if (placement.itemType === 'serviceTable') {
    drawObjectLabel(ctx, 'Service counter', rect);
  } else if (placement.itemType === 'equipmentStation') {
    const equipment = (state.equipment || []).find(candidate => candidate.id === placement.equipmentId);
    if (equipment) {
      drawObjectLabel(ctx, equipment.name, rect, {
        allowOverflow: true,
      });
    }
  } else if (placement.itemType === 'kitchenStation') {
    drawObjectLabel(ctx, 'Drinks\nDispenser', rect);
  } else if (placement.itemType === 'automaticDishwasher') {
    drawObjectLabel(ctx, 'Dish\nwasher', rect);
  } else if (placement.itemType === 'manualSink') {
    drawObjectLabel(ctx, 'Sink', rect);
  } else if (isStaffAmenityType(placement.itemType)) {
    const label = getStaffAmenityDefinition(placement.itemType)?.label
      || placement.itemType[0].toUpperCase() + placement.itemType.slice(1);
    drawObjectLabel(ctx, label, rect, {
      allowOverflow: true,
    });
  }

  ctx.restore();
}

export function drawStaffLayer(ctx, state, camera, renderOptions = {}) {
  const indexes = renderOptions.indexes || createRenderIndexes(state);
  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  const renderedStaff = [];
  for (const [index, s] of (state.staff || []).entries()) {
    const movement = getCharacterMovementStatus(state, s.id, indexes.actorsByStringId);
    const hasCoords = Number.isFinite(s.x) && Number.isFinite(s.y);
    const pos = hasCoords
      ? { x: s.x, y: s.y }
      : getDefaultStaffPosition(s.role, index, state, s.id);
    const residency = getStaffAmenityAnchor(s, indexes);
    const amenity = residency?.amenity || getStaffAmenityById(s.amenityUse?.amenityId, indexes);
    const amenityDefinition = getStaffAmenityDefinition(residency?.amenity?.type);
    const leavingAmenity = s.dutyPhase === 'exiting' && movement.motion === 'traversing';
    const isResident = Boolean(residency
      && !leavingAmenity
      && s.amenityUse?.phase === 'occupied'
      && hasStaffAmenityAnchoredResidency(residency.amenity.type));
    const x = isResident ? residency.anchor.x : pos.x;
    const y = isResident ? residency.anchor.y : pos.y - 4;
    const seated = isResident && amenityDefinition?.posture === 'seated';
    const lying = isResident && amenityDefinition?.posture === 'lying';
    const amenityRotation = isResident
      ? (() => {
        const rotation = ((residency.amenity.rotation || 0) % 4 + 4) % 4;
        if (lying) return rotation % 2 === 0 ? Math.PI / 2 : 0;
        return rotation * (Math.PI / 2);
      })()
      : 0;
    const activity = getStaffVisualActivity(state, s, {
      movement, indexes, seated, lying,
    });
    const walking = activity === 'walking';
    const carrying = getCarriedServiceItemIds(s).length > 0;

    const palette = getCharacterPalette(s);
    drawStickFigure(ctx, x, y, palette.figure, {
      id: s.id,
      seated,
      lying,
      walking,
      carrying,
      activity,
      gesture: renderOptions.gestures?.get(s.id),
      timeMs: renderOptions.timeMs,
      reducedMotion: renderOptions.reducedMotion,
      rotation: amenityRotation,
    });
    const amenityTimer = amenity && s.amenityUse?.phase === 'occupied'
      ? getAmenityActivityRemaining(state, s, amenity)
      : null;
    drawVerticalProgress(ctx, x + 14, y - 7,
      amenityTimer ?? (!isResident ? staffProgress(state, s, movement) : null));

    ctx.fillStyle = palette.staffName;
    ctx.font = getCanvasFont('staff');
    ctx.textAlign = 'center';
    const nearbyNames = renderedStaff.filter(pos => (
      Math.abs(pos.x - x) < 40 && Math.abs(pos.y - y) < 30
    )).length;
    ctx.fillText(s.name, x, y - 14 - nearbyNames * 10);
    ctx.textAlign = 'start';
    renderedStaff.push({ x, y });

    const carriedItems = Array.isArray(state.serviceItems)
      ? getCarriedServiceItemIds(s)
        .map(id => indexes.serviceItemsById.get(id))
        .filter(Boolean)
      : [];
    carriedItems.forEach((carriedItem, carriedIndex) => {
      ctx.fillStyle = '#fff';
      ctx.font = getCanvasFont('item');
      ctx.fillText(
        getServiceItemEmoji(carriedItem, state.dishes || [], indexes.dishesById),
        x + 12 + carriedIndex * 12,
        y - 14,
      );
    });
  }

  ctx.restore();
}

export function drawCustomerLayer(ctx, state, camera, renderOptions = {}) {
  const indexes = renderOptions.indexes || createRenderIndexes(state);
  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  for (const c of state.customers || []) {
    const movement = getCharacterMovementStatus(state, c.id, indexes.actorsByStringId);
    let cx, cy;
    let seatedGeometry = null;
    const table = c.tableId
      ? indexes.tablesById.get(c.tableId)
      : null;
    const chair = c.chairId && table
      ? indexes.chairsByIdAndTableId.get(c.chairId)?.get(c.tableId)
      : null;
    // Deciding to leave does not mean the customer has physically stood up.
    // Keep the chair-sized pose while departure/checkout waits for a route.
    const waitingInChair = ['leaving', 'checkout_queued', 'checkout_moving'].includes(c.state)
      && c.seatResidency?.phase === 'seated'
      && chair && c.x === chair.x + 10 && c.y === chair.y + 10;
    const seated = waitingInChair
      || ['seated', 'ordering', 'eating', 'waiting_for_items', 'waiting_for_party'].includes(c.state);

    if (seated) {
      seatedGeometry = getSeatedDisplayGeometry(chair, table);
      if (seatedGeometry) {
        ({ x: cx, y: cy } = seatedGeometry.figure);
      } else if (Number.isFinite(c.x) && Number.isFinite(c.y)) {
        cx = c.x;
        cy = c.y - 4;
      } else {
        continue;
      }
    } else if (Number.isFinite(c.x) && Number.isFinite(c.y)) {
      cx = c.x;
      cy = c.y - 4;
    } else {
      continue;
    }

    const highTopSeated = Boolean(seated && table?.highTopCounterId != null && chair && seatedGeometry);
    const deciding = (c.state === 'seated' && !c.dishId
      && !c.menuOutcome && c.foodOutcome !== 'cancelled') || c.state === 'ordering';
    const activity = getCustomerVisualActivity(state, c, {
      movement, indexes, seated, timeMs: renderOptions.timeMs,
      reducedMotion: renderOptions.reducedMotion,
    });
    ctx.save();
    ctx.globalAlpha = c.state === 'leaving' && c.exitPhase === 'fading'
      ? Math.max(0, 1 - (c.exitFadeProgress || 0))
      : 1;
    drawStickFigure(ctx, cx, cy, getCharacterPalette(c).figure, {
      seated,
      scale: seated ? (highTopSeated ? HIGH_TOP_SEATED_FIGURE_SCALE : 0.7) : 1,
      rotation: 0,
      walking: activity === 'walking',
      activity,
      id: c.id,
      timeMs: renderOptions.timeMs,
      reducedMotion: renderOptions.reducedMotion,
    });
    if (deciding && seatedGeometry) {
      const menu = highTopSeated
        ? {
          x: table.x + HIGH_TOP_MENU.insetX,
          y: table.y + HIGH_TOP_MENU.insetY,
          width: HIGH_TOP_MENU.width,
          height: HIGH_TOP_MENU.height,
        }
        : seatedGeometry.menu;
      drawMenu(ctx, menu);
    }
    // Head radius plus half its stroke, then a three-unit gap and meter height.
    const foodPatience = getFoodPatienceFraction(c, state.restaurant?.gameTime);
    if (highTopSeated) {
      drawFoodPatienceMeter(ctx, chair.x + 5, chair.y + 17, foodPatience, { width: 10, height: 2 });
    } else {
      drawFoodPatienceMeter(ctx, cx - 7, cy - 5 * (seated ? 0.7 : 1) - 3 - 3, foodPatience);
    }
    const consuming = c.state === 'eating'
      && (!c.navigationGoal || movement.plan === 'arrived');
    const consumptionRemaining = consuming
      ? getCustomerConsumptionRemainingFraction(
        c,
        indexes.serviceItemsByCustomerId.get(c.id) || [],
        state.restaurant?.gameTime,
      )
      : null;
    if (highTopSeated) {
      drawVerticalProgress(ctx, chair.x + 16, chair.y + 6, consumptionRemaining, { height: 8 });
    } else {
      drawVerticalProgress(ctx, cx + 14, cy - 7, consumptionRemaining);
    }
    ctx.restore();
  }

  ctx.restore();
}

export function drawSelectionLayer(ctx, state, camera, selectedItems = []) {
  if (!selectedItems.length) return;
  const selectedTables = new Set(selectedItems.filter(item => item.type === 'table').map(item => item.id));
  const selectedChairs = new Set(selectedItems.filter(item => item.type === 'chair').map(item => item.id));
  const selectedWashStations = new Set(selectedItems.filter(item => item.type === 'washStation').map(item => item.id));
  const selectedAmenities = new Set(selectedItems
    .filter(item => item.type === 'staffAmenity').map(item => item.id));

  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.strokeStyle = '#f0a500';
  ctx.lineWidth = 2 / camera.zoom;
  for (const table of state.tables) {
    if (selectedTables.has(table.id)) ctx.strokeRect(table.x - 3, table.y - 3, 46, 46);
  }
  for (const chair of state.chairs) {
    if (selectedChairs.has(chair.id)) ctx.strokeRect(chair.x - 3, chair.y - 3, 26, 26);
  }
  for (const station of state.washStations || []) {
    if (selectedWashStations.has(station.id)) ctx.strokeRect(station.x - 3, station.y - 3, 46, 46);
  }
  for (const amenity of state.staffAmenities || []) {
    if (!selectedAmenities.has(amenity.id)) continue;
    const footprint = getAmenityGeometry(amenity)?.footprint;
    if (footprint) {
      ctx.strokeRect(footprint.x - 3, footprint.y - 3, footprint.w + 6, footprint.h + 6);
    }
  }
  ctx.restore();
}
