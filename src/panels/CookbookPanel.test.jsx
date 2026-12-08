import { useReducer } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CookbookPanel from './CookbookPanel';
import { gameReducer, useDispatch, useGameState } from '../state/GameContext';
import { createInitialState } from '../state/initialState';
import { applyCookbookPaidVisit, getCookbookEntryStatus, normaliseCookbookState, reconcileCookbookDiscoveries } from '../simulation/cookbook';

vi.mock('../state/GameContext', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, useGameState: vi.fn(), useDispatch: vi.fn() };
});
vi.mock('../simulation/cookbook', async importOriginal => {
const actual = await importOriginal();
  return { ...actual, getCookbookEntryStatus: vi.fn(actual.getCookbookEntryStatus) };
});

function initial() {
  const state = createInitialState();
  return { ...state, paidVisitSequence: 0, ...normaliseCookbookState(state, { legacy: true }) };
}

function paidToast(state, count) {
  for (let sequence = 1; sequence <= count; sequence += 1) {
    const outcome = { schemaVersion: 1, sequence, customerId: `c${sequence}`, partyId: `p${sequence}`,
      paidAt: 36000 + sequence, menuOutcome: 'ordered', foodOutcome: 'delivered',
      serviceContractId: null, serviceContractGuestId: null, subtotal: 12, tip: 2, totalPaid: 14,
      dish: { serviceItemId: `i${sequence}`, menuItemId: 'starter-toast', cookbookId: 'toast',
        priceAtOrder: 12, chargedAmount: 12, fulfilled: true, paid: true } };
    state = { ...state, paidVisitSequence: sequence, cookbook: applyCookbookPaidVisit(state.cookbook, outcome) };
    state.cookbook = reconcileCookbookDiscoveries(state);
  }
  return state;
}

function paidGazpacho(state, count) {
  state.equipment = state.equipment.map(item => item.id === 'eq4'
    ? { ...item, owned: true } : item);
  state.cookbook = reconcileCookbookDiscoveries(state);
  state = gameReducer(state, { type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'gazpacho' });
  state = gameReducer(state, { type: 'ADD_COOKBOOK_DISH', cookbookId: 'gazpacho' });
  for (let index = 0; index < count; index += 1) {
    const sequence = state.paidVisitSequence + 1;
    const outcome = { schemaVersion: 1, sequence, customerId: `c${sequence}`, partyId: `p${sequence}`,
      paidAt: 36000 + sequence, menuOutcome: 'ordered', foodOutcome: 'delivered',
      serviceContractId: null, serviceContractGuestId: null, subtotal: 16, tip: 2, totalPaid: 18,
      dish: { serviceItemId: `i${sequence}`, menuItemId: 'cookbook:gazpacho',
        cookbookId: 'gazpacho', priceAtOrder: 16, chargedAmount: 16,
        fulfilled: true, paid: true } };
    state = { ...state, paidVisitSequence: sequence,
      cookbook: applyCookbookPaidVisit(state.cookbook, outcome) };
    state.cookbook = reconcileCookbookDiscoveries(state);
  }
  return state;
}

const statefulHarness = { current: null };

function StatefulCookbookPanel({ initial, actions }) {
  const [current, dispatch] = useReducer(gameReducer, initial);
  statefulHarness.current = {
    state: current,
    dispatch: action => {
      actions.push(action);
      dispatch(action);
    },
  };
  return <CookbookPanel onClose={vi.fn()} />;
}

