import { randomBytes } from 'node:crypto';
import { parseIngredient, parseServings, shoppingKey, totalQuantity } from './ingredients.js';
import { foodsToAvoidIn, household } from './household.js';

// A plan is worked out and shown first; only confirmPlan() changes AnyList.
// Plans live in memory and belong to one AnyList account.
const LIFETIME_MS = 6 * 60 * 60 * 1000;
const MAX_PLANS = 50;
const plans = new Map(); // id → plan

function savePlan(plan) {
  for (const [id, old] of plans) if (Date.now() - old.created > LIFETIME_MS) plans.delete(id);
  if (plans.size >= MAX_PLANS) plans.delete(plans.keys().next().value);
  plans.set(plan.id, plan);
  return plan;
}

export function getPlan(client, id) {
  const plan = plans.get(id);
  if (!plan || plan.account !== client.accountKey || Date.now() - plan.created > LIFETIME_MS) {
    throw new Error(`there is no plan "${id}". It may have been confirmed already or have expired: start again with preview`);
  }
  return plan;
}

/** Where each line stands against the list: already on it, or bought before. */
function matchToList(plan, items) {
  const waiting = new Map();
  const past = new Map(); // key → ticked items, by exact name
  for (const item of items) {
    const key = shoppingKey(item.name || '');
    if (!item.checked) { waiting.set(key, item); continue; }
    if (!past.has(key)) past.set(key, new Map());
    const names = past.get(key);
    names.set(item.name, [...(names.get(item.name) ?? []), item]);
  }
  for (const line of plan.lines) {
    const key = line.renamed ? shoppingKey(line.name) : line.key;
    line.waiting = waiting.get(key) ?? null;
    // The name used most often is likeliest to be the one with a sensible category.
    const most = [...(past.get(key)?.values() ?? [])].sort((a, b) => b.length - a.length)[0];
    line.reuse = most?.at(-1) ?? null;
  }
}

/**
 * Work out a plan. meals: [{ recipe, people, servings?, date? }].
 * Changes nothing in AnyList.
 */
export async function makePlan(client, listName, meals) {
  const list = await client.connect(listName);
  const dinners = [];
  const missing = [];
  for (const meal of meals) {
    let recipe;
    try {
      recipe = await client.getRecipeDetails(meal.recipe);
    } catch (error) {
      if (!/not found/.test(error.message)) throw error;
      missing.push(meal.recipe);
      continue;
    }
    const servings = meal.servings ?? parseServings(recipe.servings);
    dinners.push({
      recipe, servings, people: meal.people, date: meal.date ?? null,
      stated: meal.servings ? null : recipe.servings,
      factor: servings ? meal.people / servings : 1,
    });
  }
  if (missing.length) throw new Error(`no recipe is called ${missing.map((n) => `"${n}"`).join(' or ')}. Use the recipes tool to list the exact names`);

  const byKey = new Map();
  for (const { recipe, factor } of dinners) {
    for (const ingredient of recipe.ingredients) {
      if (ingredient.isHeading) continue;
      const raw = (ingredient.rawIngredient || [ingredient.quantity, ingredient.name].filter(Boolean).join(' ')).trim();
      if (!raw) continue;
      for (const part of parseIngredient(raw)) {
        if (!byKey.has(part.key)) byKey.set(part.key, { key: part.key, name: part.name, entries: [] });
        const line = byKey.get(part.key);
        if (part.name.length < line.name.length) line.name = part.name; // "Flour", not "Plain flour"
        line.entries.push({ amounts: part.amounts, factor, raw, recipe: recipe.name });
      }
    }
  }
  const plan = {
    id: randomBytes(4).toString('hex'),
    created: Date.now(),
    account: client.accountKey,
    listName: list.name,
    dinners,
    lines: [...byKey.values()].map((line, i) => ({ ...line, number: i + 1, skip: false, include: false })),
  };
  matchToList(plan, list.items);
  return savePlan(plan);
}

/** Apply the user's changes: [{ line, name?, quantity?, skip?, include?, merge_into? }]. */
export async function revisePlan(client, id, changes) {
  const plan = getPlan(client, id);
  const find = (number) => {
    const line = plan.lines.find((l) => l.number === number);
    if (!line) throw new Error(`the plan has no line ${number}`);
    return line;
  };
  for (const change of changes) { // check them all before changing any
    find(change.line);
    if (change.merge_into !== undefined && (find(change.merge_into), change.merge_into === change.line)) {
      throw new Error(`line ${change.line} can't be merged into itself`);
    }
  }
  for (const change of changes) {
    const line = find(change.line);
    if (change.name) Object.assign(line, { name: change.name.trim(), renamed: true });
    if (change.quantity !== undefined) line.quantity = String(change.quantity).trim();
    if (change.skip !== undefined) line.skip = change.skip;
    if (change.include !== undefined) Object.assign(line, { include: change.include, ...(change.include && { skip: false }) });
    if (change.merge_into !== undefined) {
      const target = find(change.merge_into);
      target.entries.push(...line.entries);
      plan.lines.splice(plan.lines.indexOf(line), 1);
    }
  }
  matchToList(plan, (await client.connect(plan.listName)).items);
  return plan;
}

export const lineQuantity = (line) => line.quantity ?? totalQuantity(line.entries, line.key);
const recipesFor = (line) => [...new Set(line.entries.map((e) => e.recipe))].join(', ');
// The user's own name for it where they have bought it before, since that item is reused.
const shownName = (line) => line.reuse?.name ?? line.name;
const isAdded = (line) => !line.skip && (!line.waiting || line.include);

