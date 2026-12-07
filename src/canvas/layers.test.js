import { describe, expect, it } from 'vitest';
import { drawStaffLayer, drawCustomerLayer, drawFloorLayer, drawFurnitureLayer, drawPlacementPreview, drawQueueLayer } from './layers';
import * as characterFigure from './characterFigure';
import { updateStaff } from '../simulation/staff';
import { processKitchen } from '../simulation/kitchen';
import { getDishwasherStats } from '../simulation/dishwasherProgression';
import { getPlaceSettingPositions } from './tableGeometry';
import { recordSeatResidency } from '../simulation/movement/seatedDeparture';
import { expireFoodPatience, startFoodPatience } from '../simulation/foodPatience';
import { createRenderIndexes } from './renderIndexes';
import { getServiceCounterItemPosition } from './serviceCounterGeometry';
import { getCustomerConsumptionRemainingFraction } from '../simulation/consumption';
import { getRemainingFraction } from '../simulation/activity';
import { createCounterTestState } from '../state/highTopCounter.testSupport';
import { getHighTopCounterGeometry } from '../data/highTopCounters';
import { createDishOrderSnapshot, getResolvedDish } from '../simulation/cookbook';
import { withOwnedAuthoredDishes } from '../simulation/menuTestFixtures';

function withAuthoredDishOrderSnapshots(state) {
  const authored = withOwnedAuthoredDishes(state);
  const serviceItems = (authored.serviceItems || []).map(item => {
    if (item.kind !== 'dish' || item.menuItemId == null || Object.hasOwn(item, 'dishOrderSnapshot')) {
      return item;
    }
    const dish = getResolvedDish(authored, item.menuItemId);
    if (!dish) throw new Error(`Missing owned authored test dish ${item.menuItemId}`);
    const owner = (authored.customers || []).find(customer => customer.id === item.customerId);
    const snapshot = Object.freeze(createDishOrderSnapshot(dish, {
      serviceItemId: item.id,
      orderedAt: Number.isFinite(owner?.orderTime) ? owner.orderTime
        : Number.isFinite(authored.restaurant?.gameTime) ? authored.restaurant.gameTime : 0,
    }));
    return { ...item, dishOrderSnapshot: snapshot };
  });
  const customers = (authored.customers || []).map(customer => {
    const item = serviceItems.find(candidate => candidate.kind === 'dish'
      && candidate.customerId === customer.id && candidate.dishOrderSnapshot);
    if (!item || Object.hasOwn(customer, 'dishOrderSnapshot')) return customer;
    return {
      ...customer,
      ...(customer.foodOutcome === 'cancelled' && customer.dishId == null
        ? {} : { dishId: item.menuItemId }),
      dishOrderSnapshot: Object.freeze({ ...item.dishOrderSnapshot }),
    };
  });
  return { ...authored, customers, serviceItems };
}

describe('high top counter drawing', () => {
  it.each([0, 1, 2, 3])('draws one continuous surface and four chairs at rotation %s', rotation => {
    const state = createCounterTestState(rotation);
    state.tables[1].status = 'dirty';
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });
    const geometry = getHighTopCounterGeometry(state.highTopCounters[0]);
    expect(ctx._calls.rects.filter(rect => rect.w === 40 && rect.h === 40)).toHaveLength(0);
    expect(ctx._calls.rects.filter(rect => JSON.stringify(rect) === JSON.stringify(geometry.countertop))).toHaveLength(1);
    for (const { chair } of geometry.places) {
      expect(ctx._calls.rects).toContainEqual({ x: chair.x, y: chair.y, w: 20, h: 20 });
    }
    const dirty = ctx._calls.rectColours.filter(rect => rect.colour === '#663333');
    expect(dirty).toEqual([{ ...geometry.places[1].table, colour: '#663333' }]);
  });

  it.each([0, 1, 2, 3])('shows the chair side in placement previews at rotation %s', rotation => {
    const ctx = recordCtx();
    drawPlacementPreview(ctx, {}, { x: 0, y: 0, zoom: 1 }, {
      itemType: 'highTopCounter', x: 300, y: 300, rotation, valid: true,
    });
    const geometry = getHighTopCounterGeometry({ x: 300, y: 300, rotation });
    expect(ctx._calls.rects).toContainEqual(geometry.countertop);
    for (const { chair } of geometry.places) {
      expect(ctx._calls.rects).toContainEqual({ x: chair.x, y: chair.y, w: 20, h: 20 });
    }
  });

  it.each([0, 1, 2, 3])('renders paired clean and dirty food glyphs within the counter place at rotation %s', rotation => {
    const state = createCounterTestState(rotation);
    const table = state.tables[0];
    const chair = state.chairs[0];
    state.customers = [{ id: 'guest', tableId: table.id, chairId: chair.id }];
    state.dishes = [{ id: 'bread', base: 'Bread' }];
    state.serviceItems = [
      { id: 'food', customerId: 'guest', kind: 'dish', menuItemId: 'bread', state: 'delivered', x: 0, y: 0 },
      { id: 'drink', customerId: 'guest', kind: 'drink', menuItemId: 'water', state: 'dirty_at_table', x: 0, y: 0 },
    ];
    const ctx = recordCtx();

    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });

    const glyphs = ctx._calls.texts.filter(call => ['🍞', '🥛'].includes(call.text));
    expect(glyphs).toHaveLength(2);
    for (const glyph of glyphs) {
      expect(glyph.font).toContain('10px');
      expect(glyph.textAlign).toBe('center');
      expect(glyph.textBaseline).toBe('middle');
      expect(glyph.x - 5).toBeGreaterThanOrEqual(table.x);
      expect(glyph.x + 5).toBeLessThanOrEqual(table.x + 20);
      expect(glyph.y - 5).toBeGreaterThanOrEqual(table.y);
      expect(glyph.y + 5).toBeLessThanOrEqual(table.y + 20);
    }
  });

  it.each([0, 1, 2, 3])('fits the seated counter customer and patience indicator within the stool at rotation %s', rotation => {
    const state = createCounterTestState(rotation);
    const table = state.tables[0];
    const chair = state.chairs[0];
    state.restaurant = { ...state.restaurant, gameTime: 50 };
    state.customers = [{
      id: 'guest', state: 'waiting_for_items', tableId: table.id, chairId: chair.id,
      foodOrderedAt: 0, foodPatienceBudget: 100, foodDeadlineAt: 100, foodOutcome: 'pending',
    }];
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, { x: 0, y: 0, zoom: 1 }, { reducedMotion: true });

    expect(ctx._calls.scales).toContainEqual({ x: 0.5, y: 0.5 });
    const head = ctx._calls.arcs[0];
    expect(head.x).toBe(chair.x + 10);
    expect(head.x - 2).toBeGreaterThanOrEqual(chair.x);
    expect(head.x + 2).toBeLessThanOrEqual(chair.x + 20);
    expect(head.y - 2).toBeGreaterThanOrEqual(chair.y);
    expect(head.y + 2).toBeLessThanOrEqual(chair.y + 20);
    for (const point of [...ctx._calls.moves, ...ctx._calls.lines]) {
      expect(point.x).toBeGreaterThanOrEqual(chair.x);
      expect(point.x).toBeLessThanOrEqual(chair.x + 20);
      expect(point.y).toBeGreaterThanOrEqual(chair.y);
      expect(point.y).toBeLessThanOrEqual(chair.y + 20);
    }
    const patienceTrack = ctx._calls.rectColours.find(rect => rect.colour === '#5a2d20');
    expect(patienceTrack).toEqual({ x: chair.x + 5, y: chair.y + 17, w: 10, h: 2, colour: '#5a2d20' });
  });

  it.each([0, 1, 2, 3])('places the compact counter ordering menu in the assigned 20px table block at rotation %s', rotation => {
    const state = createCounterTestState(rotation);
    const table = state.tables[0];
    const chair = state.chairs[0];
    state.customers = [{
      id: 'guest', state: 'ordering', tableId: table.id, chairId: chair.id, dishId: 'meal',
    }];
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, { x: 0, y: 0, zoom: 1 }, { reducedMotion: true });

    expect(ctx._calls.rectColours).toContainEqual({
      x: table.x + 1, y: table.y + 4, w: 18, h: 12, colour: '#f3e6bd',
    });
  });

  it.each([0, 1, 2, 3])('keeps the counter eating progress indicator in its stool at rotation %s', rotation => {
    const state = createCounterTestState(rotation);
    const table = state.tables[0];
    const chair = state.chairs[0];
    state.restaurant = { ...state.restaurant, gameTime: 10 };
    state.customers = [{
      id: 'guest', state: 'eating', tableId: table.id, chairId: chair.id, foodOutcome: 'delivered',
    }];
    state.serviceItems = [{
      id: 'food', customerId: 'guest', kind: 'dish', state: 'delivered', consumptionStartedAt: 0,
    }];
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, { x: 0, y: 0, zoom: 1 }, { reducedMotion: true });

    const progress = ctx._calls.strokeRects.find(rect => rect.w === 3 && rect.h === 8);
    expect(progress).toEqual({ x: chair.x + 16, y: chair.y + 6, w: 3, h: 8, colour: '#8a6a00' });
  });

  it.each([0, 1, 2, 3])('keeps a seating-hold label inside its counter place at rotation %s', rotation => {
    const state = createCounterTestState(rotation);
    const table = state.tables[0];
    table.admissionHeld = true;
    const ctx = recordCtx();

    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.rectColours).toContainEqual({
      x: table.x, y: table.y, w: 20, h: 20, colour: '#2b2116',
    });
    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
      text: 'Hold', x: table.x + 10, y: table.y + 10, textAlign: 'center', textBaseline: 'middle',
    }));
    expect(ctx._calls.texts.find(call => call.text === 'Hold').font).toContain('7px');
  });
});

function recordCtx(extraCanvas = {}) {
  const calls = {
    arcs: [], texts: [], rects: [], rectColours: [], strokeRects: [],
    fills: [], moves: [], lines: [], strokes: [], images: [],
  };
  let alpha = 1;
  let offsetX = 0;
  let offsetY = 0;
  let figureScale = 1;
  let textAlign = 'start';
  let textBaseline = 'alphabetic';
  const transforms = [];
  const point = (x, y) => ({ x: offsetX + x * figureScale, y: offsetY + y * figureScale });
  return {
    canvas: { height: 600, width: 800, ...extraCanvas },
    save: () => {
      calls.saves = (calls.saves || 0) + 1;
      transforms.push([offsetX, offsetY, figureScale, textAlign, textBaseline]);
    },
    restore: () => {
      calls.restores = (calls.restores || 0) + 1;
      [offsetX, offsetY, figureScale, textAlign, textBaseline] = transforms.pop();
    },
    translate: (x, y) => { offsetX += x; offsetY += y; },
    rotate: radians => {
      calls.rotations = [...(calls.rotations || []), radians];
    },
    scale: (x, y) => { calls.scales = [...(calls.scales || []), { x, y }]; figureScale *= x; },
    measureText: (text) => ({ width: String(text).length }),
    beginPath: () => {},
    moveTo: (x, y) => calls.moves.push(point(x, y)),
    lineTo: (x, y) => calls.lines.push(point(x, y)),
    stroke() { calls.strokes.push({ colour: this.strokeStyle }); },
    fillStyle: '',
    get globalAlpha() { return alpha; },
    set globalAlpha(value) { alpha = value; },
    font: '',
    get textAlign() { return textAlign; },
    set textAlign(value) { textAlign = value; },
    get textBaseline() { return textBaseline; },
    set textBaseline(value) { textBaseline = value; },
    lineWidth: 1,
    arc: (x, y, r, start, end) => calls.arcs.push({ ...point(x, y), r, start, end, alpha }),
    fill: () => calls.fills.push({}),
    fillRect(x, y, w, h) {
      const rect = { ...point(x, y), w: w * figureScale, h: h * figureScale };
      calls.rects.push(rect);
      calls.rectColours.push({ ...rect, colour: this.fillStyle });
    },
    fillText(text, x, y) {
      calls.texts.push({
        text, x, y, alpha,
        textAlign: this.textAlign,
        textBaseline: this.textBaseline,
        font: this.font,
      });
    },
    strokeRect(x, y, w, h) {
      calls.strokeRects.push({
        ...point(x, y), w: w * figureScale, h: h * figureScale, colour: this.strokeStyle,
      });
    },
    drawImage(image, ...args) {
      if (args.length === 4) {
        const [x, y, w, h] = args;
        calls.images.push({ image, x, y, w, h });
      } else {
        const [sourceX, sourceY, sourceWidth, sourceHeight, x, y, w, h] = args;
        calls.images.push({ image, sourceX, sourceY, sourceWidth, sourceHeight, x, y, w, h });
      }
    },
    _calls: calls,
  };
}

function loadedSprite(name) {
  return { name, complete: true, naturalWidth: 100, naturalHeight: 100 };
}

function expectFigureFeet(ctx, x, y, seated = false) {
  const scale = seated ? 0.7 : 1;
  const footY = seated ? 15 : 22;
  expect(ctx._calls.scales).toContainEqual({ x: scale, y: scale });
  expect(ctx._calls.lines).toContainEqual({ x: x - 6 * scale, y: y + footY * scale });
  expect(ctx._calls.lines).toContainEqual({ x: x + 6 * scale, y: y + footY * scale });
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value)) deepFreeze(nested);
  return Object.freeze(value);
}

function withMovementStatuses(state, records) {
  const requests = new Map();
  const statuses = new Map();
  for (const [id, record] of Object.entries(records)) {
    if (record.goal) requests.set(id, { id, goal: record.goal });
    statuses.set(id, record.status);
  }
  return { ...state, movementCoordinator: { requests, statuses } };
}

