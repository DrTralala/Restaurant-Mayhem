import { useReducer } from 'react';
import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MenuPanel from './MenuPanel';
import { useDispatch, useGameState, gameReducer } from '../state/GameContext';
import { createInitialState } from '../state/initialState';
import { getResolvedDish, normaliseCookbookState,
  applyCookbookPaidVisit, reconcileCookbookDiscoveries } from '../simulation/cookbook';
import { getCookbookRecipe } from '../data/cookbook';
import { getResolvedDrink } from '../data/drinks';
import {
  estimateMenuDemand,
  getExpectedDrinkPreparationMinutesPer100,
  getMenuAnalysis,
} from '../simulation/menuEconomy';
import { withOwnedAuthoredDishes } from '../simulation/menuTestFixtures';
import * as menuEconomy from '../simulation/menuEconomy';

vi.mock('../state/GameContext', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    useGameState: vi.fn(),
    useDispatch: vi.fn(),
  };
});

function formatCoverageForTest(share) {
  if (share === 0) return '0%';
  if (share === 1) return '100%';
  const rounded = (share * 100).toFixed(1);
  if (rounded === '0.0') return '<0.1%';
  if (rounded === '100.0') return '>99.9%';
  return `${rounded}%`;
}

const statefulHarness = { current: null };

function toastMenuState({ name = 'Toast', price = 12, quality = 2, funds = 200, reputation = 3 } = {}) {
  const state = createInitialState();
  const entry = state.cookbook.entries.toast;
  const menuSettings = { ...entry.menuSettings, name, price, quality };
  state.cookbook = { ...state.cookbook, entries: {
    ...state.cookbook.entries, toast: { ...entry, menuSettings },
  } };
  state.dishes = [{ ...state.dishes[0], id: 'toast', ...menuSettings }];
  state.restaurant = { ...state.restaurant, funds, reputation };
  state.unlockedDrinkIds = ['water'];
  state.drinkOverrides = { water: { price: 8, quality: 3 } };
  return state;
}

function twoDishMenuState() {
  const initial = createInitialState();
  return withOwnedAuthoredDishes({ ...initial, unlockedDrinkIds: [] }, [
    { id: 'featured-toast', cookbookId: 'toast', quality: 1 },
    { id: 'other-fries', cookbookId: 'fries', quality: 1 },
  ]);
}

function updateCookbookDishSettings(state, menuItemId, changes) {
  const dish = state.dishes.find(candidate => candidate.id === menuItemId);
  const entry = state.cookbook.entries[dish.cookbookId];
  const menuSettings = { ...entry.menuSettings, ...changes };
  return {
    ...state,
    cookbook: { ...state.cookbook, entries: {
      ...state.cookbook.entries, [dish.cookbookId]: { ...entry, menuSettings },
    } },
    dishes: state.dishes.map(candidate => candidate.id === menuItemId
      ? { ...candidate, ...menuSettings }
      : candidate),
  };
}

function StatefulMenuPanel({ initial, actions }) {
  const [state, dispatch] = useReducer(gameReducer, initial);
  statefulHarness.current = {
    state,
    dispatch: action => {
      actions.push(action);
      dispatch(action);
    },
  };
  return <MenuPanel />;
}

describe('MenuPanel foodie campaign', () => {
  it('advertises the fee, exact party odds and prospective expiry before purchase', () => {
    const state = toastMenuState();
    const dispatch = vi.fn();
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(dispatch);
    const expectedFee = state.restaurant.funds
      - gameReducer(state, { type: 'PURCHASE_FOODIE_CAMPAIGN' }).restaurant.funds;

    render(<MenuPanel />);

    const campaign = screen.queryByRole('region', { name: 'One-day foodie campaign' });
    expect(campaign).toBeInTheDocument();
    expect(campaign).toHaveTextContent(`Fee: $${expectedFee}`);
    expect(campaign).toHaveTextContent('Lasts 24 in-game hours');
    expect(campaign).toHaveTextContent('If purchased now, expires Day 2, 10:00 AM');
    expect(campaign).toHaveTextContent(
      'Regular: 2/6 parties · Foodie: 2/6 parties · Rusher: 1/6 parties · Influencer: 1/6 parties',
    );

    fireEvent.click(within(campaign).getByRole('button', { name: /Purchase.*foodie campaign/i }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'PURCHASE_FOODIE_CAMPAIGN' });
  });

  it('disables purchases while active or unaffordable and shows the stored expiry', () => {
    const state = toastMenuState();
    state.restaurant.foodieCampaignExpiresAt = state.restaurant.gameTime + 24 * 60 * 60;
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(vi.fn());

    const { rerender } = render(<MenuPanel />);

    const active = screen.getByRole('region', { name: 'One-day foodie campaign' });
    expect(within(active).getByRole('button', { name: /Purchase.*foodie campaign/i })).toBeDisabled();
    expect(active).toHaveTextContent('Active · expires Day 2, 10:00 AM');

    const poor = toastMenuState({ funds: 0 });
    useGameState.mockReturnValue(poor);
    rerender(<MenuPanel />);
    const unaffordable = screen.getByRole('region', { name: 'One-day foodie campaign' });
    expect(within(unaffordable).getByRole('button', { name: /Purchase.*foodie campaign/i })).toBeDisabled();
    expect(unaffordable).toHaveTextContent('Not enough funds');
  });
});

