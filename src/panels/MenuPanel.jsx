import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGameState, useDispatch } from '../state/GameContext';
import { EQUIPMENT } from '../data/equipment';
import { MASTERY_PORTION_THRESHOLD } from '../data/cookbook';
import { DRINKS, getResolvedDrink } from '../data/drinks';
import { getWalkInArchetypeMix, WALK_IN_ARCHETYPES } from '../data/customerArchetypes';
import { MENU_QUALITY_COST } from '../data/menuPricing';
import { getDishPricing } from '../simulation/dishPricing';
import {
  FEATURED_DISH_WEIGHT_MULTIPLIER,
  getExpectedDrinkPreparationMinutesPer100,
  getMenuAnalysis,
  getMenuItemSalesThreshold,
  isMenuItemSalesThresholdReached,
  isMenuItemSuspended,
} from '../simulation/menuEconomy';
import { getMenuSalesCount, getMenuSalesGross } from '../simulation/menuSales';
import { getMenuRefusal } from '../simulation/menuRefusals';
import {
  FOODIE_CAMPAIGN_DURATION_SECONDS,
  FOODIE_CAMPAIGN_FEE,
  isFoodieCampaignActive,
} from '../simulation/foodieCampaign';
import { secondsToGameTime } from '../simulation/clock';
import { getCookbookEntryStatus, getNextCookbookDiscovery, getResolvedDish } from '../simulation/cookbook';
import { isDishCompatibleWithStation } from '../simulation/cookingBatches';
import {
  getDishBacklogCap,
  getDishOutstandingCounts,
} from '../simulation/dishBacklog';
import { TYPOGRAPHY } from '../typography';
import RecipeCreator from './RecipeCreator';
import CookbookPanel from './CookbookPanel';
import MenuPriceInput from './MenuPriceInput';
import MenuSalesThresholdInput from './MenuSalesThresholdInput';
import DishBacklogCapInput from './DishBacklogCapInput';
import { createMenuPricePreviewPresentation } from './MenuPricePreview';

function formatCoverage(share) {
  if (share === 0) return '0%';
  if (share === 1) return '100%';
  const rounded = (share * 100).toFixed(1);
  if (rounded === '0.0') return '<0.1%';
  if (rounded === '100.0') return '>99.9%';
  return `${rounded}%`;
}

function formatGrossSales(value) {
  return Number.isInteger(value) ? `${value}` : value.toFixed(2);
}

function formatGameDateTime(restaurant, gameTime) {
  const now = Number.isFinite(restaurant?.gameTime) ? restaurant.gameTime : 0;
  const currentDay = Number.isInteger(restaurant?.day)
    ? restaurant.day : Math.floor(now / 86400) + 1;
  const day = currentDay + Math.floor(gameTime / 86400) - Math.floor(now / 86400);
  return `Day ${day}, ${secondsToGameTime(gameTime)}`;
}

const ARCHETYPE_LABELS = Object.freeze({
  regular: 'Regular', foodie: 'Foodie', rusher: 'Rusher', influencer: 'Influencer',
});

function formatWalkInArchetypeOdds(mix) {
  const slotCount = WALK_IN_ARCHETYPES.length;
  return Object.entries(mix).map(([archetype, probability]) =>
    `${ARCHETYPE_LABELS[archetype] || archetype}: ${Math.round(probability * slotCount)}/${slotCount} parties`,
  ).join(' · ');
}

function grossSalesLabel(state, kind, id) {
  const { gross, complete } = getMenuSalesGross(state, kind, id);
  if (complete) return `Gross sales today: $${formatGrossSales(gross)}`;
  if (gross > 0) return `Tracked gross sales: $${formatGrossSales(gross)} (partial)`;
  return 'Gross sales today: unavailable';
}