describe('drawFloorLayer', () => {
  it('uses the restaurant backdrop outside the fitted world instead of black', () => {
    const fills = [];
    const ctx = {
      canvas: { width: 800, height: 600 },
      fillStyle: '',
      font: '',
      lineWidth: 1,
      save: () => {},
      restore: () => {},
      translate: () => {},
      scale: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      strokeRect: () => {},
      fillText: () => {},
      fillRect(x, y, width, height) {
        fills.push({ colour: this.fillStyle, x, y, width, height });
      },
    };

    drawFloorLayer(ctx, {
      restaurant: { expansionLevel: 1 },
      doors: [{ id: 'door1', y: 340, role: 'entrance' }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(fills[0]).toEqual({ colour: '#2d1f0e', x: 0, y: 0, width: 800, height: 600 });
    expect(fills).toContainEqual(expect.objectContaining({ colour: '#000000', width: 6, height: 40 }));
  });

  it('identifies the cashier and renders every purchased doorway', () => {
    const ctx = recordCtx();

    drawFloorLayer(ctx, {
      restaurant: { expansionLevel: 1 },
      doors: [
        { id: 'door1', y: 340, role: 'entrance' },
        { id: 'door2', y: 440, role: 'exit' },
      ],
      cashierStations: [{ id: 'cashier1', x: 800, y: 120, w: 80, h: 40 }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts.map(call => call.text)).toContain('Cashier');
    expect(ctx._calls.texts.map(call => call.text)).not.toContain('QUEUE');
    expect(ctx._calls.rects.filter(rect => rect.w === 6 && rect.h === 40)).toHaveLength(2);
  });

  it('draws the cashier counter in the top-right from state', () => {
    const ctx = recordCtx();

    drawFloorLayer(ctx, {
      restaurant: { expansionLevel: 1 },
      doors: [{ id: 'door1', y: 340, role: 'entrance' }],
      cashierStations: [{ id: 'cashier1', x: 800, y: 120, w: 80, h: 40 }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.rects).toContainEqual({ x: 800, y: 120, w: 40, h: 40 });
    expect(ctx._calls.texts.map(call => call.text)).toContain('Cashier');
  });

  it('uses the supplied cashier sprite when it is loaded', () => {
    const ctx = recordCtx();
    const cashier = loadedSprite('cashier');
    drawFloorLayer(ctx, {
      restaurant: { expansionLevel: 1 },
      doors: [{ id: 'door1', y: 340, role: 'entrance' }],
      cashierStations: [{ id: 'cashier1', x: 800, y: 120, w: 80, h: 40 }],
    }, { x: 0, y: 0, zoom: 1 }, { cashier });

    expect(ctx._calls.images.map(call => call.image)).toContain(cashier);
    expect(ctx._calls.texts.map(call => call.text)).not.toContain('Cashier');
  });
});

describe('food patience head spacing', () => {
  it.each([[true, 1], [false, 1], [true, 2], [false, 2]])('keeps a three-unit gap (seated %s, zoom %s)', (seated, zoom) => {
    const ctx = recordCtx();
    drawCustomerLayer(ctx, {
      restaurant: { gameTime: 25 },
      tables: [{ id: 'table', x: 100, y: 100 }],
      chairs: [{ id: 'chair', tableId: 'table', x: 110, y: 80 }],
      customers: [{ id: 'customer', x: 120, y: 90, tableId: 'table', chairId: 'chair',
        state: seated ? 'waiting_for_items' : 'entering',
        foodOutcome: 'pending', foodOrderedAt: 0, foodPatienceBudget: 100, foodDeadlineAt: 100 }],
    }, { x: 0, y: 0, zoom });
    const meter = ctx._calls.rectColours.find(rect => rect.colour === '#5a2d20');
    const headY = seated ? 85 : 86;
    expect(meter.w).toBe(14 * zoom);
    expect(meter.h).toBe(3 * zoom);
    expect(meter.y + meter.h).toBeCloseTo((headY - 5 * (seated ? 0.7 : 1) - 3) * zoom);
  });
});

describe('drawFurnitureLayer', () => {
  it('preserves first-match reference transcripts while avoiding repeated scene searches', () => {
    const state = {
      restaurant: { gameTime: 30 },
      tables: [
        { id: 'table', x: 100, y: 100 },
        { id: 'table', x: 500, y: 500 },
      ],
      chairs: [
        { id: 'chair', tableId: 'other', x: 700, y: 700 },
        { id: 'chair', tableId: 'table', x: 110, y: 80 },
        { id: 'chair', tableId: 'table', x: 600, y: 600 },
      ],
      customers: [
        { id: 'customer', tableId: 'table', chairId: 'chair' },
        { id: 'customer', tableId: 'missing', chairId: 'missing' },
      ],
      kitchenStations: [{ id: 'kitchen', equipmentId: 'oven', x: 20, y: 20 }],
      equipment: [
        { id: 'oven', type: 'oven', name: 'First oven' },
        { id: 'oven', type: 'toaster', name: 'Duplicate oven' },
      ],
      washStations: [{ id: 'wash', type: 'automatic', level: 1, x: 200, y: 20 }],
      serviceTables: [
        { id: 'counter', x: 300, y: 100 },
        { id: 'counter', x: 600, y: 100 },
      ],
      dishes: [
        { id: 'bread', base: 'Bread' },
        { id: 'bread', base: 'Pasta' },
      ],
      serviceItems: [
        { id: 'kitchen-dish', kind: 'dish', menuItemId: 'bread', state: 'ready', stationId: 'kitchen', x: 30, y: 30 },
        { id: 'invalid-kitchen-dish', kind: 'dish', menuItemId: 'bread', state: 'ready', stationId: 'missing', x: 40, y: 40 },
        { id: 'wash-item', kind: 'dish', washStationId: 'wash', washStartedAt: 0, state: 'washing' },
        { id: 'delivered', customerId: 'customer', kind: 'dish', menuItemId: 'bread', state: 'delivered', x: 0, y: 0 },
        { id: 'dirty-drink', customerId: 'customer', kind: 'drink', menuItemId: 'water', state: 'dirty_at_table', x: 0, y: 0 },
        { id: 'delivered-missing', customerId: 'missing', kind: 'dish', menuItemId: 'bread', state: 'delivered', x: 50, y: 50 },
        { id: 'delivered-nan', customerId: NaN, kind: 'drink', menuItemId: 'water', state: 'delivered', x: 60, y: 60 },
        { id: 'counter-valid', kind: 'dish', menuItemId: 'bread', state: 'on_service', serviceTableId: 'counter', serviceSlotIndex: 0, x: 70, y: 70 },
        { id: 'counter-invalid-slot', kind: 'drink', menuItemId: 'water', state: 'on_service', serviceTableId: 'counter', serviceSlotIndex: 99, x: 80, y: 80 },
        { id: 'counter-missing', kind: 'drink', menuItemId: 'tea', state: 'on_service', serviceTableId: 'missing', serviceSlotIndex: 0, x: 90, y: 90 },
      ],
    };
    const arraysToTrack = [state.tables, state.chairs, state.customers, state.kitchenStations,
      state.equipment, state.washStations, state.serviceTables, state.dishes, state.serviceItems];
    const searchCounts = { find: 0, filter: 0, some: 0 };
    for (const array of arraysToTrack) {
      for (const method of Object.keys(searchCounts)) {
        Object.defineProperty(array, method, {
          configurable: true,
          value(...args) {
            searchCounts[method] += 1;
            return Array.prototype[method].apply(this, args);
          },
        });
      }
    }

    // Independently execute the former per-layer Array.find/filter/some queries.
    const referenceEquipment = state.equipment.find(item => item.id === 'oven');
    const referenceStationFood = state.serviceItems.some(item => item.kind === 'dish'
      && item.stationId === 'kitchen' && ['preparing', 'ready'].includes(item.state));
    const referenceWashItems = state.serviceItems.filter(item => item.washStationId === 'wash'
      && ['queued_for_wash', 'washing'].includes(item.state));
    Object.defineProperty(referenceWashItems, 'find', {
      configurable: true,
      value(...args) {
        searchCounts.find += 1;
        return Array.prototype.find.apply(this, args);
      },
    });
    const referenceActiveWash = referenceWashItems.find(item => item.state === 'washing');
    const referenceDelivered = [];
    const referenceCounters = [];
    for (const item of state.serviceItems) {
      const kitchenDish = item.kind === 'dish'
        && ['preparing', 'ready'].includes(item.state)
        && state.kitchenStations.some(station => station.id === item.stationId);
      if (kitchenDish) {
        state.dishes.find(dish => dish.id === item.menuItemId);
        continue;
      }
      if (!['on_service', 'delivered', 'dirty_at_table'].includes(item.state)) continue;
      if (['delivered', 'dirty_at_table'].includes(item.state)) {
        const customer = state.customers.find(candidate => candidate.id === item.customerId);
        const chair = customer && state.chairs.find(candidate =>
          candidate.id === customer.chairId && candidate.tableId === customer.tableId);
        const table = customer && state.tables.find(candidate => candidate.id === customer.tableId);
        if (!customer || !chair || !table) continue;
        const kinds = [...new Set(state.serviceItems
          .filter(candidate => candidate.customerId === item.customerId
            && ['delivered', 'dirty_at_table'].includes(candidate.state))
          .map(candidate => candidate.kind))];
        const position = getPlaceSettingPositions(table, chair, kinds)[item.kind];
        if (position) {
          referenceDelivered.push({ customer, chair, table, kinds, position });
          if (item.kind !== 'drink') state.dishes.find(dish => dish.id === item.menuItemId);
        }
        continue;
      }
      const counter = state.serviceTables.find(candidate => candidate.id === item.serviceTableId);
      referenceCounters.push({ counter, item });
      if (item.kind !== 'drink') state.dishes.find(dish => dish.id === item.menuItemId);
    }
    const { chair: referenceChair, table: referenceTable, kinds: referenceKinds } = referenceDelivered[0];
    const referenceCounter = referenceCounters[0].counter;
    const referencePlaceSettings = getPlaceSettingPositions(referenceTable, referenceChair, referenceKinds);
    const referenceWashRemaining = getRemainingFraction(
      state.restaurant.gameTime,
      referenceActiveWash.washStartedAt,
      getDishwasherStats(state.washStations[0].level).secondsPerDish,
    );
    const referenceWashFilled = 14 * Math.min(1, Math.max(0, referenceWashRemaining));
    expect(referenceEquipment.name).toBe('First oven');
    expect(referenceStationFood).toBe(true);
    expect(referenceActiveWash.id).toBe('wash-item');
    expect(referenceChair.x).toBe(110);
    expect(referenceTable.x).toBe(100);
    expect(referenceKinds).toEqual(['dish', 'drink']);
    expect(referenceCounter.x).toBe(300);
    const referenceSearchCount = Object.values(searchCounts).reduce((sum, count) => sum + count, 0);
    expect(referenceSearchCount).toBe(22);
    Object.keys(searchCounts).forEach(method => { searchCounts[method] = 0; });

    const indexes = createRenderIndexes(state);
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 }, {}, indexes);

    expect(ctx._calls.texts.map(({ text, x, y, textAlign, textBaseline }) =>
      [text, x, y, textAlign, textBaseline])).toEqual([
      ['First oven', 40, 40, 'center', 'middle'],
      ['Service counter', 360, 120, 'center', 'middle'],
      ['Service counter', 660, 120, 'center', 'middle'],
      ['Dish', 220, 35, 'center', 'middle'],
      ['washer', 220, 45, 'center', 'middle'],
      ['1 / 12', 220, 70, 'center', 'alphabetic'],
      ['🍞', 30, 30, 'center', 'middle'],
      ['🍞', referencePlaceSettings.dish.x, referencePlaceSettings.dish.y, 'center', 'middle'],
      ['🥛', referencePlaceSettings.drink.x, referencePlaceSettings.drink.y, 'center', 'middle'],
      ['🍞', getServiceCounterItemPosition(referenceCounter, 0).x,
        getServiceCounterItemPosition(referenceCounter, 0).y, 'center', 'middle'],
      ['💧', 80, 80, 'center', 'middle'],
      ['🍵', 90, 90, 'center', 'middle'],
    ]);
    expect(ctx._calls.rectColours).toEqual([
      { x: 100, y: 100, w: 40, h: 40, colour: '#6b5b3a' },
      { x: 500, y: 500, w: 40, h: 40, colour: '#6b5b3a' },
      { x: 700, y: 700, w: 20, h: 20, colour: '#5a4a30' },
      { x: 110, y: 80, w: 20, h: 20, colour: '#5a4a30' },
      { x: 600, y: 600, w: 20, h: 20, colour: '#5a4a30' },
      { x: 20, y: 20, w: 40, h: 40, colour: '#555' },
      { x: 25, y: 25, w: 30, h: 30, colour: '#888' },
      { x: 300, y: 100, w: 120, h: 40, colour: '#4a6a4a' },
      { x: 600, y: 100, w: 120, h: 40, colour: '#4a6a4a' },
      { x: 200, y: 20, w: 40, h: 40, colour: '#536b75' },
      { x: 243, y: 38 + 14 - referenceWashFilled, w: 1, h: referenceWashFilled, colour: '#ffd400' },
    ]);
    expect(ctx._calls.strokeRects).toEqual([
      { x: 200.5, y: 20.5, w: 39, h: 39, colour: '#9ab0aa' },
      { x: 242, y: 38, w: 3, h: 14, colour: '#8a6a00' },
    ]);
    expect(ctx._calls.images).toEqual([]);
    expect(searchCounts).toEqual({ find: 0, filter: 0, some: 0 });
    expect(referenceSearchCount).toBeGreaterThan(Object.values(searchCounts).reduce((sum, count) => sum + count, 0));
  });

  it('draws dining tables without visible numbering', () => {
    const ctx = recordCtx();
    ctx.fillText = function fillText(text, x, y) {
      this._calls.texts.push({ text, x, y, colour: this.fillStyle, font: this.font });
    };
    const state = {
      tables: [
        { id: 't1', x: 100, y: 100, status: 'empty' },
        { id: 't2', x: 200, y: 100, status: 'empty' },
        { id: 't3', x: 300, y: 100, status: 'empty' },
      ],
       chairs: [], kitchenStations: [], serviceTables: [], serviceItems: [], equipment: [], dishes: [],
    };

    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.rects).toContainEqual({ x: 100, y: 100, w: 40, h: 40 });
    expect(ctx._calls.rects).toContainEqual({ x: 200, y: 100, w: 40, h: 40 });
    expect(ctx._calls.rects).toContainEqual({ x: 300, y: 100, w: 40, h: 40 });
    expect(ctx._calls.texts.some(call => /Table \d|Chair \d/.test(call.text))).toBe(false);
  });

  it('draws a visible seating-held marker only for tables with an active hold', () => {
    const ctx = recordCtx();
    ctx.fillText = function fillText(text, x, y) {
      this._calls.texts.push({ text, x, y, colour: this.fillStyle, font: this.font });
    };
    const state = {
      tables: [
        { id: 'held', x: 100, y: 100, status: 'empty', admissionHeld: true },
        { id: 'booked', x: 200, y: 100, status: 'empty', admissionMode: 'bookings-only', admissionHeld: false },
        { id: 'open', x: 300, y: 100, status: 'empty', admissionHeld: false },
      ],
      chairs: [], kitchenStations: [], serviceTables: [], serviceItems: [], equipment: [], dishes: [],
    };

    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts.filter(call => call.text === 'Seating held')).toHaveLength(1);
    expect(ctx._calls.texts.find(call => call.text === 'Seating held')).toMatchObject({ x: 120, y: 94 });
    expect(ctx._calls.texts.filter(call => call.text === 'Bookings only')).toHaveLength(1);
    expect(ctx._calls.texts.find(call => call.text === 'Bookings only')).toMatchObject({ x: 220, y: 94 });
  });

  it('draws the seating-held marker after a linked top chair that overlaps it', () => {
    const ctx = recordCtx();
    const drawOrder = [];
    const fillText = ctx.fillText.bind(ctx);
    const fillRect = ctx.fillRect.bind(ctx);
    ctx.fillText = function recordMarker(text, x, y) {
      if (text === 'Seating held') drawOrder.push('marker');
      fillText(text, x, y);
    };
    ctx.fillRect = function recordTopChair(x, y, width, height) {
      if (x === 110 && y === 80 && width === 20 && height === 20) {
        drawOrder.push('top-chair');
      }
      fillRect(x, y, width, height);
    };
    const state = {
      tables: [{ id: 'held', x: 100, y: 100, status: 'empty', admissionHeld: true }],
      chairs: [{ id: 'top', tableId: 'held', x: 110, y: 80, rotation: 0 }],
      kitchenStations: [], serviceTables: [], serviceItems: [], equipment: [], dishes: [],
    };

    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });

    expect(drawOrder).toEqual(['top-chair', 'marker']);
  });

  it('draws dining furniture and a rotated service counter from loaded sprites', () => {
    const ctx = recordCtx();
    const table = loadedSprite('table');
    const chair = loadedSprite('chair');
    const serviceCounter = loadedSprite('serviceCounter');

    drawFurnitureLayer(ctx, {
      tables: [{ id: 't1', x: 100, y: 100, status: 'empty' }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 110, y: 80, rotation: 2 }],
      kitchenStations: [], equipment: [], serviceItems: [], washStations: [], dishes: [],
      serviceTables: [{ id: 'st1', x: 300, y: 120, rotation: 1 }],
    }, { x: 0, y: 0, zoom: 1 }, { table, chair, serviceCounter });

    expect(ctx._calls.images.map(call => call.image)).toEqual(expect.arrayContaining([
      table, chair, serviceCounter,
    ]));
    expect(ctx._calls.texts.some(call => /^[↑→↓←]$/.test(call.text))).toBe(false);
  });

  it('uses dirty and clean table artwork without occupancy or dirt overlays', () => {
    const ctx = recordCtx();
    const table = loadedSprite('table');
    const tableDirty = loadedSprite('tableDirty');
    const chair = loadedSprite('chair');

    drawFurnitureLayer(ctx, {
      tables: [
        { id: 'dirty', x: 100, y: 100, status: 'dirty' },
        { id: 'occupied', x: 200, y: 100, status: 'occupied' },
      ],
      chairs: [{ id: 'ch1', tableId: 'dirty', x: 110, y: 80, rotation: 3 }],
      kitchenStations: [], serviceTables: [], serviceItems: [], equipment: [], dishes: [],
    }, { x: 0, y: 0, zoom: 1 }, { table, tableDirty, chair });

    expect(ctx._calls.images.map(call => call.image)).toEqual([tableDirty, table, chair]);
    expect(ctx._calls.rectColours).toEqual([]);
    expect(ctx._calls.texts.some(call => /^[↑→↓←]$/.test(call.text))).toBe(false);
  });

  it('keeps dirty tables drawable when their artwork is unavailable', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [{ id: 'dirty', x: 100, y: 100, status: 'dirty' }],
      chairs: [], kitchenStations: [], serviceTables: [], equipment: [], serviceItems: [], dishes: [],
    }, { x: 0, y: 0, zoom: 1 }, { table: loadedSprite('table') });

    expect(ctx._calls.images).toEqual([]);
    expect(ctx._calls.rectColours).toContainEqual({
      x: 100, y: 100, w: 40, h: 40, colour: '#663333',
    });
  });

  it('uses the same clean fallback for empty and occupied tables', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: ['empty', 'occupied'].map((status, i) => ({ id: status, status, x: i * 100, y: 100 })),
      chairs: [], kitchenStations: [], serviceTables: [], serviceItems: [],
    }, { x: 0, y: 0, zoom: 1 });
    expect(ctx._calls.rectColours.map(rect => rect.colour)).toEqual(['#6b5b3a', '#6b5b3a']);
  });

  it.each([0, 1, 2, 3])('centres upright food and drink on counter worktop at rotation %s', rotation => {
    const ctx = recordCtx();
    const offsets = [
      [[84, 28], [68, 28], [52, 28], [36, 28], [84, 14], [68, 14], [52, 14], [36, 14]],
      [[12, 84], [12, 68], [12, 52], [12, 36], [26, 84], [26, 68], [26, 52], [26, 36]],
      [[36, 12], [52, 12], [68, 12], [84, 12], [36, 26], [52, 26], [68, 26], [84, 26]],
      [[28, 36], [28, 52], [28, 68], [28, 84], [14, 36], [14, 52], [14, 68], [14, 84]],
    ];
    const serviceItems = Array.from({ length: 8 }, (_, i) => ({
      id: `item${i}`, kind: i % 2 ? 'drink' : 'dish', dishId: 'toast',
      state: 'on_service', serviceTableId: 'counter', serviceSlotIndex: i, x: 110, y: 110,
    }));
    const before = structuredClone(serviceItems);
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [],
      serviceTables: [{ id: 'counter', x: 100, y: 100, rotation }], serviceItems,
      dishes: [{ id: 'toast', emoji: '🍞' }],
    }, { x: 0, y: 0, zoom: 1 }, { serviceCounter: loadedSprite('counter') });
    expect(ctx._calls.texts).toEqual(offsets[rotation].map(([x, y]) => expect.objectContaining({
      x: 100 + x, y: 100 + y, textAlign: 'center', textBaseline: 'middle',
    })));
    const positions = ctx._calls.texts.map(({ x, y }) => `${x},${y}`);
    expect(new Set(positions).size).toBe(8);
    expect(serviceItems).toEqual(before);
  });

  it.each([undefined, -1, 8, 1.5])('centres counter items at stored points for invalid slot %s', serviceSlotIndex => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [],
      serviceTables: [{ id: 'counter', x: 100, y: 100 }],
      serviceItems: [{ id: 'item', state: 'on_service', kind: 'drink', serviceTableId: 'counter', serviceSlotIndex, x: 115, y: 125 }],
    }, { x: 0, y: 0, zoom: 1 }, { serviceCounter: loadedSprite('counter') });
    expect(ctx._calls.texts).toEqual([expect.objectContaining({ x: 115, y: 125, textAlign: 'center', textBaseline: 'middle' })]);
  });

  it('rotates bare-station drinks dispenser artwork by 180 degrees', () => {
    const ctx = recordCtx();
    const drinksDispenser = loadedSprite('drinksDispenser');
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [], serviceItems: [], equipment: [], dishes: [],
      kitchenStations: [{ id: 'bare', equipmentId: null, x: 100, y: 120 }],
    }, { x: 0, y: 0, zoom: 1 }, { drinksDispenser });

    expect(ctx._calls.images).toEqual([expect.objectContaining({ image: drinksDispenser, w: 40, h: 40 })]);
    expect(ctx._calls.rotations).toEqual([Math.PI]);
    expect(ctx._calls.texts).toEqual([]);
  });

  it.each([
    [undefined, Math.PI], [0, Math.PI], [1, 3 * Math.PI / 2], [2, 0], [3, Math.PI / 2],
  ])('corrects service counter artwork at rotation %s without changing dimensions', (rotation, radians) => {
    const ctx = recordCtx();
    const serviceCounter = loadedSprite('serviceCounter');
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], equipment: [], dishes: [], serviceItems: [],
      serviceTables: [{ id: 'counter', x: 300, y: 120, rotation }],
    }, { x: 0, y: 0, zoom: 1 }, { serviceCounter });

    expect(ctx._calls.rotations).toEqual([radians]);
    expect(ctx._calls.images).toEqual([expect.objectContaining({ image: serviceCounter, w: 120, h: 40 })]);
  });

  it('draws on-service items at stored positions and skips delivered items without ownership geometry', () => {
    const ctx = recordCtx();
    const state = {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [],
      dishes: [{ id: 'toast', base: 'Bread' }],
      serviceItems: [
        { id: 'i1', kind: 'dish', menuItemId: 'toast', state: 'on_service', x: 150, y: 130 },
        { id: 'i2', kind: 'drink', menuItemId: 'water', state: 'delivered', x: 224, y: 208 },
        { id: 'i3', kind: 'drink', menuItemId: 'tea', state: 'to_clean', x: 240, y: 208 },
      ],
    };

    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '🍞', x: 150, y: 130 }));
    expect(ctx._calls.texts.some(call => call.text === '💧')).toBe(false);
    expect(ctx._calls.texts.some(call => call.text === '🍵')).toBe(false);
  });

  it.each(['preparing', 'ready'])('renders a positioned %s dish on its kitchen station', itemState => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [{ id: 'k1', x: 100, y: 120 }],
      serviceTables: [], equipment: [], dishes: [{ id: 'toast', base: 'Bread' }],
      serviceItems: [{
        id: 'dish', kind: 'dish', menuItemId: 'toast', state: itemState,
        stationId: 'k1', x: 120, y: 140,
      }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
      text: '🍞', x: 120, y: 140, textAlign: 'center', textBaseline: 'middle',
    }));
  });

  it.each([
    ['water', '💧'], ['iced-tea', '🥤'],
  ])('draws a preparing %s drink just above its bare dispenser without item coordinates', (menuItemId, emoji) => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [], equipment: [], dishes: [],
      kitchenStations: [{ id: 'dispenser', equipmentId: null, x: 100, y: 120 }],
      serviceItems: [{
        id: 'drink', kind: 'drink', menuItemId, state: 'preparing', stationId: 'dispenser',
        serviceTableId: 'st1', serviceSlotIndex: 2, assignedStaffId: 'cook',
      }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
      text: emoji, x: 120, y: 110, textAlign: 'center', textBaseline: 'middle',
    }));
    expect(ctx._calls.texts.filter(call => call.text === emoji)).toHaveLength(1);
  });

  it('ignores contradictory preparing-drink coordinates and counter reservations', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [{ id: 'st1', x: 300, y: 120 }], equipment: [], dishes: [],
      kitchenStations: [{ id: 'dispenser', equipmentId: null, x: 40, y: 60 }],
      serviceItems: [{
        id: 'drink', kind: 'drink', menuItemId: 'water', state: 'preparing', stationId: 'dispenser',
        serviceTableId: 'st1', serviceSlotIndex: 0, x: 900, y: 900,
      }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '💧', x: 60, y: 50 }));
    expect(ctx._calls.texts.filter(call => call.text === '💧')).toHaveLength(1);
  });

  it.each([
    ['ordered while assigned to a cook', 'ordered', 'dispenser'],
    ['preparing without a station', 'preparing', null],
  ])('keeps a %s drink invisible', (_case, itemState, stationId) => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [{ id: 'st1', x: 300, y: 120 }], equipment: [], dishes: [],
      kitchenStations: [{ id: 'dispenser', equipmentId: null, x: 100, y: 120 }],
      serviceItems: [{
        id: 'drink', kind: 'drink', menuItemId: 'water', state: itemState, stationId,
        serviceTableId: 'st1', serviceSlotIndex: 0, assignedStaffId: 'cook',
        x: 130, y: 150,
      }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts.some(call => call.text === '💧')).toBe(false);
  });

  it.each([
    ['missing', [{ id: 'other', equipmentId: null, x: 100, y: 120 }]],
    ['equipped', [{ id: 'dispenser', equipmentId: 'eq1', x: 100, y: 120 }]],
    ['non-finite x', [{ id: 'dispenser', equipmentId: null, x: NaN, y: 120 }]],
    ['non-finite y', [{ id: 'dispenser', equipmentId: null, x: 100, y: Infinity }]],
  ])('skips a preparing drink when its station is %s', (_case, kitchenStations) => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [], equipment: [], dishes: [], kitchenStations,
      serviceItems: [{ id: 'drink', kind: 'drink', menuItemId: 'water', state: 'preparing', stationId: 'dispenser' }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts.some(call => call.text === '💧')).toBe(false);
  });

  it('resolves preparing-drink stations through exact numeric station ids', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [], equipment: [], dishes: [],
      kitchenStations: [
        { id: 7, equipmentId: null, x: 100, y: 120 },
        { id: '7', equipmentId: null, x: 200, y: 120 },
      ],
      serviceItems: [{ id: 'drink', kind: 'drink', menuItemId: 'water', state: 'preparing', stationId: 7 }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '💧', x: 120, y: 110 }));
    expect(ctx._calls.texts.filter(call => call.text === '💧')).toHaveLength(1);
  });

  it('drops the station indicator once a drink is carried', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [], equipment: [], dishes: [],
      kitchenStations: [{ id: 'dispenser', equipmentId: null, x: 100, y: 120 }],
      serviceItems: [{
        id: 'drink', kind: 'drink', menuItemId: 'water', state: 'carried', stationId: null,
        assignedStaffId: 'cook', x: 300, y: 140,
      }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts.some(call => call.text === '💧')).toBe(false);
  });

  it('preserves delivered and on-service drink rendering alongside preparation indicators', () => {
    const table = { id: 't1', x: 200, y: 200 };
    const chair = { id: 'ch1', tableId: 't1', x: 210, y: 180 };
    const deliveredPosition = getPlaceSettingPositions(table, chair, ['drink']).drink;
    const counter = { id: 'st1', x: 300, y: 120 };
    const counterPosition = getServiceCounterItemPosition(counter, 0);
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [table], chairs: [chair], customers: [{ id: 'c1', tableId: 't1', chairId: 'ch1' }],
      kitchenStations: [{ id: 'dispenser', equipmentId: null, x: 100, y: 120 }],
      serviceTables: [counter], equipment: [], dishes: [],
      serviceItems: [
        { id: 'preparing', kind: 'drink', menuItemId: 'water', state: 'preparing', stationId: 'dispenser' },
        { id: 'delivered', customerId: 'c1', kind: 'drink', menuItemId: 'iced-tea', state: 'delivered', x: 0, y: 0 },
        { id: 'counter', kind: 'drink', menuItemId: 'tea', state: 'on_service', serviceTableId: 'st1', serviceSlotIndex: 0, x: 0, y: 0 },
      ],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '💧', x: 120, y: 110 }));
    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '🥤', ...deliveredPosition }));
    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '🍵', ...counterPosition }));
    expect(ctx._calls.texts.some(call => (call.text === '🥤' || call.text === '🍵')
      && call.x === 120 && call.y === 110)).toBe(false);
  });

  it('draws a preparing drink from a production-shaped reserved item', () => {
    const state = {
      staff: [{
        id: 'cook', role: 'cook', morale: 80, x: 90, y: 130,
        task: {
          type: 'prepare_drink', serviceItemId: 'drink', stationId: 'dispenser',
          serviceTableId: 'st1', serviceSlotIndex: 0,
        },
      }],
      customers: [{ id: 'c1', state: 'waiting_for_items', drinkId: 'water', tableId: 't1' }],
      queue: [], tables: [], chairs: [], dishes: [], doors: [],
      unlockedDrinkIds: ['water'],
      kitchenStations: [{ id: 'dispenser', equipmentId: null, x: 100, y: 120 }],
      serviceTables: [{ id: 'st1', x: 300, y: 120 }],
      serviceItems: [{
        id: 'drink', kind: 'drink', menuItemId: 'water', customerId: 'c1', tableId: 't1',
        state: 'ordered', stationId: 'dispenser', serviceTableId: 'st1', serviceSlotIndex: 0,
        assignedStaffId: 'cook',
      }],
      restaurant: { gameTime: 100, expansionLevel: 1 },
    };

    const preparing = updateStaff(state, 0);
    expect(preparing.serviceItems[0]).toMatchObject({
      state: 'preparing', stationId: 'dispenser', assignedStaffId: 'cook',
    });

    const ctx = recordCtx();
    drawFurnitureLayer(ctx, preparing, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
      text: '💧', x: 120, y: 110, textAlign: 'center', textBaseline: 'middle',
    }));
    expect(ctx._calls.texts.filter(call => call.text === '💧')).toHaveLength(1);
  });

  it('renders preparation indicators without mutating frozen state or leaking canvas state', () => {
    const state = deepFreeze({
      tables: [], chairs: [], serviceTables: [], equipment: [], dishes: [],
      kitchenStations: [{ id: 'dispenser', equipmentId: null, x: 100, y: 120 }],
      serviceItems: [{
        id: 'drink', kind: 'drink', menuItemId: 'water', state: 'preparing', stationId: 'dispenser',
        x: 900, y: 900,
      }],
    });
    const before = structuredClone(state);
    const ctx = recordCtx();

    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });

    expect(state).toEqual(before);
    expect(ctx._calls.saves).toBe(ctx._calls.restores);
  });

  it('selects stateful oven and manual-sink sprites from simulation state', () => {
    const oven = loadedSprite('oven');
    const ovenInUse = loadedSprite('ovenInUse');
    const sink = loadedSprite('sink');
    const sinkWithDirtyDishes = loadedSprite('sinkWithDirtyDishes');
    const sprites = { oven, ovenInUse, sink, sinkWithDirtyDishes };
    const base = {
      tables: [], chairs: [], serviceTables: [], dishes: [],
      equipment: [{ id: 'eq2', name: 'Oven', type: 'oven' }],
      kitchenStations: [{ id: 'k1', equipmentId: 'eq2', x: 100, y: 120 }],
      washStations: [{ id: 'wash1', type: 'manual', x: 300, y: 120, w: 40, h: 40 }],
      restaurant: { gameTime: 0 },
    };

    const idle = recordCtx();
    drawFurnitureLayer(idle, { ...base, serviceItems: [] },
      { x: 0, y: 0, zoom: 1 }, sprites);
    expect(idle._calls.images.map(call => call.image)).toEqual(expect.arrayContaining([oven, sink]));

    const queued = recordCtx();
    drawFurnitureLayer(queued, { ...base, serviceItems: [
      { id: 'dirty', washStationId: 'wash1', state: 'queued_for_wash' },
    ] }, { x: 0, y: 0, zoom: 1 }, sprites);
    expect(queued._calls.images.map(call => call.image)).toContain(sinkWithDirtyDishes);

    const active = recordCtx();
    drawFurnitureLayer(active, { ...base, serviceItems: [
      { id: 'dish', kind: 'dish', stationId: 'k1', state: 'preparing', x: 120, y: 140 },
      { id: 'dirty', washStationId: 'wash1', state: 'washing', washStartedAt: 0 },
    ] }, { x: 0, y: 0, zoom: 1 }, sprites);
    expect(active._calls.images.map(call => call.image)).toEqual(expect.arrayContaining([
      ovenInUse, sinkWithDirtyDishes,
    ]));

    const ready = recordCtx();
    drawFurnitureLayer(ready, { ...base, serviceItems: [
      { id: 'dish-ready', kind: 'dish', stationId: 'k1', state: 'ready', x: 120, y: 140 },
    ] }, { x: 0, y: 0, zoom: 1 }, sprites);
    expect(ready._calls.images.map(call => call.image)).toContain(ovenInUse);
  });

  it('requires a dish assigned to the station before selecting an in-use oven', () => {
    const oven = loadedSprite('oven');
    const ovenInUse = loadedSprite('ovenInUse');
    const sprites = { oven, ovenInUse };
    const state = {
      tables: [], chairs: [], serviceTables: [], washStations: [], dishes: [],
      equipment: [{ id: 'eq2', name: 'Oven', type: 'oven' }],
      kitchenStations: [
        { id: 'k1', equipmentId: 'eq2', x: 100, y: 120 },
        { id: 'k2', equipmentId: 'eq2', x: 160, y: 120 },
      ],
      serviceItems: [
        { id: 'drink', kind: 'drink', stationId: 'k1', state: 'preparing' },
        { id: 'other-station', kind: 'dish', stationId: 'k2', state: 'ready' },
      ],
    };

    const ctx = recordCtx();
    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 }, sprites);

    expect(ctx._calls.images.map(call => call.image)).toEqual([oven, ovenInUse]);
  });

  it('uses the same dirty artwork for queued and washing manual sinks', () => {
    const dirty = loadedSprite('dirty');
    const sink = loadedSprite('sink');
    const ctx = recordCtx();

    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [], dishes: [],
      washStations: [
        { id: 'wash1', type: 'manual', x: 100, y: 120, w: 40, h: 40 },
        { id: 'wash2', type: 'manual', x: 160, y: 120, w: 40, h: 40 },
      ],
      serviceItems: [
        { id: 'queued', washStationId: 'wash1', state: 'queued_for_wash' },
        { id: 'washing', washStationId: 'wash1', state: 'washing' },
        { id: 'other', washStationId: 'wash2', state: 'queued_for_wash' },
      ],
    }, { x: 0, y: 0, zoom: 1 }, { sink, sinkWithDirtyDishes: dirty });

    expect(ctx._calls.images.map(call => call.image)).toEqual([dirty, dirty]);
  });

  it('rotates chair artwork without changing its logical direction and rotates cashier artwork twice', () => {
    const ctx = recordCtx();
    const chair = loadedSprite('chair');
    const cashier = loadedSprite('cashier');

    drawFurnitureLayer(ctx, {
      tables: [],
      chairs: [{ id: 'chair-1', tableId: 'table-1', x: 100, y: 120, rotation: 1 }],
      kitchenStations: [], serviceTables: [], serviceItems: [], equipment: [], dishes: [],
    }, { x: 0, y: 0, zoom: 1 }, { chair });
    drawFloorLayer(ctx, {
      restaurant: { expansionLevel: 1 },
      doors: [],
      cashierStations: [{ id: 'cashier-1', x: 500, y: 120, w: 80, h: 40 }],
    }, { x: 0, y: 0, zoom: 1 }, { cashier });

    expect(ctx._calls.rotations).toEqual([3 * Math.PI / 2, Math.PI]);
    expect(ctx._calls.texts.some(call => /^[↑→↓←]$/.test(call.text))).toBe(false);
    expect(ctx._calls.images.find(call => call.image === cashier)).toMatchObject({
      x: -20, y: -20, w: 40, h: 40,
    });
  });

  it('uses toaster and automatic-dishwasher sprites for matching fixtures', () => {
    const toaster = loadedSprite('toaster');
    const dishwasher = loadedSprite('dishwasher');
    const ctx = recordCtx();

    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [], serviceItems: [], dishes: [],
      equipment: [{ id: 'eq1', name: 'Toaster', type: 'toaster' }],
      kitchenStations: [{ id: 'k1', equipmentId: 'eq1', x: 100, y: 120 }],
      washStations: [{ id: 'auto', type: 'automatic', level: 1, x: 300, y: 120, w: 40, h: 40 }],
      restaurant: { gameTime: 0 },
    }, { x: 0, y: 0, zoom: 1 }, { toaster, dishwasher });

    expect(ctx._calls.images.map(call => call.image)).toEqual(expect.arrayContaining([
      toaster, dishwasher,
    ]));
  });

  it('uses primitive fallbacks for unsupported equipment and unavailable dispenser artwork', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], serviceTables: [], serviceItems: [], dishes: [], washStations: [],
      equipment: [
        { id: 'fryer', name: 'Fryer', type: 'fryer' },
        { id: 'empty', name: 'Empty station', type: null },
      ],
      kitchenStations: [
        { id: 'unsupported', equipmentId: 'fryer', x: 100, y: 120 },
        { id: 'bare', equipmentId: null, x: 160, y: 120 },
      ],
    }, { x: 0, y: 0, zoom: 1 }, {
      toaster: loadedSprite('toaster'),
      oven: loadedSprite('oven'),
    });

    expect(ctx._calls.images).toEqual([]);
    expect(ctx._calls.rects).toEqual(expect.arrayContaining([
      expect.objectContaining({ x: 100, y: 120, w: 40, h: 40 }),
      expect.objectContaining({ x: 160, y: 120, w: 40, h: 40 }),
    ]));
    expect(ctx._calls.texts.map(call => call.text)).toEqual(expect.arrayContaining([
      'Fryer', 'Drinks', 'Dispenser',
    ]));
  });

  it('does not render ordered or unpositioned service items', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [], dishes: [],
      serviceItems: [
        { id: 'ordered', kind: 'dish', menuItemId: 'toast', state: 'ordered', x: null, y: null },
        { id: 'invalid', kind: 'dish', menuItemId: 'toast', state: 'on_service', x: NaN, y: 10 },
      ],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toEqual([]);
  });

  it.each([0, 1, 2, 3])('draws a fallback chair without an arrow at rotation %s', rotation => {
    const ctx = recordCtx();
    const state = {
      tables: [],
      chairs: [{ id: 'ch1', tableId: 't1', x: 100, y: 120, rotation }],
      kitchenStations: [],
      serviceTables: [],
      serviceItems: [],
      equipment: [],
      dishes: [],
    };

    drawFurnitureLayer(ctx, state, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.rects).toContainEqual({ x: 100, y: 120, w: 20, h: 20 });
    expect(ctx._calls.texts).toEqual([]);
  });

  it('keeps the sink outline inside its four-cell footprint', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [], dishes: [],
      washStations: [{ id: 'sink', type: 'manual', x: 300, y: 120, w: 40, h: 40 }],
      serviceItems: [],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.rects).toContainEqual({ x: 300, y: 120, w: 40, h: 40 });
    expect(ctx._calls.strokeRects).toContainEqual(expect.objectContaining({
      x: 300.5, y: 120.5, w: 39, h: 39,
    }));
  });

  it('draws one canonical manual-wash progress bar across the sink and janitor layers', () => {
    const state = {
      restaurant: { gameTime: 30 },
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [], dishes: [],
      washStations: [{ id: 'sink', type: 'manual', x: 300, y: 100, w: 40, h: 40 }],
      serviceItems: [{
        id: 'item', kind: 'dish', state: 'washing', washStationId: 'sink', washStartedAt: 0,
      }],
      staff: [{
        id: 'm', name: 'M', role: 'janitor', x: 300, y: 100, activityPhase: 'working',
        task: { type: 'wash_item', serviceItemId: 'item', washStationId: 'sink', washingStartedAt: 0 },
      }],
    };
    const staffStart = recordCtx();
    const staffLater = recordCtx();
    const furniture = recordCtx();

    drawStaffLayer(staffStart, state, { x: 0, y: 0, zoom: 1 }, { timeMs: 0 });
    drawStaffLayer(staffLater, state, { x: 0, y: 0, zoom: 1 }, { timeMs: 200 });
    drawFurnitureLayer(furniture, state, { x: 0, y: 0, zoom: 1 });

    const progressFills = [...staffStart._calls.rects, ...furniture._calls.rects]
      .filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14);
    expect(progressFills).toHaveLength(1);
    expect(furniture._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14))
      .toContainEqual(expect.objectContaining({ h: 12.6 }));
    expect(staffStart._calls.lines).not.toEqual(staffLater._calls.lines);
  });

  it('draws a quarter-turned service counter with a vertical footprint', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], equipment: [], dishes: [], serviceItems: [],
      serviceTables: [{ id: 'vertical', x: 300, y: 120, rotation: 1 }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.rects).toContainEqual({ x: 300, y: 120, w: 40, h: 120 });
     expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
       text: 'Service counter', x: 320, y: 180,
     }));
  });

  it.each([
    ['carried_dirty', '0 / 12'],
    ['queued_for_wash', '1 / 12'],
    ['washing', '1 / 12'],
  ])('counts a dishwasher dish only after placement: %s', (itemState, count) => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [], dishes: [],
      washStations: [{ id: 'auto', type: 'automatic', x: 100, y: 20 }],
      serviceItems: [{ id: 'dish', washStationId: 'auto', state: itemState }],
      staff: [{
        id: 'worker', carryingServiceItemIds: ['dish'],
        task: { type: 'deliver_dirty_item', serviceItemId: 'dish', washStationId: 'auto' },
      }],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: count }));
  });

  it('draws deposited dishwasher occupancy with incoming on a second line and no reserved sprite', () => {
    const dishwasher = loadedSprite('dishwasher');
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [], dishes: [],
      washStations: [{ id: 'auto', type: 'automatic', level: 1, x: 100, y: 20, w: 40, h: 40 }],
      serviceItems: [
        { id: 'queued', state: 'queued_for_wash', washStationId: 'auto' },
        { id: 'washing', state: 'washing', washStationId: 'auto', washStartedAt: 0 },
        { id: 'reserved', state: 'dirty_at_table', reservedWashStationId: 'auto' },
        { id: 'carried', state: 'carried_dirty', reservedWashStationId: 'auto' },
      ],
      restaurant: { gameTime: 0 },
    }, { x: 0, y: 0, zoom: 1 }, { dishwasher });

    expect(ctx._calls.texts).toEqual([
      expect.objectContaining({ text: '2 / 12', x: 120, y: 70, textAlign: 'center' }),
      expect.objectContaining({ text: '+2 incoming', x: 120, y: 80, textAlign: 'center' }),
    ]);
    expect(ctx._calls.images.map(call => call.image)).toEqual([dishwasher]);
    expect(ctx._calls.saves).toBe(ctx._calls.restores);
  });

  it('keeps the manual sink label reservation-inclusive but never treats reservations as dirty artwork', () => {
    const sink = loadedSprite('sink');
    const sinkWithDirtyDishes = loadedSprite('sinkWithDirtyDishes');
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [], dishes: [],
      washStations: [{ id: 'sink', type: 'manual', x: 300, y: 120, w: 40, h: 40 }],
      serviceItems: [
        { id: 'reserved', state: 'dirty_at_table', reservedWashStationId: 'sink' },
      ],
      staff: [{
        id: 'worker',
        task: { type: 'deliver_dirty_item', serviceItemId: 'task', washStationId: 'sink' },
      }],
    }, { x: 0, y: 0, zoom: 1 }, { sink, sinkWithDirtyDishes: sinkWithDirtyDishes });

    expect(ctx._calls.texts).toEqual([
      expect.objectContaining({ text: '2 / 8', x: 320, y: 170, textAlign: 'center' }),
    ]);
    expect(ctx._calls.texts.some(call => /incoming/i.test(call.text))).toBe(false);
    expect(ctx._calls.images.map(call => call.image)).toEqual([sink]);
  });

  it('draws dirt, sentence-case station labels, queue stacks, and exact half progress', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, { tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [], dishes: [],
      floorDirt: [{ x: 100, y: 100 }, { x: Infinity, y: 20 }],
      restaurant: { gameTime: getDishwasherStats(1).secondsPerDish / 2 },
      washStations: [{ id: 'sink', type: 'manual', x: 20, y: 20 }, { id: 'auto', type: 'automatic', x: 100, y: 20 }],
      serviceItems: [{ id: 'a', washStationId: 'auto', state: 'washing', washStartedAt: 0 },
        { id: 'b', washStationId: 'auto', state: 'queued_for_wash' }] }, { x: 0, y: 0, zoom: 1 });
    expect(ctx._calls.texts.map(call => call.text)).toEqual(expect.arrayContaining([
      '💦', 'Sink', 'Dish', 'washer', '0 / 8', '2 / 12',
    ]));
    expect(ctx._calls.rects).toContainEqual(expect.objectContaining({ x: 143, y: 45, w: 1, h: 7 }));
  });

  it('renders stationary customer and staff progress exactly once and suppresses invalid or moving staff', () => {
    const ctx = recordCtx();
    drawCustomerLayer(ctx, { restaurant: { gameTime: 240 }, tables: [{ id: 't', x: 80, y: 80 }], chairs: [{ id: 'ch', tableId: 't', x: 90, y: 90 }],
      customers: [{ id: 'c', state: 'eating', tableId: 't', chairId: 'ch', consumptionStartedAt: 0, consumptionDuration: 180 }],
      serviceItems: [{ id: 'dish', customerId: 'c', kind: 'dish', state: 'delivered', consumptionStartedAt: 0 }] }, { x: 0, y: 0, zoom: 1 });
    const staffState = withMovementStatuses({ restaurant: { gameTime: 30 }, serviceItems: [], dishes: [], kitchenStations: [], equipment: [],
      staff: [
        { id: 'o', name: 'O', role: 'waiter', x: 200, y: 200, task: { type: 'take_order', startedAt: 0 } },
        { id: 'p', name: 'P', role: 'waiter', x: 240, y: 200, task: { type: 'take_payment', startedAt: 0 } },
        { id: 't', name: 'T', role: 'waiter', x: 280, y: 200, task: { type: 'clean_table', cleaningStartedAt: 0 }, activityPhase: 'working' },
        { id: 'w', name: 'W', role: 'janitor', x: 320, y: 200, task: { type: 'clean_floor', cleaningStartedAt: 0 }, activityPhase: 'working' },
        { id: 'x', name: 'X', role: 'janitor', x: 360, y: 200, navigationGoal: { x: 420, y: 200 }, task: { type: 'wash_item', washingStartedAt: 0 } },
        { id: 'i', name: 'I', role: 'janitor', x: 400, y: 200, task: { type: 'wash_item', washingStartedAt: null } },
      ] }, {
      x: { goal: { x: 420, y: 200 }, status: { plan: 'scheduled', motion: 'holding' } },
    });
    drawStaffLayer(ctx, staffState, { x: 0, y: 0, zoom: 1 });
    const progressFills = ctx._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14);
    expect(progressFills).toHaveLength(5);
    expect(progressFills.map(fill => fill.h)).toEqual(expect.arrayContaining([7, 7, 7, 10.5, 10.5]));
  });

  it('uses eating and arrival state rather than route emptiness for consumption progress', () => {
    const goal = { x: 300, y: 300 };
    const base = {
      restaurant: { gameTime: 90 },
      tables: [{ id: 't', x: 80, y: 80 }],
      chairs: [{ id: 'ch', tableId: 't', x: 90, y: 90 }],
      serviceItems: [{ id: 'dish', kind: 'dish', state: 'delivered', consumptionStartedAt: 0 }],
    };
    const enRoute = withMovementStatuses({
      ...base,
      customers: [{
        id: 'en-route', state: 'eating', tableId: 't', chairId: 'ch',
        navigationGoal: goal,
      }],
      serviceItems: [{ ...base.serviceItems[0], customerId: 'en-route' }],
    }, {
      'en-route': { goal, status: { plan: 'scheduled', motion: 'traversing' } },
    });
    const arrived = withMovementStatuses({
      ...base,
      customers: [{
        id: 'arrived', state: 'eating', tableId: 't', chairId: 'ch',
        navigationGoal: goal,
      }],
      serviceItems: [{ ...base.serviceItems[0], customerId: 'arrived' }],
    }, {
      arrived: { goal, status: { plan: 'arrived', motion: 'holding' } },
    });
    const cleared = {
      ...base,
      customers: [{ id: 'cleared', state: 'eating', tableId: 't', chairId: 'ch' }],
      serviceItems: [{ ...base.serviceItems[0], customerId: 'cleared' }],
    };
    const enRouteCtx = recordCtx();
    const arrivedCtx = recordCtx();
    const clearedCtx = recordCtx();

    drawCustomerLayer(enRouteCtx, enRoute, { x: 0, y: 0, zoom: 1 });
    drawCustomerLayer(arrivedCtx, arrived, { x: 0, y: 0, zoom: 1 });
    drawCustomerLayer(clearedCtx, cleared, { x: 0, y: 0, zoom: 1 });

    expect(enRouteCtx._calls.arcs).toHaveLength(2); // head plus eating plate
    expect(enRouteCtx._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14))
      .toHaveLength(0);
    expect(arrivedCtx._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14))
      .toHaveLength(1);
    expect(clearedCtx._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14))
      .toHaveLength(1);
  });

  it('uses canonical drink and recipe/equipment durations', () => {
    const ctx = recordCtx();
    drawStaffLayer(ctx, withAuthoredDishOrderSnapshots({
      restaurant: { gameTime: 30 },
      serviceItems: [
        { id: 'drink', kind: 'drink', preparationStartedAt: 0, menuItemId: 'water' },
        { id: 'food', kind: 'dish', preparationStartedAt: 0, menuItemId: 'dish', stationId: 'k1' },
      ],
      dishes: [{ id: 'dish', cookbookId: 'cheese-toast' }],
      kitchenStations: [{ id: 'k1', equipmentId: 'eq1' }],
      equipment: [{ id: 'eq1', owned: true, speedMultiplier: 2 }],
      staff: [
        { id: 'd', name: 'D', role: 'cook', x: 100, y: 100, task: { type: 'prepare_drink', serviceItemId: 'drink' } },
        { id: 'f', name: 'F', role: 'cook', x: 200, y: 100, task: { type: 'prepare_dish', serviceItemId: 'food', stationId: 'k1' } },
        { id: 'm', name: 'M', role: 'janitor', x: 300, y: 100, task: { type: 'wash_item', washingStartedAt: 0 } },
      ],
    }), { x: 0, y: 0, zoom: 1 });
    const fills = ctx._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14);
    expect(fills).toHaveLength(2);
    expect(fills.map(fill => fill.h)).toEqual(expect.arrayContaining([
      10.5, 14 * (1 - (30 * 2) / 90),
    ]));
  });

  it('does not draw a second progress bar above a washing janitor', () => {
    const ctx = recordCtx();
    drawStaffLayer(ctx, {
      restaurant: { gameTime: 30 },
      serviceItems: [],
      staff: [{ id: 'm', name: 'M', role: 'janitor', x: 300, y: 100,
        task: { type: 'wash_item', washingStartedAt: 0 } }],
    }, { x: 0, y: 0, zoom: 1 });
    expect(ctx._calls.rects.filter(r => r.w === 1 && r.h > 0 && r.h <= 14)).toHaveLength(0);
    expect(ctx._calls.arcs.length).toBeGreaterThan(0); // character still renders
  });

  it('suppresses delivered-item drawing for overlapping chair geometry', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [{ id: 't1', x: 200, y: 200 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 205, y: 205 }],
      customers: [{ id: 'c1', tableId: 't1', chairId: 'ch1' }],
      kitchenStations: [], serviceTables: [], equipment: [], dishes: [{ id: 'toast', base: 'Bread' }],
      serviceItems: [{ id: 'dish', kind: 'dish', menuItemId: 'toast', customerId: 'c1', state: 'delivered', x: 208, y: 208 }],
    }, { x: 0, y: 0, zoom: 1 });
    expect(ctx._calls.texts.some(call => call.text === '🍞')).toBe(false);
  });

  it.each(['checkout_queued', 'checkout_moving', 'checkout_processing'])
    ('renders a combined delivered order for a customer in %s', stateName => {
      const ctx = recordCtx();
      const table = { id: 't1', x: 200, y: 200 };
      const chair = { id: 'ch1', tableId: 't1', x: 210, y: 180 };
      const positions = getPlaceSettingPositions(table, chair, ['dish', 'drink']);
      drawFurnitureLayer(ctx, {
        tables: [table], chairs: [chair], kitchenStations: [], serviceTables: [], equipment: [],
        customers: [{ id: 'c1', state: stateName, tableId: 't1', chairId: 'ch1' }],
        dishes: [{ id: 'toast', base: 'Bread' }],
        serviceItems: [
          { id: 'dish', customerId: 'c1', kind: 'dish', menuItemId: 'toast', state: 'delivered', x: 0, y: 0 },
          { id: 'drink', customerId: 'c1', kind: 'drink', menuItemId: 'water', state: 'delivered', x: 0, y: 0 },
        ],
      }, { x: 0, y: 0, zoom: 1 });
      expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '🍞', ...positions.dish }));
      expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '💧', ...positions.drink }));
    });

  it('keeps delivered and dirty items at stable combined place settings', () => {
    const table = { id: 't1', x: 200, y: 200 };
    const chair = { id: 'ch1', tableId: 't1', x: 210, y: 180 };
    const positions = getPlaceSettingPositions(table, chair, ['dish', 'drink']);
    const state = {
      tables: [table], chairs: [chair], kitchenStations: [], serviceTables: [], equipment: [],
      customers: [{ id: 'c1', state: 'eating', tableId: 't1', chairId: 'ch1' }],
      dishes: [{ id: 'toast', base: 'Bread' }],
      serviceItems: [
        { id: 'dish', customerId: 'c1', kind: 'dish', menuItemId: 'toast', state: 'delivered', x: 0, y: 0 },
        { id: 'drink', customerId: 'c1', kind: 'drink', menuItemId: 'water', state: 'dirty_at_table', x: 0, y: 0 },
      ],
    };
    const partiallyConsumed = recordCtx();
    drawFurnitureLayer(partiallyConsumed, state, { x: 0, y: 0, zoom: 1 });
    expect(partiallyConsumed._calls.texts).toContainEqual(expect.objectContaining({ text: '🍞', ...positions.dish }));
    expect(partiallyConsumed._calls.texts).toContainEqual(expect.objectContaining({ text: '🥛', ...positions.drink }));

    const fullyConsumed = recordCtx();
    drawFurnitureLayer(fullyConsumed, {
      ...state,
      serviceItems: state.serviceItems.map(item => item.kind === 'dish'
        ? { ...item, state: 'dirty_at_table', consumedAt: 480, dirtyAt: 480 }
        : item),
    }, { x: 0, y: 0, zoom: 1 });
    expect(fullyConsumed._calls.texts).toContainEqual(expect.objectContaining({ text: '🍽️', ...positions.dish }));
    expect(fullyConsumed._calls.texts).toContainEqual(expect.objectContaining({ text: '🥛', ...positions.drink }));
  });

  it('centres delivered food and drink glyphs on their inset table positions', () => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables: [{ id: 't1', x: 200, y: 200 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 210, y: 180 }],
      customers: [{ id: 'c1', tableId: 't1', chairId: 'ch1' }],
      kitchenStations: [], serviceTables: [], equipment: [], dishes: [{ id: 'toast', base: 'Bread' }],
      serviceItems: [
        { id: 'dish', customerId: 'c1', kind: 'dish', menuItemId: 'toast', state: 'delivered', x: 0, y: 0 },
        { id: 'drink', customerId: 'c1', kind: 'drink', menuItemId: 'water', state: 'delivered', x: 0, y: 0 },
      ],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
      text: '🍞', x: 226, y: 208, textAlign: 'center', textBaseline: 'middle',
    }));
    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
      text: '💧', x: 214, y: 208, textAlign: 'center', textBaseline: 'middle',
    }));
  });

  it.each([
    ['dish', 'toast', '🍞'],
    ['drink', 'water', '💧'],
  ])('uses the single-item %s place setting', (kind, menuItemId, emoji) => {
    const ctx = recordCtx();
    const table = { id: 't1', x: 200, y: 200 };
    const chair = { id: 'ch1', tableId: 't1', x: 210, y: 180 };
    const expected = getPlaceSettingPositions(table, chair, [kind])[kind];
    drawFurnitureLayer(ctx, {
      tables: [table], chairs: [chair], kitchenStations: [], serviceTables: [], equipment: [],
      customers: [{ id: 'c1', state: 'eating', tableId: 't1', chairId: 'ch1' }],
      dishes: [{ id: 'toast', base: 'Bread' }],
      serviceItems: [{ id: kind, customerId: 'c1', kind, menuItemId, state: 'delivered', x: 9, y: 9 }],
    }, { x: 0, y: 0, zoom: 1 });
    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: emoji, ...expected }));
  });

  it('places delivered items by their owning customers at a shared table', () => {
    const ctx = recordCtx();
    const table = { id: 't1', x: 200, y: 200 };
    const chairs = [
      { id: 'north', tableId: 't1', x: 210, y: 180 },
      { id: 'south', tableId: 't1', x: 210, y: 240 },
    ];
    const expected = chairs.map(chair => getPlaceSettingPositions(table, chair, ['dish']).dish);
    drawFurnitureLayer(ctx, {
      tables: [table], chairs, kitchenStations: [], serviceTables: [], equipment: [],
      customers: [
        { id: 'c1', tableId: 't1', chairId: 'north' },
        { id: 'c2', tableId: 't1', chairId: 'south' },
      ],
      dishes: [{ id: 'toast', base: 'Bread' }],
      serviceItems: [
        { id: 'one', customerId: 'c1', kind: 'dish', menuItemId: 'toast', state: 'delivered', x: 0, y: 0 },
        { id: 'two', customerId: 'c2', kind: 'dish', menuItemId: 'toast', state: 'delivered', x: 0, y: 0 },
      ],
    }, { x: 0, y: 0, zoom: 1 });
    for (const position of expected) {
      expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '🍞', ...position }));
    }
  });

  it.each([
    ['customer', [], [{ id: 'ch1', tableId: 't1', x: 210, y: 180 }], [{ id: 't1', x: 200, y: 200 }]],
    ['chair', [{ id: 'c1', tableId: 't1', chairId: 'missing' }], [], [{ id: 't1', x: 200, y: 200 }]],
    ['table', [{ id: 'c1', tableId: 'missing', chairId: 'ch1' }], [{ id: 'ch1', tableId: 'missing', x: 210, y: 180 }], []],
  ])('does not draw a delivered item with a missing %s reference', (_name, customers, chairs, tables) => {
    const ctx = recordCtx();
    drawFurnitureLayer(ctx, {
      tables, chairs, customers, kitchenStations: [], serviceTables: [], equipment: [],
      dishes: [{ id: 'toast', base: 'Bread' }],
      serviceItems: [{ id: 'dish', customerId: 'c1', kind: 'dish', menuItemId: 'toast', state: 'delivered', x: 9, y: 9 }],
    }, { x: 0, y: 0, zoom: 1 });
    expect(ctx._calls.texts.some(call => call.text === '🍞')).toBe(false);
  });

  it('renders production cook progress from preparation start until kitchen completion', () => {
    const station = { id: 'k1', equipmentId: 'eq1', x: 100, y: 100 };
    const state = withAuthoredDishOrderSnapshots({
      restaurant: { gameTime: 100 }, customers: [{ id: 'customer', state: 'waiting_for_items', dishId: 'dish' }],
      queue: [], tables: [], chairs: [], floorDirt: [], washStations: [], serviceTables: [{ id: 'st1', x: 200, y: 100 }],
      dishes: [{ id: 'dish', cookbookId: 'toast' }],
      equipment: [{ id: 'eq1', owned: true, speedMultiplier: 1 }], kitchenStations: [station],
      staff: [{ id: 'cook', name: 'Cook', role: 'cook', morale: 80, x: 90, y: 110,
        task: { type: 'prepare_dish', serviceItemId: 'food', stationId: 'k1' } }],
      serviceItems: [{ id: 'food', kind: 'dish', menuItemId: 'dish', customerId: 'customer', state: 'ordered' }],
    });
    const preparing = updateStaff(state, 0);
    expect(preparing.staff[0].task).toMatchObject({ type: 'prepare_dish', serviceItemId: 'food' });
    expect(preparing.serviceItems[0]).toMatchObject({ state: 'preparing', preparationStartedAt: 100 });
    const ctx = recordCtx();
    drawStaffLayer(ctx, { ...preparing, restaurant: { gameTime: 130 } }, { x: 0, y: 0, zoom: 1 });
    expect(ctx._calls.rects).toContainEqual(expect.objectContaining({ w: 1, h: 4.8999999999999995 }));

    const completed = processKitchen({ ...preparing, restaurant: { gameTime: 160 } });
    expect(completed.staff[0].task).toMatchObject({ type: 'prepare_dish', serviceItemId: 'food' });
    expect(completed.serviceItems[0]).toMatchObject({ state: 'ready', x: 120, y: 120 });
  });

  it('labels drinks dispensers and preserves the installed equipment name', () => {
    const ctx = recordCtx();

    drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [
        { id: 'empty', x: 100, y: 120, equipmentId: null },
        { id: 'toaster', x: 160, y: 120, equipmentId: 'eq1' },
      ], serviceTables: [], equipment: [{ id: 'eq1', name: 'Toaster' }], dishes: [], serviceItems: [],
    }, { x: 0, y: 0, zoom: 1 });

    expect(ctx._calls.texts.map(call => call.text)).toEqual(expect.arrayContaining([
      'Drinks', 'Dispenser', 'Toaster',
    ]));
    expect(ctx._calls.texts.map(call => call.text)).not.toContain('Kitchen equipment');
  });
});

