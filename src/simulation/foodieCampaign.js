// Matched paid-receipt calibration is recorded in foodieCampaignCalibration.test.js.
export const FOODIE_CAMPAIGN_FEE = 25;
export const FOODIE_CAMPAIGN_DURATION_SECONDS = 24 * 60 * 60;

export function isFoodieCampaignActive(restaurant, gameTime = restaurant?.gameTime) {
  return Number.isFinite(gameTime)
    && Number.isFinite(restaurant?.foodieCampaignExpiresAt)
    && gameTime < restaurant.foodieCampaignExpiresAt;
}

export function purchaseFoodieCampaign(state) {
  const restaurant = state?.restaurant;
  if (!restaurant || typeof restaurant !== 'object' || Array.isArray(restaurant)) return state;
  const gameTime = restaurant.gameTime;
  if (!Number.isFinite(gameTime) || gameTime < 0
    || !Number.isFinite(restaurant.funds) || restaurant.funds < FOODIE_CAMPAIGN_FEE
    || isFoodieCampaignActive(restaurant, gameTime)) return state;

  return {
    ...state,
    restaurant: {
      ...restaurant,
      funds: restaurant.funds - FOODIE_CAMPAIGN_FEE,
      foodieCampaignExpiresAt: gameTime + FOODIE_CAMPAIGN_DURATION_SECONDS,
    },
  };
}