describe('MenuPanel drinks', () => {
  beforeEach(() => {
    useGameState.mockReturnValue(toastMenuState());
    useDispatch.mockReturnValue(vi.fn());
  });

  it('shows unlocked Water with resolved menu controls and demand', () => {
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel />);

    const waterCard = screen.getByRole('article', { name: 'Water menu item' });
    expect(within(waterCard).getByLabelText('Water price')).toHaveValue(8);
    expect(within(waterCard).getByText(/Estimated walk-in demand: \d+%/)).toBeInTheDocument();
    expect(within(waterCard).getByText(/Quality: .* Lv\.3/)).toBeInTheDocument();
    expect(within(waterCard).getByText('Popularity: 50%')).toBeInTheDocument();
    expect(within(waterCard).getByText('$8 · 120s prep')).toBeInTheDocument();
    expect(within(waterCard).getByRole('button', { name: 'Upgrade Water quality ($50)' })).toBeEnabled();
    expect(screen.getByText('Menu')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Unlock Water/ })).not.toBeInTheDocument();

    const waterPrice = within(waterCard).getByLabelText('Water price');
    fireEvent.change(waterPrice, { target: { value: '9' } });
    expect(dispatch).not.toHaveBeenCalled();
    fireEvent.blur(waterPrice);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      type: 'UPDATE_DRINK', id: 'water', changes: { price: 9 },
    });
    fireEvent.click(within(waterCard).getByRole('button', { name: 'Upgrade Water quality ($50)' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'UPGRADE_DRINK_QUALITY', id: 'water' });
  });

  it('keeps dish pricing dispatch behavior and adds demand', () => {
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel />);

    const dishCard = screen.getByRole('article', { name: 'Toast menu item' });
    expect(within(dishCard).getByText(/Estimated walk-in demand: \d+%/)).toBeInTheDocument();
    const toastPrice = within(dishCard).getByLabelText('Toast price');
    fireEvent.change(toastPrice, { target: { value: '14' } });
    expect(dispatch).not.toHaveBeenCalled();

    fireEvent.blur(toastPrice);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      type: 'UPDATE_DISH', id: 'toast', changes: { price: 14 },
    });
  });

  it('keeps locked Tea limited to its unlock action', () => {
    render(<MenuPanel />);

    const teaCard = screen.getByRole('article', { name: 'Tea menu item' });
    expect(within(teaCard).getByRole('button', { name: 'Unlock Tea ($150)' })).toBeInTheDocument();
    expect(within(teaCard).queryByLabelText('Tea price')).not.toBeInTheDocument();
    expect(within(teaCard).queryByRole('button', { name: 'Upgrade Tea quality ($50)' })).not.toBeInTheDocument();
      expect(within(teaCard).queryByText(/Estimated walk-in demand:/)).not.toBeInTheDocument();
  });

  it('shows a neutral canonical preview for every locked drink', () => {
    render(<MenuPanel />);

    const previews = [
      ['Tea', 'Price: $4 · Base prep: 120s · Popularity: 55%'],
      ['Soda', 'Price: $5 · Base prep: 120s · Popularity: 60%'],
      ['Coffee', 'Price: $6 · Base prep: 120s · Popularity: 65%'],
      ['Juice', 'Price: $7 · Base prep: 120s · Popularity: 70%'],
      ['Iced Tea', 'Price: $4 · Base prep: 90s · Popularity: 45%'],
      ['Premium Lemonade', 'Price: $9 · Base prep: 180s · Popularity: 75%'],
    ];
    for (const [name, text] of previews) {
      const card = screen.getByRole('article', { name: `${name} menu item` });
      expect(within(card).getByText(text)).toBeInTheDocument();
    }

    const icedTeaCard = screen.getByRole('article', { name: 'Iced Tea menu item' });
    expect(within(icedTeaCard).getByRole('button', { name: 'Unlock Iced Tea ($150)' })).toBeInTheDocument();
    expect(within(icedTeaCard).queryByLabelText('Iced Tea price')).not.toBeInTheDocument();
    expect(within(icedTeaCard).queryByText(/Estimated walk-in demand:/)).not.toBeInTheDocument();

    const lemonadeCard = screen.getByRole('article', { name: 'Premium Lemonade menu item' });
    expect(within(lemonadeCard).getByRole('button', {
      name: 'Unlock Premium Lemonade ($450)',
    })).toBeInTheDocument();
    expect(within(lemonadeCard).queryByLabelText('Premium Lemonade price')).not.toBeInTheDocument();
    expect(within(lemonadeCard).queryByText(/Estimated walk-in demand:/)).not.toBeInTheDocument();
  });

  it('lazily previews one virtual drink unlock with real gross and prep analyses, even when unaffordable', () => {
    const state = toastMenuState({ funds: 0 });
    const originalState = JSON.stringify(state);
    const virtualStateFor = id => ({
      ...state,
      unlockedDrinkIds: [...state.unlockedDrinkIds, id],
    });
    const currentAnalysis = getMenuAnalysis(state);
    const preparationFor = (analyzedState, analysis) => {
      const drinks = [...new Set(analyzedState.unlockedDrinkIds)]
        .map(id => getResolvedDrink(analyzedState, id)).filter(Boolean);
      return getExpectedDrinkPreparationMinutesPer100(
        drinks, analysis.demandProbabilities.drinks,
      );
    };
    const currentPreparation = preparationFor(state, currentAnalysis);
    const teaState = virtualStateFor('tea');
    const teaAnalysis = getMenuAnalysis(teaState);
    const teaPreparation = preparationFor(teaState, teaAnalysis);
    const icedTeaState = virtualStateFor('iced-tea');
    const icedTeaAnalysis = getMenuAnalysis(icedTeaState);
    const icedTeaPreparation = preparationFor(icedTeaState, icedTeaAnalysis);
    expect(teaPreparation.toFixed(1)).not.toBe(icedTeaPreparation.toFixed(1));
    const dispatch = vi.fn();
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(dispatch);
    const analysisSpy = vi.spyOn(menuEconomy, 'getMenuAnalysis');

    try {
      const view = render(<MenuPanel />);
      expect(analysisSpy).toHaveBeenCalledOnce();
      expect(analysisSpy).toHaveBeenCalledWith(state);
      expect(screen.queryByRole('region', { name: 'Tea unlock preview' }))
        .not.toBeInTheDocument();

      const teaCard = within(screen.getByRole('article', { name: 'Tea menu item' }));
      const teaToggle = teaCard.getByRole('button', { name: 'Preview Tea unlock impact' });
      expect(teaToggle).toBeEnabled();
      expect(teaCard.getByRole('button', { name: 'Unlock Tea ($150)' })).toBeDisabled();
      fireEvent.click(teaToggle);

      expect(teaToggle).toHaveAttribute('aria-pressed', 'true');
      const teaPreview = screen.getByRole('region', { name: 'Tea unlock preview' });
      expect(teaPreview).toHaveTextContent('One-time unlock cost: $150');
      expect(within(teaPreview).getByLabelText(
        'Current expected whole-menu gross per 100 hypothetical walk-in guests',
      )).toHaveTextContent(`$${currentAnalysis.expectedGrossPer100.toFixed(2)}`);
      expect(within(teaPreview).getByLabelText(
        'Projected expected whole-menu gross per 100 hypothetical walk-in guests',
      )).toHaveTextContent(`$${teaAnalysis.expectedGrossPer100.toFixed(2)}`);
      expect(teaPreview).toHaveTextContent(
        `Expected total base drink prep per 100 hypothetical walk-in guests: Current: ${currentPreparation.toFixed(1)} → Projected: ${teaPreparation.toFixed(1)} minutes`,
      );
      expect(teaPreview).toHaveTextContent('Expected gross is not profit');
      expect(teaPreview).toHaveTextContent('Base prep work only, not a wait');
      expect(analysisSpy.mock.calls.filter(([analyzedState]) => analyzedState !== state))
        .toEqual([[teaState]]);

      view.rerender(<MenuPanel />);
      expect(analysisSpy.mock.calls.filter(([analyzedState]) => analyzedState !== state))
        .toEqual([[teaState]]);

      const icedTeaCard = within(screen.getByRole('article', { name: 'Iced Tea menu item' }));
      const icedTeaToggle = icedTeaCard.getByRole('button', {
        name: 'Preview Iced Tea unlock impact',
      });
      expect(icedTeaToggle).toBeEnabled();
      fireEvent.click(icedTeaToggle);

      expect(screen.queryByRole('region', { name: 'Tea unlock preview' }))
        .not.toBeInTheDocument();
      expect(teaToggle).toHaveAttribute('aria-pressed', 'false');
      expect(icedTeaToggle).toHaveAttribute('aria-pressed', 'true');
      const icedTeaPreview = screen.getByRole('region', { name: 'Iced Tea unlock preview' });
      expect(icedTeaPreview).toHaveTextContent('One-time unlock cost: $150');
      expect(within(icedTeaPreview).getByLabelText(
        'Projected expected whole-menu gross per 100 hypothetical walk-in guests',
      )).toHaveTextContent(`$${icedTeaAnalysis.expectedGrossPer100.toFixed(2)}`);
      expect(icedTeaPreview).toHaveTextContent(
        `Expected total base drink prep per 100 hypothetical walk-in guests: Current: ${currentPreparation.toFixed(1)} → Projected: ${icedTeaPreparation.toFixed(1)} minutes`,
      );
      expect(analysisSpy.mock.calls.filter(([analyzedState]) => analyzedState !== state))
        .toEqual([[teaState], [icedTeaState]]);

      fireEvent.click(icedTeaToggle);
      expect(screen.queryByRole('region', { name: 'Iced Tea unlock preview' }))
        .not.toBeInTheDocument();
      expect(analysisSpy.mock.calls.filter(([analyzedState]) => analyzedState !== state))
        .toEqual([[teaState], [icedTeaState]]);
      expect(JSON.stringify(state)).toBe(originalState);
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      analysisSpy.mockRestore();
    }
  });

  it('dispatches a canonical Iced Tea unlock and respects affordability and read-only guards', () => {
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    const view = render(<MenuPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Unlock Iced Tea ($150)' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'UNLOCK_DRINK', id: 'iced-tea' });

    const base = useGameState();
    useGameState.mockReturnValue({ ...base, restaurant: { ...base.restaurant, funds: 149 } });
    view.rerender(<MenuPanel />);
    expect(screen.getByRole('button', { name: 'Unlock Iced Tea ($150)' })).toBeDisabled();

    useGameState.mockReturnValue(base);
    view.rerender(<MenuPanel readOnly />);
    expect(screen.getByRole('button', { name: 'Unlock Iced Tea ($150)' })).toBeDisabled();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('shows the unlocked Iced Tea canonical 90s duration and keeps its controls', () => {
    const base = useGameState();
    useGameState.mockReturnValue({ ...base, unlockedDrinkIds: ['water', 'iced-tea'] });
    render(<MenuPanel />);

    const card = screen.getByRole('article', { name: 'Iced Tea menu item' });
    expect(within(card).getByText('$4 · 90s prep')).toBeInTheDocument();
    expect(within(card).getByText('Popularity: 45%')).toBeInTheDocument();
    expect(within(card).getByLabelText('Iced Tea price')).toHaveValue(4);
    expect(within(card).getByRole('button', { name: 'Upgrade Iced Tea quality ($50)' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Unlock Iced Tea/ })).not.toBeInTheDocument();
    expect(within(card).queryByText('Price: $4 · Base prep: 90s · Popularity: 45%')).not.toBeInTheDocument();
  });

  it('shows unlocked Premium Lemonade with its canonical 180s duration and ordinary controls', () => {
    const base = useGameState();
    useGameState.mockReturnValue({
      ...base, unlockedDrinkIds: ['water', 'premium-lemonade'],
    });
    render(<MenuPanel />);

    const card = screen.getByRole('article', { name: 'Premium Lemonade menu item' });
    expect(within(card).getByText('$9 · 180s prep')).toBeInTheDocument();
    expect(within(card).getByText('Popularity: 75%')).toBeInTheDocument();
    expect(within(card).getByLabelText('Premium Lemonade price')).toHaveValue(9);
    expect(within(card).getByRole('button', {
      name: 'Upgrade Premium Lemonade quality ($50)',
    })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Unlock Premium Lemonade/ }))
      .not.toBeInTheDocument();
  });

  it('dispatches the canonical Premium Lemonade unlock and enforces its funds boundary', () => {
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    const base = useGameState();
    useGameState.mockReturnValue({
      ...base, restaurant: { ...base.restaurant, funds: 450 },
    });
    const view = render(<MenuPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Unlock Premium Lemonade ($450)' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'UNLOCK_DRINK', id: 'premium-lemonade' });

    useGameState.mockReturnValue({
      ...base, restaurant: { ...base.restaurant, funds: 449 },
    });
    view.rerender(<MenuPanel />);
    expect(screen.getByRole('button', { name: 'Unlock Premium Lemonade ($450)' })).toBeDisabled();
  });

  it('dispatches a canonical Tea unlock', () => {
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Unlock Tea ($150)' }));

    expect(dispatch).toHaveBeenCalledWith({ type: 'UNLOCK_DRINK', id: 'tea' });
  });

  it('disables unaffordable drinks', () => {
    useGameState.mockReturnValue({
      dishes: [], recipeSlots: 1, unlockedDrinkIds: ['water'], drinkOverrides: {},
      upgrades: [], restaurant: { funds: 149, reputation: 3 },
    });
    render(<MenuPanel />);

    expect(screen.getByRole('button', { name: 'Unlock Tea ($150)' })).toBeDisabled();
  });

  it('reserves room beside Cookbook for the modal close button', () => {
    render(<MenuPanel />);

    const headingRow = screen.getByRole('heading', { name: 'Menu' }).parentElement;
    expect(headingRow).toHaveStyle({ paddingRight: '40px' });
    expect(within(headingRow).getByRole('button', { name: 'Cookbook' }))
      .toBeInTheDocument();
    expect(within(headingRow).queryByRole('button', { name: /New dish/ })).not.toBeInTheDocument();
  });

  it('browses the cookbook child and returns to menu controls without a custom creator route', () => {
    useGameState.mockReturnValue(createInitialState());
    render(<MenuPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Cookbook' }));
    expect(screen.getByRole('heading', { name: 'Cookbook' })).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(14);
    expect(screen.queryByRole('region', { name: 'Menu affordability' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));
    expect(screen.getByRole('button', { name: 'Cookbook' })).toBeEnabled();
    expect(screen.getByLabelText('Water price')).toBeEnabled();
    expect(screen.getByRole('region', { name: 'Menu affordability' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New dish/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Create new dish/)).not.toBeInTheDocument();
  });

  it('uses the real resolver for canonical state and filters an otherwise identity-matching unowned dish', () => {
    const state = createInitialState();
    const entry = state.cookbook.entries['cheese-toast'];
    state.cookbook = { ...state.cookbook, entries: {
      ...state.cookbook.entries,
      'cheese-toast': { ...entry, discovered: true, owned: false },
    } };
    state.dishes.push({ ...getCookbookRecipe('cheese-toast'), ...entry.menuSettings,
      id: 'unowned-cheese-toast', cookbookId: 'cheese-toast' });
    useGameState.mockReturnValue(state);
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);

    expect(getResolvedDish(state, 'starter-toast')).toMatchObject({ cookbookId: 'toast' });
    expect(getResolvedDish(state, 'unowned-cheese-toast')).toBeNull();
    render(<MenuPanel />);

    expect(screen.getByRole('article', { name: 'Toasted Bread menu item' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Cheese Toast menu item' })).not.toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('focuses the first available control on entry to Cookbook and active name editing', () => {
    useGameState.mockReturnValue(createInitialState());
    render(<MenuPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Cookbook' }));
    expect(screen.getByRole('button', { name: 'Back to menu' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Toasted Bread name' }));
    expect(screen.getByRole('textbox', { name: 'Dish name' })).toHaveFocus();
  });

  it('returns focus to the Cookbook opener after Back', () => {
    useGameState.mockReturnValue(createInitialState());
    render(<MenuPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Cookbook' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));

    expect(screen.getByRole('button', { name: 'Cookbook' })).toHaveFocus();
  });

  it('recovers an empty menu through the owned Cookbook recipe path', () => {
    const initial = createInitialState();
    initial.dishes = [];
    const actions = [];
    useGameState.mockImplementation(() => statefulHarness.current.state);
    useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
    render(<StatefulMenuPanel initial={initial} actions={actions} />);

    expect(screen.getByText('No dishes yet. Visit the Cookbook to add an owned recipe.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cookbook' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Toasted Bread to menu' }));
    expect(statefulHarness.current.state.dishes).toHaveLength(1);
    expect(actions).toEqual([{ type: 'ADD_COOKBOOK_DISH', cookbookId: 'toast' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));
    expect(screen.getByRole('article', { name: 'Toasted Bread menu item' })).toBeInTheDocument();
    expect(screen.queryByText('No dishes yet. Visit the Cookbook to add an owned recipe.'))
      .not.toBeInTheDocument();
  });

  it('retains a trimmed active recipe name after remove and re-add without changing identity fields', () => {
    const initial = createInitialState();
    const actions = [];
    useGameState.mockImplementation(() => statefulHarness.current.state);
    useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
    render(<StatefulMenuPanel initial={initial} actions={actions} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit Toasted Bread name' }));
    const name = screen.getByRole('textbox', { name: 'Dish name' });
    fireEvent.change(name, { target: { value: '  House Toast  ' } });
    fireEvent.keyDown(name, { key: 'Enter' });

    const updated = statefulHarness.current.state.dishes[0];
    expect(updated).toMatchObject({ id: 'starter-toast', name: 'House Toast',
      cookbookId: 'toast', base: 'Bread', method: 'Toasted', requiredEquipmentId: 'eq1' });
    expect(actions[0]).toEqual({ type: 'UPDATE_DISH', id: 'starter-toast', changes: { name: 'House Toast' } });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove House Toast from menu' }));
    expect(statefulHarness.current.state.dishes).toEqual([]);
    expect(statefulHarness.current.state.cookbook.entries.toast.menuSettings.name).toBe('House Toast');
    fireEvent.click(screen.getByRole('button', { name: 'Cookbook' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add House Toast to menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));

    expect(screen.getByRole('article', { name: 'House Toast menu item' })).toBeInTheDocument();
    expect(statefulHarness.current.state.dishes[0].name).toBe('House Toast');
    expect(statefulHarness.current.state.cookbook.entries.toast.menuSettings.name).toBe('House Toast');
    expect(actions).toEqual([
      { type: 'UPDATE_DISH', id: 'starter-toast', changes: { name: 'House Toast' } },
      { type: 'REMOVE_DISH', id: 'starter-toast' },
      { type: 'ADD_COOKBOOK_DISH', cookbookId: 'toast' },
    ]);
  });

  it('preserves Cookbook focus across an ordinary parent rerender', () => {
    useGameState.mockReturnValue(createInitialState());
    const view = render(<MenuPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Cookbook' }));

    const readyActions = screen.getByRole('button', { name: 'Ready actions' });
    readyActions.focus();
    const state = useGameState();
    useGameState.mockReturnValue({
      ...state,
      restaurant: { ...state.restaurant, funds: state.restaurant.funds + 1 },
    });
    view.rerender(<MenuPanel />);

    expect(readyActions).toHaveFocus();
  });

  it('preserves name-editor focus on rerender and restores the active dish opener on Cancel', () => {
    useGameState.mockReturnValue(createInitialState());
    const view = render(<MenuPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Toasted Bread name' }));

    const dishName = screen.getByRole('textbox', { name: 'Dish name' });
    dishName.focus();
    const state = useGameState();
    useGameState.mockReturnValue({
      ...state,
      restaurant: { ...state.restaurant, funds: state.restaurant.funds + 1 },
    });
    view.rerender(<MenuPanel />);

    expect(dishName).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Edit Toasted Bread name' })).toHaveFocus();
  });

  it('commits only the trimmed active dish name, then restores focus to its editor trigger', () => {
    useGameState.mockReturnValue(createInitialState());
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit Toasted Bread name' }));
    const editor = screen.getByRole('textbox', { name: 'Dish name' });
    fireEvent.change(editor, { target: { value: '  House Toast  ' } });
    fireEvent.keyDown(editor, { key: 'Enter' });

    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch).toHaveBeenCalledWith({
      type: 'UPDATE_DISH', id: 'starter-toast', changes: { name: 'House Toast' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Edit Toasted Bread name' })).toHaveFocus();
  });

  it('shows authored effective seconds, popularity and mastery without a custom recipe path', () => {
    let state = createInitialState();
    state = { ...state, ...normaliseCookbookState(state, { legacy: true }) };
    Object.assign(state.cookbook.entries.toast, { paidPortions: 15, perk: 'speed' });
    useGameState.mockReturnValue(state);
    render(<MenuPanel />);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread menu item' }));
    expect(toast.getByText('$12 · 51s cook')).toBeInTheDocument();
    expect(toast.getByText('Popularity: 50%')).toBeInTheDocument();
    expect(toast.getByText('Cookbook recipe · Signature: Quick Service')).toBeInTheDocument();
    expect(screen.queryByText('Custom recipe')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New dish/ })).not.toBeInTheDocument();
    expect(screen.getByText(/base cooking work, not the complete wait time/)).toBeInTheDocument();
  });

  describe('cookbook mastery progress', () => {
    const stateWithMastery = (paidPortions, perk = null) => {
      const state = createInitialState();
      state.cookbook.entries.toast = {
        ...state.cookbook.entries.toast, paidPortions, perk,
      };
      return state;
    };
    const toastCard = () => screen.getByRole('article', {
      name: 'Toasted Bread menu item',
    });

    it.each([
      [0, false],
      [14, false],
      [15, true],
    ])('shows cumulative progress and choice availability at %i paid portions', (paidPortions, canChoose) => {
      const dispatch = vi.fn();
      useGameState.mockReturnValue(stateWithMastery(paidPortions));
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      expect(within(toastCard()).getByText(new RegExp(
        `Mastery progress: ${paidPortions}/15 paid portions \\(cumulative\\)`,
      ))).toBeVisible();
      if (canChoose) {
        expect(toastCard()).toHaveTextContent('Signature choice available in Cookbook');
      } else {
        expect(toastCard()).not.toHaveTextContent('Signature choice available in Cookbook');
      }
      expect(screen.queryByRole('button', { name: /Choose (Quick Service|House Favourite)/ }))
        .not.toBeInTheDocument();
      expect(dispatch).not.toHaveBeenCalled();
    });

    it.each([
      ['speed', 'Quick Service'],
      ['appeal', 'House Favourite'],
    ])('retains the %s signature label without adding another signature action', (perk, label) => {
      useGameState.mockReturnValue(stateWithMastery(15, perk));
      render(<MenuPanel />);

      expect(toastCard()).toHaveTextContent('Mastery progress: 15/15 paid portions (cumulative)');
      expect(within(toastCard()).getByText(`Cookbook recipe · Signature: ${label}`)).toBeVisible();
      expect(toastCard()).not.toHaveTextContent('Signature choice available in Cookbook');
      expect(screen.queryByRole('button', { name: /Choose (Quick Service|House Favourite)/ }))
        .not.toBeInTheDocument();
    });

    it('does not expose unsupported custom dishes or mastery controls', () => {
      const state = stateWithMastery(14);
      useGameState.mockReturnValue(state);
      render(<MenuPanel />);

      expect(toastCard()).toHaveTextContent('Mastery progress: 14/15 paid portions (cumulative)');
      expect(screen.queryByRole('article', { name: 'Custom Toast menu item' })).not.toBeInTheDocument();
    });

    it('updates cumulative progress and choice availability on rerender without dispatch', () => {
      const state = stateWithMastery(14);
      const dispatch = vi.fn();
      useGameState.mockReturnValue(state);
      useDispatch.mockReturnValue(dispatch);
      const view = render(<MenuPanel />);

      expect(toastCard()).toHaveTextContent('Mastery progress: 14/15 paid portions (cumulative)');
      expect(toastCard()).not.toHaveTextContent('Signature choice available in Cookbook');

      useGameState.mockReturnValue({
        ...state,
        cookbook: {
          ...state.cookbook,
          entries: {
            ...state.cookbook.entries,
            toast: { ...state.cookbook.entries.toast, paidPortions: 15 },
          },
        },
      });
      view.rerender(<MenuPanel />);

      expect(toastCard()).toHaveTextContent('Mastery progress: 15/15 paid portions (cumulative)');
      expect(toastCard()).toHaveTextContent('Signature choice available in Cookbook');
      expect(toastCard()).toHaveTextContent('Paid today: 0');
      expect(dispatch).not.toHaveBeenCalled();
    });

    it.each([
      ['read-only', true, false],
      ['career decision', false, true],
    ])('keeps mastery progress and Cookbook browsing available during %s mode', (_label, readOnly, needsDecision) => {
      const state = stateWithMastery(15);
      useGameState.mockReturnValue(needsDecision
        ? { ...state, careerRun: { needsDecision: true } }
        : state);
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel readOnly={readOnly} />);

      expect(toastCard()).toHaveTextContent('Mastery progress: 15/15 paid portions (cumulative)');
      expect(toastCard()).toHaveTextContent('Signature choice available in Cookbook');
      expect(screen.getByRole('button', { name: 'Cookbook' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Cookbook' }));

      expect(screen.getByRole('heading', { name: 'Cookbook' })).toBeVisible();
      expect(screen.getByText('Signature choice available')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Choose Quick Service' })).toBeDisabled();
      expect(dispatch).not.toHaveBeenCalled();
    });
  });

  it('career decision blocks dish, drink, and name mutations while allowing cookbook browsing', () => {
    const state = createInitialState();
    useGameState.mockReturnValue({ ...state, careerRun: { needsDecision: true } });
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel />);
    expect(screen.getByText(/Career decision pending/)).toBeInTheDocument();
    for (const name of ['Edit Toasted Bread name', 'Upgrade Toasted Bread quality ($50)',
      'Remove Toasted Bread from menu', 'Upgrade Water quality ($50)', 'Unlock Tea ($150)']) {
      const button = screen.getByRole('button', { name });
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(screen.getByLabelText('Toasted Bread price')).toBeDisabled();
    expect(screen.getByLabelText('Water price')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Toasted Bread price'), { target: { value: '99' } });
    fireEvent.change(screen.getByLabelText('Water price'), { target: { value: '99' } });
    expect(dispatch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cookbook' }));
    expect(screen.getByRole('button', { name: 'Back to menu' })).toBeEnabled();
  });

  it('keeps an open name editor read-only and discards its draft when the parent gate changes', () => {
    const state = createInitialState();
    useGameState.mockReturnValue(state);
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    const view = render(<MenuPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Toasted Bread name' }));
    const name = screen.getByRole('textbox', { name: 'Dish name' });
    fireEvent.change(name, { target: { value: 'Draft name' } });

    view.rerender(<MenuPanel readOnly />);

    expect(name).toBeDisabled();
    expect(name).toHaveValue('Toasted Bread');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(dispatch).not.toHaveBeenCalled();
  });

  describe('menu affordability', () => {
    const coverage = label => screen.getByText(label);

    it('shows the read-only summary, exact labels and caveat without dispatching on render', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      const region = screen.getByRole('region', { name: 'Menu affordability' });
      expect(within(region).getByText('Can afford an order containing a dish: 80.4%')).toBeInTheDocument();
      expect(within(region).getByText('Can afford any order, including drink-only: 93.5%')).toBeInTheDocument();
      expect(within(region).getByText(
        'Price-only coverage for new walk-in guest budgets at current reputation, not existing guests or booked contracts. These overlapping percentages are not additive and do not predict purchases or service capacity. Item demand weights every possible budget and guest preference; item percentages overlap and are not additive.',
      )).toBeInTheDocument();
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('shows zero coverage for an empty menu and keeps the no-dishes message', () => {
      useGameState.mockReturnValue({
        dishes: [], recipeSlots: 1, unlockedDrinkIds: [], drinkOverrides: {},
        upgrades: [], restaurant: { funds: 200, reputation: 3 },
      });
      render(<MenuPanel />);

      const region = screen.getByRole('region', { name: 'Menu affordability' });
      expect(within(region).getByText('Can afford an order containing a dish: 0%')).toBeInTheDocument();
      expect(within(region).getByText('Can afford any order, including drink-only: 0%')).toBeInTheDocument();
      expect(screen.getByText('No dishes yet. Visit the Cookbook to add an owned recipe.')).toBeInTheDocument();
    });

    it('updates dish coverage when a dish price changes', () => {
      const view = render(<MenuPanel />);
      expect(coverage('Can afford an order containing a dish: 80.4%')).toBeInTheDocument();

      const base = useGameState();
      useGameState.mockReturnValue(updateCookbookDishSettings(base, 'toast', {
        price: 19, quality: 10,
      }));
      view.rerender(<MenuPanel />);

      expect(coverage('Can afford an order containing a dish: 53.6%')).toBeInTheDocument();
      expect(coverage('Can afford any order, including drink-only: 93.5%')).toBeInTheDocument();
    });

    it('updates order coverage when the Water price changes', () => {
      const view = render(<MenuPanel />);
      const base = useGameState();
      useGameState.mockReturnValue({ ...base, drinkOverrides: { water: { price: 100 } } });
      view.rerender(<MenuPanel />);

      expect(coverage('Can afford an order containing a dish: 80.4%')).toBeInTheDocument();
      expect(coverage('Can afford any order, including drink-only: 80.4%')).toBeInTheDocument();
    });

    it('updates coverage when reputation changes', () => {
      const view = render(<MenuPanel />);
      const base = useGameState();
      useGameState.mockReturnValue({ ...base, restaurant: { ...base.restaurant, reputation: 5 } });
      view.rerender(<MenuPanel />);

      expect(coverage('Can afford an order containing a dish: 93.1%')).toBeInTheDocument();
      expect(coverage('Can afford any order, including drink-only: 97.7%')).toBeInTheDocument();
    });

    it('updates order coverage when the last unlocked drink is locked', () => {
      const view = render(<MenuPanel />);
      const base = useGameState();
      useGameState.mockReturnValue({ ...base, unlockedDrinkIds: [] });
      view.rerender(<MenuPanel />);

      expect(coverage('Can afford an order containing a dish: 80.4%')).toBeInTheDocument();
      expect(coverage('Can afford any order, including drink-only: 80.4%')).toBeInTheDocument();
    });

    it('formats coverage for a canonical dish as its bounded price changes', () => {
      const affordable = withOwnedAuthoredDishes({
        dishes: [{ id: 'toast', cookbookId: 'toast', name: 'Toast', price: 9, quality: 1 }],
        unlockedDrinkIds: [], restaurant: { funds: 200, reputation: 1 },
      });
      useGameState.mockReturnValue(affordable);
      const view = render(<MenuPanel />);
      const initialCoverage = getMenuAnalysis(affordable).affordability;
      expect(coverage(`Can afford an order containing a dish: ${formatCoverageForTest(initialCoverage.dishShare)}`))
        .toBeInTheDocument();
      expect(coverage(`Can afford any order, including drink-only: ${formatCoverageForTest(initialCoverage.anyOrderShare)}`))
        .toBeInTheDocument();

      const dearer = updateCookbookDishSettings(affordable, 'toast', { price: 15 });
      useGameState.mockReturnValue(dearer);
      view.rerender(<MenuPanel />);
      const dearerCoverage = getMenuAnalysis(dearer).affordability;
      expect(coverage(`Can afford an order containing a dish: ${formatCoverageForTest(dearerCoverage.dishShare)}`))
        .toBeInTheDocument();
    });

    it('shows exact all-order coverage from an affordable unlocked drink', () => {
      const state = {
        ...createInitialState(), dishes: [], unlockedDrinkIds: ['water'],
        drinkOverrides: { water: { price: 1 } },
      };
      useGameState.mockReturnValue(state);
      const view = render(<MenuPanel />);
      expect(coverage('Can afford an order containing a dish: 0%')).toBeInTheDocument();
      expect(coverage('Can afford any order, including drink-only: 100%')).toBeInTheDocument();

      useGameState.mockReturnValue({
        ...state, restaurant: { ...state.restaurant, reputation: 2 },
      });
      view.rerender(<MenuPanel />);
      expect(coverage('Can afford an order containing a dish: 0%')).toBeInTheDocument();
      expect(coverage('Can afford any order, including drink-only: 100%')).toBeInTheDocument();
    });

    it('keeps coverage visible and editing blocked while a career decision is pending', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      const base = useGameState();
      useGameState.mockReturnValue({ ...base, careerRun: { needsDecision: true } });
      render(<MenuPanel />);

      const region = screen.getByRole('region', { name: 'Menu affordability' });
      expect(within(region).getByText('Can afford an order containing a dish: 80.4%')).toBeInTheDocument();
      expect(within(region).getByText('Can afford any order, including drink-only: 93.5%')).toBeInTheDocument();
      expect(screen.getByLabelText('Toast price')).toBeDisabled();
      expect(dispatch).not.toHaveBeenCalled();
    });
  });

  describe('menu item demand', () => {
    const demandText = (state, kind, id) => {
      const demand = estimateMenuDemand(state);
      return `Estimated walk-in demand: ${(kind === 'dish' ? demand.dishes : demand.drinks).get(id) ?? 0}%`;
    };

    const singleDish = (price, reputation = 1) => withOwnedAuthoredDishes({
      dishes: [{ id: 'toast', cookbookId: 'toast', name: 'Toast', price, quality: 10 }],
      recipeSlots: 1, equipment: [], unlockedDrinkIds: [], drinkOverrides: {}, upgrades: [],
      restaurant: { funds: 200, reputation },
    });

    it('shows exhaustive integer-budget demand and updates it as the price crosses tiers', () => {
      const cheap = singleDish(9);
      useGameState.mockReturnValue(cheap);
      const view = render(<MenuPanel />);
      const card = () => within(screen.getByRole('article', { name: 'Toast menu item' }));
      expect(card().getByText(demandText(cheap, 'dish', 'toast'))).toBeInTheDocument();
      const cheapDemand = card().getByText(/Estimated walk-in demand: /).textContent;

      const dearer = singleDish(19);
      useGameState.mockReturnValue(dearer);
      view.rerender(<MenuPanel />);

      expect(card().getByText(demandText(dearer, 'dish', 'toast'))).toBeInTheDocument();
      expect(card().getByText(/Estimated walk-in demand: /).textContent).not.toBe(cheapDemand);
      expect(card().getByText(demandText(dearer, 'dish', 'toast'))).toBeInTheDocument();
    });

    it('updates dish, drink, quality and reputation demand on rerender', () => {
      const base = withOwnedAuthoredDishes({
        dishes: [
          { id: 'toast', cookbookId: 'toast', name: 'Toast', price: 12, quality: 2 },
          { id: 'rival', cookbookId: 'cheese-toast', name: 'Rival', price: 12, quality: 2 },
        ],
        recipeSlots: 1, equipment: [], unlockedDrinkIds: ['water'],
        drinkOverrides: { water: { price: 8, quality: 3 } }, upgrades: [],
        restaurant: { funds: 200, reputation: 3 },
      });
      useGameState.mockReturnValue(base);
      const view = render(<MenuPanel />);
      const dishDemand = () => within(screen.getByRole('article', { name: 'Toast menu item' }))
        .getByText(/Estimated walk-in demand: /).textContent;
      const drinkDemand = () => within(screen.getByRole('article', { name: 'Water menu item' }))
        .getByText(/Estimated walk-in demand: /).textContent;
      const expectShown = state => {
        expect(dishDemand()).toBe(demandText(state, 'dish', 'toast'));
        expect(drinkDemand()).toBe(demandText(state, 'drink', 'water'));
      };
      const initialToast = dishDemand();
      const initialWater = drinkDemand();
      expectShown(base);

      const repricedDish = updateCookbookDishSettings(base, 'toast', { price: 19, quality: 10 });
      useGameState.mockReturnValue(repricedDish);
      view.rerender(<MenuPanel />);
      expectShown(repricedDish);
      expect(dishDemand()).not.toBe(initialToast);

      const repricedDrink = { ...base, drinkOverrides: { water: { price: 11, quality: 3 } } };
      useGameState.mockReturnValue(repricedDrink);
      view.rerender(<MenuPanel />);
      expectShown(repricedDrink);
      expect(drinkDemand()).not.toBe(initialWater);

      const upgradedDish = updateCookbookDishSettings(base, 'toast', { quality: 10 });
      useGameState.mockReturnValue(upgradedDish);
      view.rerender(<MenuPanel />);
      expectShown(upgradedDish);
      expect(dishDemand()).not.toBe(initialToast);

      const famous = { ...base, restaurant: { ...base.restaurant, reputation: 5 } };
      useGameState.mockReturnValue(famous);
      view.rerender(<MenuPanel />);
      expectShown(famous);
      expect(dishDemand()).not.toBe(initialToast);
      expect(drinkDemand()).not.toBe(initialWater);
    });

    it('updates demand when a cookbook dish resolution changes', () => {
      const cookbookState = price => withOwnedAuthoredDishes({
        dishes: [
          { id: 'cookbook-toast', cookbookId: 'toast', name: 'Toasted Bread', price, quality: 10 },
        ],
        recipeSlots: 1, equipment: [], unlockedDrinkIds: [], drinkOverrides: {}, upgrades: [],
        restaurant: { funds: 200, reputation: 3 },
      });
      const before = cookbookState(12);
      useGameState.mockReturnValue(before);
      const view = render(<MenuPanel />);
      const demand = () => within(screen.getByRole('article', { name: 'Toasted Bread menu item' }))
        .getByText(/Estimated walk-in demand: /).textContent;
      const beforeText = demand();
      expect(beforeText).toBe(demandText(before, 'dish', 'cookbook-toast'));

      const after = cookbookState(25);
      useGameState.mockReturnValue(after);
      view.rerender(<MenuPanel />);

      expect(demand()).toBe(demandText(after, 'dish', 'cookbook-toast'));
      expect(demand()).not.toBe(beforeText);
    });
  });

  describe('menu suspension controls', () => {
    it('enables one bulk-resume action only when a manual suspension is present', () => {
      const base = useGameState();
      const empty = {
        ...base,
        restaurant: {
          ...base.restaurant,
          suspendedDishIds: [],
          suspendedDrinkIds: [],
        },
      };
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      useGameState.mockReturnValue(empty);
      const view = render(<MenuPanel />);

      const resumeAll = screen.getByRole('button', {
        name: 'Resume all manually suspended items',
      });
      expect(resumeAll).toBeDisabled();
      expect(dispatch).not.toHaveBeenCalled();

      useGameState.mockReturnValue({
        ...empty,
        restaurant: {
          ...empty.restaurant,
          suspendedDishIds: ['toast'],
          suspendedDrinkIds: ['water'],
          walkInsPaused: true,
        },
      });
      view.rerender(<MenuPanel />);

      expect(screen.getByRole('button', {
        name: 'Resume all manually suspended items',
      })).toBeEnabled();
      expect(screen.getByText(
        'Resuming manually suspended items does not change daily paid-sales thresholds or the walk-in admission pause.',
      )).toBeInTheDocument();
      expect(dispatch).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', {
        name: 'Resume all manually suspended items',
      }));
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledWith({ type: 'RESUME_ALL_MENU_ITEMS' });
    });

    it.each([
      ['career decision', false, true],
      ['read-only', true, false],
    ])('blocks bulk resume while %s', (_label, readOnly, needsDecision) => {
      const base = useGameState();
      useGameState.mockReturnValue({
        ...base,
        ...(needsDecision ? { careerRun: { needsDecision: true } } : {}),
        restaurant: {
          ...base.restaurant,
          suspendedDishIds: ['toast'],
          suspendedDrinkIds: ['water'],
        },
      });
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel readOnly={readOnly} />);

      const resumeAll = screen.getByRole('button', {
        name: 'Resume all manually suspended items',
      });
      expect(resumeAll).toBeDisabled();
      fireEvent.click(resumeAll);
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('resumes manual holds without overriding a reached paid-sales threshold', () => {
      const initial = createInitialState();
      const state = {
        ...initial,
        restaurant: {
          ...initial.restaurant,
          suspendedDishIds: ['starter-toast'],
          suspendedDrinkIds: ['water'],
          menuSalesThresholds: [
            { kind: 'dish', id: 'starter-toast', threshold: 1 },
          ],
        },
        menuSales: {
          day: 1,
          dishes: [{ key: 'starter-toast', count: 1, gross: 12, grossComplete: true }],
          drinks: [],
        },
      };
      const actions = [];
      useGameState.mockImplementation(() => statefulHarness.current.state);
      useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
      render(<StatefulMenuPanel initial={state} actions={actions} />);

      expect(getMenuAnalysis(state).hasAvailableMenu).toBe(false);
      fireEvent.click(screen.getByRole('button', {
        name: 'Resume all manually suspended items',
      }));

      const next = statefulHarness.current.state;
      const dishCard = within(screen.getByRole('article', { name: 'Toasted Bread menu item' }));
      const waterCard = within(screen.getByRole('article', { name: 'Water menu item' }));
      expect(actions).toEqual([{ type: 'RESUME_ALL_MENU_ITEMS' }]);
      expect(dishCard.queryByText('Suspended for walk-ins')).not.toBeInTheDocument();
      expect(dishCard.getByText('Paid-sales threshold reached for walk-ins')).toBeInTheDocument();
      expect(dishCard.getByText('Estimated walk-in demand: 0%')).toBeInTheDocument();
      expect(waterCard.queryByText('Suspended for walk-ins')).not.toBeInTheDocument();
      expect(screen.getByRole('button', {
        name: 'Resume all manually suspended items',
      })).toBeDisabled();
      expect(getMenuAnalysis(next).hasAvailableMenu).toBe(true);
      expect(getMenuAnalysis(next).demand.drinks.get('water')).toBeGreaterThan(0);
      expect(next.restaurant.menuSalesThresholds).toBe(state.restaurant.menuSalesThresholds);
      expect(next.restaurant.walkInsPaused).toBe(state.restaurant.walkInsPaused);
    });

    it('offers exact suspend actions with pressed state for dishes and unlocked drinks', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      const dishCard = within(screen.getByRole('article', { name: 'Toast menu item' }));
      const suspendDish = dishCard.getByRole('button', { name: 'Suspend Toast for walk-ins' });
      expect(suspendDish).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(suspendDish);
      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'toast', suspended: true,
      });

      const waterCard = within(screen.getByRole('article', { name: 'Water menu item' }));
      const suspendDrink = waterCard.getByRole('button', { name: 'Suspend Water for walk-ins' });
      expect(suspendDrink).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(suspendDrink);
      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_MENU_ITEM_SUSPENDED', kind: 'drink', id: 'water', suspended: true,
      });

      expect(dishCard.queryByText('Suspended for walk-ins')).not.toBeInTheDocument();
      expect(waterCard.queryByText('Suspended for walk-ins')).not.toBeInTheDocument();
    });

    it('shows the suspended status and resume action only for suspended items', () => {
      const base = useGameState();
      useGameState.mockReturnValue({
        ...base,
        restaurant: {
          ...base.restaurant, suspendedDishIds: ['toast'], suspendedDrinkIds: ['water'],
        },
      });
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      const dishCard = within(screen.getByRole('article', { name: 'Toast menu item' }));
      expect(dishCard.getByText('Suspended for walk-ins')).toBeInTheDocument();
      const resumeDish = dishCard.getByRole('button', { name: 'Resume Toast for walk-ins' });
      expect(resumeDish).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(resumeDish);
      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'toast', suspended: false,
      });
      expect(dishCard.queryByRole('button', { name: 'Suspend Toast for walk-ins' })).not.toBeInTheDocument();

      const waterCard = within(screen.getByRole('article', { name: 'Water menu item' }));
      expect(waterCard.getByText('Suspended for walk-ins')).toBeInTheDocument();
      expect(waterCard.getByRole('button', { name: 'Resume Water for walk-ins' })).toBeInTheDocument();

      const teaCard = within(screen.getByRole('article', { name: 'Tea menu item' }));
      expect(teaCard.queryByRole('button', { name: /for walk-ins/ })).not.toBeInTheDocument();
      expect(teaCard.getByRole('button', { name: 'Unlock Tea ($150)' })).toBeInTheDocument();
    });

    it('disables suspension controls for read-only and career decision states', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      const view = render(<MenuPanel />);

      const base = useGameState();
      useGameState.mockReturnValue({ ...base, careerRun: { needsDecision: true } });
      view.rerender(<MenuPanel />);
      const careerDish = screen.getByRole('button', { name: 'Suspend Toast for walk-ins' });
      const careerDrink = screen.getByRole('button', { name: 'Suspend Water for walk-ins' });
      expect(careerDish).toBeDisabled();
      expect(careerDrink).toBeDisabled();
      fireEvent.click(careerDish);
      fireEvent.click(careerDrink);

      useGameState.mockReturnValue(base);
      view.rerender(<MenuPanel readOnly />);
      const readOnlyDish = screen.getByRole('button', { name: 'Suspend Toast for walk-ins' });
      expect(readOnlyDish).toBeDisabled();
      fireEvent.click(readOnlyDish);
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('explains the scope and warns only when no walk-in item is offered', () => {
      const base = useGameState();
      useGameState.mockReturnValue({
        ...base,
        restaurant: {
          ...base.restaurant, suspendedDishIds: ['toast'], suspendedDrinkIds: ['water'],
        },
      });
      const view = render(<MenuPanel />);

      expect(screen.getByText(
        'Suspension affects new walk-in orders only. Booked contract guests can still order these items; orders already taken continue unchanged.',
      )).toBeInTheDocument();
      expect(screen.getByText(
        'No items are available for new walk-in orders. Guests without an order may leave unhappy.',
      )).toBeInTheDocument();
      expect(screen.getByText('Can afford an order containing a dish: 0%')).toBeInTheDocument();
      expect(screen.getByText('Can afford any order, including drink-only: 0%')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      useGameState.mockReturnValue(updateCookbookDishSettings(base, 'toast', {
        price: 25, quality: 10,
      }));
      view.rerender(<MenuPanel />);

      expect(screen.getByText(
        'Suspension affects new walk-in orders only. Booked contract guests can still order these items; orders already taken continue unchanged.',
      )).toBeInTheDocument();
      expect(screen.queryByText(
        'No items are available for new walk-in orders. Guests without an order may leave unhappy.',
      )).not.toBeInTheDocument();
    });

    it('rerenders exclusions through demand and coverage without losing controls', () => {
      const base = useGameState();
      useGameState.mockReturnValue(base);
      const view = render(<MenuPanel />);
      const card = () => within(screen.getByRole('article', { name: 'Toast menu item' }));
      const dishDemand = card().getByText(/Estimated walk-in demand: /).textContent;
      expect(dishDemand).not.toBe('Estimated walk-in demand: 0%');

      useGameState.mockReturnValue({
        ...base,
        restaurant: { ...base.restaurant, suspendedDishIds: ['toast'] },
      });
      view.rerender(<MenuPanel />);

      expect(card().getByText('Estimated walk-in demand: 0%')).toBeInTheDocument();
      expect(card().getByText('Suspended for walk-ins')).toBeInTheDocument();
      expect(card().getByRole('button', { name: 'Resume Toast for walk-ins' }))
        .toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('Can afford an order containing a dish: 0%')).toBeInTheDocument();
      expect(screen.getByText('Can afford any order, including drink-only: 93.5%')).toBeInTheDocument();
      expect(screen.queryByText(
        'No items are available for new walk-in orders. Guests without an order may leave unhappy.',
      )).not.toBeInTheDocument();
    });

    it('keeps demand, affordability and the walk-in warning in sync after menu changes', () => {
      const base = useGameState();
      const view = render(<MenuPanel />);
      const dishCard = () => within(screen.getByRole('article', { name: 'Toast menu item' }));
      const initialDemand = dishCard().getByText(/Estimated walk-in demand: /).textContent;
      expect(initialDemand).not.toBe('Estimated walk-in demand: 0%');
      expect(screen.getByText('Can afford an order containing a dish: 80.4%')).toBeInTheDocument();
      expect(screen.queryByText(
        'No items are available for new walk-in orders. Guests without an order may leave unhappy.',
      )).not.toBeInTheDocument();

      const repriced = updateCookbookDishSettings(base, 'toast', { price: 19, quality: 10 });
      useGameState.mockReturnValue(repriced);
      view.rerender(<MenuPanel />);
      expect(dishCard().getByText(/Estimated walk-in demand: /).textContent).not.toBe(initialDemand);
      expect(screen.getByText('Can afford an order containing a dish: 53.6%')).toBeInTheDocument();

      useGameState.mockReturnValue({
        ...repriced,
        restaurant: {
          ...repriced.restaurant, suspendedDishIds: ['toast'], suspendedDrinkIds: ['water'],
        },
      });
      view.rerender(<MenuPanel />);

      expect(dishCard().getByText('Estimated walk-in demand: 0%')).toBeInTheDocument();
      expect(screen.getByText('Can afford an order containing a dish: 0%')).toBeInTheDocument();
      expect(screen.getByText('Can afford any order, including drink-only: 0%')).toBeInTheDocument();
      expect(screen.getByText(
        'No items are available for new walk-in orders. Guests without an order may leave unhappy.',
      )).toBeInTheDocument();
    });
  });

  describe('draft menu prices', () => {
    const pricedMenu = () => withOwnedAuthoredDishes({
      dishes: [
        { id: 'toast', cookbookId: 'toast', name: 'Toast', price: 12, quality: 10 },
        { id: 'cookbook-toast', cookbookId: 'cheese-toast', name: 'Toasted Bread', price: 18, quality: 10 },
      ],
      recipeSlots: 1, equipment: [], unlockedDrinkIds: ['water'],
      drinkOverrides: { water: { price: 8, quality: 3 } }, upgrades: [],
      restaurant: { funds: 200, reputation: 3 },
    });

    const q2ToastState = (price = 14, observed = true) => {
      const state = updateCookbookDishSettings(pricedMenu(), 'toast', {
        price, quality: 2,
      });
      if (observed) {
        state.menuRefusals = {
          day: 1,
          dishes: [{ key: 'toast', count: 2, lastPrice: 14 }],
        };
      }
      return state;
    };

    beforeEach(() => {
      useGameState.mockReturnValue(pricedMenu());
    });

    it('shows poor-value refusal observations only for affected dishes with singular and plural copy', () => {
      const state = pricedMenu();
      state.menuRefusals = {
        day: 1,
        dishes: [{ key: 'toast', count: 1, lastPrice: 18 }],
      };
      useGameState.mockReturnValue(state);
      const view = render(<MenuPanel />);

      const toastCard = () => within(screen.getByRole('article', { name: 'Toast menu item' }));
      const toastedBreadCard = () => within(screen.getByRole('article', {
        name: 'Toasted Bread menu item',
      }));
      expect(toastCard().getByText(
        '1 guest declined for poor value today · last declined at $18.',
      )).toBeInTheDocument();
      expect(toastedBreadCard().queryByText(/declined for poor value today/))
        .not.toBeInTheDocument();

      useGameState.mockReturnValue({
        ...state,
        menuRefusals: {
          ...state.menuRefusals,
          dishes: [{ key: 'toast', count: 3, lastPrice: 22 }],
        },
      });
      view.rerender(<MenuPanel />);

      expect(toastCard().getByText(
        '3 guests declined for poor value today · last declined at $22.',
      )).toBeInTheDocument();
      expect(toastedBreadCard().queryByText(/declined for poor value today/))
        .not.toBeInTheDocument();
    });

    it('keeps the observed refusal price through price preview, cancellation and commit', () => {
      const initial = pricedMenu();
      const refusal = { key: 'toast', count: 1, lastPrice: 18 };
      initial.menuRefusals = { day: 1, dishes: [refusal] };
      const actions = [];
      useGameState.mockImplementation(() => statefulHarness.current.state);
      useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
      render(<StatefulMenuPanel initial={initial} actions={actions} />);

      const toastCard = () => within(screen.getByRole('article', { name: 'Toast menu item' }));
      const refusalLine = () => toastCard().getByText(
        '1 guest declined for poor value today · last declined at $18.',
      );
      const price = screen.getByLabelText('Toast price');
      expect(refusalLine()).toBeInTheDocument();

      fireEvent.change(price, { target: { value: '24' } });
      expect(screen.getByRole('group', { name: 'Price preview for Toast' }))
        .toHaveTextContent('Draft price: $24');
      expect(refusalLine()).toBeInTheDocument();
      fireEvent.keyDown(price, { key: 'Escape' });
      expect(price).toHaveValue(12);
      expect(refusalLine()).toBeInTheDocument();
      expect(statefulHarness.current.state.menuRefusals.dishes).toEqual([refusal]);

      fireEvent.change(price, { target: { value: '14' } });
      fireEvent.keyDown(price, { key: 'Enter' });

      expect(statefulHarness.current.state.dishes.find(dish => dish.id === 'toast').price)
        .toBe(14);
      expect(statefulHarness.current.state.menuRefusals.dishes).toEqual([refusal]);
      expect(refusalLine()).toBeInTheDocument();
      expect(actions).toEqual([
        { type: 'UPDATE_DISH', id: 'toast', changes: { price: 14 } },
      ]);
    });

    it('previews the Q2 Toast reference price as a local draft with keyboard commit and cancel', () => {
      const initial = q2ToastState();
      const refusal = initial.menuRefusals.dishes[0];
      const actions = [];
      useGameState.mockImplementation(() => statefulHarness.current.state);
      useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
      render(<StatefulMenuPanel initial={initial} actions={actions} />);

      const price = screen.getByLabelText('Toast price');
      const suggestion = screen.getByRole('button', { name: 'Preview Toast at $12' });
      fireEvent.click(suggestion);

      expect(price).toHaveValue(12);
      expect(price).toHaveFocus();
      expect(screen.getByRole('group', { name: 'Price preview for Toast' }))
        .toHaveTextContent('Toast · Draft price: $12');
      expect(actions).toEqual([]);
      expect(statefulHarness.current.state.dishes.find(dish => dish.id === 'toast').price)
        .toBe(14);
      expect(statefulHarness.current.state.menuRefusals.dishes[0]).toEqual(refusal);

      fireEvent.keyDown(price, { key: 'Escape' });
      expect(price).toHaveValue(14);
      expect(actions).toEqual([]);

      fireEvent.click(suggestion);
      expect(price).toHaveValue(12);
      fireEvent.keyDown(price, { key: 'Enter' });

      expect(actions).toEqual([
        { type: 'UPDATE_DISH', id: 'toast', changes: { price: 12 } },
      ]);
      expect(statefulHarness.current.state.dishes.find(dish => dish.id === 'toast').price)
        .toBe(12);
      expect(statefulHarness.current.state.menuRefusals.dishes[0]).toEqual(refusal);
    });

    it.each([
      ['without a current-day refusal', q2ToastState(14, false), false],
      ['at or below reference value', q2ToastState(12), false],
      ['while price changes are locked', q2ToastState(14), true],
    ])('does not offer a reference-price preview %s', (_reason, state, readOnly) => {
      useGameState.mockReturnValue(state);
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel readOnly={readOnly} />);

      expect(screen.queryByRole('button', { name: 'Preview Toast at $12' }))
        .not.toBeInTheDocument();
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('does not commit an existing draft when clicking the reference-price preview action', () => {
      const initial = q2ToastState();
      const actions = [];
      useGameState.mockImplementation(() => statefulHarness.current.state);
      useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
      render(<StatefulMenuPanel initial={initial} actions={actions} />);

      const price = screen.getByLabelText('Toast price');
      fireEvent.change(price, { target: { value: '15' } });
      const suggestion = screen.getByRole('button', { name: 'Preview Toast at $12' });
      price.focus();
      const mouseDown = createEvent.mouseDown(suggestion);
      fireEvent(suggestion, mouseDown);
      if (!mouseDown.defaultPrevented) suggestion.focus();
      fireEvent.click(suggestion);

      expect(actions).toEqual([]);
      expect(price).toHaveFocus();
      expect(price).toHaveValue(12);
      expect(statefulHarness.current.state.dishes.find(dish => dish.id === 'toast').price)
        .toBe(14);
    });

    it('keeps all three menu kinds as local drafts and commits each once on Enter', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      const cases = [
        ['Toast price', '14', { type: 'UPDATE_DISH', id: 'toast', changes: { price: 14 } }],
        ['Toasted Bread price', '30', { type: 'UPDATE_DISH', id: 'cookbook-toast', changes: { price: 30 } }],
        ['Water price', '11', { type: 'UPDATE_DRINK', id: 'water', changes: { price: 11 } }],
      ];

      for (const [label, typed, action] of cases) {
        const field = screen.getByLabelText(label);
        const before = dispatch.mock.calls.length;
        fireEvent.change(field, { target: { value: typed } });
        expect(dispatch).toHaveBeenCalledTimes(before);
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(dispatch).toHaveBeenCalledTimes(before + 1);
        expect(dispatch).toHaveBeenLastCalledWith(action);
        fireEvent.blur(field);
        expect(dispatch).toHaveBeenCalledTimes(before + 1);
      }
      expect(dispatch).toHaveBeenCalledTimes(3);
    });

    it('commits normalised finite prices on blur and treats an unchanged price as a no-op', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);
      const field = screen.getByLabelText('Water price');

      fireEvent.change(field, { target: { value: '0' } });
      fireEvent.blur(field);
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'UPDATE_DRINK', id: 'water', changes: { price: 1 } });

      fireEvent.change(field, { target: { value: '101' } });
      fireEvent.blur(field);
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'UPDATE_DRINK', id: 'water', changes: { price: 100 } });

      fireEvent.change(field, { target: { value: '1.6' } });
      fireEvent.blur(field);
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'UPDATE_DRINK', id: 'water', changes: { price: 2 } });

      fireEvent.change(field, { target: { value: '8.4' } });
      fireEvent.blur(field);
      expect(dispatch).toHaveBeenCalledTimes(3);
    });

    it('uses authored dish bounds while keeping drink prices on the original 1–100 range', () => {
      const state = withOwnedAuthoredDishes({
        dishes: [{ id: 'toast', cookbookId: 'toast', name: 'Toast', price: 12, quality: 1 }],
        recipeSlots: 1, equipment: [], unlockedDrinkIds: ['water'],
        drinkOverrides: { water: { price: 8, quality: 3 } }, upgrades: [],
        restaurant: { funds: 200, reputation: 3 },
      });
      const dispatch = vi.fn();
      useGameState.mockReturnValue(state);
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      const dishPrice = screen.getByLabelText('Toast price');
      const drinkPrice = screen.getByLabelText('Water price');
      expect(dishPrice).toHaveAttribute('min', '9');
      expect(dishPrice).toHaveAttribute('max', '15');
      expect(drinkPrice).toHaveAttribute('min', '1');
      expect(drinkPrice).toHaveAttribute('max', '100');

      fireEvent.change(dishPrice, { target: { value: '99' } });
      expect(screen.getByRole('group', { name: 'Price preview for Toast' }))
        .toHaveTextContent('Draft price: $15');
      expect(dispatch).not.toHaveBeenCalled();
      fireEvent.blur(dishPrice);
      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_DISH', id: 'toast', changes: { price: 15 },
      });
    });

    it('restores the latest price on Escape and cancels stale drafts on authoritative changes', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      const view = render(<MenuPanel />);
      const water = () => screen.getByLabelText('Water price');

      fireEvent.change(water(), { target: { value: '50' } });
      fireEvent.keyDown(water(), { key: 'Escape' });
      expect(water()).toHaveValue(8);
      fireEvent.blur(water());
      expect(dispatch).not.toHaveBeenCalled();

      const base = useGameState();
      useGameState.mockReturnValue({ ...base, drinkOverrides: { water: { price: 9, quality: 3 } } });
      view.rerender(<MenuPanel />);
      fireEvent.change(water(), { target: { value: '50' } });
      expect(water()).toHaveValue(50);

      useGameState.mockReturnValue({ ...base, drinkOverrides: { water: { price: 10, quality: 3 } } });
      view.rerender(<MenuPanel />);
      expect(water()).toHaveValue(10);
      fireEvent.blur(water());
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('disables every price field for readOnly and career decision states', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      const view = render(<MenuPanel />);
      const labels = ['Toast price', 'Toasted Bread price', 'Water price'];

      const base = useGameState();
      useGameState.mockReturnValue({ ...base, careerRun: { needsDecision: true } });
      view.rerender(<MenuPanel />);
      for (const label of labels) {
        const field = screen.getByLabelText(label);
        expect(field).toBeDisabled();
        fireEvent.change(field, { target: { value: '99' } });
        fireEvent.blur(field);
      }
      expect(dispatch).not.toHaveBeenCalled();

      useGameState.mockReturnValue(base);
      view.rerender(<MenuPanel readOnly />);
      for (const label of labels) {
        const field = screen.getByLabelText(label);
        expect(field).toBeDisabled();
        fireEvent.change(field, { target: { value: '99' } });
        fireEvent.blur(field);
      }
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('keeps suspension controls working while a price draft is pending', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      fireEvent.change(screen.getByLabelText('Toast price'), { target: { value: '20' } });
      fireEvent.click(screen.getByRole('button', { name: 'Suspend Toast for walk-ins' }));

      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: 'toast', suspended: true,
      });
    });

    it('previews cookbook dishes and resolved drinks locally, dispatching only on commit', () => {
      const state = pricedMenu();
      useGameState.mockReturnValue(state);
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      const cookbookInput = screen.getByLabelText('Toasted Bread price');
      fireEvent.change(cookbookInput, { target: { value: '30' } });

      expect(dispatch).not.toHaveBeenCalled();
      const cookbookPreview = screen.getByRole('group', { name: 'Price preview for Toasted Bread' });
      expect(within(cookbookPreview).getByText(/Draft price: \$30/)).toBeInTheDocument();
      expect(within(cookbookPreview).getByLabelText('Current expected whole-menu gross per 100 hypothetical walk-in guests'))
        .toHaveTextContent(`$${getMenuAnalysis(state).expectedGrossPer100.toFixed(2)}`);
      expect(within(cookbookPreview).getByLabelText('Draft expected whole-menu gross per 100 hypothetical walk-in guests'))
        .toHaveTextContent(`$${getMenuAnalysis(state, {
          kind: 'dish', id: 'cookbook-toast', price: 30,
        }).expectedGrossPer100.toFixed(2)}`);

      fireEvent.keyDown(cookbookInput, { key: 'Escape' });
      expect(screen.queryByRole('group', { name: 'Price preview for Toasted Bread' })).not.toBeInTheDocument();
      expect(dispatch).not.toHaveBeenCalled();

      const waterInput = screen.getByLabelText('Water price');
      fireEvent.change(waterInput, { target: { value: '11' } });
      expect(dispatch).not.toHaveBeenCalled();
      const waterPreview = screen.getByRole('group', { name: 'Price preview for Water' });
      expect(within(waterPreview).getByText(/Draft price: \$11/)).toBeInTheDocument();
      expect(within(waterPreview).getByText(
        /Expected base drink preparation per 100 hypothetical walk-ins: .* → .* minutes \([+-]?\d+\.\d minutes\)/,
      )).toBeInTheDocument();
      expect(within(waterPreview).getByText(
        'Base preparation work only, not an actual wait; staffing and realised sales are excluded.',
      )).toBeInTheDocument();
      expect(within(waterPreview).getByLabelText('Draft expected whole-menu gross per 100 hypothetical walk-in guests'))
        .toHaveTextContent(`$${getMenuAnalysis(state, {
          kind: 'drink', id: 'water', price: 11,
        }).expectedGrossPer100.toFixed(2)}`);
      expect(state.drinkOverrides.water.price).toBe(8);

      fireEvent.keyDown(waterInput, { key: 'Enter' });

      expect(dispatch).toHaveBeenCalledOnce();
      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_DRINK', id: 'water', changes: { price: 11 },
      });
      expect(screen.queryByRole('group', { name: 'Price preview for Water' })).not.toBeInTheDocument();
    });

    it('shows current-to-draft tier affordability for food and drink edits without dispatching', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      const state = withOwnedAuthoredDishes({
        dishes: [{ id: 'toast', cookbookId: 'toast', name: 'Toast', price: 12, quality: 10 }],
        recipeSlots: 1, equipment: [], unlockedDrinkIds: ['water'],
        drinkOverrides: { water: { price: 8, quality: 3 } }, upgrades: [],
        restaurant: { funds: 200, reputation: 3 },
      });
      useGameState.mockReturnValue(state);
      const view = render(<MenuPanel />);

      fireEvent.change(screen.getByLabelText('Toast price'), { target: { value: '19' } });
      const dishPreview = screen.getByRole('group', { name: 'Price preview for Toast' });
      expect(within(dishPreview).getByLabelText('Budget tier affordability'))
        .toHaveTextContent('Budget: dish-containing orders 53.8% → 0%; any orders 84.6% → 84.6%');
      expect(within(dishPreview).getByLabelText('Value tier affordability'))
        .toHaveTextContent('Value: dish-containing orders 100% → 87.1%; any orders 100% → 100%');
      expect(dispatch).not.toHaveBeenCalled();

      fireEvent.keyDown(screen.getByLabelText('Toast price'), { key: 'Escape' });
      const waterOnly = {
        ...state,
        dishes: [],
        drinkOverrides: { water: { price: 8, quality: 3 } },
      };
      useGameState.mockReturnValue(waterOnly);
      view.rerender(<MenuPanel />);

      fireEvent.change(screen.getByLabelText('Water price'), { target: { value: '19' } });
      const drinkPreview = screen.getByRole('group', { name: 'Price preview for Water' });
      expect(within(drinkPreview).getByLabelText('Budget tier affordability'))
        .toHaveTextContent('Budget: dish-containing orders 0% → 0%; any orders 84.6% → 0%');
      expect(within(drinkPreview).getByLabelText('Value tier affordability'))
        .toHaveTextContent('Value: dish-containing orders 0% → 0%; any orders 100% → 87.1%');
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('keeps suspended-item price previews neutral for walk-in gross', () => {
      const state = pricedMenu();
      state.restaurant.suspendedDishIds = ['cookbook-toast'];
      useGameState.mockReturnValue(state);
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      fireEvent.change(screen.getByLabelText('Toasted Bread price'), { target: { value: '70' } });

      const preview = screen.getByRole('group', { name: 'Price preview for Toasted Bread' });
      expect(within(preview).getByLabelText('Current expected whole-menu gross per 100 hypothetical walk-in guests'))
        .toHaveTextContent(`$${getMenuAnalysis(state).expectedGrossPer100.toFixed(2)}`);
      expect(within(preview).getByLabelText('Draft expected whole-menu gross per 100 hypothetical walk-in guests'))
        .toHaveTextContent(`$${getMenuAnalysis(state, {
          kind: 'dish', id: 'cookbook-toast', price: 70,
        }).expectedGrossPer100.toFixed(2)}`);
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('keeps the active preview after the complete cookbook action row and removal dispatch', () => {
      useGameState.mockReturnValue(pricedMenu());
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      const price = screen.getByLabelText('Toast price');
      fireEvent.change(price, { target: { value: '14' } });
      const row = price.parentElement;
      const activePreview = screen.getByRole('group', { name: 'Price preview for Toast' });
      expect(row.compareDocumentPosition(activePreview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(row).getByRole('button', { name: 'Upgrade Toast quality ($50)' })).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: 'Suspend Toast for walk-ins' })).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: 'Remove Toast from menu' })).toBeInTheDocument();

      fireEvent.click(within(row).getByRole('button', { name: 'Remove Toast from menu' }));
      expect(dispatch).toHaveBeenCalledWith({ type: 'REMOVE_DISH', id: 'toast' });
      expect(activePreview).toBeInTheDocument();
      expect(row.compareDocumentPosition(activePreview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('uses only active draft analyses and retains the last plain forecast while inactive', () => {
      const state = pricedMenu();
      useGameState.mockReturnValue(state);
      useDispatch.mockReturnValue(vi.fn());
      const analysisSpy = vi.spyOn(menuEconomy, 'getMenuAnalysis');

      try {
        const view = render(<MenuPanel />);
        expect(analysisSpy).toHaveBeenCalledOnce();
        expect(analysisSpy).toHaveBeenCalledWith(state);
        analysisSpy.mockClear();

        const field = screen.getByLabelText('Water price');
        fireEvent.change(field, { target: { value: '11' } });
        const activeDraftCalls = analysisSpy.mock.calls.filter(([, override]) => override !== undefined);
        expect(activeDraftCalls.length).toBeGreaterThan(0);
        expect(activeDraftCalls.every(([analyzedState, override]) => analyzedState === state
          && override.kind === 'drink' && override.id === 'water' && override.price === 11)).toBe(true);
        const activePreview = screen.getByRole('group', { name: 'Price preview for Water' });
        expect(activePreview).toHaveTextContent('Draft price: $11');

        analysisSpy.mockClear();
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(analysisSpy).not.toHaveBeenCalled();
        expect(screen.queryByRole('group', { name: 'Price preview for Water' })).not.toBeInTheDocument();
        const row = field.parentElement;
        const retained = row.nextElementSibling.firstElementChild;
        expect(retained).toHaveAttribute('aria-hidden', 'true');
        expect(retained).toHaveTextContent('Draft price: $11');

        analysisSpy.mockClear();
        view.rerender(<MenuPanel />);
        expect(analysisSpy).toHaveBeenCalledOnce();
        expect(analysisSpy).toHaveBeenCalledWith(state);
        expect(analysisSpy.mock.calls.some(([, override]) => override !== undefined)).toBe(false);
        expect(retained).toHaveTextContent('Draft price: $11');
      } finally {
        analysisSpy.mockRestore();
      }
    });
  });

  describe('quality and unlock purchase guards', () => {
    const cookbookState = () => withOwnedAuthoredDishes({
      dishes: [
        { id: 'toast', cookbookId: 'toast', name: 'Toast', price: 12, quality: 2 },
        { id: 'cookbook-toast', cookbookId: 'cheese-toast', name: 'Toasted Bread', price: 18, quality: 9 },
      ],
      recipeSlots: 1, equipment: [], unlockedDrinkIds: ['water'],
      drinkOverrides: { water: { price: 8, quality: 3 } }, upgrades: [],
      restaurant: { funds: 200, reputation: 3 },
    });

    const purchaseControls = () => ({
      custom: within(screen.getByRole('article', { name: 'Toast menu item' }))
        .getByRole('button', { name: 'Upgrade Toast quality ($50)' }),
      cookbook: within(screen.getByRole('article', { name: 'Toasted Bread menu item' }))
        .getByRole('button', { name: 'Upgrade Toasted Bread quality ($50)' }),
      drink: within(screen.getByRole('article', { name: 'Water menu item' }))
        .getByRole('button', { name: 'Upgrade Water quality ($50)' }),
      unlock: screen.getByRole('button', { name: 'Unlock Tea ($150)' }),
    });

    it.each([
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['undefined', undefined],
    ])('disables every quality and locked-drink control when funds are %s', (_label, funds) => {
      const base = cookbookState();
      useGameState.mockReturnValue({ ...base, restaurant: { ...base.restaurant, funds } });
      render(<MenuPanel />);

      const controls = purchaseControls();
      expect(controls.custom).toBeDisabled();
      expect(controls.cookbook).toBeDisabled();
      expect(controls.drink).toBeDisabled();
      expect(controls.unlock).toBeDisabled();
    });

    it('disables quality at $49.99, enables it at exactly $50 and still respects the level cap', () => {
      const base = cookbookState();
      useGameState.mockReturnValue({ ...base, restaurant: { ...base.restaurant, funds: 49.99 } });
      const view = render(<MenuPanel />);
      expect(purchaseControls().custom).toBeDisabled();
      expect(purchaseControls().cookbook).toBeDisabled();
      expect(purchaseControls().drink).toBeDisabled();

      useGameState.mockReturnValue({ ...base, restaurant: { ...base.restaurant, funds: 50 } });
      view.rerender(<MenuPanel />);
      expect(purchaseControls().custom).toBeEnabled();
      expect(purchaseControls().cookbook).toBeEnabled();
      expect(purchaseControls().drink).toBeEnabled();

      useGameState.mockReturnValue({
        ...updateCookbookDishSettings(base, 'toast', { quality: 10 }),
        drinkOverrides: { water: { price: 8, quality: 10 } },
        restaurant: { ...base.restaurant, funds: 50 },
      });
      view.rerender(<MenuPanel />);
      expect(purchaseControls().custom).toBeDisabled();
      expect(purchaseControls().drink).toBeDisabled();
      expect(screen.getAllByText('+ Quality ($50)')).toHaveLength(3);
    });

    it('dispatches id-only purchase actions with pinned labels', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      const base = cookbookState();
      useGameState.mockReturnValue({ ...base, restaurant: { ...base.restaurant, funds: 150 } });
      render(<MenuPanel />);

      const controls = purchaseControls();
      expect(controls.custom).toHaveAccessibleName('Upgrade Toast quality ($50)');
      expect(controls.cookbook).toHaveAccessibleName('Upgrade Toasted Bread quality ($50)');
      expect(controls.drink).toHaveAccessibleName('Upgrade Water quality ($50)');
      expect(controls.unlock).toHaveAccessibleName('Unlock Tea ($150)');

      fireEvent.click(controls.custom);
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'UPGRADE_DISH_QUALITY', id: 'toast' });
      fireEvent.click(controls.drink);
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'UPGRADE_DRINK_QUALITY', id: 'water' });
      fireEvent.click(controls.unlock);
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'UNLOCK_DRINK', id: 'tea' });
      expect(dispatch).toHaveBeenCalledTimes(3);
      expect(dispatch.mock.calls.every(([action]) => Object.keys(action).sort().join() === 'id,type')).toBe(true);
    });

    it('keeps quality and unlock controls disabled for readOnly and career-decision states', () => {
      const base = cookbookState();
      const active = { ...base, restaurant: { ...base.restaurant, funds: 150 } };
      useGameState.mockReturnValue({ ...active, careerRun: { needsDecision: true } });
      const view = render(<MenuPanel />);
      expect(purchaseControls().custom).toBeDisabled();
      expect(purchaseControls().cookbook).toBeDisabled();
      expect(purchaseControls().drink).toBeDisabled();
      expect(purchaseControls().unlock).toBeDisabled();

      useGameState.mockReturnValue(active);
      view.rerender(<MenuPanel readOnly />);
      expect(purchaseControls().custom).toBeDisabled();
      expect(purchaseControls().cookbook).toBeDisabled();
      expect(purchaseControls().drink).toBeDisabled();
      expect(purchaseControls().unlock).toBeDisabled();
    });
  });

  describe('cookbook dish removal', () => {
    const removalMenu = () => withOwnedAuthoredDishes(createInitialState(), [
      { id: 'toast', cookbookId: 'toast', name: 'Toast', price: 12, quality: 2 },
      { id: 'cookbook-toast', cookbookId: 'cheese-toast', name: 'Toasted Bread', price: 18, quality: 10 },
    ]);
    const removeButton = name => screen.getByRole('button', { name: `Remove ${name} from menu` });

    beforeEach(() => useGameState.mockReturnValue(removalMenu()));

    it('removes cookbook dishes immediately without a custom-recipe warning', () => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);

      fireEvent.click(removeButton('Toasted Bread'));
      expect(dispatch).toHaveBeenCalledWith({ type: 'REMOVE_DISH', id: 'cookbook-toast' });
      expect(screen.queryByText(/permanently deletes its recipe/)).not.toBeInTheDocument();
    });

    it('focuses Cookbook after removing an authored dish while another remains', () => {
      const actions = [];
      useGameState.mockImplementation(() => statefulHarness.current.state);
      useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
      render(<StatefulMenuPanel initial={removalMenu()} actions={actions} />);

      const remove = removeButton('Toast');
      remove.focus();
      fireEvent.click(remove);

      expect(screen.queryByRole('article', { name: 'Toast menu item' })).not.toBeInTheDocument();
      expect(screen.getByRole('article', { name: 'Toasted Bread menu item' })).toBeInTheDocument();
      expect(actions).toEqual([{ type: 'REMOVE_DISH', id: 'toast' }]);
      expect(screen.getByRole('button', { name: 'Cookbook' })).toHaveFocus();
    });

    it('focuses Cookbook after a stateful removal of the final cookbook dish', () => {
      const actions = [];
      useGameState.mockImplementation(() => statefulHarness.current.state);
      useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
      render(<StatefulMenuPanel initial={createInitialState()} actions={actions} />);

      const remove = removeButton('Toasted Bread');
      remove.focus();
      expect(remove).toHaveFocus();
      fireEvent.click(remove);

      expect(screen.queryByRole('article', { name: 'Toasted Bread menu item' })).not.toBeInTheDocument();
      expect(screen.getByText('No dishes yet. Visit the Cookbook to add an owned recipe.')).toBeInTheDocument();
      expect(actions).toEqual([{ type: 'REMOVE_DISH', id: 'starter-toast' }]);
      expect(screen.getByRole('button', { name: 'Cookbook' })).toHaveFocus();
    });

    it.each([
      ['read-only', true, false],
      ['career decision pending', false, true],
    ])('does not dispatch or move focus for a blocked cookbook removal (%s)', (_label, readOnly, needsDecision) => {
      const base = removalMenu();
      useGameState.mockReturnValue(needsDecision ? { ...base, careerRun: { needsDecision: true } } : base);
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel readOnly={readOnly} />);

      const cookbook = screen.getByRole('button', { name: 'Cookbook' });
      cookbook.focus();
      const remove = removeButton('Toasted Bread');
      expect(remove).toBeDisabled();
      fireEvent.click(remove);

      expect(dispatch).not.toHaveBeenCalled();
      expect(cookbook).toHaveFocus();
    });
  });
});