describe('CookbookPanel', () => {
  let state;
  let dispatch;
  beforeEach(() => {
    state = initial();
    dispatch = vi.fn();
    useGameState.mockImplementation(() => state);
    useDispatch.mockReturnValue(dispatch);
  });

  it('shows all fifteen named recipes, numeric locked requirements and starter progress', () => {
    render(<CookbookPanel onClose={vi.fn()} />);
    expect(screen.getAllByRole('article')).toHaveLength(15);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    expect(toast.getByText('On menu')).toBeInTheDocument();
    expect(toast.getByText('Paid portions: 0/15')).toBeInTheDocument();
    expect(toast.getByRole('button', { name: 'Choose Quick Service' })).toBeDisabled();
    expect(toast.getByText(/15 paid portions to choose/)).toBeInTheDocument();
    const cheese = within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));
    expect(cheese.getByText('Toasted Bread paid portions: 0/3')).toBeInTheDocument();
    expect(cheese.getByRole('button', { name: 'Add Cheese Toast to menu' })).toBeDisabled();
    const cinnamon = within(screen.getByRole('article', { name: 'Cinnamon Toast recipe' }));
    expect(cinnamon.getByText('Cheese Toast paid portions: 0/3')).toBeInTheDocument();
    expect(cinnamon.getByRole('button', { name: 'Add Cinnamon Toast to menu' })).toBeDisabled();
    const potato = within(screen.getByRole('article', { name: 'Baked Potato recipe' }));
    expect(potato.getByText('Own Oven: 0/1')).toBeInTheDocument();
    expect(potato.getByText('Roast Vegetables paid portions: 0/5')).toBeInTheDocument();
    const eggs = within(screen.getByRole('article', { name: 'Baked Eggs recipe' }));
    expect(eggs.getByText('Own Oven: 0/1')).toBeInTheDocument();
    expect(eggs.getByText('Roast Vegetables paid portions: 0/3')).toBeInTheDocument();
    expect(eggs.getByRole('button', { name: 'Add Baked Eggs to menu' })).toBeDisabled();
    const gazpacho = within(screen.getByRole('article', { name: 'Gazpacho recipe' }));
    expect(gazpacho.getByText('Locked — meet the discovery requirements below')).toBeInTheDocument();
    expect(gazpacho.getByText('Own Blender: 0/1')).toBeInTheDocument();
    expect(gazpacho.getByRole('button', { name: 'Add Gazpacho to menu' })).toBeDisabled();
    const cucumberSoup = within(screen.getByRole('article', { name: 'Cucumber Soup recipe' }));
    expect(cucumberSoup.getByText('Own Blender: 0/1')).toBeInTheDocument();
    expect(cucumberSoup.getByText('Gazpacho paid portions: 0/3')).toBeInTheDocument();
    expect(cucumberSoup.getByRole('button', { name: 'Add Cucumber Soup to menu' })).toBeDisabled();
    const fishBisque = within(screen.getByRole('article', { name: 'Fish Bisque recipe' }));
    expect(fishBisque.getByText('Own Blender: 0/1')).toBeInTheDocument();
    expect(fishBisque.getByText('Gazpacho paid portions: 0/5')).toBeInTheDocument();
    expect(fishBisque.getByRole('button', { name: 'Add Fish Bisque to menu' })).toBeDisabled();
    const coffeeJelly = within(screen.getByRole('article', { name: 'Coffee Jelly recipe' }));
    expect(coffeeJelly.getByText('Own Coffee Machine: 0/1')).toBeInTheDocument();
    expect(coffeeJelly.getByRole('button', { name: 'Add Coffee Jelly to menu' })).toBeDisabled();
    const espressoBiscuit = within(screen.getByRole('article', { name: 'Espresso Biscuit recipe' }));
    expect(espressoBiscuit.getByText('Own Coffee Machine: 0/1')).toBeInTheDocument();
    expect(espressoBiscuit.getByText('Coffee Jelly paid portions: 0/3')).toBeInTheDocument();
    expect(espressoBiscuit.getByText(/One-time recipe purchase:/)).toHaveTextContent('One-time recipe purchase: $150');
    expect(espressoBiscuit.getByText(/Menu price:/)).toHaveTextContent('Menu price: $8 per paid dish');
    expect(espressoBiscuit.getByRole('button', { name: 'Add Espresso Biscuit to menu' })).toBeDisabled();
    const affogato = within(screen.getByRole('article', { name: 'Affogato recipe' }));
    expect(affogato.getByText('Own Coffee Machine: 0/1')).toBeInTheDocument();
    expect(affogato.getByText('Coffee Jelly paid portions: 0/5')).toBeInTheDocument();
    expect(affogato.getByRole('button', { name: 'Add Affogato to menu' })).toBeDisabled();
  });

  it('three real paid portions unlock a one-time recipe purchase, separate from free menu addition', () => {
    state = paidToast(state, 3);
    render(<CookbookPanel onClose={vi.fn()} />);
    const cheese = within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));
    expect(cheese.getByText('Discovered')).toBeInTheDocument();
    expect(cheese.getByText(/One-time recipe purchase:/)).toHaveTextContent('One-time recipe purchase: $75');
    expect(cheese.getByText(/Menu price:/)).toHaveTextContent('Menu price: $14 per paid dish');
    expect(cheese.getByRole('button', { name: 'Buy recipe — $75' })).toBeEnabled();
    expect(cheese.getByRole('button', { name: 'Add Cheese Toast to menu' })).toBeDisabled();
    fireEvent.click(cheese.getByRole('button', { name: 'Buy recipe — $75' }));
    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch).toHaveBeenCalledWith({ type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'cheese-toast' });
    expect(state.restaurant.funds).toBe(600);
    expect(state.recipeSlots).toBe(1);
  });

  it('shows an unaffordable discovered recipe but excludes it from Ready actions', () => {
    state = paidToast(state, 3);
    state.restaurant.funds = 74;
    render(<CookbookPanel onClose={vi.fn()} />);

    const cheese = within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));
    expect(cheese.getByText(/One-time recipe purchase:/)).toHaveTextContent('One-time recipe purchase: $75');
    expect(cheese.getByText('Need $1 more to buy this recipe.')).toBeInTheDocument();
    expect(cheese.getByRole('button', { name: 'Buy recipe — $75' })).toBeDisabled();
    expect(cheese.getByRole('button', { name: 'Add Cheese Toast to menu' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.getByText('0 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Cheese Toast recipe' })).not.toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('shows the fractional cash shortfall and removes it when the recipe becomes affordable', () => {
    state = paidToast(state, 3);
    state.restaurant.funds = 74.5;
    const view = render(<CookbookPanel onClose={vi.fn()} />);
    const cheese = () => within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));

    expect(cheese().getByText('Need $0.50 more to buy this recipe.')).toBeInTheDocument();
    expect(cheese().getByText(/One-time recipe purchase:/)).toHaveTextContent('One-time recipe purchase: $75');
    expect(cheese().getByRole('button', { name: 'Buy recipe — $75' })).toBeDisabled();

    state.restaurant.funds = 75;
    view.rerender(<CookbookPanel onClose={vi.fn()} />);
    expect(cheese().queryByText('Need $0.50 more to buy this recipe.')).not.toBeInTheDocument();
    expect(cheese().getByRole('button', { name: 'Buy recipe — $75' })).toBeEnabled();
  });

  it('uses an unavailable-funds fallback instead of a misleading shortfall for invalid balances', () => {
    for (const funds of [undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5]) {
      state = paidToast(initial(), 3);
      state.restaurant.funds = funds;
      const { unmount } = render(<CookbookPanel onClose={vi.fn()} />);
      const cheese = within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));

      expect(cheese.getByText('Funds unavailable.')).toBeInTheDocument();
      expect(cheese.getByText(/One-time recipe purchase:/)).toHaveTextContent('One-time recipe purchase: $75');
      expect(cheese.getByRole('button', { name: 'Buy recipe — $75' })).toBeDisabled();
      expect(cheese.queryByText(/Need \$(?:NaN|Infinity|-Infinity)/)).not.toBeInTheDocument();
      unmount();
    }
  });

  it('enables purchase at the exact funds boundary and guards equipment loss', () => {
    state = paidToast(state, 3);
    state.restaurant.funds = 75;
    const view = render(<CookbookPanel onClose={vi.fn()} />);
    const cheese = () => within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));
    expect(cheese().getByRole('button', { name: 'Buy recipe — $75' })).toBeEnabled();

    state.equipment = state.equipment.map(item => item.id === 'eq1' ? { ...item, owned: false } : item);
    view.rerender(<CookbookPanel onClose={vi.fn()} />);
    expect(cheese().getByRole('button', { name: 'Buy recipe — $75' })).toBeDisabled();
    expect(cheese().getByText(/Equipment needed:/))
      .toHaveTextContent('Equipment needed: Own Toaster before buying this recipe.');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('describes missing equipment on an owned off-menu recipe as an add prerequisite', () => {
    state = { ...state, dishes: [], equipment: state.equipment.map(item =>
      item.id === 'eq1' ? { ...item, owned: false } : item) };
    render(<CookbookPanel onClose={vi.fn()} />);

    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    expect(toast.getByText('Owned')).toBeInTheDocument();
    expect(toast.getByText(/Equipment needed:/))
      .toHaveTextContent('Equipment needed: Own Toaster before adding this owned recipe to the menu.');
    expect(toast.queryByRole('button', { name: /Buy recipe/ })).not.toBeInTheDocument();
    expect(toast.getByRole('button', { name: 'Add Toasted Bread to menu' })).toBeDisabled();
  });

  it('describes missing equipment on an owned on-menu recipe as a serving prerequisite', () => {
    state.equipment = state.equipment.map(item =>
      item.id === 'eq1' ? { ...item, owned: false } : item);
    render(<CookbookPanel onClose={vi.fn()} />);

    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    expect(toast.getByText('On menu')).toBeInTheDocument();
    expect(toast.getByText(/Equipment needed:/))
      .toHaveTextContent('Equipment needed: Own Toaster before serving this on-menu recipe.');
    expect(toast.queryByRole('button', { name: /Buy recipe/ })).not.toBeInTheDocument();
    expect(toast.getByRole('button', { name: 'Add Toasted Bread to menu' })).toBeDisabled();
  });

  it('uses the real reducer for purchase, repeat-purchase, separate addition, and retained ownership', () => {
    let start = paidToast(initial(), 3);
    start.restaurant.funds = 75;
    const actions = [];
    useGameState.mockImplementation(() => statefulHarness.current.state);
    useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
    render(<StatefulCookbookPanel initial={start} actions={actions} />);

    const cheese = () => within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));
    fireEvent.click(cheese().getByRole('button', { name: 'Buy recipe — $75' }));
    expect(statefulHarness.current.state.restaurant.funds).toBe(0);
    expect(statefulHarness.current.state.cookbook.entries['cheese-toast'].owned).toBe(true);
    expect(statefulHarness.current.state.dishes).toHaveLength(1);
    expect(cheese().getByText('Owned')).toBeInTheDocument();
    expect(cheese().getByRole('button', { name: 'Add Cheese Toast to menu' })).toBeEnabled();

    act(() => statefulHarness.current.dispatch({ type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'cheese-toast' }));
    expect(statefulHarness.current.state.restaurant.funds).toBe(0);
    fireEvent.click(cheese().getByRole('button', { name: 'Add Cheese Toast to menu' }));
    expect(statefulHarness.current.state.dishes).toHaveLength(2);
    expect(statefulHarness.current.state.restaurant.funds).toBe(0);
    expect(actions).toEqual([
      { type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'cheese-toast' },
      { type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'cheese-toast' },
      { type: 'ADD_COOKBOOK_DISH', cookbookId: 'cheese-toast' },
    ]);
    expect(cheese().getByText('On menu')).toBeInTheDocument();
    expect(cheese().getByRole('button', { name: 'Add Cheese Toast to menu' })).toBeDisabled();
  });

  it('shows equipment-missing reasons and warns about absent stations without preventing eligible addition', () => {
    state.dishes = [];
    state.equipment = [];
    const view = render(<CookbookPanel onClose={vi.fn()} />);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    expect(toast.getByText(/Equipment needed:/))
      .toHaveTextContent('Equipment needed: Own Toaster before adding this owned recipe to the menu.');
    expect(toast.getByRole('button', { name: 'Add Toasted Bread to menu' })).toBeDisabled();
    state.equipment = [{ id: 'eq1', owned: true }];
    state.kitchenStations = [];
    view.rerender(<CookbookPanel onClose={vi.fn()} />);
    expect(toast.getByText(/No matching kitchen station/)).toBeInTheDocument();
    expect(toast.getByRole('button', { name: 'Add Toasted Bread to menu' })).toBeEnabled();
  });

  it('discovers the Blender recipe on ownership and exposes its purchase action without a placed station', () => {
    state.equipment = state.equipment.map(equipment =>
      equipment.id === 'eq4' ? { ...equipment, owned: true } : equipment);
    state.cookbook = reconcileCookbookDiscoveries(state);
    render(<CookbookPanel onClose={vi.fn()} />);
    const gazpacho = within(screen.getByRole('article', { name: 'Gazpacho recipe' }));
    expect(gazpacho.getByText('Discovered')).toBeInTheDocument();
    expect(gazpacho.getByText('Not owned')).toBeInTheDocument();
    expect(gazpacho.getByText(/No matching kitchen station/)).toBeInTheDocument();
    fireEvent.click(gazpacho.getByRole('button', { name: 'Buy recipe — $125' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'gazpacho' });
  });

  it('offers Cucumber Soup in Ready actions only after three paid Gazpacho portions', () => {
    state = paidGazpacho(state, 2);
    const view = render(<CookbookPanel onClose={vi.fn()} />);
    const cucumberSoup = () => within(screen.getByRole('article', { name: 'Cucumber Soup recipe' }));
    expect(cucumberSoup().getByText('Locked — meet the discovery requirements below'))
      .toBeInTheDocument();
    expect(cucumberSoup().getByText('Gazpacho paid portions: 2/3')).toBeInTheDocument();
    expect(screen.getByText('0 recipes have ready actions.')).toBeInTheDocument();

    state = paidGazpacho(state, 1);
    view.rerender(<CookbookPanel onClose={vi.fn()} />);
    expect(cucumberSoup().getByText('Discovered')).toBeInTheDocument();
    expect(cucumberSoup().getByText('Gazpacho paid portions: 3/3')).toBeInTheDocument();
    expect(cucumberSoup().getByText(/One-time recipe purchase:/))
      .toHaveTextContent('One-time recipe purchase: $125');
    expect(cucumberSoup().getByText(/Menu price:/))
      .toHaveTextContent('Menu price: $11 per paid dish · Quality 1');
    expect(cucumberSoup().getByRole('button', { name: 'Buy recipe — $125' })).toBeEnabled();
    expect(screen.getByText('1 recipes have ready actions.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article', { name: 'Cucumber Soup recipe' })).toBeInTheDocument();
    fireEvent.click(cucumberSoup().getByRole('button', { name: 'Buy recipe — $125' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'cucumber-soup' });
  });

  it('offers Fish Bisque after Blender ownership and five paid Gazpacho portions', () => {
    state.equipment = state.equipment.map(item => item.id === 'eq4' ? { ...item, owned: true } : item);
    state.cookbook.entries.gazpacho = { ...state.cookbook.entries.gazpacho,
      discovered: true, owned: true, paidPortions: 5 };
    state.cookbook = reconcileCookbookDiscoveries(state);
    render(<CookbookPanel onClose={vi.fn()} />);

    const fishBisque = within(screen.getByRole('article', { name: 'Fish Bisque recipe' }));
    expect(fishBisque.getByText('Discovered')).toBeInTheDocument();
    expect(fishBisque.getByText('Gazpacho paid portions: 5/5')).toBeInTheDocument();
    expect(fishBisque.getByText(/No matching kitchen station/)).toBeInTheDocument();
    expect(fishBisque.getByRole('button', { name: 'Buy recipe — $225' })).toBeEnabled();
    fireEvent.click(fishBisque.getByRole('button', { name: 'Buy recipe — $225' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'fish-bisque' });
  });

  it('gates Shoestring Fries on Fryer ownership and three paid Crispy Fries portions', () => {
    state.cookbook.entries.fries = { ...state.cookbook.entries.fries,
      discovered: true, owned: true, paidPortions: 3 };
    state.cookbook = reconcileCookbookDiscoveries(state);
    const view = render(<CookbookPanel onClose={vi.fn()} />);

    const shoestring = () => within(screen.getByRole('article', { name: 'Shoestring Fries recipe' }));
    expect(shoestring().getByText('Locked — meet the discovery requirements below')).toBeInTheDocument();
    expect(shoestring().getByText('Own Fryer: 0/1')).toBeInTheDocument();
    expect(shoestring().getByText('Crispy Fries paid portions: 3/3')).toBeInTheDocument();
    expect(shoestring().getByRole('button', { name: 'Add Shoestring Fries to menu' })).toBeDisabled();

    state.equipment = state.equipment.map(item => item.id === 'eq3' ? { ...item, owned: true } : item);
    state.restaurant.funds = 100;
    state.cookbook = reconcileCookbookDiscoveries(state);
    view.rerender(<CookbookPanel onClose={vi.fn()} />);
    expect(shoestring().getByText('Discovered')).toBeInTheDocument();
    expect(shoestring().getByRole('button', { name: 'Buy recipe — $100' })).toBeEnabled();
    expect(shoestring().getByRole('button', { name: 'Add Shoestring Fries to menu' })).toBeDisabled();
    fireEvent.click(shoestring().getByRole('button', { name: 'Buy recipe — $100' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'BUY_COOKBOOK_RECIPE', cookbookId: 'shoestring-fries' });
  });

  it('offers the Gazpacho mastery preview once 15 paid portions are recorded', () => {
    state.equipment = state.equipment.map(equipment =>
      equipment.id === 'eq4' ? { ...equipment, owned: true } : equipment);
    state.cookbook = reconcileCookbookDiscoveries(state);
    state.cookbook.entries.gazpacho.owned = true;
    state.cookbook = { ...state.cookbook, entries: { ...state.cookbook.entries,
      gazpacho: { ...state.cookbook.entries.gazpacho, paidPortions: 15 } } };
    state.dishes = [];
    render(<CookbookPanel onClose={vi.fn()} />);
    const gazpacho = within(screen.getByRole('article', { name: 'Gazpacho recipe' }));
    expect(gazpacho.getByText('Signature choice available')).toBeInTheDocument();
    fireEvent.click(gazpacho.getByRole('button', { name: 'Choose Quick Service' }));
    expect(gazpacho.getByText('75 → 64 seconds base cook work')).toBeInTheDocument();
    expect(gazpacho.getByText('55 → 55 popularity')).toBeInTheDocument();
    fireEvent.click(gazpacho.getByRole('button', { name: 'Confirm Quick Service' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'CHOOSE_DISH_MASTERY', cookbookId: 'gazpacho', perk: 'speed' });
  });

  it('cancels inline mastery without dispatch and confirms exact permanent choice off-menu', () => {
    state = paidToast(state, 15);
    state.dishes = [];
    render(<CookbookPanel onClose={vi.fn()} />);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    expect(toast.getByText('Signature choice available')).toBeInTheDocument();
    fireEvent.click(toast.getByRole('button', { name: 'Choose Quick Service' }));
    expect(toast.getByText('60 → 51 seconds base cook work')).toBeInTheDocument();
    expect(toast.getByText('50 → 50 popularity')).toBeInTheDocument();
    expect(toast.getByText('Permanent for this recipe; applies to new orders only')).toBeInTheDocument();
    fireEvent.click(toast.getByRole('button', { name: 'Cancel' }));
    expect(dispatch).not.toHaveBeenCalled();
    fireEvent.click(toast.getByRole('button', { name: 'Choose House Favourite' }));
    expect(toast.getByText('60 → 60 seconds base cook work')).toBeInTheDocument();
    expect(toast.getByText('50 → 60 popularity')).toBeInTheDocument();
    fireEvent.click(toast.getByRole('button', { name: 'Confirm House Favourite' }));
    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch).toHaveBeenCalledWith({ type: 'CHOOSE_DISH_MASTERY', cookbookId: 'toast', perk: 'appeal' });
  });

  it('shows permanently chosen effective stats and retained settings, without another choice', () => {
    state = paidToast(state, 15);
    state.cookbook.entries.toast.perk = 'speed';
    state.cookbook.entries.toast.menuSettings = { name: 'House Toast', price: 18, quality: 4 };
    state.dishes = [];
    render(<CookbookPanel onClose={vi.fn()} />);
    const toast = within(screen.getByRole('article', { name: 'House Toast recipe' }));
    expect(toast.getByText('Signature: Quick Service')).toBeInTheDocument();
    expect(toast.getByText('60 → 51 seconds base cook work')).toBeInTheDocument();
    expect(toast.getByText(/Menu price:/)).toHaveTextContent('$18 per paid dish · Quality 4');
    expect(toast.queryByRole('button', { name: 'Choose House Favourite' })).not.toBeInTheDocument();
    expect(toast.getByText('Paid portions: 15/15')).toBeInTheDocument();
  });

  it('careerDecisionPreservesCookbook: an already-open confirmation becomes read-only', () => {
    state = paidToast(state, 15);
    const before = structuredClone(state.cookbook);
    const view = render(<CookbookPanel onClose={vi.fn()} />);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    fireEvent.click(toast.getByRole('button', { name: 'Choose Quick Service' }));
    state.careerRun = { needsDecision: true };
    view.rerender(<CookbookPanel onClose={vi.fn()} />);
    expect(screen.getByText(/Career decision pending/)).toBeInTheDocument();
    const confirm = toast.getByRole('button', { name: 'Confirm Quick Service' });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(dispatch).not.toHaveBeenCalled();
    expect(state.cookbook).toEqual(before);
    expect(screen.getByRole('button', { name: 'Back to menu' })).toBeEnabled();
  });

  it('honours a parent-provided read-only gate and keeps Back to menu available', () => {
    state = paidToast(state, 3);
    const onClose = vi.fn();
    render(<CookbookPanel readOnly onClose={onClose} />);
    const cheese = within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));
    const buy = cheese.getByRole('button', { name: 'Buy recipe — $75' });
    expect(buy).toBeDisabled();
    expect(cheese.getByRole('button', { name: 'Add Cheese Toast to menu' })).toBeDisabled();
    fireEvent.click(buy);
    fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('offers All and Ready actions with pressed state, an adjacent count and no dispatch', () => {
    state = paidToast(state, 3);
    render(<CookbookPanel onClose={vi.fn()} />);
    const group = screen.getByRole('group', { name: 'Cookbook view' });
    const all = within(group).getByRole('button', { name: 'All' });
    const ready = within(group).getByRole('button', { name: 'Ready actions' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(ready).toHaveAttribute('aria-pressed', 'false');
    expect(within(group).getByText('1 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(15);
    fireEvent.click(ready);
    expect(all).toHaveAttribute('aria-pressed', 'false');
    expect(ready).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article', { name: 'Cheese Toast recipe' })).toBeInTheDocument();
    fireEvent.click(all);
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(ready).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByRole('article')).toHaveLength(15);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('includes each recipe with a buy, add, or mastery action exactly once', () => {
    state = paidToast(state, 15);
    state.equipment = state.equipment.map(equipment =>
      equipment.id === 'eq4' ? { ...equipment, owned: true } : equipment);
    state.cookbook = reconcileCookbookDiscoveries(state);
    state.cookbook.entries.gazpacho.owned = true;
    state.cookbook = { ...state.cookbook, entries: { ...state.cookbook.entries,
      gazpacho: { ...state.cookbook.entries.gazpacho, paidPortions: 15 } } };
    state.cookbook = reconcileCookbookDiscoveries(state);
    render(<CookbookPanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.getByText('5 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(5);
    expect(screen.getByRole('article', { name: 'Toasted Bread recipe' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Cheese Toast recipe' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Gazpacho recipe' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Cucumber Soup recipe' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Fish Bisque recipe' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Roast Vegetables recipe' })).not.toBeInTheDocument();
  });

  it('keeps the ready truth independent of a career-decision block and guards mutations', () => {
    state = paidToast(state, 3);
    state.careerRun = { needsDecision: true };
    render(<CookbookPanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.getByText('1 recipes have ready actions.')).toBeInTheDocument();
    const cheese = within(screen.getByRole('article', { name: 'Cheese Toast recipe' }));
    const buy = cheese.getByRole('button', { name: 'Buy recipe — $75' });
    expect(buy).toBeDisabled();
    fireEvent.click(buy);
    const add = cheese.getByRole('button', { name: 'Add Cheese Toast to menu' });
    expect(add).toBeDisabled();
    fireEvent.click(add);
    expect(dispatch).not.toHaveBeenCalled();
    expect(screen.getByText(/Career decision pending/)).toBeInTheDocument();
  });

  it('recomputes the ready count and filtered list when state changes on rerender', () => {
    state = paidToast(state, 3);
    const view = render(<CookbookPanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.getByText('1 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(1);
    state = paidToast(state, 15);
    view.rerender(<CookbookPanel onClose={vi.fn()} />);
    expect(screen.getByText('2 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByRole('article', { name: 'Toasted Bread recipe' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Cheese Toast recipe' })).toBeInTheDocument();
  });

  it('computes each recipe status exactly once per render', () => {
    getCookbookEntryStatus.mockClear();
    render(<CookbookPanel onClose={vi.fn()} />);
    expect(getCookbookEntryStatus).toHaveBeenCalledTimes(15);
    expect(new Set(getCookbookEntryStatus.mock.calls.map(([, cookbookId]) => cookbookId)).size).toBe(15);
  });

  it('shows the empty ready message when no recipe has a ready action', () => {
    render(<CookbookPanel onClose={vi.fn()} />);
    expect(screen.getByText('0 recipes have ready actions.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText('No recipes have ready actions.')).toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('pins an open signature confirmation that stops qualifying, excludes it from the count and keeps Cancel reachable', () => {
    state = paidToast(state, 15);
    const view = render(<CookbookPanel onClose={vi.fn()} />);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    fireEvent.click(toast.getByRole('button', { name: 'Choose Quick Service' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.queryByText('Shown while its signature choice is open.')).not.toBeInTheDocument();
    state.cookbook = { ...state.cookbook, entries: { ...state.cookbook.entries,
      toast: { ...state.cookbook.entries.toast, paidPortions: 14 } } };
    view.rerender(<CookbookPanel onClose={vi.fn()} />);
    expect(screen.getByText('1 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    const pinned = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    expect(pinned.getByText('Shown while its signature choice is open.')).toBeInTheDocument();
    const confirm = pinned.getByRole('button', { name: 'Confirm Quick Service' });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(dispatch).not.toHaveBeenCalled();
    const cancel = pinned.getByRole('button', { name: 'Cancel' });
    expect(cancel).toBeEnabled();
    fireEvent.click(cancel);
    expect(dispatch).not.toHaveBeenCalled();
    expect(screen.queryByRole('article', { name: 'Toasted Bread recipe' })).not.toBeInTheDocument();
    expect(screen.queryByText('Shown while its signature choice is open.')).not.toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('filters by represented equipment in recipe order and intersects readiness without dispatch', () => {
    state = paidToast(state, 3);
    render(<CookbookPanel onClose={vi.fn()} readOnly />);

    const equipment = screen.getByRole('combobox', { name: 'Recipe equipment' });
    expect(equipment).toHaveValue('all');
    expect(Array.from(equipment.options).map(option => option.textContent)).toEqual([
      'All equipment', 'Toaster', 'Oven', 'Fryer', 'Blender', 'Coffee Machine',
    ]);
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Toasted Bread recipe', 'Cheese Toast recipe', 'Cinnamon Toast recipe', 'Roast Vegetables recipe', 'Baked Eggs recipe', 'Baked Potato recipe',
      'Crispy Fries recipe', 'Shoestring Fries recipe', 'Fried Chicken recipe', 'Gazpacho recipe',
      'Cucumber Soup recipe', 'Fish Bisque recipe',
      'Coffee Jelly recipe', 'Espresso Biscuit recipe', 'Affogato recipe',
    ]);

    fireEvent.change(equipment, { target: { value: 'eq1' } });
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Toasted Bread recipe', 'Cheese Toast recipe', 'Cinnamon Toast recipe',
    ]);
    fireEvent.change(equipment, { target: { value: 'eq2' } });
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Roast Vegetables recipe', 'Baked Eggs recipe', 'Baked Potato recipe',
    ]);
    fireEvent.change(equipment, { target: { value: 'eq4' } });
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Gazpacho recipe', 'Cucumber Soup recipe', 'Fish Bisque recipe',
    ]);
    expect(within(screen.getByRole('article', { name: 'Gazpacho recipe' }))
      .getByText('Locked — meet the discovery requirements below')).toBeInTheDocument();
    expect(screen.getByText('0 recipes have ready actions.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.getByText('0 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText('No Blender recipes have ready actions.')).toBeInTheDocument();
    fireEvent.change(equipment, { target: { value: 'eq5' } });
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText('No Coffee Machine recipes have ready actions.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Coffee Jelly recipe', 'Espresso Biscuit recipe', 'Affogato recipe',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    fireEvent.change(equipment, { target: { value: 'eq1' } });
    expect(screen.getByText('1 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Cheese Toast recipe',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Toasted Bread recipe', 'Cheese Toast recipe', 'Cinnamon Toast recipe',
    ]);
    fireEvent.change(equipment, { target: { value: 'eq3' } });
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Crispy Fries recipe', 'Shoestring Fries recipe', 'Fried Chicken recipe',
    ]);
    fireEvent.change(equipment, { target: { value: 'all' } });
    expect(screen.getAllByRole('article')).toHaveLength(15);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('keeps an open signature confirmation pinned when equipment excludes its recipe', () => {
    state = paidToast(state, 15);
    render(<CookbookPanel onClose={vi.fn()} />);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    fireEvent.click(toast.getByRole('button', { name: 'Choose Quick Service' }));

    fireEvent.change(screen.getByRole('combobox', { name: 'Recipe equipment' }), { target: { value: 'eq2' } });
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Toasted Bread recipe', 'Roast Vegetables recipe', 'Baked Eggs recipe', 'Baked Potato recipe',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Ready actions' }));
    expect(screen.getByText('0 recipes have ready actions.')).toBeInTheDocument();
    expect(screen.getByText('No Oven recipes have ready actions.')).toBeInTheDocument();
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual([
      'Toasted Bread recipe',
    ]);
    const pinned = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    expect(pinned.getByText('Shown while its signature choice is open.')).toBeInTheDocument();
    expect(pinned.getByRole('button', { name: 'Confirm Quick Service' })).toBeEnabled();
    fireEvent.click(pinned.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('article', { name: 'Toasted Bread recipe' })).not.toBeInTheDocument();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('shows owned off-menu recipes with unavailable equipment and intersects equipment filtering', () => {
    state = { ...state, dishes: [], equipment: state.equipment.map(item =>
      item.id === 'eq1' ? { ...item, owned: false } : item) };
    render(<CookbookPanel onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Owned off-menu' }));
    expect(screen.getAllByRole('article').map(article => article.getAttribute('aria-label')))
      .toEqual(['Toasted Bread recipe']);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    expect(toast.getByText('Owned')).toBeInTheDocument();
    expect(toast.getByText(/Equipment needed:/))
      .toHaveTextContent('Equipment needed: Own Toaster before adding this owned recipe to the menu.');
    expect(toast.getByRole('button', { name: 'Add Toasted Bread to menu' })).toBeDisabled();

    const equipment = screen.getByRole('combobox', { name: 'Recipe equipment' });
    fireEvent.change(equipment, { target: { value: 'eq1' } });
    expect(screen.getByRole('article', { name: 'Toasted Bread recipe' })).toBeInTheDocument();
    fireEvent.change(equipment, { target: { value: 'eq2' } });
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText('No owned off-menu Oven recipes.')).toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('removes an owned recipe from Owned off-menu after re-adding it to the menu', () => {
    const start = { ...initial(), dishes: [] };
    const actions = [];
    useGameState.mockImplementation(() => statefulHarness.current.state);
    useDispatch.mockImplementation(() => statefulHarness.current.dispatch);
    render(<StatefulCookbookPanel initial={start} actions={actions} />);

    fireEvent.click(screen.getByRole('button', { name: 'Owned off-menu' }));
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    const add = toast.getByRole('button', { name: 'Add Toasted Bread to menu' });
    expect(add).toBeEnabled();
    fireEvent.click(add);

    expect(statefulHarness.current.state.dishes).toHaveLength(1);
    expect(statefulHarness.current.state.dishes[0].cookbookId).toBe('toast');
    expect(actions).toEqual([{ type: 'ADD_COOKBOOK_DISH', cookbookId: 'toast' }]);
    expect(screen.queryByRole('article', { name: 'Toasted Bread recipe' })).not.toBeInTheDocument();
    expect(screen.getByText('No owned off-menu recipes.')).toBeInTheDocument();
  });

  it('keeps the Owned off-menu filter browsable in read-only mode', () => {
    state = { ...state, dishes: [] };
    render(<CookbookPanel onClose={vi.fn()} readOnly />);

    fireEvent.click(screen.getByRole('button', { name: 'Owned off-menu' }));
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    const add = toast.getByRole('button', { name: 'Add Toasted Bread to menu' });
    expect(add).toBeDisabled();
    fireEvent.click(add);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('pins a pending signature confirmation excluded by the Owned off-menu filter', () => {
    state = paidToast(state, 15);
    render(<CookbookPanel onClose={vi.fn()} />);
    const toast = within(screen.getByRole('article', { name: 'Toasted Bread recipe' }));
    fireEvent.click(toast.getByRole('button', { name: 'Choose Quick Service' }));
    fireEvent.click(screen.getByRole('button', { name: 'Owned off-menu' }));

    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByText('Shown while its signature choice is open.')).toBeInTheDocument();
    expect(toast.getByRole('button', { name: 'Confirm Quick Service' })).toBeEnabled();
    fireEvent.click(toast.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('article', { name: 'Toasted Bread recipe' })).not.toBeInTheDocument();
    expect(screen.getByText('No owned off-menu recipes.')).toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