describe('drawPlacementPreview', () => {
  it.each([0, 1, 2, 3])('draws the chair footprint without an arrow at rotation %s', rotation => {
    const ctx = recordCtx();
    drawPlacementPreview(ctx, {}, { x: 0, y: 0, zoom: 1 }, {
      itemType: 'chair', x: 100, y: 120, rotation, valid: true,
    });

    expect(ctx._calls.rects).toContainEqual({ x: 100, y: 120, w: 20, h: 20 });
    expect(ctx._calls.texts).toEqual([]);
  });

  it('labels a bare-station preview as a drinks dispenser', () => {
    const ctx = recordCtx();
    drawPlacementPreview(ctx, {}, { x: 0, y: 0, zoom: 1 }, {
      itemType: 'kitchenStation', x: 100, y: 120, rotation: 0, valid: true,
    });

    expect(ctx._calls.texts.map(call => call.text)).toEqual(['Drinks', 'Dispenser']);
  });

  it('labels an equipment-station preview with the selected equipment name', () => {
    const ctx = recordCtx();

    drawPlacementPreview(ctx, {
      equipment: [{ id: 'eq2', name: 'Oven' }],
    }, { x: 0, y: 0, zoom: 1 }, {
      itemType: 'equipmentStation', equipmentId: 'eq2',
      x: 500, y: 120, rotation: 0, valid: true,
    });

    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
      text: 'Oven', x: 520, y: 140,
    }));
  });
});

