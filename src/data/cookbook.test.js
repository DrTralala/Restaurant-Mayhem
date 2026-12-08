import { describe, expect, it } from 'vitest';
import { COOKBOOK_RECIPES, getCookbookRecipe, MASTERY_PORTION_THRESHOLD } from './cookbook';
import { DRINKS } from './drinks';
import { BASES, BASE_EQUIPMENT_MAP, METHODS } from './recipes';

describe('authored catalogue', () => {
  it('keeps canonical purchase costs separate from menu prices', () => {
    expect(COOKBOOK_RECIPES.map(({ id, purchaseCost, price }) => [id, purchaseCost, price])).toEqual([
      ['toast', 0, 12],
      ['cheese-toast', 75, 14],
      ['cinnamon-toast', 150, 18],
      ['roast-vegetables', 150, 18],
      ['baked-eggs', 175, 15],
      ['baked-potato', 250, 22],
      ['fries', 100, 10],
      ['shoestring-fries', 100, 8],
      ['fried-chicken', 250, 20],
      ['gazpacho', 125, 16],
      ['cucumber-soup', 125, 11],
      ['fish-bisque', 225, 20],
      ['coffee-jelly', 150, 12],
      ['espresso-biscuit', 150, 8],
      ['affogato', 250, 22],
    ]);
  });

  it('provides the fifteen deterministic equipment and discovery choices', () => {
    expect(COOKBOOK_RECIPES.map(({ id, base, method, requiredEquipmentId, prepTime, popularity, price }) =>
      [id, base, method, requiredEquipmentId, prepTime, popularity, price])).toEqual([
      ['toast', 'Bread', 'Toasted', 'eq1', 60, 50, 12],
      ['cheese-toast', 'Cheese', 'Toasted', 'eq1', 90, 65, 14],
      ['cinnamon-toast', 'Bread', 'Toasted', 'eq1', 120, 80, 18],
      ['roast-vegetables', 'Vegetables', 'Roasted', 'eq2', 150, 70, 18],
      ['baked-eggs', 'Eggs', 'Baked', 'eq2', 120, 60, 15],
      ['baked-potato', 'Potato', 'Baked', 'eq2', 210, 82, 22],
      ['fries', 'Potato', 'Fried', 'eq3', 105, 55, 10],
      ['shoestring-fries', 'Potato', 'Fried', 'eq3', 70, 45, 8],
      ['fried-chicken', 'Chicken', 'Fried', 'eq3', 165, 78, 20],
      ['gazpacho', 'Vegetables', 'Blended', 'eq4', 75, 55, 16],
      ['cucumber-soup', 'Vegetables', 'Blended', 'eq4', 50, 45, 11],
      ['fish-bisque', 'Fish', 'Blended', 'eq4', 135, 68, 20],
      ['coffee-jelly', 'Coffee', 'Brewed', 'eq5', 90, 45, 12],
      ['espresso-biscuit', 'Coffee', 'Brewed', 'eq5', 60, 35, 8],
      ['affogato', 'Coffee', 'Brewed', 'eq5', 180, 70, 22],
    ]);
    expect(getCookbookRecipe('gazpacho').requirements).toEqual([{ type: 'equipment', equipmentId: 'eq4' }]);
    expect(getCookbookRecipe('cucumber-soup')).toMatchObject({ name: 'Cucumber Soup',
      base: 'Vegetables', method: 'Blended', requiredEquipmentId: 'eq4', prepTime: 50,
      popularity: 45, price: 11, purchaseCost: 125, quality: 1, cuisine: 'generic',
      requirements: [
        { type: 'equipment', equipmentId: 'eq4' },
        { type: 'paidPortions', cookbookId: 'gazpacho', count: 3 },
      ] });
    expect(getCookbookRecipe('fish-bisque')).toMatchObject({ name: 'Fish Bisque', base: 'Fish',
      method: 'Blended', requiredEquipmentId: 'eq4', prepTime: 135, popularity: 68,
      price: 20, quality: 1, cuisine: 'generic', requirements: [
        { type: 'equipment', equipmentId: 'eq4' },
        { type: 'paidPortions', cookbookId: 'gazpacho', count: 5 },
      ] });
    expect(getCookbookRecipe('shoestring-fries')).toMatchObject({ name: 'Shoestring Fries',
      base: 'Potato', method: 'Fried', requiredEquipmentId: 'eq3', prepTime: 70, popularity: 45,
      price: 8, purchaseCost: 100, quality: 1, cuisine: 'generic', requirements: [
        { type: 'equipment', equipmentId: 'eq3' },
        { type: 'paidPortions', cookbookId: 'fries', count: 3 },
      ] });
    expect(getCookbookRecipe('cinnamon-toast')).toMatchObject({ name: 'Cinnamon Toast', base: 'Bread',
      method: 'Toasted', requiredEquipmentId: 'eq1', prepTime: 120, popularity: 80,
      price: 18, purchaseCost: 150, quality: 1, cuisine: 'generic', requirements: [
        { type: 'paidPortions', cookbookId: 'cheese-toast', count: 3 },
      ] });
    expect(getCookbookRecipe('baked-eggs')).toMatchObject({ name: 'Baked Eggs', base: 'Eggs',
      method: 'Baked', requiredEquipmentId: 'eq2', prepTime: 120, popularity: 60,
      price: 15, quality: 1, cuisine: 'generic', requirements: [
        { type: 'equipment', equipmentId: 'eq2' },
        { type: 'paidPortions', cookbookId: 'roast-vegetables', count: 3 },
      ] });
    expect(getCookbookRecipe('coffee-jelly')).toMatchObject({ name: 'Coffee Jelly', base: 'Coffee',
      method: 'Brewed', requiredEquipmentId: 'eq5', prepTime: 90, popularity: 45,
      price: 12, purchaseCost: 150, quality: 1, cuisine: 'generic', requirements: [
        { type: 'equipment', equipmentId: 'eq5' },
      ] });
    expect(getCookbookRecipe('espresso-biscuit')).toMatchObject({ name: 'Espresso Biscuit',
      base: 'Coffee', method: 'Brewed', requiredEquipmentId: 'eq5', prepTime: 60,
      popularity: 35, price: 8, purchaseCost: 150, quality: 1, cuisine: 'generic', requirements: [
        { type: 'equipment', equipmentId: 'eq5' },
        { type: 'paidPortions', cookbookId: 'coffee-jelly', count: 3 },
      ] });
    expect(getCookbookRecipe('affogato')).toMatchObject({ name: 'Affogato', base: 'Coffee',
      method: 'Brewed', requiredEquipmentId: 'eq5', prepTime: 180, popularity: 70,
      price: 22, purchaseCost: 250, quality: 1, cuisine: 'generic', requirements: [
        { type: 'equipment', equipmentId: 'eq5' },
        { type: 'paidPortions', cookbookId: 'coffee-jelly', count: 5 },
      ] });
    expect(BASES).toContain('Coffee');
    expect(DRINKS.map(drink => drink.id)).not.toContain('coffee-jelly');
    expect(DRINKS.map(drink => drink.id)).not.toContain('affogato');
    expect(DRINKS.find(drink => drink.id === 'coffee').requiredEquipmentId).toBeNull();
    expect(MASTERY_PORTION_THRESHOLD).toBe(15);
    expect(getCookbookRecipe('missing')).toBeNull();
    expect(getCookbookRecipe('toString')).toBeNull();
    expect(Object.isFrozen(COOKBOOK_RECIPES)).toBe(true);
    for (const recipe of COOKBOOK_RECIPES) {
      expect(recipe).toMatchObject({ quality: 1, cuisine: 'generic' });
      expect(BASES).toContain(recipe.base);
      expect(METHODS).toContain(recipe.method);
      expect(BASE_EQUIPMENT_MAP[recipe.method]).toBe(recipe.requiredEquipmentId);
      expect(Object.isFrozen(recipe)).toBe(true);
      expect(Object.isFrozen(recipe.requirements)).toBe(true);
      recipe.requirements.forEach(requirement => expect(Object.isFrozen(requirement)).toBe(true));
    }
  });
});
