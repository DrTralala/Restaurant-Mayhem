export const MASTERY_PORTION_THRESHOLD = 15;

const equipment = equipmentId => ({ type: 'equipment', equipmentId });
const portions = (cookbookId, count) => ({ type: 'paidPortions', cookbookId, count });

export const COOKBOOK_RECIPES = Object.freeze([
  { id: 'toast', name: 'Toasted Bread', base: 'Bread', method: 'Toasted', requiredEquipmentId: 'eq1',
    prepTime: 60, popularity: 50, price: 12, purchaseCost: 0, requirements: [] },
  { id: 'cheese-toast', name: 'Cheese Toast', base: 'Cheese', method: 'Toasted', requiredEquipmentId: 'eq1',
    prepTime: 90, popularity: 65, price: 14, purchaseCost: 75, requirements: [portions('toast', 3)] },
  { id: 'cinnamon-toast', name: 'Cinnamon Toast', base: 'Bread', method: 'Toasted', requiredEquipmentId: 'eq1',
    prepTime: 120, popularity: 80, price: 18, purchaseCost: 150, requirements: [portions('cheese-toast', 3)] },
  { id: 'roast-vegetables', name: 'Roast Vegetables', base: 'Vegetables', method: 'Roasted', requiredEquipmentId: 'eq2',
    prepTime: 150, popularity: 70, price: 18, purchaseCost: 150, requirements: [equipment('eq2')] },
  { id: 'baked-eggs', name: 'Baked Eggs', base: 'Eggs', method: 'Baked', requiredEquipmentId: 'eq2',
    prepTime: 120, popularity: 60, price: 15, purchaseCost: 175,
    requirements: [equipment('eq2'), portions('roast-vegetables', 3)] },
  { id: 'baked-potato', name: 'Baked Potato', base: 'Potato', method: 'Baked', requiredEquipmentId: 'eq2',
    prepTime: 210, popularity: 82, price: 22, purchaseCost: 250,
    requirements: [equipment('eq2'), portions('roast-vegetables', 5)] },
  { id: 'fries', name: 'Crispy Fries', base: 'Potato', method: 'Fried', requiredEquipmentId: 'eq3',
    prepTime: 105, popularity: 55, price: 10, purchaseCost: 100, requirements: [equipment('eq3')] },
  { id: 'shoestring-fries', name: 'Shoestring Fries', base: 'Potato', method: 'Fried', requiredEquipmentId: 'eq3',
    prepTime: 70, popularity: 45, price: 8, purchaseCost: 100,
    requirements: [equipment('eq3'), portions('fries', 3)] },
  { id: 'fried-chicken', name: 'Fried Chicken', base: 'Chicken', method: 'Fried', requiredEquipmentId: 'eq3',
    prepTime: 165, popularity: 78, price: 20, purchaseCost: 250,
    requirements: [equipment('eq3'), portions('fries', 5)] },
  { id: 'gazpacho', name: 'Gazpacho', base: 'Vegetables', method: 'Blended', requiredEquipmentId: 'eq4',
    prepTime: 75, popularity: 55, price: 16, purchaseCost: 125, requirements: [equipment('eq4')] },
  { id: 'cucumber-soup', name: 'Cucumber Soup', base: 'Vegetables', method: 'Blended', requiredEquipmentId: 'eq4',
    prepTime: 50, popularity: 45, price: 11, purchaseCost: 125,
    requirements: [equipment('eq4'), portions('gazpacho', 3)] },
  { id: 'fish-bisque', name: 'Fish Bisque', base: 'Fish', method: 'Blended', requiredEquipmentId: 'eq4',
    prepTime: 135, popularity: 68, price: 20, purchaseCost: 225,
    requirements: [equipment('eq4'), portions('gazpacho', 5)] },
  { id: 'coffee-jelly', name: 'Coffee Jelly', base: 'Coffee', method: 'Brewed', requiredEquipmentId: 'eq5',
    prepTime: 90, popularity: 45, price: 12, purchaseCost: 150, requirements: [equipment('eq5')] },
  { id: 'espresso-biscuit', name: 'Espresso Biscuit', base: 'Coffee', method: 'Brewed', requiredEquipmentId: 'eq5',
    prepTime: 60, popularity: 35, price: 8, purchaseCost: 150,
    requirements: [equipment('eq5'), portions('coffee-jelly', 3)] },
  { id: 'affogato', name: 'Affogato', base: 'Coffee', method: 'Brewed', requiredEquipmentId: 'eq5',
    prepTime: 180, popularity: 70, price: 22, purchaseCost: 250,
    requirements: [equipment('eq5'), portions('coffee-jelly', 5)] },
].map(recipe => Object.freeze({
  ...recipe, quality: 1, cuisine: 'generic',
  requirements: Object.freeze(recipe.requirements.map(requirement => Object.freeze(requirement))),
})));

export function getCookbookRecipe(cookbookId) {
  return COOKBOOK_RECIPES.find(recipe => recipe.id === cookbookId) || null;
}