describe('drawStaffLayer', () => {
  const camera = { x: 0, y: 0, zoom: 1 };

  it('uses indexed staff-first actor, carried-item and dish lookups without scene searches', () => {
    const state = {
      restaurant: { expansionLevel: 1 },
      staff: [{ id: 7, name: 'Worker', role: 'waiter', x: 100, y: 100,
        carryingServiceItemIds: [13, '13', 'missing'] }],
      customers: [{ id: '7', x: 300, y: 300 }],
      serviceItems: [
        { id: 13, kind: 'dish', menuItemId: 1, state: 'carried' },
        { id: '13', kind: 'dish', menuItemId: '1', state: 'carried' },
        { id: 13, kind: 'dish', menuItemId: '1', state: 'carried' },
      ],
      dishes: [{ id: 1, base: 'Bread' }, { id: '1', base: 'Pasta' }],
      staffAmenities: [],
    };
    const searchCounts = { find: 0 };
    for (const array of [state.staff, state.customers, state.serviceItems, state.dishes, state.staffAmenities]) {
      Object.defineProperty(array, 'find', {
        configurable: true,
        value(...args) {
          searchCounts.find += 1;
          return Array.prototype.find.apply(this, args);
        },
      });
    }
    const indexes = createRenderIndexes(state);
    const ctx = recordCtx();

    drawStaffLayer(ctx, state, camera, { indexes });

    expect(ctx._calls.texts.map(call => call.text)).toEqual(['Worker', '🍞', '🍝']);
    expect(indexes.actorsByStringId.get('7')).toBe(state.staff[0]);
    expect(indexes.serviceItemsById.get(13)).toBe(state.serviceItems[0]);
    expect(searchCounts.find).toBe(0);
  });

  it('renders morale-scaled accumulated work instead of reusing the legacy timestamp formula', () => {
    const ctx = recordCtx();
    drawStaffLayer(ctx, {
      restaurant: { expansionLevel: 1, gameTime: 40 },
      serviceItems: [{ id: 'food', kind: 'dish', menuItemId: 'dish', state: 'preparing',
        preparationStartedAt: 0, accumulatedWork: 0, lastProgressAt: 0 }],
      dishes: [{ id: 'dish', prepTime: 60 }],
      kitchenStations: [{ id: 'k1' }], equipment: [],
      staff: [{ id: 'cook', name: 'Cook', role: 'cook', morale: 0, x: 100, y: 100,
        task: { type: 'prepare_dish', serviceItemId: 'food', stationId: 'k1' } }],
    }, camera);

    expect(ctx._calls.rects).toContainEqual(expect.objectContaining({ w: 1, h: 9.333333333333334 }));
  });

  it('uses dynamic s.x/s.y when both are finite', () => {
    const staff = [
      { id: 's1', name: 'Marco', role: 'cook', x: 150, y: 200, morale: 80 },
    ];
    const state = { staff, restaurant: { expansionLevel: 1 } };
    const ctx = recordCtx();
    drawStaffLayer(ctx, state, camera);
    expect(ctx._calls.arcs.length).toBe(1);
    expect(ctx._calls.arcs[0].x).toBe(150);
    expect(ctx._calls.arcs[0].y).toBeCloseTo(196, 0);
  });

  it('renders staff as a stick figure with arms and no hand endpoint rectangles', () => {
    const state = {
      staff: [{ id: 's1', name: 'Marco', role: 'cook', x: 150, y: 200, morale: 80 }],
      restaurant: { expansionLevel: 1 },
    };
    const ctx = recordCtx();

    drawStaffLayer(ctx, state, camera);

    expect(ctx._calls.lines.length).toBeGreaterThanOrEqual(5);
    expect(ctx._calls.rects).toEqual([]);
  });

  it('uses gender palettes for staff figures and their names', () => {
    const state = {
      staff: [
        { id: 's1', name: 'Marco', gender: 'male', role: 'cook', x: 150, y: 200, morale: 80 },
        { id: 's2', name: 'Sofia', gender: 'female', role: 'waiter', x: 250, y: 200, morale: 80 },
      ],
      restaurant: { expansionLevel: 1 },
    };
    const ctx = recordCtx();
    ctx.fillText = function fillText(text, x, y) {
      this._calls.texts.push({ text, x, y, colour: this.fillStyle });
    };

    drawStaffLayer(ctx, state, camera);

    expect(ctx._calls.strokes).toContainEqual({ colour: '#39a9db' });
    expect(ctx._calls.strokes).toContainEqual({ colour: '#e66a9c' });
    expect(ctx._calls.texts.find(call => call.text === 'Marco').colour).toBe('#8edcff');
    expect(ctx._calls.texts.find(call => call.text === 'Sofia').colour).toBe('#ffadd0');
  });

  it('animates walking and idle breathing without adding a stride to held staff', () => {
    const goal = { x: 350, y: 200 };
    const moving = withMovementStatuses({
      staff: [{ id: 's1', name: 'Marco', gender: 'male', role: 'cook', x: 150, y: 200, morale: 80, navigationGoal: goal }],
      restaurant: { expansionLevel: 1 },
    }, {
      s1: { goal, status: { plan: 'scheduled', motion: 'traversing' } },
    });
    const idle = withMovementStatuses({
      ...moving,
      staff: [{ ...moving.staff[0] }],
    }, {
      s1: { goal, status: { plan: 'scheduled', motion: 'holding' } },
    });
    const movingStart = recordCtx();
    const movingLater = recordCtx();
    const idleStart = recordCtx();
    const idleLater = recordCtx();

    drawStaffLayer(movingStart, moving, camera, { timeMs: 0, reducedMotion: false });
    drawStaffLayer(movingLater, moving, camera, { timeMs: 200, reducedMotion: false });
    drawStaffLayer(idleStart, idle, camera, { timeMs: 0, reducedMotion: false });
    drawStaffLayer(idleLater, idle, camera, { timeMs: 200, reducedMotion: false });

    expect(movingStart._calls.lines).not.toEqual(movingLater._calls.lines);
    expect(idleStart._calls.lines).not.toEqual(idleLater._calls.lines);
    expect(idleStart._calls.lines.slice(-2)).toEqual(idleLater._calls.lines.slice(-2));
  });

  it('passes resolved activity, carrying posture, and transition gesture to the shared figure', () => {
    const goal = { x: 350, y: 200 };
    const state = withMovementStatuses({
      restaurant: { expansionLevel: 1 },
      staff: [
        { id: 'walker', name: 'Walker', role: 'waiter', x: 100, y: 100,
          navigationGoal: goal, carryingServiceItemIds: ['dish'] },
        { id: 'cook', name: 'Cook', role: 'cook', x: 200, y: 100,
          activityPhase: 'working', task: { type: 'prepare_dish', stationId: 'kitchen' } },
      ],
      serviceItems: [{ id: 'dish', kind: 'dish', state: 'carried', menuItemId: 'toast' }],
      kitchenStations: [{ id: 'kitchen', equipmentId: 'oven' }],
      equipment: [{ id: 'oven', type: 'oven' }],
      dishes: [{ id: 'toast', base: 'Bread' }],
    }, {
      walker: { goal, status: { plan: 'scheduled', motion: 'traversing' } },
    });
    const gestures = new Map([['walker', 'serving']]);
    const ctx = recordCtx();
    const drawFigure = vi.spyOn(characterFigure, 'drawStickFigure');

    try {
      drawStaffLayer(ctx, state, camera, {
        timeMs: 42, reducedMotion: true, gestures,
      });

      expect(drawFigure).toHaveBeenCalledWith(ctx, 100, 96, expect.any(String),
        expect.objectContaining({
          activity: 'walking', walking: true, carrying: true, gesture: 'serving',
          timeMs: 42, reducedMotion: true,
        }));
      expect(drawFigure).toHaveBeenCalledWith(ctx, 200, 96, expect.any(String),
        expect.objectContaining({ activity: 'baking', walking: false, carrying: false }));
    } finally {
      drawFigure.mockRestore();
    }
  });

  it('walks an exiting amenity resident at actor coordinates but keeps blocked residents anchored', () => {
    const goal = { x: 350, y: 200 };
    const amenity = { id: 'couch', type: 'couch', x: 100, y: 100, slots: [] };
    const resident = {
      id: 'resident', name: 'Resident', role: 'waiter', x: 300, y: 200,
      dutyPhase: 'exiting', navigationGoal: goal,
      amenityUse: { amenityId: 'couch', phase: 'occupied', slotIndex: 0 },
      movementResidency: { kind: 'staff_amenity', amenityId: 'couch', slotIndex: 0 },
    };
    const travelling = withMovementStatuses({
      staff: [resident], staffAmenities: [amenity], restaurant: { expansionLevel: 1 },
    }, {
      resident: { goal, status: { plan: 'scheduled', motion: 'traversing' } },
    });
    const blocked = withMovementStatuses({
      staff: [resident], staffAmenities: [amenity], restaurant: { expansionLevel: 1 },
    }, {
      resident: { goal, status: { plan: 'planning', motion: 'holding' } },
    });
    const movingCtx = recordCtx();
    const blockedCtx = recordCtx();

    drawStaffLayer(movingCtx, travelling, camera, { reducedMotion: true });
    drawStaffLayer(blockedCtx, blocked, camera, { reducedMotion: true });

    expect(movingCtx._calls.arcs[0].x).toBe(300);
    expect(movingCtx._calls.arcs[0].y).toBeCloseTo(196, 0);
    expect(blockedCtx._calls.arcs[0]).toMatchObject({ x: 110, y: 110 });
  });

  it('stacks names when staff occupy the same area', () => {
    const staff = [
      { id: 's1', name: 'Sofia', role: 'waiter', x: 200, y: 200, morale: 80 },
      { id: 's2', name: 'Anna', role: 'waiter', x: 202, y: 200, morale: 80 },
    ];
    const state = { staff, restaurant: { expansionLevel: 1 } };
    const ctx = recordCtx();

    drawStaffLayer(ctx, state, camera);

    const names = ctx._calls.texts.filter(call => ['Sofia', 'Anna'].includes(call.text));
    expect(names).toEqual([
      expect.objectContaining({ text: 'Sofia', x: 200, y: 182 }),
      expect.objectContaining({ text: 'Anna', x: 202, y: 172 }),
    ]);
  });

  it('falls back to getDefaultStaffPosition when coords are missing', () => {
    const staff = [
      { id: 's1', name: 'Marco', role: 'cook', morale: 80 },
    ];
    const state = { staff, restaurant: { expansionLevel: 1 } };
    const ctx = recordCtx();
    drawStaffLayer(ctx, state, camera);
    expect(ctx._calls.arcs.length).toBe(1);
    // getDefaultStaffPosition for cook index 0 at expansionLevel 1: world.floorX=50
    // x = 50 + 40 + 0*45 = 90, y = world.diningY = 100
    expect(ctx._calls.arcs[0].x).toBe(90);
    expect(ctx._calls.arcs[0].y).toBeCloseTo(96, 0);
  });

  it('falls back when x is not finite', () => {
    const staff = [
      { id: 's1', name: 'Marco', role: 'cook', x: NaN, y: 200, morale: 80 },
    ];
    const state = { staff, restaurant: { expansionLevel: 1 } };
    const ctx = recordCtx();
    drawStaffLayer(ctx, state, camera);
    expect(ctx._calls.arcs[0].x).toBe(90);
    expect(ctx._calls.arcs[0].y).toBeCloseTo(96, 0);
  });

  it('falls back to the assigned cashier position when waiter coordinates are missing', () => {
    const state = {
      staff: [{ id: 'w1', name: 'Elena', role: 'waiter', morale: 80 }],
      cashierStations: [{
        id: 'cashier1', x: 800, y: 120, w: 80, h: 40, assignedStaffId: 'w1',
      }],
      restaurant: { expansionLevel: 1 },
    };
    const ctx = recordCtx();

    drawStaffLayer(ctx, state, camera);

    expect(ctx._calls.arcs[0].x).toBe(840);
    expect(ctx._calls.arcs[0].y).toBeCloseTo(96, 0);
  });

  it('does not render staff task text on the main canvas', () => {
    const state = {
      staff: [{ id: 's1', name: 'Anna', role: 'waiter', x: 300, y: 300, morale: 80, task: { type: 'take_order' } }],
      restaurant: { expansionLevel: 1 },
    };
    const ctx = recordCtx();

    drawStaffLayer(ctx, state, camera);

    expect(ctx._calls.texts.some(call => call.text === 'take_order')).toBe(false);
  });

  it('does not show task label when staff has no task', () => {
    const staff = [
      { id: 's1', name: 'Anna', role: 'waiter', x: 300, y: 300, morale: 80 },
    ];
    const state = { staff, restaurant: { expansionLevel: 1 } };
    const ctx = recordCtx();
    drawStaffLayer(ctx, state, camera);
    const taskTexts = ctx._calls.texts.filter(t => t.text && t.text.includes('take_order'));
    expect(taskTexts.length).toBe(0);
  });

  it('animates a stationary cleaning pose without moving the staff member or striding', () => {
    const state = {
      staff: [{
        id: 's1', name: 'Anna', role: 'waiter', x: 300, y: 300, morale: 80,
        activityPhase: 'working', task: { type: 'clean_table', tableId: 't1' },
      }],
      restaurant: { expansionLevel: 1 },
    };
    const start = recordCtx();
    const later = recordCtx();
    const reducedStart = recordCtx();
    const reducedLater = recordCtx();

    drawStaffLayer(start, state, camera, { timeMs: 0, reducedMotion: false });
    drawStaffLayer(later, state, camera, { timeMs: 200, reducedMotion: false });
    drawStaffLayer(reducedStart, state, camera, { timeMs: 0, reducedMotion: true });
    drawStaffLayer(reducedLater, state, camera, { timeMs: 200, reducedMotion: true });

    expect(start._calls.arcs[0].x).toBeCloseTo(300, 0);
    expect(later._calls.arcs[0].x).toBeCloseTo(300, 0);
    expect(start._calls.arcs[0].y).toBeGreaterThan(295);
    expect(start._calls.arcs[0].y).toBeLessThan(297);
    expect(later._calls.arcs[0].y).toBeGreaterThan(295);
    expect(later._calls.arcs[0].y).toBeLessThan(297);
    expect(start._calls.lines).not.toEqual(later._calls.lines);
    expect(start._calls.lines.slice(-2)).toEqual(later._calls.lines.slice(-2));
    expect(reducedStart._calls.lines).toEqual(reducedLater._calls.lines);
    expect(reducedStart._calls.rects).toEqual(reducedLater._calls.rects);
  });

  it('cleans only while a cleaning task is working and movement is holding', () => {
    const goal = { x: 340, y: 300 };
    const baseStaff = {
      id: 's1', name: 'Anna', role: 'waiter', x: 300, y: 300, morale: 80,
      activityPhase: 'working', task: { type: 'clean_table', tableId: 't1' },
    };
    const working = {
      staff: [baseStaff], restaurant: { expansionLevel: 1 },
    };
    const assigned = {
      staff: [{ ...baseStaff, activityPhase: 'task_assigned' }], restaurant: { expansionLevel: 1 },
    };
    const traversing = withMovementStatuses({
      staff: [{ ...baseStaff, navigationGoal: goal }], restaurant: { expansionLevel: 1 },
    }, {
      s1: { goal, status: { plan: 'scheduled', motion: 'traversing' } },
    });
    const workingCtx = recordCtx();
    const assignedCtx = recordCtx();
    const traversingCtx = recordCtx();

    drawStaffLayer(workingCtx, working, camera, { timeMs: 0 });
    drawStaffLayer(assignedCtx, assigned, camera, { timeMs: 0 });
    drawStaffLayer(traversingCtx, traversing, camera, { timeMs: 0 });

    expect(workingCtx._calls.rectColours.some(rect => rect.colour === '#f3e6bd')).toBe(true);
    expect(assignedCtx._calls.rectColours.some(rect => rect.colour === '#f3e6bd')).toBe(false);
    expect(traversingCtx._calls.rectColours.some(rect => rect.colour === '#f3e6bd')).toBe(false);
  });

  it.each(['planning', 'scheduled'])('suppresses work progress while a goal is %s', plan => {
    const goal = { x: 340, y: 300 };
    const state = withMovementStatuses({
      staff: [{
        id: 's1', name: 'Anna', role: 'waiter', x: 300, y: 300, morale: 80,
        navigationGoal: goal, task: { type: 'take_order', startedAt: 0 },
      }],
      restaurant: { expansionLevel: 1, gameTime: 30 },
    }, {
      s1: { goal, status: { plan, motion: 'holding' } },
    });
    const ctx = recordCtx();

    drawStaffLayer(ctx, state, camera);

    expect(ctx._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14))
      .toHaveLength(0);
  });

  it('restores work progress after arrival, including a cleared goal', () => {
    const goal = { x: 340, y: 300 };
    const staff = {
      id: 's1', name: 'Anna', role: 'waiter', x: 300, y: 300, morale: 80,
      task: { type: 'take_order', startedAt: 0 },
    };
    const arrived = withMovementStatuses({
      staff: [{ ...staff, navigationGoal: goal }],
      restaurant: { expansionLevel: 1, gameTime: 30 },
    }, {
      s1: { goal, status: { plan: 'arrived', motion: 'holding' } },
    });
    const cleared = {
      staff: [staff],
      restaurant: { expansionLevel: 1, gameTime: 30 },
    };
    const arrivedCtx = recordCtx();
    const clearedCtx = recordCtx();

    drawStaffLayer(arrivedCtx, arrived, camera);
    drawStaffLayer(clearedCtx, cleared, camera);

    expect(arrivedCtx._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14))
      .toHaveLength(1);
    expect(clearedCtx._calls.rects.filter(rect => rect.w === 1 && rect.h > 0 && rect.h <= 14))
      .toHaveLength(1);
  });

  it('shows the carried dish emoji when carryingServiceItemId is set', () => {
    const staff = [
      { id: 's1', name: 'Anna', role: 'waiter', x: 300, y: 300, morale: 80, carryingServiceItemId: 'f1' },
    ];
    const state = { staff, restaurant: { expansionLevel: 1 }, serviceItems: [{ id: 'f1', kind: 'dish', menuItemId: 'dish' }], dishes: [{ id: 'dish', base: 'Bread' }] };
    const ctx = recordCtx();
    ctx.fillText = function fillText(text, x, y) {
      this._calls.texts.push({ text, x, y, font: this.font });
    };
    drawStaffLayer(ctx, state, camera);
    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({
      text: '🍞', font: "400 12px 'Segoe UI', system-ui, sans-serif",
    }));
  });

  it('shows the carried drink emoji when carrying a drink', () => {
    const staff = [
      { id: 's1', name: 'Anna', role: 'waiter', x: 300, y: 300, morale: 80, carryingServiceItemId: 'd1' },
    ];
    const state = { staff, restaurant: { expansionLevel: 1 }, serviceItems: [{ id: 'd1', kind: 'drink', menuItemId: 'water' }], dishes: [] };
    const ctx = recordCtx();
    drawStaffLayer(ctx, state, camera);
    expect(ctx._calls.texts.some(t => t.text === '💧')).toBe(true);
    expect(ctx._calls.texts.some(t => t.text === 'F')).toBe(false);
  });

  it('does not leak fading alpha between customers and preserves reduced-motion coordinates', () => {
    const state = {
      customers: [
        { id: 'fade', state: 'leaving', exitPhase: 'fading', exitFadeProgress: 0.4, x: 500, y: 300 },
        { id: 'solid', state: 'entering', x: 700, y: 350 },
      ], tables: [], chairs: [], restaurant: {},
    };
    const ctx = recordCtx();
    drawCustomerLayer(ctx, state, camera, { timeMs: 200, reducedMotion: true });
    expect(ctx._calls.arcs).toEqual(expect.arrayContaining([
      expect.objectContaining({ x: 500, y: 296, alpha: 0.6 }),
      expect.objectContaining({ x: 700, y: 346, alpha: 1 }),
    ]));
    expect(ctx._calls.saves).toBe(5);
    expect(ctx._calls.restores).toBe(5);
    expect(ctx._calls.lines).toEqual(expect.any(Array));
  });

  it('suppresses fading limb animation in reduced motion at every time', () => {
    const state = {
      customers: [{ id: 'fade', state: 'leaving', exitPhase: 'fading', exitFadeProgress: 0.4, x: 500, y: 300 }],
      tables: [], chairs: [], restaurant: {},
    };
    const first = recordCtx();
    const second = recordCtx();
    drawCustomerLayer(first, state, camera, { timeMs: 0, reducedMotion: true });
    drawCustomerLayer(second, state, camera, { timeMs: 200, reducedMotion: true });
    expect(first._calls.lines).toEqual(second._calls.lines);
    expect(first._calls.arcs[0]).toMatchObject({ x: 500, y: 296, alpha: 0.6 });
    expect(second._calls.arcs[0]).toMatchObject({ x: 500, y: 296, alpha: 0.6 });
  });

  it('uses the dish fallback when malformed truthy dishes accompany an item', () => {
    const ctx = recordCtx();
    expect(() => drawFurnitureLayer(ctx, {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [],
      dishes: {}, serviceItems: [{ id: 'i', kind: 'dish', menuItemId: 'missing', state: 'on_service', x: 10, y: 20 }],
    }, camera)).not.toThrow();
    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '🍽️', x: 10, y: 20 }));
  });

  it('safely ignores malformed service-item arrays', () => {
    expect(() => drawFurnitureLayer(recordCtx(), {
      tables: [], chairs: [], kitchenStations: [], serviceTables: [], equipment: [],
      dishes: [], serviceItems: {},
    }, camera)).not.toThrow();
    expect(() => drawStaffLayer(recordCtx(), {
      staff: [{ id: 's', name: 'A', role: 'waiter', x: 1, y: 1, carryingServiceItemId: 'x' }],
      serviceItems: true, dishes: [], restaurant: {},
    }, camera)).not.toThrow();
  });
});

