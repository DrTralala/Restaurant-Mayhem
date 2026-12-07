import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import UpgradePanel from './UpgradePanel';
import { UPGRADES } from '../data/upgrades';
import { createCookbookState } from '../simulation/cookbook';
import { withOwnedAuthoredDishes } from '../simulation/menuTestFixtures';
import { PLACEABLES } from '../data/placeables';

vi.mock('../state/GameContext', () => ({
  useGameState: vi.fn(),
  useDispatch: vi.fn(),
}));

import { useDispatch, useGameState } from '../state/GameContext';

afterEach(() => vi.restoreAllMocks());

describe('UpgradePanel', () => {
  it('corrects saved quality wording using saved effects without changing purchase terms', () => {
    const saved = Object.freeze({ id: 'u4', name: 'Better Knives', description: 'Dish quality +5%', level: 1,
      costs: Object.freeze([350, 777]), effects: Object.freeze({ type: 'qualityBonus', value: 0.075 }) });
    const dispatch = vi.fn();
    useGameState.mockReturnValue({ upgrades: [saved], restaurant: { funds: 777, expansionLevel: 1 }, serviceTables: [], equipment: [] });
    useDispatch.mockReturnValue(dispatch);
    render(<UpgradePanel />);
    expect(screen.queryByText('Dish quality +5%')).not.toBeInTheDocument();
    expect(screen.getByText('Dish delivery happiness +7.5 points per level. Rounded with other delivery bonuses; capped at 100 happiness. Drinks unaffected.')).toBeVisible();
    const card = screen.getByText('Better Knives').parentElement;
    expect(within(card).getByText('Level 1 → $777')).toBeVisible();
    fireEvent.click(within(card).getByRole('button', { name: 'Buy' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'BUY_UPGRADE', id: 'u4' });
    expect(saved.description).toBe('Dish quality +5%');
  });
  it('displays finite equipment multipliers when state values are missing', () => {
    useGameState.mockReturnValue({
      upgrades: [],
      restaurant: { funds: 0, expansionLevel: 4 },
      serviceTables: [],
      equipment: [{
        id: 'eq1', name: 'Toaster', owned: true, level: 2,
        upgradeCosts: [100, 200], purchaseCost: 200,
      }],
    });
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Speed: 110% · Quality: +5%')).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('does not offer service-counter purchases from Upgrades', () => {
    const startPlacement = vi.fn();
    useGameState.mockReturnValue({
      upgrades: [],
      restaurant: { funds: 500, expansionLevel: 1 },
      serviceTables: [{ id: 'st1' }],
      equipment: [],
    });
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel onStartPlacement={startPlacement} />);

    expect(screen.queryByRole('heading', { name: 'Service' })).not.toBeInTheDocument();
    expect(screen.queryByText('Service counter')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Buy ($300)' })).not.toBeInTheDocument();
    expect(startPlacement).not.toHaveBeenCalled();
  });

  it('starts oven placement without purchasing equipment immediately', () => {
    const dispatch = vi.fn();
    const startPlacement = vi.fn();
    useGameState.mockReturnValue({
      upgrades: [],
      restaurant: { funds: 500, expansionLevel: 1 },
      serviceTables: [],
      equipment: [{
        id: 'eq2', name: 'Oven', owned: false, level: 1,
        upgradeCosts: [250], purchaseCost: 500,
        speedMultiplier: 1, qualityBonus: 0,
      }],
    });
    useDispatch.mockReturnValue(dispatch);

    render(<UpgradePanel onStartPlacement={startPlacement} />);
    screen.getByRole('button', { name: 'Buy ($500)' }).click();

    expect(startPlacement).toHaveBeenCalledWith({
      itemType: 'equipmentStation', equipmentId: 'eq2',
    });
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'BUY_EQUIPMENT' }));
  });
});