export default function MenuPanel({ readOnly = false }) {
  const state = useGameState();
  const dispatch = useDispatch();
  const [showCookbook, setShowCookbook] = useState(false);
  const [editingDishId, setEditingDishId] = useState(null);
  const [pendingRemoval, setPendingRemoval] = useState(null);
  const [previewDrinkId, setPreviewDrinkId] = useState(null);
  const cookbookButtonRef = useRef(null);
  const returnFocusRef = useRef(null);
  const unlockedDrinkIds = state.unlockedDrinkIds || [];
  const blocked = readOnly || state.careerRun?.needsDecision === true;
  const featuredDish = typeof state.restaurant?.featuredDishId === 'string'
    ? getResolvedDish(state, state.restaurant.featuredDishId) : null;
  const featuredDishId = featuredDish?.id ?? '';
  const editingDish = editingDishId == null ? null : getResolvedDish(state, editingDishId);
  const hasManualSuspensions = ['suspendedDishIds', 'suspendedDrinkIds'].some(key =>
    Array.isArray(state.restaurant?.[key]) && state.restaurant[key].length > 0);
  const foodieCampaignActive = isFoodieCampaignActive(state.restaurant);
  const previewProjection = useMemo(() => {
    if (previewDrinkId == null || (state.unlockedDrinkIds || []).includes(previewDrinkId)) {
      return null;
    }
    const virtualState = {
      ...state,
      unlockedDrinkIds: [...(state.unlockedDrinkIds || []), previewDrinkId],
    };
    return { state: virtualState, analysis: getMenuAnalysis(virtualState) };
  }, [state, previewDrinkId]);
  const currentGameTime = Number.isFinite(state.restaurant?.gameTime)
    ? state.restaurant.gameTime : 0;
  const foodieCampaignExpiresAt = foodieCampaignActive
    ? state.restaurant.foodieCampaignExpiresAt
    : currentGameTime + FOODIE_CAMPAIGN_DURATION_SECONDS;
  const foodieCampaignExpiryLabel = formatGameDateTime(
    state.restaurant, foodieCampaignExpiresAt,
  );
  const foodieCampaignOdds = formatWalkInArchetypeOdds(getWalkInArchetypeMix(true));
  const baselineWalkInOdds = formatWalkInArchetypeOdds(getWalkInArchetypeMix(false));
  const mutate = action => { if (!blocked) dispatch(action); };
  const resumeAllManuallySuspendedItems = () => {
    if (blocked || !hasManualSuspensions) return;
    dispatch({ type: 'RESUME_ALL_MENU_ITEMS' });
  };
  const canPay = cost => Number.isFinite(state.restaurant.funds)
    && Number.isFinite(cost) && cost >= 0 && state.restaurant.funds >= cost;

  const closeCookbook = () => {
    returnFocusRef.current = cookbookButtonRef;
    setShowCookbook(false);
  };
  const closeNameEditor = () => {
    setEditingDishId(null);
  };

  useLayoutEffect(() => {
    if (showCookbook || editingDishId != null) return;
    const openerRef = returnFocusRef.current;
    if (!openerRef) return;
    returnFocusRef.current = null;
    const opener = openerRef.current
      ?? (openerRef.dishId
        ? document.querySelector(`[data-name-editor-trigger="${openerRef.dishId}"]`)
        : openerRef);
    if (opener?.isConnected && !opener.disabled) opener.focus();
  }, [showCookbook, editingDishId]);

  useEffect(() => {
    if (!pendingRemoval) return;
    const current = (state.dishes || []).find(dish => dish.id === pendingRemoval.id);
    if (blocked || !current || current !== pendingRemoval.dish) setPendingRemoval(null);
  }, [state.dishes, blocked, pendingRemoval]);

  useEffect(() => {
    if (editingDishId == null || editingDish) return;
    returnFocusRef.current = cookbookButtonRef;
    setEditingDishId(null);
  }, [editingDishId, editingDish]);

  const cancelRemoval = () => {
    const trigger = pendingRemoval?.trigger;
    setPendingRemoval(null);
    if (trigger && trigger.isConnected) trigger.focus();
  };

  const confirmRemoval = () => {
    const pending = pendingRemoval;
    setPendingRemoval(null);
    if (!pending || blocked) return;
    const current = (state.dishes || []).find(dish => dish.id === pending.id);
    if (!current || current !== pending.dish) return;
    mutate({ type: 'REMOVE_DISH', id: pending.id });
    cookbookButtonRef.current?.focus();
  };

  const handleRemovalKeyDown = event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    cancelRemoval();
  };

  if (showCookbook) {
    return <CookbookPanel onClose={closeCookbook} readOnly={blocked} />;
  }
  if (editingDishId != null && editingDish) {
    return <RecipeCreator
      dish={editingDish}
      disabled={blocked}
      onCommit={name => {
        if (blocked) return;
        const currentDish = getResolvedDish(state, editingDishId);
        if (!currentDish || currentDish.id !== editingDish.id
          || currentDish.cookbookId !== editingDish.cookbookId
          || currentDish.name !== editingDish.name) return;
        dispatch({ type: 'UPDATE_DISH', id: editingDish.id, changes: { name } });
      }}
      onCancel={closeNameEditor}
    />;
  }

  const analysis = getMenuAnalysis(state);
  const { affordability, demand, hasAvailableMenu: hasWalkInMenu } = analysis;
  const availableDrinks = [...new Set(unlockedDrinkIds)]
    .map(id => getResolvedDrink(state, id)).filter(Boolean);
  const drinkPrepMinutesPer100 = getExpectedDrinkPreparationMinutesPer100(
    availableDrinks, analysis.demandProbabilities.drinks,
  );
  const previewDrinks = previewProjection
    ? [...new Set(previewProjection.state.unlockedDrinkIds)]
      .map(id => getResolvedDrink(previewProjection.state, id)).filter(Boolean)
    : [];
  const previewDrinkPrepMinutesPer100 = previewProjection
    ? getExpectedDrinkPreparationMinutesPer100(
      previewDrinks, previewProjection.analysis.demandProbabilities.drinks,
    )
    : null;
  const cookMinutesByEquipment = new Map();
  const counts = getDishOutstandingCounts(state);
  const menuDishes = state.dishes.map(rawDish => {
    const outstandingPortions = counts.get(rawDish.id) ?? 0;
    const backlogCap = getDishBacklogCap(state, rawDish.id);
    return { rawDish, dish: getResolvedDish(state, rawDish.id), outstandingPortions, backlogCap,
      atCap: backlogCap !== null && outstandingPortions >= backlogCap };
  }).filter(entry => entry.dish);
  const cappedDishes = menuDishes.filter(entry => entry.atCap);
  const featuredUnavailableReasons = featuredDish ? [
    isMenuItemSuspended(state, 'dish', featuredDishId) ? 'it is suspended' : null,
    isMenuItemSalesThresholdReached(state, 'dish', featuredDishId)
      ? 'its paid-sales threshold has been reached' : null,
    cappedDishes.some(({ dish }) => dish.id === featuredDishId)
      ? 'its walk-in backlog cap has been reached' : null,
  ].filter(Boolean) : [];
  for (const { dish } of menuDishes) {
    const acceptedProbability = analysis.demandProbabilities.dishes.get(dish.id) ?? 0;
    const minutes = acceptedProbability * dish.prepTime * 100 / 60;
    cookMinutesByEquipment.set(
      dish.requiredEquipmentId,
      (cookMinutesByEquipment.get(dish.requiredEquipmentId) ?? 0) + minutes,
    );
  }
  const cookWorkByEquipment = [...cookMinutesByEquipment].map(([equipmentId, minutes]) => ({
    equipmentId,
    equipmentName: EQUIPMENT.find(equipment => equipment.id === equipmentId)?.name
      ?? equipmentId ?? 'Unassigned equipment',
    minutes,
  }));

  return (
    <div style={{ ...TYPOGRAPHY.body, color: '#ccc' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingRight: 40 }}>
        <h3 style={{ ...TYPOGRAPHY.heading, color: '#f0a500', margin: 0 }}>Menu</h3>
        <button ref={cookbookButtonRef} onClick={() => { setPendingRemoval(null); setShowCookbook(true); }} style={{ ...TYPOGRAPHY.control,
          background: '#333', color: '#ccc', border: '1px solid #555', padding: '6px 14px', borderRadius: 4, cursor: 'pointer' }}>
          Cookbook
        </button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <button
          type="button"
          disabled={blocked || !hasManualSuspensions}
          onClick={resumeAllManuallySuspendedItems}
          style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '6px 14px', borderRadius: 4, cursor: 'pointer' }}
        >
          Resume all manually suspended items
        </button>
        <span style={TYPOGRAPHY.secondary}>
          Resuming manually suspended items does not change daily paid-sales thresholds or the walk-in admission pause.
        </span>
      </div>
      {blocked && <p role="status" style={{ ...TYPOGRAPHY.secondary, color: '#f0a500' }}>Career decision pending — menu changes are unavailable. You can still browse.</p>}
      <p style={TYPOGRAPHY.secondary}>Cook seconds show base cooking work, not the complete wait time. Estimated walk-in demand and expected gross are forecasts, not guaranteed purchases.</p>
      <p style={TYPOGRAPHY.secondary}>Suspension affects new walk-in orders only. Booked contract guests can still order these items; orders already taken continue unchanged.</p>
      <p style={TYPOGRAPHY.secondary}>Daily paid-sales thresholds stop offering an item to new walk-ins after that many paid checkout lines. Booked contract guests can still order thresholded items, and their paid lines count toward the threshold. Paid-sales counts reset automatically each new game day; thresholds remain in place and apply again. Orders already in progress are not cancelled, so paid sales can exceed the threshold. Threshold settings do not change manual suspension.</p>
      <p style={TYPOGRAPHY.secondary}>Backlog caps limit new walk-in dish orders, not drinks. The outstanding count includes each accepted dish portion until delivery or cancellation, including booked orders; booked contract orders bypass the cap. A cap does not cancel existing orders and is separate from manual suspension and daily paid-sales thresholds.</p>
      {cappedDishes.length > 0 && (
        <section aria-label="At cap for new walk-ins">
          <h4 style={TYPOGRAPHY.subheading}>At cap for new walk-ins</h4>
          <ul>{cappedDishes.map(({ dish, outstandingPortions, backlogCap }) => (
            <li key={dish.id}>{dish.name} — {outstandingPortions}/{backlogCap} outstanding portions</li>
          ))}</ul>
        </section>
      )}
      <p style={TYPOGRAPHY.secondary}>Paid today counts charged units from successful checkouts, including booked guests; free or cancelled lines do not count. It is not a demand percentage. Gross sales use recorded menu charges only, exclude tips and are not profit; legacy count-only data can show partial or unavailable gross. Sales from before this feature, including older saves, are not tracked, and removing a dish clears its paid count.</p>
      <p style={TYPOGRAPHY.secondary}>Equipment advice checks ownership and station compatibility, not access, workload or service completion.</p>
      <section aria-label="One-day foodie campaign" style={{ margin: '12px 0', padding: '8px', border: '1px solid #444', borderRadius: 4 }}>
        <h4 style={TYPOGRAPHY.subheading}>One-day foodie campaign</h4>
        <p style={TYPOGRAPHY.secondary}>Fee: ${FOODIE_CAMPAIGN_FEE}. Lasts 24 in-game hours from purchase.</p>
        <p style={TYPOGRAPHY.secondary}>
          During the campaign, walk-in party odds are {foodieCampaignOdds}. Baseline odds are{' '}
          {baselineWalkInOdds}.
        </p>
        <p style={TYPOGRAPHY.secondary}>
          Only the walk-in archetype mix changes. Arrival rate, spending budgets, booked guests,
          {' '}and parties already generated are unchanged.
        </p>
        <p style={TYPOGRAPHY.secondary}>
          {foodieCampaignActive
            ? `Active · expires ${foodieCampaignExpiryLabel}`
            : `If purchased now, expires ${foodieCampaignExpiryLabel}`}
        </p>
        {!foodieCampaignActive && !canPay(FOODIE_CAMPAIGN_FEE) && (
          <p role="status" style={{ ...TYPOGRAPHY.secondary, color: '#f0a500' }}>
            Not enough funds to purchase the campaign.
          </p>
        )}
        <button
          type="button"
          disabled={blocked || foodieCampaignActive || !canPay(FOODIE_CAMPAIGN_FEE)}
          onClick={() => mutate({ type: 'PURCHASE_FOODIE_CAMPAIGN' })}
          style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc',
            border: '1px solid #555', padding: '6px 14px', borderRadius: 4, cursor: 'pointer' }}
        >
          Purchase one-day foodie campaign (${FOODIE_CAMPAIGN_FEE})
        </button>
      </section>
      <section aria-label="Featured dish" style={{ marginBottom: 12 }}>
        <h4 style={TYPOGRAPHY.subheading}>Featured dish for new walk-ins</h4>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <label htmlFor="featured-dish-select">Featured dish for new walk-ins</label>
          <select
            id="featured-dish-select"
            aria-describedby="featured-dish-help"
            value={featuredDishId}
            disabled={blocked}
            onChange={event => mutate({
              type: 'SET_FEATURED_DISH', id: event.target.value || null,
            })}
            style={{ ...TYPOGRAPHY.control, background: '#111', color: '#ccc',
              border: '1px solid #555', padding: '4px 8px', borderRadius: 4 }}
          >
            <option value="">None</option>
            {menuDishes.map(({ dish }) => <option key={dish.id} value={dish.id}>{dish.name}</option>)}
          </select>
          <button
            type="button"
            disabled={blocked || !featuredDishId}
            onClick={() => mutate({ type: 'SET_FEATURED_DISH', id: null })}
            style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc',
              border: '1px solid #555', padding: '4px 10px', borderRadius: 4,
              cursor: 'pointer' }}
          >
            Clear featured dish
          </button>
        </div>
        <p id="featured-dish-help" style={TYPOGRAPHY.secondary}>
          Multiplies the selected dish's basket weight by {FEATURED_DISH_WEIGHT_MULTIPLIER}
          {' '}within its order kind for new walk-ins. This does not change order-kind odds,
          prices, budgets, value acceptance or arrivals. Existing orders and booked contract
          guests are unaffected.
        </p>
        {featuredUnavailableReasons.length > 0 && (
          <p role="status" style={{ ...TYPOGRAPHY.secondary, color: '#f0a500' }}>
            Selected dish remains featured but is unavailable to new walk-ins because{' '}
            {featuredUnavailableReasons.join(' and ')}.
          </p>
        )}
      </section>
      {!hasWalkInMenu && (
        <p style={{ ...TYPOGRAPHY.secondary, color: '#f0a500' }}>
          No items are available for new walk-in orders. Guests without an order may leave unhappy.
        </p>
      )}

      <section aria-label="Menu affordability">
        <h4 style={TYPOGRAPHY.subheading}>Menu affordability</h4>
        <p>Can afford an order containing a dish: {formatCoverage(affordability.dishShare)}</p>
        <p>Can afford any order, including drink-only: {formatCoverage(affordability.anyOrderShare)}</p>
        <p style={TYPOGRAPHY.secondary}>Price-only coverage for new walk-in guest budgets at current reputation, not existing guests or booked contracts. These overlapping percentages are not additive and do not predict purchases or service capacity. Item demand weights every possible budget and guest preference; item percentages overlap and are not additive.</p>
        <p style={TYPOGRAPHY.secondary}>Above-reference dish prices reduce expected walk-in demand because some guests decline them even when their budget can afford the dish.</p>
      </section>

      <section aria-label="Estimated base cook minutes per 100 walk-ins">
        <h4 style={TYPOGRAPHY.subheading}>Estimated base cook minutes per 100 walk-ins</h4>
        {cookWorkByEquipment.length === 0 ? (
          <p>No dish cook work: 0.0 minutes</p>
        ) : (
          <ul>
            {cookWorkByEquipment.map(({ equipmentId, equipmentName, minutes }) => (
              <li key={equipmentId}>{equipmentName}: {minutes.toFixed(1)} minutes</li>
            ))}
          </ul>
        )}
        <p style={TYPOGRAPHY.secondary}>
          Uses unrounded accepted walk-in dish probabilities and resolved base cook seconds.
          Drink-only orders add zero dish cook work. This is an estimate, not actual waits or
          guaranteed sales; cooking speed and booked contract work are excluded.
        </p>
      </section>

      <section aria-label="Estimated base drink prep minutes per 100 walk-in guests">
        <h4 style={TYPOGRAPHY.subheading}>Estimated base drink prep minutes per 100 walk-in guests</h4>
        <p>{drinkPrepMinutesPer100 === 0
          ? 'No drink prep work: 0.0 minutes'
          : `Total: ${drinkPrepMinutesPer100.toFixed(1)} minutes`}</p>
        <p style={TYPOGRAPHY.secondary}>
          Uses unrounded accepted probabilities for eligible new walk-in drink orders
          (including combined dish-and-drink orders) and canonical base prep seconds. This is
          expected prep work per 100 hypothetical walk-in guests, not a wait; staffing and
          booked contract work are excluded.
        </p>
      </section>

      {state.dishes.length === 0 && (
        <p style={{ ...TYPOGRAPHY.secondary, color: '#666' }}>No dishes yet. Visit the Cookbook to add an owned recipe.</p>
      )}

      {menuDishes.map(({ rawDish, dish, outstandingPortions, backlogCap, atCap }) => {
        const pricing = getDishPricing(dish.cookbookId, dish.quality);
        const refusal = getMenuRefusal(state, dish.id);
        const suggestedPrice = refusal && pricing && !blocked
          && dish.price > pricing.referenceValue
          ? Math.min(pricing.maxPrice, Math.floor(pricing.referenceValue))
          : null;
        const suspended = isMenuItemSuspended(state, 'dish', dish.id);
        const hasCompatibleStation = (state.kitchenStations || []).some(station =>
          isDishCompatibleWithStation(state, dish, station));
        const equipmentName = EQUIPMENT.find(equipment =>
          equipment.id === dish.requiredEquipmentId)?.name || dish.requiredEquipmentId;
        const mastery = dish.cookbookId
          ? getCookbookEntryStatus(state, dish.cookbookId)
          : null;
        const nextDiscovery = dish.cookbookId
          ? getNextCookbookDiscovery(state, dish.cookbookId)
          : null;
        const removalPending = pendingRemoval !== null && pendingRemoval.id === dish.id
          && pendingRemoval.dish === rawDish && !blocked;
        return (
        <article key={dish.id} aria-label={`${dish.name} menu item`} style={{
          background: '#1a1a2e', borderRadius: 8, padding: 12, marginBottom: 8,
          border: '1px solid #0f3460',
        }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, justifyContent: 'space-between', marginBottom: 4 }}>
              <strong style={TYPOGRAPHY.subheading}>{dish.name}</strong>
              {featuredDishId === dish.id && (
                <span style={{ ...TYPOGRAPHY.secondary, color: '#f0a500' }}>
                  Featured for new walk-ins
                </span>
              )}
              {dish.cookbookId != null && <button
                type="button"
                aria-label={`Edit ${dish.name} name`}
                disabled={blocked}
                onClick={() => {
                  if (blocked) return;
                  setPendingRemoval(null);
                  returnFocusRef.current = { current: null, dishId: dish.id };
                  setEditingDishId(dish.id);
                }}
                data-name-editor-trigger={dish.id}
                style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555',
                  padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
              >
                Edit name
              </button>}
              <span style={{ color: '#f0a500' }}>${dish.price} · {dish.prepTime}s cook</span>
          </div>
          {suspended && (
            <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4, color: '#f0a500' }}>
              Suspended for walk-ins
            </div>
          )}
          {!hasCompatibleStation && (
            <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4, color: '#f0a500' }}>
              {dish.requiredEquipmentId == null
                ? 'Kitchen equipment: this dish needs a kitchen station.'
                : `Kitchen equipment: ${equipmentName} — no compatible kitchen station with owned equipment.`}
            </div>
          )}
          <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
            {`Cookbook recipe · ${dish.masteryPerk
              ? `Signature: ${dish.masteryPerk === 'speed' ? 'Quick Service' : 'House Favourite'}`
              : 'No signature chosen'}`}
          </div>
          {mastery && (
            <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
              Mastery progress: {mastery.paidPortions}/{MASTERY_PORTION_THRESHOLD} paid portions (cumulative)
              {mastery.canChoosePerk && <span> · Signature choice available in Cookbook</span>}
            </div>
          )}
          {nextDiscovery && (
            <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
              Next discovery: {nextDiscovery.recipe.name} after {nextDiscovery.remainingPortions} more paid portion{nextDiscovery.remainingPortions === 1 ? '' : 's'}.
            </div>
          )}
          <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
            <span>Quality: {'█'.repeat(dish.quality)}{'░'.repeat(10 - dish.quality)} Lv.{dish.quality}</span>
          </div>
          <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
            <span>Estimated walk-in demand: {demand.dishes.get(dish.id) ?? 0}%</span>
            {' · '}
            <span>Paid today: {getMenuSalesCount(state, 'dish', dish.id)}</span>
          </div>
          <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
            Outstanding portions: {outstandingPortions}
          </div>
          <DishBacklogCapInput
            name={dish.name}
            cap={backlogCap}
            outstanding={outstandingPortions}
            reached={atCap}
            disabled={blocked}
            onApply={cap => mutate({ type: 'SET_DISH_BACKLOG_CAP', id: dish.id, cap })}
            onClear={() => mutate({ type: 'SET_DISH_BACKLOG_CAP', id: dish.id, cap: null })}
          />
          <MenuSalesThresholdInput
            name={dish.name}
            threshold={getMenuItemSalesThreshold(state, 'dish', dish.id)}
            reached={isMenuItemSalesThresholdReached(state, 'dish', dish.id)}
            disabled={blocked}
            onApply={threshold => mutate({
              type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: dish.id, threshold,
            })}
            onClear={() => mutate({
              type: 'SET_MENU_SALES_THRESHOLD', kind: 'dish', id: dish.id, threshold: null,
            })}
          />
          <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
            <span>{grossSalesLabel(state, 'dish', dish.id)}</span>
          </div>
          <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 8 }}>
            <span>Popularity: {dish.popularity}%</span>
          </div>
          {refusal && (
            <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
              {`${refusal.count} guest${refusal.count === 1 ? '' : 's'} declined for poor value today · last declined at $${refusal.lastPrice}.`}
            </div>
          )}
          <MenuPriceInput
            price={dish.price}
            label={`${dish.name} price`}
            disabled={blocked}
            minPrice={pricing.minPrice}
            maxPrice={pricing.maxPrice}
            pricingKey={`${dish.cookbookId}:${dish.quality}:${pricing.referenceValue}`}
            suggestedPrice={suggestedPrice}
            onCommit={price => mutate({ type: 'UPDATE_DISH', id: dish.id, changes: { price } })}
            getPreviewPresentation={price => createMenuPricePreviewPresentation({
              state, kind: 'dish', id: dish.id, name: dish.name, price,
              currentGrossPer100: analysis.expectedGrossPer100,
              currentAffordabilityByTier: analysis.affordabilityByTier,
              currentAnalysis: analysis,
            })}
            renderControlRow={(priceInput, priceSuggestion) => (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {priceInput}
                {priceSuggestion}
                <button
                  aria-label={`Upgrade ${dish.name} quality ($${MENU_QUALITY_COST})`}
                  onClick={() => mutate({ type: 'UPGRADE_DISH_QUALITY', id: dish.id })}
                  disabled={blocked || dish.quality >= 10 || !canPay(MENU_QUALITY_COST)}
                  style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
                >
                  + Quality (${MENU_QUALITY_COST})
                </button>
                <button
                  aria-label={`${suspended ? 'Resume' : 'Suspend'} ${dish.name} for walk-ins`}
                  aria-pressed={suspended}
                  disabled={blocked}
                  onClick={() => mutate({ type: 'SET_MENU_ITEM_SUSPENDED', kind: 'dish', id: dish.id, suspended: !suspended })}
                  style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
                >
                  {suspended ? 'Resume' : 'Suspend'}
                </button>
                <button
                  aria-label={`Remove ${dish.name} from menu`}
                  disabled={blocked}
                  onClick={event => {
                    if (blocked) return;
                    if (dish.cookbookId == null) {
                      setPendingRemoval({ id: dish.id, dish: rawDish, trigger: event.currentTarget });
                    } else {
                      mutate({ type: 'REMOVE_DISH', id: dish.id });
                      cookbookButtonRef.current?.focus();
                    }
                  }}
                  style={{ ...TYPOGRAPHY.control, background: '#633', color: '#d44', border: '1px solid #844', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
                >
                  Remove
                </button>
                {removalPending && (
                  <div
                    role="region"
                    aria-label={`Remove ${dish.name}? This permanently deletes its recipe.`}
                    onKeyDown={handleRemovalKeyDown}
                    style={{ ...TYPOGRAPHY.secondary, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, width: '100%', border: '1px solid #844', borderRadius: 4, padding: '6px 8px' }}
                  >
                    <p style={{ margin: 0, flex: '1 1 240px' }}>
                      Removing this custom dish permanently deletes its recipe. Suspend it instead to stop new walk-in orders without deleting it.
                    </p>
                    <button
                      autoFocus
                      onClick={cancelRemoval}
                      style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
                    >
                      Cancel
                    </button>
                    <button
                      onClick={confirmRemoval}
                      style={{ ...TYPOGRAPHY.control, background: '#633', color: '#d44', border: '1px solid #844', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
                    >
                      Confirm remove {dish.name}
                    </button>
                  </div>
                )}
              </div>
            )}
          />
        </article>
        );
      })}

      <h4 style={{ ...TYPOGRAPHY.subheading, color: '#f0a500', margin: '16px 0 8px' }}>Drinks</h4>
      {DRINKS.map(drink => {
        const unlocked = unlockedDrinkIds.includes(drink.id);
        const resolvedDrink = unlocked ? getResolvedDrink(state, drink.id) : null;
        const suspended = resolvedDrink ? isMenuItemSuspended(state, 'drink', resolvedDrink.id) : false;
        const previewSelected = previewDrinkId === drink.id;

        return (
          <article key={drink.id} aria-label={`${drink.name} menu item`} style={{
            background: '#1a1a2e', borderRadius: 8, padding: 12, marginBottom: 8,
            border: '1px solid #0f3460',
          }}>
            {resolvedDrink ? (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'space-between', marginBottom: 4 }}>
                  <strong style={TYPOGRAPHY.subheading}>{resolvedDrink.name}</strong>
                  <span style={{ color: '#f0a500' }}>
                    ${resolvedDrink.price} · {resolvedDrink.prepTime}s prep
                  </span>
                </div>
                {suspended && (
                  <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4, color: '#f0a500' }}>
                    Suspended for walk-ins
                  </div>
                )}
                <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
                  <span>
                    Quality: {'█'.repeat(resolvedDrink.quality)}{'░'.repeat(10 - resolvedDrink.quality)} Lv.{resolvedDrink.quality}
                  </span>
                </div>
                <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
                  <span>Estimated walk-in demand: {demand.drinks.get(resolvedDrink.id) ?? 0}%</span>
                  {' · '}
                  <span>Paid today: {getMenuSalesCount(state, 'drink', resolvedDrink.id)}</span>
                </div>
                <MenuSalesThresholdInput
                  name={resolvedDrink.name}
                  threshold={getMenuItemSalesThreshold(state, 'drink', resolvedDrink.id)}
                  reached={isMenuItemSalesThresholdReached(state, 'drink', resolvedDrink.id)}
                  disabled={blocked}
                  onApply={threshold => mutate({
                    type: 'SET_MENU_SALES_THRESHOLD', kind: 'drink',
                    id: resolvedDrink.id, threshold,
                  })}
                  onClear={() => mutate({
                    type: 'SET_MENU_SALES_THRESHOLD', kind: 'drink',
                    id: resolvedDrink.id, threshold: null,
                  })}
                />
                <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 4 }}>
                  <span>{grossSalesLabel(state, 'drink', resolvedDrink.id)}</span>
                </div>
                <div style={{ ...TYPOGRAPHY.secondary, marginBottom: 8 }}>
                  <span>Popularity: {resolvedDrink.popularity}%</span>
                </div>
                <MenuPriceInput
                  price={resolvedDrink.price}
                  label={`${resolvedDrink.name} price`}
                  disabled={blocked}
                  onCommit={price => mutate({
                    type: 'UPDATE_DRINK', id: resolvedDrink.id,
                    changes: { price },
                  })}
                  getPreviewPresentation={price => createMenuPricePreviewPresentation({
                    state, kind: 'drink', id: resolvedDrink.id, name: resolvedDrink.name,
                    price, currentGrossPer100: analysis.expectedGrossPer100,
                    currentAffordabilityByTier: analysis.affordabilityByTier,
                    currentAnalysis: analysis,
                  })}
                  renderControlRow={priceInput => (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {priceInput}
                      <button
                        aria-label={`Upgrade ${resolvedDrink.name} quality ($${MENU_QUALITY_COST})`}
                        onClick={() => mutate({ type: 'UPGRADE_DRINK_QUALITY', id: resolvedDrink.id })}
                        disabled={blocked || resolvedDrink.quality >= 10 || !canPay(MENU_QUALITY_COST)}
                        style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
                      >
                        + Quality (${MENU_QUALITY_COST})
                      </button>
                      <button
                        aria-label={`${suspended ? 'Resume' : 'Suspend'} ${resolvedDrink.name} for walk-ins`}
                        aria-pressed={suspended}
                        disabled={blocked}
                        onClick={() => mutate({
                          type: 'SET_MENU_ITEM_SUSPENDED', kind: 'drink',
                          id: resolvedDrink.id, suspended: !suspended,
                        })}
                        style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
                      >
                        {suspended ? 'Resume' : 'Suspend'}
                      </button>
                    </div>
                  )}
                />
              </>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={TYPOGRAPHY.subheading}>{drink.name}</strong>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      aria-label={`Preview ${drink.name} unlock impact`}
                      aria-pressed={previewSelected}
                      onClick={() => setPreviewDrinkId(current =>
                        current === drink.id ? null : drink.id)}
                      style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc',
                        border: '1px solid #555', padding: '4px 10px', borderRadius: 4,
                        cursor: 'pointer' }}
                    >
                      Preview unlock impact
                    </button>
                    <button
                      type="button"
                      onClick={() => mutate({ type: 'UNLOCK_DRINK', id: drink.id })}
                      disabled={blocked || !canPay(drink.unlockCost)}
                      style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
                    >
                      Unlock {drink.name} (${drink.unlockCost})
                    </button>
                  </div>
                </div>
                <div style={{ ...TYPOGRAPHY.secondary, marginTop: 4 }}>
                  Price: ${drink.price} · Base prep: {drink.prepTime}s · Popularity: {drink.popularity}%
                </div>
                {previewSelected && previewProjection && (
                  <section
                    aria-label={`${drink.name} unlock preview`}
                    style={{ ...TYPOGRAPHY.secondary, marginTop: 8, padding: 8,
                      border: '1px solid #444', borderRadius: 4 }}
                  >
                    <p style={{ ...TYPOGRAPHY.secondary, margin: '0 0 4px' }}>
                      One-time unlock cost: ${drink.unlockCost}
                    </p>
                    <p style={{ ...TYPOGRAPHY.secondary, margin: '0 0 4px' }}>
                      Expected whole-menu gross per 100 hypothetical walk-in guests:
                    </p>
                    <p style={{ ...TYPOGRAPHY.secondary, margin: '0 0 4px' }}>
                      Current:{' '}
                      <output aria-label="Current expected whole-menu gross per 100 hypothetical walk-in guests">
                        ${analysis.expectedGrossPer100.toFixed(2)}
                      </output>
                      {' → Projected: '}
                      <output aria-label="Projected expected whole-menu gross per 100 hypothetical walk-in guests">
                        ${previewProjection.analysis.expectedGrossPer100.toFixed(2)}
                      </output>
                    </p>
                    <p style={{ ...TYPOGRAPHY.secondary, margin: '0 0 4px' }}>
                      Expected total base drink prep per 100 hypothetical walk-in guests:{' '}
                      Current: {drinkPrepMinutesPer100.toFixed(1)} → Projected:{' '}
                      {previewDrinkPrepMinutesPer100.toFixed(1)} minutes
                    </p>
                    <p style={{ ...TYPOGRAPHY.secondary, margin: '0 0 4px' }}>
                      Expected gross is not profit; forecasts include new walk-in guests only,
                      {' '}exclude booked contracts, and are not guaranteed purchases.
                    </p>
                    <p style={{ ...TYPOGRAPHY.secondary, margin: 0 }}>
                      Base prep work only, not a wait; staffing and booked contract work are excluded.
                    </p>
                  </section>
                )}
              </>
            )}
          </article>
        );
      })}
    </div>
  );
}