describe('paid today counters', () => {
  beforeEach(() => {
    useGameState.mockReturnValue(withOwnedAuthoredDishes({
      dishes: [{
        id: 'toast', cookbookId: 'toast', name: 'Toast', price: 12, quality: 2,
      }],
      recipeSlots: 1,
      equipment: [{ id: 'eq1', name: 'Toaster', owned: true }],
      unlockedDrinkIds: ['water'],
      drinkOverrides: { water: { price: 8, quality: 3 } },
      upgrades: [],
      restaurant: { funds: 200, reputation: 3 },
    }));
    useDispatch.mockReturnValue(vi.fn());
  });

  it('shows zero for missing legacy telemetry and leaves locked drinks unchanged', () => {
    const base = useGameState();
    useGameState.mockReturnValue({
      ...base,
      restaurant: { ...base.restaurant, day: 1 },
      menuSales: undefined,
    });
    render(<MenuPanel />);

    const dishCard = within(screen.getByRole('article', { name: 'Toast menu item' }));
    const waterCard = within(screen.getByRole('article', { name: 'Water menu item' }));
    expect(dishCard.getByText('Paid today: 0')).toBeInTheDocument();
    expect(waterCard.getByText('Paid today: 0')).toBeInTheDocument();

    const teaCard = within(screen.getByRole('article', { name: 'Tea menu item' }));
    expect(teaCard.queryByText(/Paid today:/)).not.toBeInTheDocument();
  });

  it('shows current-day counts beside demand and hides a stale day', () => {
    const base = useGameState();
    const menuSales = {
      day: 1,
      dishes: [{ key: 'toast', count: 4 }],
      drinks: [{ key: 'water', count: 2 }],
    };
    useGameState.mockReturnValue({
      ...base,
      restaurant: { ...base.restaurant, day: 1 },
      menuSales,
    });
    const view = render(<MenuPanel />);

    const dishCard = within(screen.getByRole('article', { name: 'Toast menu item' }));
    const waterCard = within(screen.getByRole('article', { name: 'Water menu item' }));
    expect(dishCard.getByText('Paid today: 4')).toBeInTheDocument();
    expect(waterCard.getByText('Paid today: 2')).toBeInTheDocument();
    expect(dishCard.getByText(/Estimated walk-in demand:/)).toBeInTheDocument();

    useGameState.mockReturnValue({
      ...base,
      restaurant: { ...base.restaurant, day: 2 },
      menuSales,
    });
    view.rerender(<MenuPanel />);

    expect(within(screen.getByRole('article', { name: 'Toast menu item' }))
      .getByText('Paid today: 0')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Water menu item' }))
      .getByText('Paid today: 0')).toBeInTheDocument();
  });

  it('keeps counters visible read-only and explains charged-unit tracking limits', () => {
    const base = useGameState();
    useGameState.mockReturnValue({
      ...base,
      restaurant: { ...base.restaurant, day: 3 },
      menuSales: {
        day: 3,
        dishes: [{ key: 'toast', count: 5 }],
        drinks: [{ key: 'water', count: 1 }],
      },
    });
    render(<MenuPanel readOnly />);

    expect(within(screen.getByRole('article', { name: 'Toast menu item' }))
      .getByText('Paid today: 5')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Water menu item' }))
      .getByText('Paid today: 1')).toBeInTheDocument();

    const explanation = screen.getByText(/Paid today counts charged units/);
    expect(explanation).toHaveTextContent('including booked guests');
    expect(explanation).toHaveTextContent('not a demand percentage');
    expect(explanation).toHaveTextContent('older saves');
    expect(explanation).toHaveTextContent('removing a dish clears its paid count');
  });

  it('shows complete gross and labels known partial gross distinctly', () => {
    const base = useGameState();
    useGameState.mockReturnValue({
      ...base,
      restaurant: { ...base.restaurant, day: 3 },
      menuSales: {
        day: 3,
        dishes: [{ key: 'toast', count: 2, gross: 13.5, grossComplete: true }],
        drinks: [{ key: 'water', count: 2, gross: 8, grossComplete: false }],
      },
    });
    render(<MenuPanel />);

    const dishCard = within(screen.getByRole('article', { name: 'Toast menu item' }));
    const waterCard = within(screen.getByRole('article', { name: 'Water menu item' }));
    expect(dishCard.getByText('Gross sales today: $13.50')).toBeInTheDocument();
    expect(waterCard.getByText('Tracked gross sales: $8 (partial)')).toBeInTheDocument();
    expect(dishCard.getByText('Paid today: 2')).toBeInTheDocument();

    const explanation = screen.getByText(/Paid today counts charged units/);
    expect(explanation).toHaveTextContent('exclude tips');
    expect(explanation).toHaveTextContent('not profit');
    expect(explanation).toHaveTextContent('legacy count-only data');
    expect(explanation).toHaveTextContent('removing a dish clears its paid count');
  });

  it('marks legacy or zero-known partial gross as unavailable', () => {
    const base = useGameState();
    useGameState.mockReturnValue({
      ...base,
      restaurant: { ...base.restaurant, day: 3 },
      menuSales: {
        day: 3,
        dishes: [{ key: 'toast', count: 2 }],
        drinks: [{ key: 'water', count: 2, gross: 0, grossComplete: false }],
      },
    });
    render(<MenuPanel />);

    expect(within(screen.getByRole('article', { name: 'Toast menu item' }))
      .getByText('Gross sales today: unavailable')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Water menu item' }))
      .getByText('Gross sales today: unavailable')).toBeInTheDocument();
  });

  it('applies and clears dish and drink policies only on explicit button clicks', () => {
    const base = useGameState();
    useGameState.mockReturnValue({
      ...base,
      restaurant: {
        ...base.restaurant,
        day: 1,
        menuSalesThresholds: [
          { kind: 'dish', id: 'toast', threshold: 2 },
          { kind: 'drink', id: 'water', threshold: 3 },
        ],
      },
    });
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel />);

    const toast = within(screen.getByRole('article', { name: 'Toast menu item' }));
    const water = within(screen.getByRole('article', { name: 'Water menu item' }));
    const toastInput = toast.getByLabelText('Daily paid-sales threshold for Toast');
    const waterInput = water.getByLabelText('Daily paid-sales threshold for Water');
    expect(toastInput).toHaveValue('2');
    expect(waterInput).toHaveValue('3');
    expect(toast.getByText('Apply threshold')).toBeInTheDocument();
    expect(water.getByText('Clear threshold')).toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();

    fireEvent.click(toast.getByRole('button', { name: 'Clear Toast daily paid-sales threshold' }));
    expect(dispatch).toHaveBeenCalledWith({
      type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'toast', threshold: null,
    });

    dispatch.mockClear();
    fireEvent.change(toastInput, { target: { value: '5' } });
    expect(dispatch).not.toHaveBeenCalled();
    fireEvent.click(toast.getByRole('button', { name: 'Apply Toast daily paid-sales threshold' }));
    expect(dispatch).toHaveBeenCalledWith({
      type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: 'toast', threshold: 5,
    });

    dispatch.mockClear();
    fireEvent.change(waterInput, { target: { value: '4' } });
    expect(dispatch).not.toHaveBeenCalled();
    fireEvent.click(water.getByRole('button', { name: 'Apply Water daily paid-sales threshold' }));
    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch).toHaveBeenCalledWith({
      type: 'SET_MENU_SALES_THRESHOLD', kind: 'drink', id: 'water', threshold: 4,
    });

    dispatch.mockClear();
    fireEvent.click(water.getByRole('button', { name: 'Clear Water daily paid-sales threshold' }));
    expect(dispatch).toHaveBeenCalledWith({
      type: 'SET_MENU_SALES_THRESHOLD', kind: 'drink', id: 'water', threshold: null,
    });
  });

  it('keeps reached items excluded from the current and draft price preview', () => {
    const base = useGameState();
    const state = {
      ...base,
      restaurant: {
        ...base.restaurant,
        day: 1,
        menuSalesThresholds: [{ kind: 'dish', id: 'toast', threshold: 1 }],
      },
      menuSales: { day: 1, dishes: [{ key: 'toast', count: 1 }], drinks: [] },
    };
    useGameState.mockReturnValue(state);
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel />);

    const card = within(screen.getByRole('article', { name: 'Toast menu item' }));
    expect(card.getByText('Estimated walk-in demand: 0%')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Toast price'), { target: { value: '20' } });

    const preview = screen.getByRole('group', { name: 'Price preview for Toast' });
    expect(within(preview).getByLabelText(
      'Current expected whole-menu gross per 100 hypothetical walk-in guests',
    )).toHaveTextContent(`$${getMenuAnalysis(state).expectedGrossPer100.toFixed(2)}`);
    expect(within(preview).getByLabelText(
      'Draft expected whole-menu gross per 100 hypothetical walk-in guests',
    )).toHaveTextContent(`$${getMenuAnalysis(state, {
      kind: 'dish', id: 'toast', price: 20,
    }).expectedGrossPer100.toFixed(2)}`);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each(['', '0', '-1', '1.5', '1e3', 'Infinity', '+2', ' 2 ', '9007199254740992'])(
    'rejects invalid threshold draft %j without dispatching', draft => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);
      const card = within(screen.getByRole('article', { name: 'Toast menu item' }));
      const input = card.getByLabelText('Daily paid-sales threshold for Toast');

      fireEvent.change(input, { target: { value: draft } });

      const apply = card.getByRole('button', { name: 'Apply Toast daily paid-sales threshold' });
      expect(apply).toBeDisabled();
      expect(dispatch).not.toHaveBeenCalled();
      if (draft !== '') {
        expect(card.getByRole('alert')).toHaveTextContent('Enter a positive whole number of paid sales.');
      }
    },
  );

  it('reflects external policy changes and shows reached status separately from suspension', () => {
    const base = useGameState();
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    useGameState.mockReturnValue({
      ...base,
      restaurant: {
        ...base.restaurant,
        day: 1,
        suspendedDishIds: ['toast'],
        menuSalesThresholds: [{ kind: 'dish', id: 'toast', threshold: 2 }],
      },
      menuSales: { day: 1, dishes: [{ key: 'toast', count: 2 }], drinks: [] },
    });
    const view = render(<MenuPanel />);
    const card = () => within(screen.getByRole('article', { name: 'Toast menu item' }));
    const input = () => card().getByLabelText('Daily paid-sales threshold for Toast');

    expect(card().getByText('Suspended for walk-ins')).toBeInTheDocument();
    expect(card().getByText('Paid-sales threshold reached for walk-ins')).toBeInTheDocument();
    expect(card().getByRole('button', { name: 'Resume Toast for walk-ins' }))
      .toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(input(), { target: { value: '7' } });
    expect(dispatch).not.toHaveBeenCalled();

    useGameState.mockReturnValue({
      ...base,
      restaurant: {
        ...base.restaurant,
        day: 1,
        suspendedDishIds: ['toast'],
        menuSalesThresholds: [{ kind: 'dish', id: 'toast', threshold: 3 }],
      },
      menuSales: { day: 1, dishes: [{ key: 'toast', count: 3 }], drinks: [] },
    });
    view.rerender(<MenuPanel />);

    expect(input()).toHaveValue('3');
    expect(card().getByText('Paid-sales threshold reached for walk-ins')).toBeInTheDocument();
    expect(screen.getByText(/Daily paid-sales thresholds stop offering/)).toHaveTextContent(
      'Paid-sales counts reset automatically each new game day; thresholds remain in place and apply again.',
    );
    expect(screen.getByText(/Booked contract guests can still order thresholded items/))
      .toHaveTextContent('exceed the threshold');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('lists only dishes at their walk-in cap and explains a featured dish until its cap clears', () => {
    const base = twoDishMenuState();
    const stateAtCap = cap => ({
      ...base,
      restaurant: { ...base.restaurant, featuredDishId: 'featured-toast', dishBacklogCaps: [
        { id: 'featured-toast', cap }, { id: 'other-fries', cap: 3 },
      ] },
      serviceItems: ['featured-toast', 'featured-toast', 'other-fries'].map((menuItemId, id) =>
        ({ menuItemId, id, kind: 'dish', state: 'ordered' })),
    });
    useGameState.mockReturnValue(stateAtCap(2));
    const view = render(<MenuPanel />);
    const summary = () => screen.queryByRole('region', { name: 'At cap for new walk-ins' });
    expect(summary()).toHaveTextContent(/Toast.*2\/2/i);
    expect(summary()).not.toHaveTextContent(/fries/i);
    expect(within(screen.getByRole('region', { name: 'Featured dish' })).getByRole('status'))
      .toHaveTextContent(/backlog cap/);

    useGameState.mockReturnValue(stateAtCap(1));
    view.rerender(<MenuPanel />);
    expect(summary()).toHaveTextContent(/Toast.*2\/1/i);

    useGameState.mockReturnValue(stateAtCap(3));
    view.rerender(<MenuPanel />);
    expect(summary()).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Featured dish' })).queryByRole('status'))
      .not.toBeInTheDocument();
    expect(screen.queryByText(/Walk-in backlog cap reached:/)).not.toBeInTheDocument();
  });

  it('shows outstanding dish portions and keeps backlog, manual and daily caps distinct', () => {
    const base = toastMenuState();
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    useGameState.mockReturnValue({
      ...base,
      restaurant: {
        ...base.restaurant,
        day: 1,
        suspendedDishIds: ['toast'],
        menuSalesThresholds: [{ kind: 'dish', id: 'toast', threshold: 2 }],
        dishBacklogCaps: [{ id: 'toast', cap: 2 }],
      },
      customers: [{ id: 'guest-a' }, { id: 'guest-b' }],
      serviceItems: [
        { id: 'order-a', kind: 'dish', menuItemId: 'toast', customerId: 'guest-a', state: 'ordered' },
        { id: 'order-b', kind: 'dish', menuItemId: 'toast', customerId: 'guest-b', state: 'preparing' },
      ],
      menuSales: { day: 1, dishes: [{ key: 'toast', count: 2 }], drinks: [] },
    });
    const view = render(<MenuPanel />);
    const card = () => within(screen.getByRole('article', { name: 'Toast menu item' }));

    expect(card().getByText('Outstanding portions: 2')).toBeInTheDocument();
    expect(card().getByText('Suspended for walk-ins')).toBeInTheDocument();
    expect(card().getByText('Paid-sales threshold reached for walk-ins')).toBeInTheDocument();
    expect(card().getByText('Walk-in backlog cap reached: 2/2 outstanding portions'))
      .toBeInTheDocument();
    expect(card().getByText('Backlog cap: 2 outstanding portions')).toBeInTheDocument();
    const capInput = card().getByLabelText('Walk-in backlog cap for Toast');
    expect(capInput).toHaveValue('2');
    expect(screen.getByText(/Backlog caps limit new walk-in dish orders/))
      .toHaveTextContent('booked contract orders bypass the cap');
    expect(screen.getByText(/Backlog caps limit new walk-in dish orders/))
      .toHaveTextContent('delivery or cancellation');

    fireEvent.change(capInput, { target: { value: '3' } });
    fireEvent.click(card().getByRole('button', { name: 'Apply Toast backlog cap' }));
    expect(dispatch).toHaveBeenCalledWith({
      type: 'SET_DISH_BACKLOG_CAP', id: 'toast', cap: 3,
    });
    dispatch.mockClear();
    fireEvent.click(card().getByRole('button', { name: 'Clear Toast backlog cap' }));
    expect(dispatch).toHaveBeenCalledWith({
      type: 'SET_DISH_BACKLOG_CAP', id: 'toast', cap: null,
    });

    useGameState.mockReturnValue({
      ...base,
      restaurant: { ...base.restaurant, dishBacklogCaps: [{ id: 'toast', cap: 3 }] },
      customers: [{ id: 'guest-a' }],
      serviceItems: [
        { id: 'order-a', kind: 'dish', menuItemId: 'toast', customerId: 'guest-a', state: 'delivered' },
      ],
    });
    view.rerender(<MenuPanel />);
    expect(card().getByText('Outstanding portions: 0')).toBeInTheDocument();
    expect(card().queryByText(/backlog cap reached/i)).not.toBeInTheDocument();
  });

  it.each(['', '0', '-1', '1.5', '1e3', 'Infinity', '+2', ' 2 ', '9007199254740992'])(
    'rejects invalid backlog cap draft %j without dispatching', draft => {
      const dispatch = vi.fn();
      useDispatch.mockReturnValue(dispatch);
      render(<MenuPanel />);
      const card = within(screen.getByRole('article', { name: 'Toast menu item' }));
      const input = card.getByLabelText('Walk-in backlog cap for Toast');

      fireEvent.change(input, { target: { value: draft } });

      expect(card.getByRole('button', { name: 'Apply Toast backlog cap' })).toBeDisabled();
      expect(dispatch).not.toHaveBeenCalled();
      if (draft !== '') {
        expect(card.getByRole('alert')).toHaveTextContent('Enter a positive whole number of portions.');
      }
    },
  );

  it.each([
    ['read-only', true, false],
    ['career decision', false, true],
  ])('disables and guards threshold and backlog controls during %s', (_label, readOnly, needsDecision) => {
    const base = useGameState();
    useGameState.mockReturnValue(needsDecision
      ? { ...base, careerRun: { needsDecision: true } }
      : base);
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel readOnly={readOnly} />);
    const card = within(screen.getByRole('article', { name: 'Toast menu item' }));
    const input = card.getByLabelText('Daily paid-sales threshold for Toast');
    const apply = card.getByRole('button', { name: 'Apply Toast daily paid-sales threshold' });
    const clear = card.getByRole('button', { name: 'Clear Toast daily paid-sales threshold' });
    const capInput = card.getByLabelText('Walk-in backlog cap for Toast');
    const applyCap = card.getByRole('button', { name: 'Apply Toast backlog cap' });
    const clearCap = card.getByRole('button', { name: 'Clear Toast backlog cap' });

    expect(input).toBeDisabled();
    expect(apply).toBeDisabled();
    expect(clear).toBeDisabled();
    expect(capInput).toBeDisabled();
    expect(applyCap).toBeDisabled();
    expect(clearCap).toBeDisabled();
    fireEvent.change(input, { target: { value: '4' } });
    fireEvent.click(apply);
    fireEvent.click(clear);
    fireEvent.change(capInput, { target: { value: '4' } });
    fireEvent.click(applyCap);
    fireEvent.click(clearCap);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('MenuPanel kitchen equipment advice', () => {
  const starterDish = () => within(screen.getByRole('article', {
    name: 'Toasted Bread menu item',
  }));

  it('warns without a compatible station and clears the warning after a matching station is added', () => {
    const state = { ...createInitialState(), kitchenStations: [] };
    const dispatch = vi.fn();
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(dispatch);
    const view = render(<MenuPanel />);

    expect(starterDish().getByText(/Toaster.*no compatible kitchen station/)).toBeVisible();
    expect(screen.getByText(
      'Equipment advice checks ownership and station compatibility, not access, workload or service completion.',
    )).toBeVisible();

    useGameState.mockReturnValue({
      ...state,
      kitchenStations: [{ id: 'matching-station', equipmentId: 'eq1' }],
    });
    view.rerender(<MenuPanel />);

    expect(starterDish().queryByText(/Toaster.*no compatible kitchen station/))
      .not.toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ['unowned', state => ({
      ...state,
      kitchenStations: [{ id: 'unowned-station', equipmentId: 'eq1' }],
      equipment: state.equipment.map(equipment => equipment.id === 'eq1'
        ? { ...equipment, owned: false } : equipment),
    })],
    ['mismatched', state => ({
      ...state,
      kitchenStations: [{ id: 'mismatched-station', equipmentId: 'eq2' }],
      equipment: state.equipment.map(equipment => equipment.id === 'eq2'
        ? { ...equipment, owned: true } : equipment),
    })],
  ])('warns when the station equipment is %s', (_label, configure) => {
    useGameState.mockReturnValue(configure(createInitialState()));
    render(<MenuPanel />);

    expect(starterDish().getByText(/Toaster.*no compatible kitchen station/)).toBeVisible();
  });

  it('does not expose a price editor for a dish without an owned cookbook identity', () => {
    const dish = {
      id: 'unrestricted-dish', name: 'Garden Salad', price: 12, prepTime: 60,
      quality: 1, popularity: 50, requiredEquipmentId: null,
    };
    const state = { ...createInitialState(), dishes: [dish], kitchenStations: [] };
    useGameState.mockReturnValue(state);
    render(<MenuPanel />);

    expect(screen.queryByRole('article', { name: 'Garden Salad menu item' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Garden Salad price')).not.toBeInTheDocument();
  });

  it.each([
    ['read-only', state => state, true],
    ['career decision', state => ({ ...state, careerRun: { needsDecision: true } }), false],
  ])('keeps advice visible for suspended dishes in %s mode', (_label, configure, readOnly) => {
    const initial = createInitialState();
    const state = configure({
      ...initial,
      kitchenStations: [],
      restaurant: { ...initial.restaurant, suspendedDishIds: ['starter-toast'] },
    });
    useGameState.mockReturnValue(state);
    render(<MenuPanel readOnly={readOnly} />);

    expect(starterDish().getByText('Suspended for walk-ins')).toBeVisible();
    expect(starterDish().getByText(/Toaster.*no compatible kitchen station/)).toBeVisible();
  });
});

describe('MenuPanel featured dish', () => {
  beforeEach(() => {
    useGameState.mockReturnValue(createInitialState());
    useDispatch.mockReturnValue(vi.fn());
  });

  it('exposes an accessible selection, replaces or clears it, and refreshes the forecast', () => {
    const initial = twoDishMenuState();
    const baselineDemand = getMenuAnalysis(initial).demand.dishes.get('featured-toast');
    const actions = [];
    useGameState.mockImplementation(() => statefulHarness.current.state);
    useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
    render(<StatefulMenuPanel initial={initial} actions={actions} />);

    const select = screen.getByRole('combobox', { name: 'Featured dish for new walk-ins' });
    expect(select).toHaveValue('');
    expect(screen.getByText(/Multiplies the selected dish's basket weight by 1.5/))
      .toBeInTheDocument();

    fireEvent.change(select, { target: { value: 'featured-toast' } });

    expect(statefulHarness.current.state.restaurant.featuredDishId).toBe('featured-toast');
    expect(screen.getByRole('combobox', { name: 'Featured dish for new walk-ins' }))
      .toHaveValue('featured-toast');
    expect(screen.getByText('Featured for new walk-ins')).toBeInTheDocument();
    expect(getMenuAnalysis(statefulHarness.current.state).demand.dishes.get('featured-toast'))
      .toBeGreaterThan(baselineDemand);

    fireEvent.change(screen.getByRole('combobox', {
      name: 'Featured dish for new walk-ins',
    }), { target: { value: 'other-fries' } });
    expect(statefulHarness.current.state.restaurant.featuredDishId).toBe('other-fries');

    fireEvent.change(screen.getByRole('combobox', {
      name: 'Featured dish for new walk-ins',
    }), { target: { value: '' } });
    expect(statefulHarness.current.state.restaurant).not.toHaveProperty('featuredDishId');
    expect(actions).toEqual([
      { type: 'SET_FEATURED_DISH', id: 'featured-toast' },
      { type: 'SET_FEATURED_DISH', id: 'other-fries' },
      { type: 'SET_FEATURED_DISH', id: null },
    ]);
  });

  it('keeps suspended or thresholded featured dishes selected with a status announcement', () => {
    const initial = twoDishMenuState();
    const state = {
      ...initial,
      restaurant: {
        ...initial.restaurant,
        featuredDishId: 'featured-toast',
        suspendedDishIds: ['featured-toast'],
        menuSalesThresholds: [
          { kind: 'dish', id: 'featured-toast', threshold: 1 },
        ],
      },
      menuSales: {
        day: 1, dishes: [{ key: 'featured-toast', count: 1 }], drinks: [],
      },
    };
    useGameState.mockReturnValue(state);
    render(<MenuPanel />);

    expect(screen.getByRole('combobox', { name: 'Featured dish for new walk-ins' }))
      .toHaveValue('featured-toast');
    expect(within(screen.getByRole('region', { name: 'Featured dish' })).getByRole('status'))
      .toHaveTextContent(
        'Selected dish remains featured but is unavailable to new walk-ins because it is suspended and its paid-sales threshold has been reached.',
      );
  });

  it.each([
    ['read-only', true, false],
    ['career decision', false, true],
  ])('blocks featured dish controls during %s', (_label, readOnly, needsDecision) => {
    const base = createInitialState();
    useGameState.mockReturnValue(needsDecision
      ? { ...base, careerRun: { needsDecision: true } }
      : base);
    const dispatch = vi.fn();
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel readOnly={readOnly} />);

    const select = screen.getByRole('combobox', { name: 'Featured dish for new walk-ins' });
    expect(select).toBeDisabled();
    fireEvent.change(select, { target: { value: 'starter-toast' } });
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('MenuPanel estimated base cook work', () => {
  it('groups unrounded accepted dish probability and resolved prep time by equipment', () => {
    const base = createInitialState();
    const menu = withOwnedAuthoredDishes(base, [
      { id: 'toast', cookbookId: 'toast', price: 12, quality: 1 },
      { id: 'cheese-toast', cookbookId: 'cheese-toast', price: 14, quality: 1 },
      { id: 'fries', cookbookId: 'fries', price: 10, quality: 1 },
    ]);
    const toastEntry = menu.cookbook.entries.toast;
    const state = {
      ...menu,
      cookbook: {
        ...menu.cookbook,
        entries: {
          ...menu.cookbook.entries,
          toast: { ...toastEntry, paidPortions: 15, perk: 'speed' },
        },
      },
    };
    const analysis = getMenuAnalysis(state);
    const toasterMinutes = (
      analysis.demandProbabilities.dishes.get('toast') * 51
      + analysis.demandProbabilities.dishes.get('cheese-toast') * 90
    ) * 100 / 60;
    const roundedToasterMinutes = (
      analysis.demand.dishes.get('toast') / 100 * 51
      + analysis.demand.dishes.get('cheese-toast') / 100 * 90
    ) * 100 / 60;
    const fryerMinutes = analysis.demandProbabilities.dishes.get('fries') * 105 * 100 / 60;
    const dispatch = vi.fn();
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(dispatch);
    render(<MenuPanel />);

    const region = screen.getByRole('region', {
      name: 'Estimated base cook minutes per 100 walk-ins',
    });
    expect(region).toHaveTextContent(`Toaster: ${toasterMinutes.toFixed(1)} minutes`);
    expect(region).toHaveTextContent(`Fryer: ${fryerMinutes.toFixed(1)} minutes`);
    expect(toasterMinutes.toFixed(1)).not.toBe(roundedToasterMinutes.toFixed(1));
    expect(region).not.toHaveTextContent('Water:');
    expect(region).toHaveTextContent(/not actual waits/);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('reports zero dish cook work when the menu has only drinks', () => {
    const state = {
      ...createInitialState(),
      dishes: [],
      unlockedDrinkIds: ['water'],
    };
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(vi.fn());
    render(<MenuPanel />);

    const region = screen.getByRole('region', {
      name: 'Estimated base cook minutes per 100 walk-ins',
    });
    expect(region).toHaveTextContent('No dish cook work: 0.0 minutes');
    expect(region).not.toHaveTextContent('Water:');
  });
});

describe('MenuPanel estimated base drink prep work', () => {
  it('reports zero work when the unlocked drink is ineligible for walk-in orders', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      dishes: [],
      unlockedDrinkIds: ['water'],
      restaurant: { ...initial.restaurant, suspendedDrinkIds: ['water'] },
    };
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(vi.fn());
    render(<MenuPanel />);

    const region = screen.getByRole('region', {
      name: 'Estimated base drink prep minutes per 100 walk-in guests',
    });
    expect(region).toHaveTextContent('No drink prep work: 0.0 minutes');
    expect(region).toHaveTextContent('per 100 hypothetical walk-in guests');
    expect(region).toHaveTextContent('not a wait');
  });

  it('uses unrounded eligible drink probabilities and canonical prep seconds for drink and combined orders', () => {
    const initial = createInitialState();
    const state = {
      ...initial,
      unlockedDrinkIds: ['water', 'iced-tea', 'premium-lemonade'],
      drinkOverrides: {
        water: { price: 8, quality: 3, prepTime: 1 },
        'iced-tea': { price: 4, quality: 2, prepTime: 1 },
        'premium-lemonade': { price: 9, quality: 2, prepTime: 1 },
      },
    };
    const analysis = getMenuAnalysis(state);
    const drinks = [...new Set(state.unlockedDrinkIds)]
      .map(id => getResolvedDrink(state, id)).filter(Boolean);
    const expectedMinutes = drinks.reduce((total, drink) => total
      + (analysis.demandProbabilities.drinks.get(drink.id) ?? 0) * drink.prepTime, 0) * 100 / 60;
    const roundedProbabilityMinutes = drinks.reduce((total, drink) => total
      + ((analysis.demand.drinks.get(drink.id) ?? 0) / 100) * drink.prepTime, 0) * 100 / 60;
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(vi.fn());
    render(<MenuPanel />);

    const region = screen.getByRole('region', {
      name: 'Estimated base drink prep minutes per 100 walk-in guests',
    });
    expect(expectedMinutes).toBeGreaterThan(0);
    expect(expectedMinutes.toFixed(1)).not.toBe(roundedProbabilityMinutes.toFixed(1));
    expect(region).toHaveTextContent(`Total: ${expectedMinutes.toFixed(1)} minutes`);
    expect(region).toHaveTextContent('including combined dish-and-drink orders');
    expect(region).toHaveTextContent('canonical base prep seconds');
    expect(region).toHaveTextContent('not a wait');
  });
});

describe('MenuPanel next recipe discovery', () => {
  it('shows Cheese Toast one paid Toast portion away from the two-of-three requirement', () => {
    const state = createInitialState();
    state.paidVisitSequence = 2;
    state.cookbook.lastAppliedPaidVisitSequence = 2;
    state.cookbook.entries.toast = { ...state.cookbook.entries.toast, paidPortions: 2 };
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(vi.fn());
    render(<MenuPanel />);

    const toastCard = within(screen.getByRole('article', { name: 'Toasted Bread menu item' }));
    expect(toastCard.getByText('Next discovery: Cheese Toast after 1 more paid portion.'))
      .toBeInTheDocument();
    expect(toastCard.getByText('Paid today: 0')).toBeInTheDocument();
  });

  it('shows Cucumber Soup one paid Gazpacho portion away from its three-of-three requirement', () => {
    let state = withOwnedAuthoredDishes(createInitialState(), [
      { id: 'menu-gazpacho', cookbookId: 'gazpacho' },
    ]);
    state.equipment = state.equipment.map(item => item.id === 'eq4'
      ? { ...item, owned: true } : item);
    state.paidVisitSequence = 2;
    state.cookbook = { ...state.cookbook, lastAppliedPaidVisitSequence: 2, entries: {
      ...state.cookbook.entries,
      gazpacho: { ...state.cookbook.entries.gazpacho, paidPortions: 2 },
    } };
    state.cookbook = reconcileCookbookDiscoveries(state);
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(vi.fn());
    render(<MenuPanel />);

    const gazpacho = within(screen.getByRole('article', { name: 'Gazpacho menu item' }));
    expect(gazpacho.getByText('Next discovery: Cucumber Soup after 1 more paid portion.'))
      .toBeInTheDocument();
  });

  it('shows cumulative remaining paid portions and removes the target after the third Cheese Toast', () => {
    const menu = withOwnedAuthoredDishes(createInitialState(), [
      { id: 'menu-cheese-toast', cookbookId: 'cheese-toast', price: 14, quality: 1 },
    ]);
    const cheeseEntry = menu.cookbook.entries['cheese-toast'];
    let state = {
      ...menu,
      paidVisitSequence: 2,
      cookbook: { ...menu.cookbook, lastAppliedPaidVisitSequence: 2, entries: {
        ...menu.cookbook.entries,
        'cheese-toast': { ...cheeseEntry, paidPortions: 2 },
      } },
    };
    useGameState.mockReturnValue(state);
    useDispatch.mockReturnValue(vi.fn());
    const view = render(<MenuPanel />);

    const cheeseCard = () => within(screen.getByRole('article', { name: 'Cheese Toast menu item' }));
    expect(cheeseCard().getByText('Next discovery: Cinnamon Toast after 1 more paid portion.'))
      .toBeInTheDocument();
    expect(cheeseCard().getByText('Paid today: 0')).toBeInTheDocument();

    const sequence = 3;
    const paidVisit = {
      schemaVersion: 1, sequence, customerId: 'customer-3', partyId: 'party-3', paidAt: 36003,
      menuOutcome: 'ordered', foodOutcome: 'delivered', serviceContractId: null,
      serviceContractGuestId: null, subtotal: 14, tip: 2, totalPaid: 16,
      dish: { serviceItemId: 'service-3', menuItemId: 'menu-cheese-toast', cookbookId: 'cheese-toast',
        priceAtOrder: 14, chargedAmount: 14, fulfilled: true, paid: true },
    };
    state = { ...state, paidVisitSequence: sequence };
    state.cookbook = applyCookbookPaidVisit(state.cookbook, paidVisit);
    state.cookbook = reconcileCookbookDiscoveries(state);
    useGameState.mockReturnValue(state);
    view.rerender(<MenuPanel />);

    expect(state.cookbook.entries['cheese-toast'].paidPortions).toBe(3);
    expect(state.cookbook.entries['cinnamon-toast'].discovered).toBe(true);
    expect(cheeseCard().queryByText(/Next discovery:/)).not.toBeInTheDocument();
  });

  it('does not promise a next discovery while the recipe still needs another prerequisite', () => {
    const menu = withOwnedAuthoredDishes(createInitialState(), [
      { id: 'menu-roast-vegetables', cookbookId: 'roast-vegetables', price: 18, quality: 1 },
    ]);
    menu.cookbook.entries['roast-vegetables'] = {
      ...menu.cookbook.entries['roast-vegetables'], paidPortions: 2,
    };
    useGameState.mockReturnValue(menu);
    useDispatch.mockReturnValue(vi.fn());
    render(<MenuPanel />);

    const roastCard = within(screen.getByRole('article', { name: 'Roast Vegetables menu item' }));
    expect(roastCard.queryByText(/Next discovery:/)).not.toBeInTheDocument();
  });
});
