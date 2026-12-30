import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { formPart, pb, startAnyListStandIn } from './anylist-stand-in.js';
import { createMockServer } from './tools/helpers.js';
import { registerAllTools } from '../src/tools/index.js';

process.env.HOME = mkdtempSync(path.join(tmpdir(), 'anylist-mcp-home-'));
const { default: AnyListClient } = await import('../src/anylist-client.js');

// Runs the real client against a stand-in that applies the operations it is
// sent, so each test checks what AnyList would hold afterwards.
describe('edits and undo', () => {
  let standIn, client, call, account, clock = 100;
  const list = () => standIn.userData.shoppingListsResponse.newLists[0];
  const item = (name) => list().items.find((i) => i.name === name);
  const recipes = () => standIn.userData.recipeDataResponse;
  const calendar = () => standIn.userData.mealPlanningCalendarResponse;

  const quantityOf = (name) => item(name)?.quantityPb?.rawQuantity ?? '';
  const seed = (...items) => {
    list().items = items.map((i) => ({ identifier: `id-${i.name}`, listId: 'groceries', checked: false, ...i }));
    list().timestamp = ++clock;
  };

  function applyListOperations(body) {
    for (const op of pb.PBListOperationList.decode(formPart(body, 'operations')).operations) {
      const { handlerId } = op.metadata;
      const index = list().items.findIndex((i) => i.identifier === op.listItemId);
      if (handlerId === 'add-shopping-list-item') list().items.push(op.listItem);
      else if (index === -1) continue;
      else if (handlerId === 'remove-shopping-list-item') list().items.splice(index, 1);
      else {
        const target = list().items[index];
        if (handlerId === 'set-list-item-checked') target.checked = op.updatedValue === 'y';
        if (handlerId === 'set-list-item-details') target.details = op.updatedValue;
        // As the real AnyList does, ignore set-list-item-quantity and update-list-item.
        if (handlerId === 'set-list-item-quantity-v2') {
          target.quantityPb = op.listItem.quantityPb;
          target.deprecatedQuantity = op.listItem.deprecatedQuantity;
        }
        if (handlerId === 'set-item-quantity-should-override-ingredient-quantity') {
          target.itemQuantityShouldOverrideIngredientQuantity = op.listItem.itemQuantityShouldOverrideIngredientQuantity;
        }
        if (handlerId === 'add-list-item-store-id') target.storeIds = [...(target.storeIds || []), op.updatedValue];
        if (handlerId === 'remove-list-item-store-id') target.storeIds = target.storeIds.filter((s) => s !== op.updatedValue);
      }
    }
    list().timestamp = ++clock;
  }

  function applyRecipeOperations(body) {
    for (const op of pb.PBRecipeOperationList.decode(formPart(body, 'operations')).operations) {
      if (!op.recipe) continue;
      const kept = recipes().recipes.filter((r) => r.identifier !== op.recipe.identifier);
      const refused = standIn.retiredIds?.has(op.recipe.identifier);
      recipes().recipes = op.metadata.handlerId === 'save-recipe' && !refused ? [...kept, op.recipe] : kept;
    }
    recipes().allRecipesCollection = { identifier: 'all', recipeIds: recipes().recipes.map((r) => r.identifier) };
    recipes().timestamp = ++clock;
  }

  function applyCalendarOperations(body) {
    for (const op of pb.PBCalendarOperationList.decode(formPart(body, 'operations')).operations) {
      const kept = calendar().events.filter((e) => e.identifier !== op.updatedEvent.identifier);
      calendar().events = op.metadata.handlerId === 'delete-event' ? kept : [...kept, op.updatedEvent];
    }
  }

  before(async () => {
    standIn = await startAnyListStandIn();
    standIn.respond = (request, res) => {
      const apply = {
        '/data/shopping-lists/update': applyListOperations,
        '/data/user-recipe-data/update': applyRecipeOperations,
        '/data/meal-planning-calendar/update': applyCalendarOperations,
      }[request.url];
      if (!apply || standIn.ignoreWrites) return false;
      apply(request.body);
      res.end('');
      return true;
    };
    standIn.userData.shoppingListsResponse.listResponses = [{
      listId: 'groceries', isFullSync: true, stores: [{ identifier: 'coles', listId: 'groceries', name: 'Coles' }],
    }];
    Object.assign(calendar(), { responseVersion: 1, isFullSync: true, events: [] });
  });
  after(async () => {
    await standIn.close();
    rmSync(process.env.HOME, { recursive: true, force: true });
  });

  const newClient = () => new AnyListClient({
    username: account, password: 'pw', defaultListName: 'Groceries',
    storageDir: mkdtempSync(path.join(tmpdir(), 'anylist-edits-test-')),
  });

  let accounts = 0;
  beforeEach(() => {
    account = `user${++accounts}@example.com`; // each test starts with no history
    seed();
    client = newClient();
    const { server, handlers } = createMockServer();
    registerAllTools(server, async () => client);
    call = async (tool, params = {}) => {
      const result = await handlers[tool](params);
      return { text: result.content[0].text, isError: Boolean(result.isError) };
    };
  });
  afterEach(async () => {
    standIn.ignoreWrites = false;
    standIn.retiredIds = null;
    await client.disconnect();
    rmSync(client._storageDir, { recursive: true, force: true });
  });

  const undo = async () => {
    const result = await call('undo_last_change');
    assert.ok(!result.isError, result.text);
    return result.text;
  };

  describe('quantities', () => {
    it('changes what the apps show, keeps every other field, and undoes', async () => {
      seed({
        name: 'Flour', quantityPb: { rawQuantity: '500 g', amount: '500', unit: 'g' }, details: 'plain',
        photoIds: ['photo'], prices: [{ amount: 2.5, storeId: 'coles' }], rawIngredient: '500 g flour', recipeId: 'cake',
        ingredients: [{ recipeId: 'cake', recipeName: 'Cake', ingredient: { name: 'flour', quantity: '500 g' } }],
      });
      const result = await call('shopping', { action: 'set_quantity', name: 'flour', quantity: '1.5 kg' });
      assert.match(result.text, /Changed "Flour".*from 500 g to 1\.5 kg/);
      const saved = item('Flour');
      assert.deepEqual([saved.quantityPb.rawQuantity, saved.quantityPb.amount, saved.quantityPb.unit], ['1.5 kg', '1.5', 'kg']);
      assert.equal(saved.itemQuantityShouldOverrideIngredientQuantity, true);
      assert.deepEqual([saved.details, saved.photoIds[0], saved.prices[0].amount, saved.recipeId], ['plain', 'photo', 2.5, 'cake']);
      assert.equal(saved.ingredients[0].recipeName, 'Cake');

      await undo();
      assert.equal(quantityOf('Flour'), '500 g');
    });

    it('says so when AnyList ignores the change', async () => {
      seed({ name: 'Milk' });
      standIn.ignoreWrites = true;
      const result = await call('shopping', { action: 'set_quantity', name: 'Milk', quantity: 3 });
      assert.equal(result.isError, true);
      assert.match(result.text, /didn't keep the new quantity/);
    });
  });

  describe('adding an item already on the list', () => {
    it('leaves its quantity alone when none is given', async () => {
      seed({ name: 'Milk', quantityPb: { rawQuantity: '2 L' } });
      const result = await call('shopping', { action: 'add_item', name: 'milk' });
      assert.match(result.text, /already on list "Groceries"; nothing changed/);
      assert.equal(quantityOf('Milk'), '2 L');
      assert.equal(list().items.length, 1);
    });

    it('updates the quantity when one is given', async () => {
      seed({ name: 'Milk', quantityPb: { rawQuantity: '2 L' } });
      const result = await call('shopping', { action: 'add_item', name: 'Milk', quantity: '3 L' });
      assert.match(result.text, /changed its quantity from 2 L to 3 L/);
      assert.equal(quantityOf('Milk'), '3 L');
      await undo();
      assert.equal(quantityOf('Milk'), '2 L');
    });

    it('unticks an old one, dropping its old quantity, and undoes both', async () => {
      seed({ name: 'Eggs', checked: true, quantityPb: { rawQuantity: '12' }, details: 'free range' });
      const result = await call('shopping', { action: 'add_item', name: 'Eggs' });
      assert.match(result.text, /back to list "Groceries"/);
      assert.deepEqual([item('Eggs').checked, quantityOf('Eggs'), item('Eggs').details], [false, '', 'free range']);
      await undo();
      assert.deepEqual([item('Eggs').checked, quantityOf('Eggs')], [true, '12']);
    });
  });

  describe('undo', () => {
    it('restores a deleted item with all its details', async () => {
      seed({ name: 'Cheese', quantityPb: { rawQuantity: '200 g' }, details: 'aged', photoIds: ['p'], storeIds: ['coles'] });
      await call('shopping', { action: 'delete_item', name: 'cheese' });
      assert.equal(list().items.length, 0);
      assert.match(await undo(), /Undone: deleting "Cheese"/);
      assert.deepEqual(
        [quantityOf('Cheese'), item('Cheese').details, item('Cheese').photoIds[0], item('Cheese').storeIds[0]],
        ['200 g', 'aged', 'p', 'coles'],
      );
    });

    it('reverses a whole batch, leaving what was there before', async () => {
      seed({ name: 'Milk', quantityPb: { rawQuantity: '1 L' } }, { name: 'Tea' });
      await call('shopping', { action: 'add_items', items: ['Bread', { name: 'Milk', quantity: '2 L' }, 'Jam', 'Tea'] });
      assert.equal(list().items.length, 4);
      await undo();
      assert.deepEqual(list().items.map((i) => i.name), ['Milk', 'Tea']);
      assert.equal(quantityOf('Milk'), '1 L');
    });

    it('steps back one change at a time, then says there is nothing left', async () => {
      seed({ name: 'Rice' });
      await call('shopping', { action: 'check_item', name: 'Rice' });
      await call('shopping', { action: 'set_item_store', name: 'Rice', store_name: 'Coles' });
      assert.deepEqual([item('Rice').checked, item('Rice').storeIds], [true, ['coles']]);
      assert.match(await undo(), /setting the store.*change before that was: checking off "Rice"/);
      assert.deepEqual([item('Rice').checked, item('Rice').storeIds], [true, []]);
      await undo();
      assert.equal(item('Rice').checked, false);
      assert.match(await undo(), /Nothing to undo/);
    });

    it('works after the session that made the change has closed', async () => {
      seed({ name: 'Salt' });
      await call('shopping', { action: 'delete_item', name: 'Salt' });
      await client.disconnect();
      client = newClient();
      await undo();
      assert.ok(item('Salt'));
    });

    it("never reaches another account's changes", async () => {
      seed({ name: 'Salt' });
      await call('shopping', { action: 'delete_item', name: 'Salt' });
      await client.disconnect();
      account = 'someone-else@example.com';
      client = newClient();
      assert.match(await undo(), /Nothing to undo/);
    });

    it('reports an item that has since gone from the list', async () => {
      await call('shopping', { action: 'add_item', name: 'Figs' });
      seed();
      client.client._userDataStale = true;
      const result = await call('undo_last_change');
      assert.equal(result.isError, true);
      assert.match(result.text, /no longer on the list/);
    });

    it('puts back only the recipe fields that were changed', async () => {
      await call('recipes', { action: 'create', name: 'Soup', steps: ['Boil'], servings: '2', ingredients: [{ name: 'Leeks', quantity: '3' }] });
      await call('recipes', { action: 'update', name: 'Soup', servings: '5', steps: ['Simmer'] });
      recipes().recipes[0].photoIds = ['added-in-the-app'];
      recipes().timestamp = ++clock;
      client.client._userDataStale = true;
      await undo();
      const [soup] = recipes().recipes;
      assert.deepEqual([soup.servings, soup.preparationSteps, soup.photoIds], ['2', ['Boil'], ['added-in-the-app']]);
      assert.equal(soup.ingredients[0].name, 'Leeks');
      await undo();
      assert.equal(recipes().recipes.length, 0);
    });

    for (const retired of [false, true]) {
      it(`restores a deleted recipe${retired ? ' under a new id if AnyList refuses the old one' : ''}`, async () => {
        await call('recipes', { action: 'create', name: 'Pie', steps: ['Bake'] });
        const { identifier } = recipes().recipes[0];
        await call('recipes', { action: 'delete', name: 'Pie' });
        assert.equal(recipes().recipes.length, 0);
        if (retired) standIn.retiredIds = new Set([identifier]);
        await undo();
        assert.deepEqual(recipes().recipes.map((r) => [r.name, r.preparationSteps[0]]), [['Pie', 'Bake']]);
        assert.equal(recipes().recipes[0].identifier === identifier, !retired);
      });
    }

    it('reverses meal plan changes', async () => {
      await call('meal_plan', { action: 'create_event', date: '2027-01-05', title: 'Tacos' });
      const [event] = calendar().events;
      await call('meal_plan', { action: 'delete_event', event_id: event.identifier });
      assert.equal(calendar().events.length, 0);
      await undo();
      assert.deepEqual(calendar().events.map((e) => [e.title, e.date]), [['Tacos', '2027-01-05']]);
      await call('meal_plan', { action: 'create_event', date: '2027-01-06', title: 'Curry' });
      await undo();
      assert.deepEqual(calendar().events.map((e) => e.title), ['Tacos']);
    });
  });

  describe('plan to shop', () => {
    const recipe = (name, servings, lines) => ({ identifier: `r-${name}`, name, servings, ingredients: lines.map((l) => (typeof l === 'string' ? { rawIngredient: l } : l)) });
    beforeEach(() => {
      recipes().recipes = [
        recipe('Stew', '4', [{ rawIngredient: 'For the pot', isHeading: true }, '500 g beef', '2 onions, chopped', 'Salt and pepper', '1 bunch basil']),
        recipe('Curry', '2', ['300 g beef', '1 onion', '20 g basil', '2 tbsp peanut butter']),
        recipe('Mystery', '', ['1 leek']),
      ];
      recipes().allRecipesCollection = { identifier: 'all', recipeIds: recipes().recipes.map((r) => r.identifier) };
      recipes().timestamp = ++clock;
      calendar().events = [];
      calendar().labels = [{ identifier: 'dinner', calendarId: 'calendar', name: 'Dinner' }];
      process.env.ANYLIST_FOODS_TO_AVOID = 'peanuts';
    });
    afterEach(() => { delete process.env.ANYLIST_FOODS_TO_AVOID; });

    const plan = async (params) => {
      const result = await call('plan_to_shop', params);
      assert.ok(!result.isError, result.text);
      return { ...result, id: /PLAN (\w+)/.exec(result.text)?.[1] };
    };
    const confirm = async (id) => {
      const result = await call('plan_to_shop_confirm', { plan_id: id });
      assert.ok(!result.isError, result.text);
      return result;
    };
    const writes = () => standIn.requests.filter((r) => /\/update$/.test(r.url)).length;
    const both = [{ recipe: 'Stew', people: 6, date: '2027-01-04' }, { recipe: 'curry', people: 6 }];

    it('previews without changing anything, and warns about foods to avoid', async () => {
      seed({ name: 'Onions', quantityPb: { rawQuantity: '2' } }, { name: 'Leeks', checked: true });
      const before = writes();
      const { text } = await plan({ action: 'preview', meals: both });
      assert.match(text, /FOODS TO AVOID.*"2 tbsp peanut butter" in Curry \(peanuts\)/);
      assert.match(text, /Beef: 1\.7 kg \[Stew, Curry\]/); // 500 × 1.5 + 300 × 3 = 1650 g, rounded up
      assert.match(text, /Basil: 2 bunches \+ 60 g/);
      assert.match(text, /left out:\n\d+\. Onions \(2\); these meals need 6/);
      assert.match(text, /Curry for 6, with no date, so not going on the meal plan/);
      assert.doesNotMatch(text, /For the pot/);
      assert.equal(writes(), before);
    });

    it('confirms once, reuses ticked items, plans dated meals, and undoes it all together', async () => {
      seed({ name: 'beef', checked: true, categoryMatchId: 'my-butcher', details: 'old note', quantityPb: { rawQuantity: '9 kg' } }, { name: 'Onion' });
      const { id } = await plan({ action: 'preview', meals: both });
      const before = writes();
      const { text } = await confirm(id);
      assert.match(text, /Added 5 items to "Groceries" and 1 meal/);
      assert.equal(writes() - before, 2); // one for the list, one for the calendar
      assert.deepEqual(
        [item('beef').checked, quantityOf('beef'), item('beef').categoryMatchId, item('beef').details],
        [false, '1.7 kg', 'my-butcher', 'For Stew, Curry'],
      );
      assert.equal(quantityOf('Onion'), '');
      const [event] = calendar().events;
      assert.deepEqual([event.recipeId, event.date, event.labelId, event.recipeScaleFactor], ['r-Stew', '2027-01-04', 'dinner', 1.5]);

      const again = await call('plan_to_shop_confirm', { plan_id: id });
      assert.match(again.text, /no plan/);

      await undo();
      assert.deepEqual(list().items.map((i) => i.name), ['beef', 'Onion']);
      assert.deepEqual([item('beef').checked, quantityOf('beef'), item('beef').details], [true, '9 kg', 'old note']);
      assert.equal(calendar().events.length, 0);
    });

    it('revises lines: rename, quantity, skip, merge and include', async () => {
      seed({ name: 'Onion', quantityPb: { rawQuantity: '2' } });
      const { id, text } = await plan({ action: 'preview', meals: both });
      const line = (name) => Number(new RegExp(`(\\d+)\\. ${name}`).exec(text)[1]);
      const revised = await plan({ action: 'revise', plan_id: id, changes: [
        { line: line('Beef'), name: 'Chuck steak' },
        { line: line('Basil'), quantity: '1 big bunch' },
        { line: line('Salt'), merge_into: line('Pepper') },
        { line: line('Onion'), include: true },
        { line: line('Peanut'), skip: true },
      ] });
      assert.match(revised.text, /Skipped: \d+\. Peanut butter/);
      await confirm(id);
      assert.deepEqual([quantityOf('Chuck steak'), quantityOf('Basil'), quantityOf('Onion')], ['1.7 kg', '1 big bunch', '6']);
      assert.ok(!item('Salt') && item('Pepper') && !item('Peanut butter'));
      await undo();
      assert.deepEqual(list().items.map((i) => [i.name, i.quantityPb.rawQuantity]), [['Onion', '2']]);
    });

    it("says when a recipe doesn't give servings, and uses them once known", async () => {
      const { text } = await plan({ action: 'preview', meals: [{ recipe: 'Mystery', people: 6 }] });
      assert.match(text, /doesn't say how many it serves/);
      const known = await plan({ action: 'preview', meals: [{ recipe: 'Mystery', people: 6, servings: 2 }] });
      assert.match(known.text, /Leek: 3 /);
    });

    it('names recipes it can\'t find', async () => {
      const result = await call('plan_to_shop', { action: 'preview', meals: [{ recipe: 'Stw', people: 2 }] });
      assert.equal(result.isError, true);
      assert.match(result.text, /no recipe is called "Stw"/);
    });

    it('says when no foods to avoid are set', async () => {
      process.env.ANYLIST_FOODS_TO_AVOID = '';
      const { text } = await plan({ action: 'preview', meals: both });
      assert.match(text, /No foods to avoid are set/);
    });

    it("keeps one account's plan from another", async () => {
      const { id } = await plan({ action: 'preview', meals: both });
      await client.disconnect();
      account = 'stranger@example.com';
      client = newClient();
      const result = await call('plan_to_shop_confirm', { plan_id: id });
      assert.match(result.text, /no plan/);
      assert.equal(list().items.length, 0);
    });

    it('keeps the plan if AnyList can\'t be reached, so it can be tried again', async () => {
      const { id } = await plan({ action: 'preview', meals: both });
      const respond = standIn.respond;
      standIn.respond = (request, res) => {
        if (request.url !== '/data/shopping-lists/update') return false;
        res.statusCode = 500;
        res.end();
        return true;
      };
      const failed = await call('plan_to_shop_confirm', { plan_id: id });
      standIn.respond = respond;
      assert.equal(failed.isError, true);
      await confirm(id);
      assert.ok(item('Beef'));
    });

    it('names items AnyList did not keep', async () => {
      const { id } = await plan({ action: 'preview', meals: [{ recipe: 'Mystery', people: 6, servings: 6 }] });
      standIn.ignoreWrites = true;
      const result = await call('plan_to_shop_confirm', { plan_id: id });
      assert.equal(result.isError, true);
      assert.match(result.text, /didn't keep: Leek/);
    });
  });
});