describe('drawCustomerLayer', () => {
  const camera = { x: 0, y: 0, zoom: 1 };

  it('uses per-customer consumption buckets with full-scan parity and fewer item visits', () => {
    const customers = [
      { id: 'c1', state: 'eating', tableId: 't1', chairId: 'ch1' },
      { id: 'c2', state: 'eating', tableId: 't2', chairId: 'ch2' },
    ];
    const serviceItems = [
      { id: 'c1-dish', kind: 'dish', customerId: 'c1', state: 'delivered', consumptionStartedAt: 0 },
      { id: 'c1-drink', kind: 'drink', customerId: 'c1', state: 'delivered', consumptionStartedAt: 120 },
      { id: 'c2-drink', kind: 'drink', customerId: 'c2', state: 'delivered', consumptionStartedAt: 150 },
      ...Array.from({ length: 4 }, (_, index) => ({
        id: `other-${index}`, kind: 'dish', customerId: 'other', state: 'delivered',
        consumptionStartedAt: 0,
      })),
    ];
    const state = {
      restaurant: { gameTime: 240 },
      customers,
      tables: [{ id: 't1', x: 100, y: 100 }, { id: 't2', x: 200, y: 100 }],
      chairs: [
        { id: 'ch1', tableId: 't1', x: 110, y: 80 },
        { id: 'ch2', tableId: 't2', x: 210, y: 80 },
      ],
      serviceItems,
    };
    const indexes = createRenderIndexes(state);
    const referenceItems = [...serviceItems];
    const countMapVisits = items => {
      let visits = 0;
      Object.defineProperty(items, 'map', {
        configurable: true,
        value(callback, thisArg) {
          return Array.prototype.map.call(this, (...args) => {
            visits += 1;
            return callback.apply(thisArg, args);
          });
        },
      });
      return () => visits;
    };
    const referenceVisitCount = countMapVisits(referenceItems);
    const reference = customers.map(customer => {
      const before = referenceVisitCount();
      const fraction = getCustomerConsumptionRemainingFraction(
        customer, referenceItems, state.restaurant.gameTime,
      );
      return { fraction, visits: referenceVisitCount() - before };
    });
    const fullCollectionVisits = countMapVisits(state.serviceItems);
    const bucketVisitCounts = customers.map(customer =>
      countMapVisits(indexes.serviceItemsByCustomerId.get(customer.id)));
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, camera, { indexes });

    const indexedVisits = bucketVisitCounts.map(count => count());
    const progressFills = ctx._calls.rectColours.filter(rect => rect.colour === '#ffd400');
    expect(reference.map(result => result.fraction)).toEqual([0.5, 0.5]);
    expect(reference.map(result => result.visits)).toEqual([serviceItems.length, serviceItems.length]);
    expect(fullCollectionVisits()).toBe(0);
    expect(indexedVisits).toEqual([2, 1]);
    expect(indexedVisits.reduce((sum, count) => sum + count, 0))
      .toBeLessThan(reference.reduce((sum, result) => sum + result.visits, 0));
    expect(progressFills).toEqual([
      expect.objectContaining({ x: 135, y: 85, w: 1, h: 7, colour: '#ffd400' }),
      expect.objectContaining({ x: 235, y: 85, w: 1, h: 7, colour: '#ffd400' }),
    ]);
  });

  it('uses first strict table and composite chair matches from supplied render indexes', () => {
    const table = { id: 1, x: 100, y: 100 };
    const matchingChair = { id: 'chair', tableId: 1, x: 110, y: 80 };
    const state = {
      tables: [table, { id: 1, x: 500, y: 500 }],
      chairs: [
        { id: 'chair', tableId: 'other', x: 700, y: 700 },
        matchingChair,
        { id: 'chair', tableId: 1, x: 600, y: 600 },
      ],
      customers: [{ id: 'customer', state: 'seated', tableId: 1, chairId: 'chair' }],
    };
    const indexes = createRenderIndexes(state);
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, camera, { indexes });

    expectFigureFeet(ctx, 120, 85, true);
    expect(indexes.tablesById.get(1)).toBe(table);
    expect(indexes.chairsByIdAndTableId.get('chair').get(1)).toBe(matchingChair);
  });

  it.each(['leaving', 'checkout_queued', 'checkout_moving'])(
    'keeps a %s customer seated visually until they physically leave the chair', stateName => {
      const chair = { id: 'ch1', tableId: 't1', x: 350, y: 320 };
      const table = { id: 't1', x: 340, y: 340 };
      let customer = {
        id: 'c1', partyId: 'p1', state: stateName, chairId: chair.id, tableId: table.id,
        x: 360, y: 330, menuOutcome: stateName === 'leaving' ? 'unaffordable' : 'ordered',
      };
      customer = { ...customer, ...recordSeatResidency(customer, chair, table) };
      const state = { customers: [customer], chairs: [chair], tables: [table] };
      const waiting = recordCtx();
      drawCustomerLayer(waiting, state, camera);
      expect(waiting._calls.arcs[0].x).toBeCloseTo(360, 0);
      expect(waiting._calls.arcs[0].y).toBe(325);
      expect(waiting._calls.lines.every(point => point.y < table.y)).toBe(true);

      const departed = recordCtx();
      drawCustomerLayer(departed, {
        ...state,
        customers: [{ ...customer, x: 360, y: 300 }],
      }, camera);
      expect(departed._calls.arcs[0].x).toBeCloseTo(360, 0);
      expect(departed._calls.arcs[0].y).toBeCloseTo(296, 0);
      expect(departed._calls.lines).toContainEqual({ x: 366, y: 318 });
    },
  );

  it('fits an upright deciding customer into its chair and centres its menu beneath it', () => {
    const ctx = recordCtx();
    drawCustomerLayer(ctx, {
      customers: [{ id: 'c1', state: 'seated', chairId: 'ch1', tableId: 't1', x: 800, y: 400 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 100, y: 100 }],
      tables: [{ id: 't1', x: 140, y: 90 }],
    }, { x: 0, y: 0, zoom: 1 });

    expectFigureFeet(ctx, 110, 105, true);
    expect(ctx._calls.rects).toContainEqual({ x: 98, y: 112, w: 24, h: 16 });
    expect(ctx._calls.rotations.at(-1)).toBe(0);
  });

  it.each([
    ['seated', { state: 'seated', dishId: null }, { x: 110, y: 105 }],
    ['ordering', { state: 'ordering', dishId: 'dish' }, { x: 110, y: 105 }],
    ['eating', { state: 'eating', dishId: 'dish' }, { x: 110, y: 105 }],
    ['waiting_for_items', { state: 'waiting_for_items', dishId: 'dish' }, { x: 110, y: 105 }],
    ['waiting_for_party', { state: 'waiting_for_party', menuOutcome: 'unaffordable', dishId: null }, { x: 110, y: 105 }],
    ['moving', { state: 'entering' }, { x: 800, y: 396 }],
    ['paying', { state: 'paying' }, { x: 800, y: 396 }],
  ])('uses chair geometry only for seated visual states: %s', (_label, customer, expected) => {
    const ctx = recordCtx();
    drawCustomerLayer(ctx, {
      customers: [{ id: 'c1', chairId: 'ch1', tableId: 't1', x: 800, y: 400, ...customer }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 100, y: 100 }],
      tables: [{ id: 't1', x: 140, y: 90 }],
    }, camera);

    const seated = ['seated', 'ordering', 'eating', 'waiting_for_items', 'waiting_for_party']
      .includes(_label);
    expectFigureFeet(ctx, expected.x, expected.y, seated);
  });

  it('renders guided customer at dynamic x/y even without tableId', () => {
    const customers = [
      { id: 'c1', archetype: 'regular', state: 'entering', x: 850, y: 370 },
    ];
    const state = { customers, tables: [], restaurant: {} };
    const ctx = recordCtx();
    drawCustomerLayer(ctx, state, camera);
    expect(ctx._calls.arcs.length).toBe(1);
    expect(ctx._calls.arcs[0].x).toBeCloseTo(850, 0);
    expect(ctx._calls.arcs[0].y).toBe(366);
  });

  it('animates a guided customer only while public movement status is traversing', () => {
    const goal = { x: 950, y: 370 };
    const traversing = withMovementStatuses({
      customers: [{ id: 'c1', state: 'entering', x: 850, y: 370, navigationGoal: goal }],
      tables: [], restaurant: {},
    }, {
      c1: { goal, status: { plan: 'scheduled', motion: 'traversing' } },
    });
    const holding = withMovementStatuses({
      customers: [{ id: 'c1', state: 'entering', x: 850, y: 370, navigationGoal: goal }],
      tables: [], restaurant: {},
    }, {
      c1: { goal, status: { plan: 'scheduled', motion: 'holding' } },
    });
    const traversingStart = recordCtx();
    const traversingLater = recordCtx();
    const holdingStart = recordCtx();
    const holdingLater = recordCtx();

    drawCustomerLayer(traversingStart, traversing, camera, { timeMs: 0 });
    drawCustomerLayer(traversingLater, traversing, camera, { timeMs: 200 });
    drawCustomerLayer(holdingStart, holding, camera, { timeMs: 0 });
    drawCustomerLayer(holdingLater, holding, camera, { timeMs: 200 });

    expect(traversingStart._calls.lines).not.toEqual(traversingLater._calls.lines);
    expect(holdingStart._calls.lines).not.toEqual(holdingLater._calls.lines);
    expect(holdingStart._calls.lines.slice(-2)).toEqual(holdingLater._calls.lines.slice(-2));
  });

  it('renders seated customer on their assigned chair instead of the table', () => {
    const customers = [
      { id: 'c1', archetype: 'regular', state: 'seated', tableId: 't1', chairId: 'ch1' },
    ];
    const tables = [{ id: 't1', x: 200, y: 200, status: 'occupied', seats: 2 }];
    const chairs = [{ id: 'ch1', tableId: 't1', x: 210, y: 180 }];
    const state = { customers, tables, chairs, restaurant: {} };
    const ctx = recordCtx();
    drawCustomerLayer(ctx, state, camera);
    expect(ctx._calls.arcs.length).toBe(1);
    expectFigureFeet(ctx, 220, 185, true);
  });

  it('shows a cream open-book menu held by a seated customer who is deciding', () => {
    const customers = [
      { id: 'c1', archetype: 'regular', state: 'seated', tableId: 't1', chairId: 'ch1', dishId: null },
    ];
    const tables = [{ id: 't1', x: 200, y: 200, status: 'occupied', seats: 2 }];
    const chairs = [{ id: 'ch1', tableId: 't1', x: 210, y: 180 }];
    const state = { customers, tables, chairs, restaurant: {} };
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, camera);

    expect(ctx._calls.lines.length).toBeGreaterThanOrEqual(5);
    expect(ctx._calls.rectColours).toContainEqual({
      x: 208, y: 192, w: 24, h: 16, colour: '#f3e6bd',
    });
    expect(ctx._calls.strokeRects).toContainEqual({
      x: 208, y: 192, w: 24, h: 16, colour: '#4d3a1f',
    });
  });

  it.each([0, 1, 2, 3])('keeps a seated customer upright at chair rotation %s', rotation => {
    const ctx = recordCtx();
    drawCustomerLayer(ctx, {
      customers: [{ id: 'c1', state: 'seated', tableId: 't1', chairId: 'ch1' }],
      tables: [{ id: 't1', x: 200, y: 200 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 210, y: 180, rotation }],
      restaurant: {},
    }, camera);
    expect(ctx._calls.rotations).toContain(0);
    expect(ctx._calls.rotations).not.toContain(Math.PI / 2);
    expect(ctx._calls.rotations).not.toContain(Math.PI);
    expect(ctx._calls.rotations).not.toContain(-Math.PI / 2);
  });

  it('keeps the menu visible while a customer is ordering', () => {
    const state = {
      customers: [{ id: 'c1', archetype: 'regular', gender: 'female', state: 'ordering', tableId: 't1', chairId: 'ch1', dishId: 'd1' }],
      tables: [{ id: 't1', x: 200, y: 200, status: 'occupied', seats: 2 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 210, y: 180 }],
      restaurant: {},
    };
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, camera);

    expect(ctx._calls.rects).toContainEqual({ x: 208, y: 192, w: 24, h: 16 });
    expect(ctx._calls.strokes).toContainEqual({ colour: '#e66a9c' });
    expect(ctx._calls.texts.some(call => call.text === 'ordering')).toBe(false);
  });

  it.each([0, 1, 2, 3])('keeps the ordering menu upright at chair rotation %s', rotation => {
    const state = {
      customers: [{
        id: 'c1', archetype: 'regular', gender: 'female', state: 'ordering',
        tableId: 't1', chairId: 'ch1', dishId: 'd1',
      }],
      tables: [{ id: 't1', x: 200, y: 200, status: 'occupied', seats: 2 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 210, y: 180, rotation }],
      restaurant: {},
    };
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, camera);

    expect(ctx._calls.rects).toContainEqual({ x: 208, y: 192, w: 24, h: 16 });
    expect(ctx._calls.moves).toContainEqual({ x: 220, y: 193 });
    expect(ctx._calls.lines).toContainEqual({ x: 220, y: 207 });
  });

  it('hides the menu after the order while waiting for items', () => {
    const state = {
      customers: [{
        id: 'c1', archetype: 'regular', state: 'waiting_for_items',
        tableId: 't1', chairId: 'ch1', dishId: 'd1',
      }],
      tables: [{ id: 't1', x: 200, y: 200, status: 'occupied', seats: 2 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 210, y: 180, rotation: 0 }],
      restaurant: {},
    };
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, camera);

    expect(ctx._calls.rects).not.toContainEqual({ x: 208, y: 192, w: 24, h: 16 });
  });

  it.each([false, true])('keeps the menu hidden after food patience expires (consumed drink: %s)', consumedDrink => {
    const state = {
      customers: [startFoodPatience({
        id: 'c1', archetype: 'regular', state: 'waiting_for_items',
        tableId: 't1', chairId: 'ch1', dishId: 'd1',
        dishPriceAtOrder: 12, orderSubtotal: 12, patienceMax: 100,
        drinkId: consumedDrink ? 'water' : null,
        orderedServiceItemIds: consumedDrink ? ['food', 'drink'] : ['food'],
        consumedServiceItemIds: consumedDrink ? ['drink'] : [],
      }, 0)],
      tables: [{ id: 't1', x: 200, y: 200, status: 'occupied', seats: 2 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 210, y: 180 }],
      restaurant: { gameTime: 100 },
      serviceItems: [
        { id: 'food', kind: 'dish', customerId: 'c1', tableId: 't1', state: 'ordered' },
        ...(consumedDrink ? [{
          id: 'drink', kind: 'drink', customerId: 'c1', tableId: 't1',
          state: 'dirty_at_table', deliveredAt: 20, consumedAt: 50,
        }] : []),
      ],
      staff: [],
    };
    const expired = expireFoodPatience(state, 100);
    expect(expired.customers[0]).toMatchObject({ state: 'seated', foodOutcome: 'cancelled', dishId: null });
    const ctx = recordCtx();

    drawCustomerLayer(ctx, expired, camera);

    expect(ctx._calls.arcs).toHaveLength(1);
    expect(ctx._calls.rectColours).not.toContainEqual({
      x: 208, y: 192, w: 24, h: 16, colour: '#f3e6bd',
    });
  });

  it('does not render seated customers without an explicit valid chair', () => {
    const state = {
      customers: [{ id: 'c1', archetype: 'regular', state: 'seated', tableId: 't1', dishId: null }],
      tables: [{ id: 't1', x: 200, y: 200, status: 'occupied', seats: 2 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 210, y: 180 }],
      restaurant: {},
    };
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, camera);

    expect(ctx._calls.arcs).toHaveLength(0);
    expect(ctx._calls.rects).toHaveLength(0);
  });

  it('renders guided customer by x/y even when tableId is also set', () => {
    // guided customer has tableId assigned but hasn't been seated yet
    const customers = [
      { id: 'c1', archetype: 'regular', state: 'entering', x: 850, y: 370, tableId: 't1' },
    ];
    const tables = [{ id: 't1', x: 200, y: 200, status: 'reserved', seats: 2 }];
    const state = { customers, tables, restaurant: {} };
    const ctx = recordCtx();
    drawCustomerLayer(ctx, state, camera);
    expect(ctx._calls.arcs.length).toBe(1);
    // should use dynamic x/y, not table position
    expect(ctx._calls.arcs[0].x).toBeCloseTo(850, 0);
    expect(ctx._calls.arcs[0].y).toBe(366);
  });

  it('animates a fading customer only while movement status is traversing', () => {
    const goal = { x: 620, y: 300 };
    const holding = withMovementStatuses({
      customers: [{
        id: 'c1', gender: 'male', state: 'leaving', exitPhase: 'fading',
        exitFadeProgress: 0.2, x: 500, y: 300, navigationGoal: goal,
      }],
      tables: [], chairs: [], restaurant: {},
    }, {
      c1: { goal, status: { plan: 'scheduled', motion: 'holding' } },
    });
    const traversing = withMovementStatuses({
      customers: [{
        id: 'c1', gender: 'male', state: 'leaving', exitPhase: 'fading',
        exitFadeProgress: 0.2, x: 500, y: 300, navigationGoal: goal,
      }],
      tables: [], chairs: [], restaurant: {},
    }, {
      c1: { goal, status: { plan: 'scheduled', motion: 'traversing' } },
    });
    const start = recordCtx();
    const later = recordCtx();
    const movingStart = recordCtx();
    const movingLater = recordCtx();
    const reducedStart = recordCtx();
    const reducedLater = recordCtx();

    drawCustomerLayer(start, holding, camera, { timeMs: 0, reducedMotion: false });
    drawCustomerLayer(later, holding, camera, { timeMs: 200, reducedMotion: false });
    drawCustomerLayer(movingStart, traversing, camera, { timeMs: 0, reducedMotion: false });
    drawCustomerLayer(movingLater, traversing, camera, { timeMs: 200, reducedMotion: false });
    drawCustomerLayer(reducedStart, traversing, camera, { timeMs: 0, reducedMotion: true });
    drawCustomerLayer(reducedLater, traversing, camera, { timeMs: 200, reducedMotion: true });

    expect(start._calls.lines).not.toEqual(later._calls.lines);
    expect(start._calls.lines.slice(-2)).toEqual(later._calls.lines.slice(-2));
    expect(movingStart._calls.lines).not.toEqual(movingLater._calls.lines);
    expect(movingStart._calls.lines.slice(-2)).not.toEqual(movingLater._calls.lines.slice(-2));
    expect(reducedStart._calls.lines).toEqual(reducedLater._calls.lines);
  });

  it('renders paying customers at their checkout position instead of their chair', () => {
    const state = {
      customers: [{ id: 'c1', state: 'paying', x: 780, y: 140, tableId: 't1', chairId: 'ch1' }],
      tables: [{ id: 't1', x: 200, y: 200 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: 210, y: 180 }],
      restaurant: {},
    };
    const ctx = recordCtx();

    drawCustomerLayer(ctx, state, camera);

    expectFigureFeet(ctx, 780, 136);
  });

  it('uses the walking pose for a customer traversing to checkout', () => {
    const goal = { x: 600, y: 180 };
    const state = withMovementStatuses({
      customers: [{ id: 'payer', state: 'checkout_moving', x: 500, y: 180,
        navigationGoal: goal }],
      tables: [], chairs: [], restaurant: { gameTime: 10 },
    }, {
      payer: { goal, status: { plan: 'scheduled', motion: 'traversing' } },
    });
    const ctx = recordCtx();
    const drawFigure = vi.spyOn(characterFigure, 'drawStickFigure');

    try {
      drawCustomerLayer(ctx, state, camera, { timeMs: 120, reducedMotion: true });

      expect(drawFigure).toHaveBeenCalledWith(ctx, 500, 176, expect.any(String),
        expect.objectContaining({ activity: 'walking', walking: true, timeMs: 120 }));
    } finally {
      drawFigure.mockRestore();
    }
  });

  it('falls back to finite actor coordinates when seated display geometry is invalid', () => {
    const ctx = recordCtx();
    expect(() => drawCustomerLayer(ctx, {
      customers: [{ id: 'c1', state: 'seated', tableId: 't1', chairId: 'ch1', x: 420, y: 330 }],
      tables: [{ id: 't1', x: 400, y: 300 }],
      chairs: [{ id: 'ch1', tableId: 't1', x: Number.NaN, y: 310 }],
      restaurant: {},
    }, camera)).not.toThrow();

    expect(ctx._calls.arcs).toHaveLength(1);
    expectFigureFeet(ctx, 420, 326, true);
    expect(ctx._calls.rects.some(({ w, h }) => w === 24 && h === 16)).toBe(false);
  });

  it('skips customers with no position and no tableId', () => {
    const customers = [
      { id: 'c1', archetype: 'regular', state: 'waiting' },
    ];
    const state = { customers, tables: [], restaurant: {} };
    const ctx = recordCtx();
    drawCustomerLayer(ctx, state, camera);
    expect(ctx._calls.arcs.length).toBe(0);
  });
});