describe('UpgradePanel equipment upgrade preview', () => {
  const baseState = (equipment, funds = 1000) => ({
    upgrades: [],
    restaurant: { funds, expansionLevel: 1 },
    serviceTables: [],
    equipment,
  });

  it('shows canonical next-level preview for owned level 1 equipment', () => {
    useGameState.mockReturnValue(baseState([{
      id: 'eq1', name: 'Toaster', owned: true, level: 1,
      upgradeCosts: [100], purchaseCost: 200, speedMultiplier: 1, qualityBonus: 0,
    }]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Speed: 100% · Quality: +0%')).toBeVisible();
    expect(screen.getByText('After upgrade: Speed 110% · Quality +5%')).toBeVisible();
  });

  it('shows level 9 to 10 next-level preview', () => {
    useGameState.mockReturnValue(baseState([{
      id: 'eq2', name: 'Oven', owned: true, level: 9,
      upgradeCosts: [250, 500, 1000, 2000, 4000, 8000, 16000, 32000, 64000],
      purchaseCost: 500,
    }], 100000));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Speed: 180% · Quality: +40%')).toBeVisible();
    expect(screen.getByText('After upgrade: Speed 190% · Quality +45%')).toBeVisible();
  });

  it('omits next-level preview for unowned equipment', () => {
    useGameState.mockReturnValue(baseState([{
      id: 'eq3', name: 'Fryer', owned: false, level: 1,
      upgradeCosts: [200], purchaseCost: 400,
    }]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText(/Not owned/)).toBeVisible();
    expect(screen.queryByText(/After upgrade:/)).not.toBeInTheDocument();
  });

  it('omits next-level preview for maxed equipment', () => {
    useGameState.mockReturnValue(baseState([{
      id: 'eq1', name: 'Toaster', owned: true, level: 10,
      upgradeCosts: [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600],
      purchaseCost: 200,
    }]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByRole('button', { name: 'Max' })).toBeDisabled();
    expect(screen.queryByText(/After upgrade:/)).not.toBeInTheDocument();
  });

  it('keeps legacy current overrides while previewing canonical next level', () => {
    useGameState.mockReturnValue(baseState([{
      id: 'eq4', name: 'Blender', owned: true, level: 3,
      upgradeCosts: [150, 300, 600], purchaseCost: 300,
      speedMultiplier: 1.5, qualityBonus: 0.2,
    }]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Speed: 150% · Quality: +20%')).toBeVisible();
    expect(screen.getByText('After upgrade: Speed 130% · Quality +15%')).toBeVisible();
  });

  it('keeps the next-level preview visible when the upgrade is unaffordable', () => {
    useGameState.mockReturnValue(baseState([{
      id: 'eq1', name: 'Toaster', owned: true, level: 1,
      upgradeCosts: [100], purchaseCost: 200, speedMultiplier: 1, qualityBonus: 0,
    }], 0));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('After upgrade: Speed 110% · Quality +5%')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Upgrade ($100)' })).toBeDisabled();
  });

  it('dispatches the unchanged equipment upgrade action', () => {
    const dispatch = vi.fn();
    useGameState.mockReturnValue(baseState([{
      id: 'eq1', name: 'Toaster', owned: true, level: 1,
      upgradeCosts: [100], purchaseCost: 200, speedMultiplier: 1, qualityBonus: 0,
    }]));
    useDispatch.mockReturnValue(dispatch);

    render(<UpgradePanel />);
    screen.getByRole('button', { name: 'Upgrade ($100)' }).click();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 100 });
  });

  it.each([
    ['missing', undefined],
    ['NaN', NaN],
    ['fractional', 2.5],
    ['zero', 0],
  ])('suppresses next-level preview and NaN text for owned equipment with %s level', (label, level) => {
    useGameState.mockReturnValue(baseState([{
      id: 'eq5', name: 'Coffee Machine', owned: true, level,
      upgradeCosts: [175, 350, 700], purchaseCost: 350,
    }]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Speed: 100% · Quality: +0%')).toBeVisible();
    expect(screen.queryByText(/After upgrade:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN%/)).not.toBeInTheDocument();
  });
});

describe('UpgradePanel equipment upgrade safety', () => {
  const panelState = (equipment, funds = 1000) => ({
    upgrades: [],
    restaurant: { funds, expansionLevel: 1 },
    serviceTables: [],
    equipment,
  });

  const ownedToaster = (overrides = {}) => ({
    id: 'eq1', name: 'Toaster', owned: true, level: 1,
    upgradeCosts: [100], purchaseCost: 200, speedMultiplier: 1, qualityBonus: 0,
    ...overrides,
  });

  it.each([
    ['a fractional level', { level: 1.5, upgradeCosts: [100] }],
    ['a missing cost', { level: 1, upgradeCosts: [] }],
  ])('shows unavailable for owned equipment with %s instead of an Upgrade ($0) button', (_label, overrides) => {
    useGameState.mockReturnValue(panelState([ownedToaster(overrides)]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Upgrade unavailable.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Upgrade ($0)' })).not.toBeInTheDocument();
    expect(screen.queryByText(/After upgrade:/)).not.toBeInTheDocument();
  });

  it('treats an above-cap level as unavailable rather than maxed', () => {
    useGameState.mockReturnValue(panelState([ownedToaster({ level: 11 })]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Upgrade unavailable.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Max' })).not.toBeInTheDocument();
  });

  it('disables a valid upgrade with nonfinite funds while showing its real terms', () => {
    useGameState.mockReturnValue(panelState([ownedToaster()], Number.NaN));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Level 1 → $100')).toBeVisible();
    expect(screen.getByText('After upgrade: Speed 110% · Quality +5%')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Upgrade ($100)' })).toBeDisabled();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.queryByText('Upgrade unavailable.')).not.toBeInTheDocument();
  });

  it('recomputes the upgrade quote when funds change on rerender and keeps the action payload', () => {
    const dispatch = vi.fn();
    useGameState.mockReturnValue(panelState([ownedToaster()], 99));
    useDispatch.mockReturnValue(dispatch);

    const { rerender } = render(<UpgradePanel />);
    expect(screen.getByRole('button', { name: 'Upgrade ($100)' })).toBeDisabled();

    useGameState.mockReturnValue(panelState([ownedToaster()], 100));
    rerender(<UpgradePanel />);

    const button = screen.getByRole('button', { name: 'Upgrade ($100)' });
    expect(button).toBeEnabled();
    button.click();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 100 });
  });

  it('gates the unowned purchase on finite funds and explains the placement charge', () => {
    const startPlacement = vi.fn();
    useGameState.mockReturnValue(panelState([{
      id: 'eq2', name: 'Oven', owned: false, level: 1,
      upgradeCosts: [250], purchaseCost: 500,
    }], Number.NaN));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel onStartPlacement={startPlacement} />);

    expect(screen.getByText('Place the station to purchase. Charged only after valid placement; cancelling costs nothing.')).toBeVisible();
    const button = screen.getByRole('button', { name: 'Buy ($500)' });
    expect(button).toBeDisabled();
    button.click();
    expect(startPlacement).not.toHaveBeenCalled();
  });

  it('does not fabricate an unowned price when the purchase cost is malformed', () => {
    useGameState.mockReturnValue(panelState([{
      id: 'eq2', name: 'Oven', owned: false, level: 1,
      upgradeCosts: [250], purchaseCost: Number.NaN,
    }]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });
});

describe('UpgradePanel expansion preview', () => {
  const expansionStationDescription = `Adds one ${PLACEABLES.kitchenStation.label} at no extra cost. It can prepare drinks; food equipment is purchased separately.`;

  const expansionState = (expansionLevel, funds) => ({
    upgrades: [],
    restaurant: { funds, expansionLevel },
    serviceTables: [],
    equipment: [],
  });

  it('shows canonical level 1 copy, affordable funds and dispatches the exact EXPAND action', () => {
    const dispatch = vi.fn();
    useGameState.mockReturnValue(expansionState(1, 1000));
    useDispatch.mockReturnValue(dispatch);

    render(<UpgradePanel />);

    expect(screen.getByText('Level 1 / 4')).toBeVisible();
    expect(screen.getByText('Floor: 43 × 31 → 52 × 37 grid tiles.')).toBeVisible();
    expect(screen.getByText(expansionStationDescription)).toBeVisible();
    expect(screen.getByText('Station placement is checked on purchase. If no valid space is available, nothing is charged.')).toBeVisible();
    expect(screen.getByText('Balance after this choice and next payroll: $0.')).toBeVisible();

    const button = screen.getByRole('button', { name: 'Expand ($1000)' });
    expect(button).toBeEnabled();
    button.click();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPAND' });
  });

  it.each([
    [1, 1000, '43 × 31 → 52 × 37', 1000],
    [2, 3000, '52 × 37 → 61 × 43', 3000],
    [3, 6000, '61 × 43 → 70 × 49', 6000],
  ])('shows the next-purchase terms for level %i', (level, funds, floorCopy, cost) => {
    useGameState.mockReturnValue(expansionState(level, funds));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText(`Floor: ${floorCopy} grid tiles.`)).toBeVisible();
    expect(screen.getByText(expansionStationDescription)).toBeVisible();
    expect(screen.getByText('Station placement is checked on purchase. If no valid space is available, nothing is charged.')).toBeVisible();
    expect(screen.getByText('Balance after this choice and next payroll: $0.')).toBeVisible();
    expect(screen.getByRole('button', { name: `Expand ($${cost})` })).toBeEnabled();
  });

  it('associates the guidance with the button using a per-panel unique id', () => {
    useGameState.mockReturnValue(expansionState(1, 1000));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);
    render(<UpgradePanel />);

    const buttons = screen.getAllByRole('button', { name: 'Expand ($1000)' });
    expect(buttons).toHaveLength(2);
    const firstId = buttons[0].getAttribute('aria-describedby');
    const secondId = buttons[1].getAttribute('aria-describedby');

    expect(firstId).toBeTruthy();
    expect(secondId).toBeTruthy();
    expect(secondId).not.toBe(firstId);
    const description = document.getElementById(firstId);
    expect(description).toHaveTextContent('Floor: 43 × 31 → 52 × 37 grid tiles.');
    expect(description).toHaveTextContent(expansionStationDescription);
    expect(description).toHaveTextContent('Station placement is checked on purchase. If no valid space is available, nothing is charged.');
    expect(buttons[0]).toHaveAccessibleDescription(/Balance after this choice and next payroll: \$0\./);
  });

  it('states the shortfall for finite funds below the cost and disables the button', () => {
    useGameState.mockReturnValue(expansionState(1, 999.5));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Needs $1000 in available funds.')).toBeVisible();
    expect(screen.queryByText(/Balance after this choice and next payroll/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand ($1000)' })).toBeDisabled();
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['missing', undefined],
  ])('reports unavailable funds without fabricating a balance for %s funds', (_label, funds) => {
    useGameState.mockReturnValue(expansionState(1, funds));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Funds unavailable.')).toBeVisible();
    expect(screen.queryByText(/Balance after this choice and next payroll|Needs \$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN|undefined/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand ($1000)' })).toBeDisabled();
  });

  it('uses actual subtraction for fractional balances', () => {
    useGameState.mockReturnValue(expansionState(2, 3050.5));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Floor: 52 × 37 → 61 × 43 grid tiles.')).toBeVisible();
    expect(screen.getByText('Balance after this choice and next payroll: $50.50.')).toBeVisible();
  });

  it('shows the maximum state with a disabled Max button and no next-purchase terms', () => {
    const dispatch = vi.fn();
    useGameState.mockReturnValue(expansionState(4, 20000));
    useDispatch.mockReturnValue(dispatch);

    render(<UpgradePanel />);

    expect(screen.getByText('Level 4 / 4')).toBeVisible();
    expect(screen.getByText('Maximum expansion reached.')).toBeVisible();
    expect(screen.queryByText(/Floor:|Drinks Dispenser|Funds/)).not.toBeInTheDocument();

    const button = screen.getByRole('button', { name: 'Max' });
    expect(button).toBeDisabled();
    button.click();

    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['zero', 0],
    ['fractional', 2.5],
    ['string', '1'],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['above maximum', 5],
  ])('shows an unavailable expansion for a %s level', (_label, expansionLevel) => {
    useGameState.mockReturnValue(expansionState(expansionLevel, 20000));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Expansion unavailable.')).toBeVisible();
    expect(screen.queryByText(/Floor:|Funds|Level /)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN|undefined/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
  });

  it('recomputes the quote when funds change on rerender', () => {
    useGameState.mockReturnValue(expansionState(1, 999));
    useDispatch.mockReturnValue(vi.fn());

    const { rerender } = render(<UpgradePanel />);

    expect(screen.getByText('Needs $1000 in available funds.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Expand ($1000)' })).toBeDisabled();

    useGameState.mockReturnValue(expansionState(1, 1000));
    rerender(<UpgradePanel />);

    expect(screen.getByText('Balance after this choice and next payroll: $0.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Expand ($1000)' })).toBeEnabled();
  });
});

describe('UpgradePanel global upgrade quotes', () => {
  const panelState = (upgrades, funds = 1000) => ({
    upgrades,
    restaurant: { funds, expansionLevel: 1 },
    serviceTables: [],
    equipment: [],
  });

  const globalUpgrade = (overrides = {}) => ({
    id: 'u3',
    name: 'Faster Oven',
    description: 'All cooking 10% faster',
    level: 0,
    costs: [400, 800],
    ...overrides,
  });

  it('shows the real next cost and dispatches BUY_UPGRADE without a caller price', () => {
    const dispatch = vi.fn();
    useGameState.mockReturnValue(panelState([globalUpgrade()], 1000));
    useDispatch.mockReturnValue(dispatch);

    render(<UpgradePanel />);

    expect(screen.getByText('Level 0 → $400')).toBeVisible();
    expect(screen.queryByText(/After upgrade/)).not.toBeInTheDocument();
    const card = screen.getByText('Faster Oven').closest('div');
    const button = within(card).getByRole('button', { name: 'Buy' });
    expect(button).toBeEnabled();
    expect(within(card).queryByRole('button', { name: /Buy \(\$/ })).not.toBeInTheDocument();
    button.click();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'BUY_UPGRADE', id: 'u3' });
  });

  it('shows Max only at the exact cap', () => {
    useGameState.mockReturnValue(panelState([globalUpgrade({ level: 2, costs: [400, 800] })], 0));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Level 2 (Max)')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Max' })).toBeDisabled();
    expect(screen.queryByText(/→ \$/)).not.toBeInTheDocument();
  });

  it('treats an above-cap level as unavailable rather than maxed', () => {
    useGameState.mockReturnValue(panelState([globalUpgrade({ level: 3, costs: [400, 800] })]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Upgrade unavailable.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Max' })).not.toBeInTheDocument();
  });

  it.each([
    ['missing costs', { costs: undefined }],
    ['empty costs', { costs: [] }],
    ['non-array costs', { costs: 'expensive' }],
    ['a negative current cost', { costs: [-100, 200] }],
    ['a NaN current cost', { costs: [Number.NaN] }],
    ['a fractional level', { level: 0.5 }],
    ['a negative level', { level: -1 }],
  ])('shows a disabled Unavailable instead of a fabricated $0 for %s', (_label, overrides) => {
    useGameState.mockReturnValue(panelState([globalUpgrade(overrides)]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Upgrade unavailable.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
    const card = screen.getByText('Faster Oven').closest('div');
    expect(within(card).queryByRole('button', { name: /Buy/ })).not.toBeInTheDocument();
    expect(within(card).queryByText(/\$0/)).not.toBeInTheDocument();
    expect(within(card).queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('shows unavailable for a sparse cost array at the current level', () => {
    const sparse = [400];
    sparse[2] = 1600;
    useGameState.mockReturnValue(panelState([globalUpgrade({ level: 1, costs: sparse })]));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Upgrade unavailable.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
  });

  it('disables a valid upgrade with nonfinite funds while showing its real terms', () => {
    useGameState.mockReturnValue(panelState([globalUpgrade()], Number.NaN));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Level 0 → $400')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Buy' })).toBeDisabled();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.queryByText('Upgrade unavailable.')).not.toBeInTheDocument();
  });

  it('enables a genuine zero-cost purchase with zero funds', () => {
    useGameState.mockReturnValue(panelState([globalUpgrade({ costs: [0] })], 0));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    expect(screen.getByText('Level 0 → $0')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Buy' })).toBeEnabled();
  });

  it('disables capped Wall Art and gives the cap reason to the button', () => {
    const dispatch = vi.fn();
    useGameState.mockReturnValue({
      ...panelState([UPGRADES.find(upgrade => upgrade.id === 'u7')]),
      restaurant: { funds: 1000, expansionLevel: 1, reputation: 5 },
    });
    useDispatch.mockReturnValue(dispatch);

    render(<UpgradePanel />);

    const card = screen.getByText('Wall Art').closest('div');
    const button = within(card).getByRole('button', { name: 'Buy' });
    expect(button).toBeDisabled();
    const descriptionId = button.getAttribute('aria-describedby');
    expect(descriptionId).toBeTruthy();
    expect(document.getElementById(descriptionId))
      .toHaveTextContent('Reputation is already at the 5-star cap; this upgrade would not increase it.');
    const reactPropsKey = Object.keys(button).find(key => key.startsWith('__reactProps$'));
    expect(reactPropsKey).toBeTruthy();
    button[reactPropsKey].onClick();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('shows the capped partial reputation gain rather than the configured gain', () => {
    useGameState.mockReturnValue({
      ...panelState([UPGRADES.find(upgrade => upgrade.id === 'u7')], 1000),
      restaurant: { funds: 1000, expansionLevel: 1, reputation: 4.95 },
    });
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Wall Art').closest('div');
    expect(within(card).getByText('Reputation gain: +0.05 (to 5).')).toBeVisible();
    expect(within(card).getByRole('button', { name: 'Buy' })).toBeEnabled();
  });

  it('treats exact funds as affordable and one cent short as unaffordable', () => {
    useGameState.mockReturnValue(panelState([globalUpgrade()], 400));
    useDispatch.mockReturnValue(vi.fn());

    const { rerender } = render(<UpgradePanel />);
    expect(screen.getByRole('button', { name: 'Buy' })).toBeEnabled();

    useGameState.mockReturnValue(panelState([globalUpgrade()], 399.99));
    rerender(<UpgradePanel />);

    expect(screen.getByRole('button', { name: 'Buy' })).toBeDisabled();
  });
});

describe('UpgradePanel cash shortfalls', () => {
  const panelState = ({ upgrades = [], equipment = [], funds }) => ({
    upgrades,
    restaurant: { funds, expansionLevel: 1 },
    serviceTables: [],
    equipment,
  });

  const globalUpgrade = (overrides = {}) => ({
    id: 'u3',
    name: 'Faster Oven',
    description: 'All cooking 10% faster',
    level: 0,
    costs: [400, 800],
    ...overrides,
  });

  const ownedToaster = (overrides = {}) => ({
    id: 'eq1', name: 'Toaster', owned: true, level: 1,
    upgradeCosts: [100], purchaseCost: 200, speedMultiplier: 1, qualityBonus: 0,
    ...overrides,
  });

  const describeButton = (button) => {
    const descriptionId = button.getAttribute('aria-describedby');
    expect(descriptionId).toBeTruthy();
    return document.getElementById(descriptionId);
  };

  it('links the global shortfall, removes it at exact funds and keeps the Buy action', () => {
    const dispatch = vi.fn();
    useGameState.mockReturnValue(panelState({ upgrades: [globalUpgrade()], funds: 399.99 }));
    useDispatch.mockReturnValue(dispatch);

    const { rerender } = render(<UpgradePanel />);

    const button = screen.getByRole('button', { name: 'Buy' });
    expect(button).toBeDisabled();
    expect(describeButton(button)).toHaveTextContent('Needs $0.01 more.');

    useGameState.mockReturnValue(panelState({ upgrades: [globalUpgrade()], funds: 400 }));
    rerender(<UpgradePanel />);

    expect(screen.queryByText(/Needs \$.* more\./)).not.toBeInTheDocument();
    const enabled = screen.getByRole('button', { name: 'Buy' });
    expect(enabled).toBeEnabled();
    expect(enabled).toHaveAccessibleDescription(/Balance after this choice and next payroll/);
    enabled.click();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'BUY_UPGRADE', id: 'u3' });
  });

  it.each([
    ['negative funds', -5, 'Needs $405 more.'],
    ['fractional funds', 100.5, 'Needs $299.50 more.'],
  ])('formats the global shortfall for %s as an integer or two decimals', (_label, funds, expected) => {
    useGameState.mockReturnValue(panelState({ upgrades: [globalUpgrade()], funds }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const button = screen.getByRole('button', { name: 'Buy' });
    expect(button).toBeDisabled();
    expect(describeButton(button)).toHaveTextContent(expected);
  });

  it.each([
    ['NaN', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
    ['missing', undefined],
  ])('reports unavailable global funds for %s funds without a fabricated amount', (_label, funds) => {
    useGameState.mockReturnValue(panelState({ upgrades: [globalUpgrade()], funds }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Faster Oven').closest('div');
    const button = within(card).getByRole('button', { name: 'Buy' });
    expect(button).toBeDisabled();
    expect(describeButton(button)).toHaveTextContent('Funds unavailable.');
    expect(within(card).queryByText(/Needs \$.* more\./)).not.toBeInTheDocument();
    expect(within(card).queryByText(/NaN|undefined/)).not.toBeInTheDocument();
  });

  it.each([
    ['maxed', { level: 2, costs: [400, 800] }],
    ['above cap', { level: 3, costs: [400, 800] }],
    ['invalid cost', { costs: [-100, 200] }],
  ])('shows no misleading shortfall for a %s global upgrade', (_label, overrides) => {
    useGameState.mockReturnValue(panelState({ upgrades: [globalUpgrade(overrides)], funds: 0 }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Faster Oven').closest('div');
    expect(within(card).queryByText(/Needs \$|Funds unavailable|\$0 more/)).not.toBeInTheDocument();
  });

  it('uses unique useId-derived global shortfall descriptions across two panels', () => {
    useGameState.mockReturnValue(panelState({ upgrades: [globalUpgrade()], funds: 399.99 }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);
    render(<UpgradePanel />);

    const buttons = screen.getAllByRole('button', { name: 'Buy' });
    expect(buttons).toHaveLength(2);
    const descriptionIds = buttons.map(button => button.getAttribute('aria-describedby'));
    expect(new Set(descriptionIds).size).toBe(2);
    descriptionIds.forEach(id => {
      expect(document.getElementById(id)).toHaveTextContent('Needs $0.01 more.');
    });
  });

  it('links the owned equipment shortfall, removes it at exact funds and keeps the upgrade action', () => {
    const dispatch = vi.fn();
    useGameState.mockReturnValue(panelState({ equipment: [ownedToaster()], funds: 99.99 }));
    useDispatch.mockReturnValue(dispatch);

    const { rerender } = render(<UpgradePanel />);

    const button = screen.getByRole('button', { name: 'Upgrade ($100)' });
    expect(button).toBeDisabled();
    expect(describeButton(button)).toHaveTextContent('Needs $0.01 more.');

    useGameState.mockReturnValue(panelState({ equipment: [ownedToaster()], funds: 100 }));
    rerender(<UpgradePanel />);

    expect(screen.queryByText(/Needs \$.* more\./)).not.toBeInTheDocument();
    const enabled = screen.getByRole('button', { name: 'Upgrade ($100)' });
    expect(enabled).toBeEnabled();
    expect(enabled).toHaveAccessibleDescription(/Balance after this choice and next payroll/);
    enabled.click();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 100 });
  });

  it.each([
    ['negative funds', -5, 'Needs $105 more.'],
    ['fractional funds', 99.5, 'Needs $0.50 more.'],
  ])('formats the equipment shortfall for %s as an integer or two decimals', (_label, funds, expected) => {
    useGameState.mockReturnValue(panelState({ equipment: [ownedToaster()], funds }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Toaster').closest('div');
    const button = within(card).getByRole('button', { name: 'Upgrade ($100)' });
    expect(button).toBeDisabled();
    expect(describeButton(button)).toHaveTextContent(expected);
  });

  it.each([
    ['NaN', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
  ])('reports unavailable equipment funds for %s funds without a fabricated amount', (_label, funds) => {
    useGameState.mockReturnValue(panelState({ equipment: [ownedToaster()], funds }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Toaster').closest('div');
    const button = within(card).getByRole('button', { name: 'Upgrade ($100)' });
    expect(button).toBeDisabled();
    expect(describeButton(button)).toHaveTextContent('Funds unavailable.');
    expect(within(card).queryByText(/Needs \$.* more\./)).not.toBeInTheDocument();
    expect(within(card).queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it.each([
    ['maxed', { level: 10 }],
    ['fractional level', { level: 1.5 }],
    ['missing cost', { upgradeCosts: [] }],
  ])('shows no misleading shortfall for %s owned equipment', (_label, overrides) => {
    useGameState.mockReturnValue(panelState({ equipment: [ownedToaster(overrides)], funds: 0 }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Toaster').closest('div');
    expect(within(card).queryByText(/Needs \$|Funds unavailable|\$0 more/)).not.toBeInTheDocument();
  });

  it('uses unique useId-derived equipment shortfall descriptions across two panels', () => {
    useGameState.mockReturnValue(panelState({ equipment: [ownedToaster()], funds: 99.99 }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);
    render(<UpgradePanel />);

    const buttons = screen.getAllByRole('button', { name: 'Upgrade ($100)' });
    expect(buttons).toHaveLength(2);
    const descriptionIds = buttons.map(button => button.getAttribute('aria-describedby'));
    expect(new Set(descriptionIds).size).toBe(2);
    descriptionIds.forEach(id => {
      expect(document.getElementById(id)).toHaveTextContent('Needs $0.01 more.');
    });
  });

  it('leaves unowned equipment purchase guidance unchanged below its price', () => {
    useGameState.mockReturnValue(panelState({
      equipment: [{
        id: 'eq2', name: 'Oven', owned: false, level: 1,
        upgradeCosts: [250], purchaseCost: 500,
      }],
      funds: 0,
    }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Oven').closest('div');
    expect(within(card).getByRole('button', { name: 'Buy ($500)' })).toBeDisabled();
    expect(within(card).queryByText(/Needs \$|Funds unavailable|\$0 more/)).not.toBeInTheDocument();
  });
});

describe('UpgradePanel investment cash projections', () => {
  const panelState = ({ upgrades = [], equipment = [], funds, expansionLevel = 1, staff = [] }) => ({
    upgrades,
    restaurant: { funds, expansionLevel, dailyRevenue: 5000 },
    serviceTables: [],
    equipment,
    staff,
  });

  it('shows balances after affordable global, equipment and expansion choices and next payroll', () => {
    useGameState.mockReturnValue(panelState({
      funds: 1000,
      staff: [{ id: 's1', salary: 650 }],
      upgrades: [{ id: 'u3', name: 'Faster Oven', level: 0, costs: [400] }],
      equipment: [
        { id: 'eq1', name: 'Toaster', owned: false, level: 1, purchaseCost: 200, upgradeCosts: [100] },
        { id: 'eq2', name: 'Oven', owned: true, level: 1, purchaseCost: 500, upgradeCosts: [100] },
      ],
    }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const globalCard = screen.getByText('Faster Oven').closest('div');
    expect(within(globalCard).getByText('Balance after this choice and next payroll: $-50.')).toBeVisible();
    expect(within(globalCard).getByText('This choice would leave funds short of the next payroll.')).toBeVisible();
    expect(within(globalCard).getByRole('button', { name: 'Buy' })).toBeEnabled();

    const purchaseCard = screen.getByText('Toaster').closest('div');
    expect(within(purchaseCard).getByText('Balance after this choice and next payroll: $150.')).toBeVisible();
    expect(within(purchaseCard).getByRole('button', { name: 'Buy ($200)' })).toBeEnabled();

    const upgradeCard = screen.getByText('Oven').closest('div');
    expect(within(upgradeCard).getByText('Balance after this choice and next payroll: $250.')).toBeVisible();
    expect(within(upgradeCard).getByRole('button', { name: 'Upgrade ($100)' })).toBeEnabled();

    const expansionCard = screen.getByText('Expand floor').parentElement;
    expect(within(expansionCard).getByText('Balance after this choice and next payroll: $-650.')).toBeVisible();
    expect(within(expansionCard).getByRole('button', { name: 'Expand ($1000)' })).toBeEnabled();
  });

  it('keeps an affordable choice enabled when its post-payroll balance is exactly zero', () => {
    useGameState.mockReturnValue(panelState({
      funds: 1050,
      staff: [{ id: 's1', salary: 650 }],
      upgrades: [{ id: 'u3', name: 'Faster Oven', level: 0, costs: [400] }],
    }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Faster Oven').closest('div');
    expect(within(card).getByText('Balance after this choice and next payroll: $0.')).toBeVisible();
    expect(within(card).queryByText('This choice would leave funds short of the next payroll.')).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Buy' })).toBeEnabled();
  });
});

describe('UpgradePanel payroll estimate descriptions', () => {
  const panelState = ({ upgrades = [], equipment = [], funds, expansionLevel = 1, reputation = 3, staff = [] }) => ({
    upgrades,
    restaurant: { funds, expansionLevel, reputation },
    serviceTables: [],
    equipment,
    staff,
  });

  it('describes the global estimate without dropping existing effect guidance', () => {
    useGameState.mockReturnValue(panelState({
      funds: 1000,
      staff: [{ id: 's1', salary: 100 }],
      reputation: 4.95,
      upgrades: [{
        id: 'u7', name: 'Wall Art', level: 0, costs: [150],
        effects: { type: 'reputation', value: 0.1 },
      }],
    }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const card = screen.getByText('Wall Art').closest('div');
    const button = within(card).getByRole('button', { name: 'Buy' });
    expect(button).toBeEnabled();
    expect(button).toHaveAccessibleDescription(/Reputation gain: \+0\.05 \(to 5\)\./);
    expect(button).toHaveAccessibleDescription(/Balance after this choice and next payroll: \$750\./);
  });

  it('describes equipment purchase and level-up estimates from their buttons', () => {
    useGameState.mockReturnValue(panelState({
      funds: 1000,
      staff: [{ id: 's1', salary: 200 }],
      equipment: [
        { id: 'eq1', name: 'Toaster', owned: false, level: 1, purchaseCost: 500, upgradeCosts: [100] },
        { id: 'eq2', name: 'Oven', owned: true, level: 1, purchaseCost: 500, upgradeCosts: [250] },
      ],
    }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const purchaseCard = screen.getByText('Toaster').closest('div');
    const purchaseButton = within(purchaseCard).getByRole('button', { name: 'Buy ($500)' });
    expect(purchaseButton).toBeEnabled();
    expect(purchaseButton).toHaveAccessibleDescription(/Balance after this choice and next payroll: \$300\./);

    const levelCard = screen.getByText('Oven').closest('div');
    const levelButton = within(levelCard).getByRole('button', { name: 'Upgrade ($250)' });
    expect(levelButton).toBeEnabled();
    expect(levelButton).toHaveAccessibleDescription(/Balance after this choice and next payroll: \$550\./);
  });

  it('does not reference estimates that are not rendered and retains available shortfall guidance', () => {
    useGameState.mockReturnValue(panelState({
      funds: 399,
      upgrades: [{ id: 'u3', name: 'Faster Oven', level: 0, costs: [400] }],
      equipment: [{ id: 'eq1', name: 'Toaster', owned: false, level: 1, purchaseCost: 500, upgradeCosts: [100] }],
    }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const globalCard = screen.getByText('Faster Oven').closest('div');
    const globalButton = within(globalCard).getByRole('button', { name: 'Buy' });
    expect(globalButton).toBeDisabled();
    expect(globalButton).toHaveAccessibleDescription('Needs $1 more.');
    expect(globalButton).not.toHaveAccessibleDescription(/Balance after this choice and next payroll/);

    const equipmentCard = screen.getByText('Toaster').closest('div');
    const purchaseButton = within(equipmentCard).getByRole('button', { name: 'Buy ($500)' });
    expect(purchaseButton).toBeDisabled();
    expect(purchaseButton).not.toHaveAccessibleDescription(/Balance after this choice and next payroll/);

    const expansionButton = screen.getByRole('button', { name: 'Expand ($1000)' });
    expect(expansionButton).toBeDisabled();
    expect(expansionButton).toHaveAccessibleDescription(/Needs \$1000 in available funds/);
    expect(expansionButton).not.toHaveAccessibleDescription(/Balance after this choice and next payroll/);
  });
});

describe('UpgradePanel equipment menu usage', () => {
  const panelState = ({ equipment, dishes = [], drinks = [], suspendedDishIds = [], cookbook } = {}) => ({
    upgrades: [],
    restaurant: { funds: 1000, expansionLevel: 1, suspendedDishIds },
    serviceTables: [],
    equipment,
    dishes,
    drinks,
    cookbook,
  });

  const equipmentItem = (id, name, owned) => ({
    id, name, owned, level: 1, upgradeCosts: [100], purchaseCost: 200,
  });

  const authoredDish = (id, name, cookbookId) => ({
    id, name, cookbookId,
  });

  it('shows matched dishes on owned and unowned cards without changing equipment actions', () => {
    const dispatch = vi.fn();
    const startPlacement = vi.fn();
    useGameState.mockReturnValue(withOwnedAuthoredDishes(panelState({
      equipment: [equipmentItem('eq1', 'Toaster', true), equipmentItem('eq2', 'Oven', false)],
      dishes: [authoredDish('toast', 'House Toast', 'toast'),
        authoredDish('roast', 'Sunday Roast', 'roast-vegetables')],
    })));
    useDispatch.mockReturnValue(dispatch);

    render(<UpgradePanel onStartPlacement={startPlacement} />);

    const toasterCard = screen.getByText('Toaster').parentElement;
    const ovenCard = screen.getByText('Oven').parentElement;
    const toasterDetails = toasterCard.querySelector('details');
    const ovenDetails = ovenCard.querySelector('details');
    expect(toasterDetails).not.toBeNull();
    expect(ovenDetails).not.toBeNull();
    expect(toasterDetails).not.toHaveAttribute('open');
    expect(ovenDetails).not.toHaveAttribute('open');
    expect(within(toasterCard).getByText('Menu dishes requiring this equipment (1)')).toBeVisible();
    expect(within(ovenCard).getByText('Menu dishes requiring this equipment (1)')).toBeVisible();

    fireEvent.click(toasterDetails.querySelector('summary'));
    fireEvent.click(ovenDetails.querySelector('summary'));
    expect(toasterDetails).toHaveAttribute('open');
    expect(ovenDetails).toHaveAttribute('open');
    expect(within(toasterCard).getByText('House Toast')).toBeVisible();
    expect(within(ovenCard).getByText('Sunday Roast')).toBeVisible();
    expect(screen.getByText('Counts include suspended food dishes. Equipment requirements do not confirm station placement, access or service capacity.')).toBeVisible();

    fireEvent.click(within(toasterCard).getByRole('button', { name: 'Upgrade ($100)' }));
    fireEvent.click(within(ovenCard).getByRole('button', { name: 'Buy ($200)' }));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'UPGRADE_EQUIPMENT', id: 'eq1', cost: 100 });
    expect(startPlacement).toHaveBeenCalledTimes(1);
    expect(startPlacement).toHaveBeenCalledWith({ itemType: 'equipmentStation', equipmentId: 'eq2' });
  });

  it('lists canonical authored fields and rejects rows with stale raw cookbook fields', () => {
    const validState = withOwnedAuthoredDishes(panelState({
      equipment: [equipmentItem('eq1', 'Toaster', true), equipmentItem('eq2', 'Oven', true)],
      dishes: [authoredDish('cookbook:toast', 'Canonical Toast', 'toast')],
    }));
    useGameState.mockReturnValue(validState);
    useDispatch.mockReturnValue(vi.fn());

    const { rerender } = render(<UpgradePanel />);

    const toasterCard = screen.getByText('Toaster').parentElement;
    const ovenCard = screen.getByText('Oven').parentElement;
    expect(within(toasterCard).getByText('Menu dishes requiring this equipment (1)')).toBeVisible();
    expect(within(ovenCard).getByText('No current menu dishes require this equipment.')).toBeVisible();
    fireEvent.click(toasterCard.querySelector('summary'));
    expect(within(toasterCard).getByText('Canonical Toast')).toBeVisible();
    expect(within(toasterCard).queryByText('Stale Toast')).not.toBeInTheDocument();

    useGameState.mockReturnValue({
      ...validState,
      dishes: validState.dishes.map(dish => ({ ...dish, name: 'Stale Toast', requiredEquipmentId: 'eq2' })),
    });
    rerender(<UpgradePanel />);

    expect(within(toasterCard).getByText('No current menu dishes require this equipment.')).toBeVisible();
    expect(within(ovenCard).getByText('No current menu dishes require this equipment.')).toBeVisible();
    expect(screen.queryByText('Canonical Toast')).not.toBeInTheDocument();
    expect(screen.queryByText('Stale Toast')).not.toBeInTheDocument();
  });

  it('counts multiple authored dishes and reports cards with no matches', () => {
    useGameState.mockReturnValue(withOwnedAuthoredDishes(panelState({
      equipment: [equipmentItem('eq1', 'Toaster', false), equipmentItem('eq3', 'Fryer', true)],
      dishes: [authoredDish('toast', 'House Toast', 'toast'),
        authoredDish('bagel', 'Sesame Bagel', 'cheese-toast')],
    })));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const toasterCard = screen.getByText('Toaster').parentElement;
    const fryerCard = screen.getByText('Fryer').parentElement;
    expect(within(toasterCard).getByText('Menu dishes requiring this equipment (2)')).toBeVisible();
    expect(within(fryerCard).getByText('No current menu dishes require this equipment.')).toBeVisible();
    const details = toasterCard.querySelector('details');
    fireEvent.click(details.querySelector('summary'));
    expect(within(toasterCard).getByText('House Toast')).toBeVisible();
    expect(within(toasterCard).getByText('Sesame Bagel')).toBeVisible();
    expect(within(fryerCard).queryByRole('group')).not.toBeInTheDocument();
  });

  it('rejects unrestricted custom and undiscovered cookbook rows and excludes drinks', () => {
    useGameState.mockReturnValue(panelState({
      equipment: [equipmentItem('eq4', 'Blender', false)],
      dishes: [
        { id: 'salad', name: 'Garden Salad', price: 10, requiredEquipmentId: null, cookbookId: null },
        { id: 'gazpacho', name: 'Stale Gazpacho', requiredEquipmentId: 'eq4', cookbookId: 'gazpacho' },
      ],
      drinks: [{ id: 'juice', name: 'Juice', requiredEquipmentId: 'eq4' }],
      cookbook: createCookbookState(),
    }));
    useDispatch.mockReturnValue(vi.fn());

    render(<UpgradePanel />);

    const blenderCard = screen.getByText('Blender').parentElement;
    expect(within(blenderCard).getByText('No current menu dishes require this equipment.')).toBeVisible();
    expect(within(blenderCard).queryByRole('group')).not.toBeInTheDocument();
  });

  it('includes suspended dishes and refreshes the count and names after menu edits', () => {
    const equipment = [equipmentItem('eq1', 'Toaster', true)];
    const dispatch = vi.fn();
    useGameState.mockReturnValue(panelState({ equipment, dishes: [] }));
    useDispatch.mockReturnValue(dispatch);

    const { rerender } = render(<UpgradePanel />);
    const card = screen.getByText('Toaster').parentElement;
    expect(within(card).getByText('No current menu dishes require this equipment.')).toBeVisible();

    useGameState.mockReturnValue(withOwnedAuthoredDishes(panelState({
      equipment,
      dishes: [authoredDish('toast', 'Walk-in Toast', 'toast')],
      suspendedDishIds: ['toast'],
    })));
    rerender(<UpgradePanel />);
    expect(within(card).getByText('Menu dishes requiring this equipment (1)')).toBeVisible();
    fireEvent.click(card.querySelector('summary'));
    expect(within(card).getByText('Walk-in Toast')).toBeVisible();

    useGameState.mockReturnValue(withOwnedAuthoredDishes(panelState({
      equipment,
      dishes: [authoredDish('toast', 'Renamed Walk-in Toast', 'toast')],
      suspendedDishIds: ['toast'],
    })));
    rerender(<UpgradePanel />);
    expect(within(card).getByText('Renamed Walk-in Toast')).toBeVisible();
    expect(within(card).queryByText('Walk-in Toast')).not.toBeInTheDocument();

    useGameState.mockReturnValue(panelState({ equipment, dishes: [] }));
    rerender(<UpgradePanel />);
    expect(within(card).getByText('No current menu dishes require this equipment.')).toBeVisible();
    expect(within(card).queryByText(/Menu dishes requiring this equipment/)).not.toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