/** Every line and recipe that names a food to avoid. */
function warnings(plan, avoid) {
  const found = [];
  for (const { recipe } of plan.dinners) {
    const foods = foodsToAvoidIn(recipe.name, avoid);
    if (foods) found.push(`the recipe "${recipe.name}" (${foods.join(', ')})`);
  }
  for (const line of plan.lines) {
    for (const entry of line.entries) {
      const foods = foodsToAvoidIn(`${entry.raw} ${line.name}`, avoid);
      if (foods) found.push(`"${entry.raw}" in ${entry.recipe} (${foods.join(', ')})`);
    }
  }
  return [...new Set(found)];
}

export function describePlan(plan) {
  const { avoid } = household();
  const text = [`PLAN ${plan.id}: a preview. Nothing has been added yet.`, ''];

  const found = warnings(plan, avoid);
  if (found.length) text.push(`⚠️ FOODS TO AVOID. Tell the user first: ${found.join('; ')}.`);
  else if (avoid.length) text.push(`Checked ingredient names for ${avoid.join(', ')}: none found. This can miss sauces and packaged foods, so labels still need reading.`);
  else text.push('No foods to avoid are set for this household, so none were checked for.');

  text.push('', 'Meals:');
  for (const { recipe, people, servings, stated, factor, date } of plan.dinners) {
    const scale = servings
      ? `serves ${stated ?? servings}${stated && parseServings(stated) !== Number(stated) ? `, taken as ${servings}` : ''}, so amounts × ${Math.round(factor * 100) / 100}`
      : "⚠️ the recipe doesn't say how many it serves, so its amounts are as written. Ask the user";
    text.push(`- ${recipe.name} for ${people}, ${date ? `on ${date}` : 'with no date, so not going on the meal plan'} (${scale})`);
  }

  const adding = plan.lines.filter(isAdded);
  text.push('', `To add to "${plan.listName}" (${adding.length}):`);
  for (const line of adding) {
    const quantity = lineQuantity(line);
    const noAmount = !quantity && line.name.split(' ').length > 4 ? ' ⚠️ as written in the recipe: suggest a shorter name or skip it' : '';
    text.push(`${line.number}. ${shownName(line)}${quantity ? `: ${quantity}` : ''} [${recipesFor(line)}]${noAmount}`);
  }
  const waiting = plan.lines.filter((l) => l.waiting && !l.include && !l.skip);
  if (waiting.length) {
    text.push('', 'Already on the list and not ticked, so left out:');
    for (const line of waiting) {
      const has = line.waiting.quantity ? ` (${line.waiting.quantity})` : '';
      text.push(`${line.number}. ${line.waiting.name}${has}; these meals need ${lineQuantity(line) || 'some'}`);
    }
  }
  const skipped = plan.lines.filter((l) => l.skip);
  if (skipped.length) text.push('', `Skipped: ${skipped.map((l) => `${l.number}. ${l.name}`).join('; ')}`);

  text.push('', 'Show the user the meals, the full list to add, what was left out, and any ⚠️. If two lines are plainly the same thing, or a name is unclear, offer to merge or rename them with revise. Use plan_to_shop_confirm only once the user has approved this plan.');
  return text.join('\n');
}

/** Add the plan to the list and the meal plan. Returns { text, undo, problems }. */
export async function confirmPlan(client, id) {
  const plan = getPlan(client, id);
  const list = await client.connect(plan.listName);
  matchToList(plan, list.items); // the list may have changed since the preview
  const adding = plan.lines.filter(isAdded);
  plans.delete(id); // from here on, a second confirm would add everything twice

  const undo = [];
  const problems = [];
  const update = adding.filter((l) => l.waiting);
  let result;
  try {
    result = await client.addItems(list, adding.filter((l) => !l.waiting).map((line) => ({
      name: shownName(line),
      reuseId: line.reuse?.identifier,
      quantity: lineQuantity(line),
      notes: `For ${recipesFor(line)}`,
    })));
  } catch (error) {
    plans.set(id, plan); // nothing was added, so it can be tried again
    throw error;
  }
  undo.push(result.undo);
  if (result.missing.length) problems.push(`AnyList didn't keep: ${result.missing.join(', ')}`);
  for (const line of update) {
    try {
      undo.push((await client.setQuantity(list, line.waiting.name, lineQuantity(line))).undo);
    } catch (error) {
      problems.push(error.message);
    }
  }

  let planned = 0;
  const dated = plan.dinners.filter((d) => d.date);
  if (dated.length) {
    try {
      const dinner = (await client.getMealPlanLabels()).find((l) => /^dinner$/i.test(l.name));
      const events = await client.getMealPlanEvents();
      for (const { recipe, date, factor, servings } of dated) {
        if (events.some((e) => e.date === date && e.recipeId === recipe.identifier)) continue;
        const event = await client.createMealPlanEvent({
          date, recipeId: recipe.identifier, labelId: dinner?.identifier, scaleFactor: servings ? factor : null,
        });
        undo.push(event.undo);
        planned += 1;
      }
    } catch (error) {
      problems.push(error.message);
    }
  }
  const added = adding.length - result.missing.length;
  return {
    undo,
    problems,
    label: `planning ${plan.dinners.map((d) => d.recipe.name).join(', ')}`,
    text: `Added ${added} item${added === 1 ? '' : 's'} to "${plan.listName}" and ${planned} meal${planned === 1 ? '' : 's'} to the meal plan. undo_last_change reverses all of it.`,
  };
}