describe('drawQueueLayer', () => {
  it('renders leased customer anchors and counts members hidden without a lease', () => {
    const members = Array.from({ length: 9 }, (_, partyIndex) =>
      Array.from({ length: 4 }, (_, memberIndex) => ({
        id: `p${partyIndex}-m${memberIndex}`,
        partyId: `p${partyIndex}`,
        gender: memberIndex % 2 ? 'female' : 'male',
      })));
    const state = {
      queue: members.map((partyMembers, partyIndex) => ({
        partyId: `p${partyIndex}`,
        members: partyMembers,
      })),
      // The FIFO front of the queue owns exact level-1 leases (the first nine
      // logical members); the remaining members are hidden logical records.
      queueSlots: members.flat().slice(0, 9).map((member, index) => ({
        memberId: member.id,
        partyId: member.partyId,
        x: 973,
        y: 390 + index * 30,
        slot: index,
      })),
      restaurant: { expansionLevel: 1 },
    };
    const ctx = recordCtx();

    drawQueueLayer(ctx, state, { x: 0, y: 0, zoom: 1 }, { reducedMotion: true });

    expect(ctx._calls.arcs).toHaveLength(9);
    expect(ctx._calls.arcs.map(({ x }) => x)).toEqual(Array(9).fill(973));
    expect(ctx._calls.arcs.map(({ y }) => y)).toEqual([386, 416, 446, 476, 506, 536, 566, 596, 626]);
    expect(ctx._calls.texts).toContainEqual(expect.objectContaining({ text: '+27', y: 660 }));
  });

  it('renders visible queue members with the waiting activity', () => {
    const state = {
      queue: [{ id: 'member', partyId: 'party', gender: 'female' }],
      queueSlots: [{ memberId: 'member', partyId: 'party', x: 973, y: 390 }],
      restaurant: { expansionLevel: 1 },
    };
    const ctx = recordCtx();
    const drawFigure = vi.spyOn(characterFigure, 'drawStickFigure');

    try {
      drawQueueLayer(ctx, state, { x: 0, y: 0, zoom: 1 }, { timeMs: 45, reducedMotion: true });

      expect(drawFigure).toHaveBeenCalledWith(ctx, 973, 386, expect.any(String),
        expect.objectContaining({ activity: 'waiting', timeMs: 45, reducedMotion: true }));
    } finally {
      drawFigure.mockRestore();
    }
  });
});
