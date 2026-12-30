import { z } from "zod";
import { textResponse, errorResponse } from "./helpers.js";
import { createElicitationHelpers } from "./elicitation.js";
import { findItem } from "../item-edits.js";
import { rememberChange } from "../change-history.js";

// Default categories recognized by anylist.
const valid_categories = ["baby","bakery","beverages","breakfast-and-cereal","condiments-oils-and-salad-dressings",
  "cooking-and-baking","dairy","frozen-foods","grains-pasta-and-side-dishes",
  "health-and-personal-care","household-and-cleaning","meat","pet-supplies",
  "produce","seafood","snacks-cookies-and-candy","soups-and-canned-goods",
  "wine-beer-spirits","other"];

  // TODO: What does this do?
function buildDescription(stores) {
  const base = `Manage AnyList shopping lists and items. Actions:
- list_lists: Show all lists with item counts
- list_items: Show items on a list (grouped by category)
- add_item: Add an item to a list. If it is already there, only the quantity or notes you give are changed
- add_items: Add several items to a list in one call (use this instead of repeating add_item)
- set_item_store: Set the store for an item, or clear it
- check_item: Check off (complete) an item
- uncheck_item: Uncheck a previously checked-off item (make it active again)
- set_quantity: Change the quantity of an item already on the list
- delete_item: Permanently remove an item from a list. The name must match exactly, ignoring capitals
- get_favorites: Get favorite items for a list
- get_recents: Get recently added items for a list
- list_stores: list stores available for the list (if any)`;
  if (!stores || stores.length === 0) return base;
  const storeList = stores.map(s => s.name).join(', ');
  return `${base}\n\nAvailable stores: ${storeList}`;
}

async function validateStoreName(list, storeName) {
  if (!storeName) return { valid: true, message: null };
  const stores = list.stores || [];
  const storeNames = stores.map(s => s.name.toLowerCase());
  if (!storeNames.includes(storeName.toLowerCase())) {
    return { valid: false, message: `Store "${storeName}" not found in list "${list.name}". Available stores: ${storeNames.join(", ")}.
    Create a new store from the web application or mobile app, then try again.` };
  }
  return { valid: true, message: null };
}

export function register(server, getClient) {
  const { elicitListName, elicitItemChoice, elicitRequiredField } = createElicitationHelpers(server);

  function findPartialMatches(list, itemName, wantChecked = false) {
    const items = list.items || [];
    const lower = itemName.toLowerCase();
    return items
      .filter(i => Boolean(i.checked) === wantChecked && i.name.toLowerCase().includes(lower))
      .map(i => i.name);
  }

  async function resolveItemName(list, itemName) {
    const exact = findItem(list, itemName);
    if (exact) return exact.name;
    const matches = findPartialMatches(list, itemName);
    if (matches.length === 0) throw new Error(`Item "${itemName}" not found in list`);
    if (matches.length === 1) return matches[0];
    return await elicitItemChoice(itemName, matches);
  }

  // Symmetric to resolveItemName, but resolves against checked-off items —
  // used by uncheck_item, which only makes sense on an already-checked item.
  async function resolveCheckedItemName(list, itemName) {
    const exact = findItem(list, itemName, { preferChecked: true });
    if (exact && exact.checked) return exact.name;
    const matches = findPartialMatches(list, itemName, true);
    if (matches.length === 0) throw new Error(`No checked-off item matching "${itemName}" found in list`);
    if (matches.length === 1) return matches[0];
    return await elicitItemChoice(itemName, matches);
  }

  // Deleting never guesses: "milk" must not remove "Milk chocolate".
  function requireExactItem(list, itemName) {
    const exact = findItem(list, itemName);
    if (exact) return exact.name;
    const similar = [...findPartialMatches(list, itemName), ...findPartialMatches(list, itemName, true)];
    throw new Error(`nothing was deleted, because no item is called "${itemName}".` +
      (similar.length ? ` Similar items: ${similar.map(n => `"${n}"`).join(", ")}. Check which one the user means, then use its exact name.` : ""));
  }

  const withQuantity = (q) => (q ? ` (${q})` : "");

  function describeAdd(result, itemName, listName) {
    const { outcome, name = itemName, quantity, previousQuantity } = result || {};
    switch (outcome) {
      case "unchanged": return `"${name}"${withQuantity(quantity)} was already on list "${listName}"; nothing changed`;
      case "restored": return `Successfully added "${name}"${withQuantity(quantity)} back to list "${listName}"; it had been checked off`;
      case "updated": return quantity !== previousQuantity
        ? `"${name}" was already on list "${listName}"; changed its quantity from ${previousQuantity || "none"} to ${quantity || "none"}`
        : `"${name}"${withQuantity(quantity)} was already on list "${listName}"; updated it`;
      default: return `Successfully added "${name}" to list "${listName}"`;
    }
  }

  let lastStoreSignature = '';

  const registeredTool = server.registerTool("shopping", {
    title: "Shopping Lists & Items",
    description: buildDescription([]),
    inputSchema: {
      action: z.enum(["list_lists", "list_items", "add_item", "add_items",
        "set_item_store", "set_quantity", "check_item", "uncheck_item", "delete_item", "get_favorites", "get_recents", "list_stores"]).describe("The shopping action to perform"),
      list_name: z.string().optional().describe("Name of the list (defaults to configured default list)"),
      name: z.string().optional().describe("Item name (required for add_item, set_item_store, set_quantity, check_item, uncheck_item, delete_item)"),
      items: z.array(z.union([
        z.string(),
        z.object({
          name: z.string(),
          quantity: z.union([z.number().min(1), z.string().min(1)]).optional(),
          notes: z.string().optional(),
          category: z.enum(valid_categories).optional(),
          store_name: z.string().optional(),
        })
      ])).optional().describe("Items to add (add_items only). Each entry is either a plain item name or an object with name/quantity/notes/category/store_name"),
      quantity: z.union([z.number().min(1), z.string().min(1)]).optional().describe("Item quantity, e.g. 2 or \"500 g\" (add_item and set_quantity). Leave it out of add_item unless the user gave one"),
      notes: z.string().optional().describe("Notes for the item (add_item only)"),
      include_checked: z.boolean().optional().describe("Include checked-off items (list_items only, default false)"),
      include_notes: z.boolean().optional().describe("Include notes for each item (list_items only, default false)"),
      category: z.enum(valid_categories).optional().describe("Category for the item (add_item only, defaults to 'other')"),
      store_name: z.string().optional().describe("Store to assign to this item (add_item and set_item_store only; omit or leave blank to clear)"),
    }
  }, async (params) => {
    const { action, list_name, name, quantity, notes, include_checked, include_notes, category } = params;
    if (category && !valid_categories.includes(category)) {
      throw new Error(`Invalid input for field "category": "${category}". Valid categories are: ${valid_categories.join(", ")}`);
    }
    try {
      const client = await getClient();
      switch (action) {
        case "list_lists": {
          const list = await client.connect(list_name || null);
          const stores = list.stores || [];
          const sig = stores.map(s => s.name).join(',');
          if (sig !== lastStoreSignature) {
            lastStoreSignature = sig;
            registeredTool.update({ description: buildDescription(stores) });
          }
          const lists = client.getLists();
          if (lists.length === 0) return textResponse("No lists found in the account.");
          const output = lists.map(l => `- ${l.name} (${l.uncheckedCount} unchecked items)`).join("\n");
          return textResponse(`Available lists (${lists.length}):\n${output}`);
        }
        case "list_items": {
          let resolvedListName = list_name;
          if (!resolvedListName && !client.defaultListName) {
            await client.connect(null);
            const lists = client.getLists();
            if (lists.length > 1) {
              resolvedListName = await elicitListName(lists);
            }
          }
          const list = await client.connect(resolvedListName);
          const stores = list.stores || [];
          const sig = stores.map(s => s.name).join(',');
          if (sig !== lastStoreSignature) {
            lastStoreSignature = sig;
            registeredTool.update({ description: buildDescription(stores) });
          }
          const items = await client.getItems(list, include_checked || false, include_notes || false);
          if (items.length === 0) {
            return textResponse(include_checked
              ? `List "${list.name}" is empty.`
              : `No unchecked items on list "${list.name}".`);
          }
          const itemsByCategory = {};
          items.forEach(item => {
            const cat = item.category || 'other';
            if (!itemsByCategory[cat]) itemsByCategory[cat] = [];
            itemsByCategory[cat].push(item);
          });
          const itemList = Object.keys(itemsByCategory).sort().map(category => {
            const categoryItems = itemsByCategory[category].map(item => {
              const qRaw = item.quantity == null ? "" : String(item.quantity).trim();
              const qty = (qRaw && qRaw !== "1") ? ` (${qRaw})` : "";
              const status = item.checked ? " ✓" : "";
              const note = item.note ? ` [${item.note}]` : "";
              const store = item.store ? ` @${item.store}` : "";
              return `  - ${item.name}${qty}${status}${note}${store}`;
            }).join("\n");
            return `**${category}**\n${categoryItems}`;
          }).join("\n\n");
          return textResponse(`Shopping list "${list.name}" (${items.length} items):\n${itemList}`);
        }
        case "add_item": {
          let itemName = name;
          if (!itemName) itemName = await elicitRequiredField("name", "What item would you like to add?");
          const list = await client.connect(list_name);

          const {valid, message} = await validateStoreName(list, params.store_name);
          if (!valid)
            return errorResponse(message);

          const result = await client.addItem(list, itemName, quantity ?? null, notes || null, params.category || "other", params.store_name || null);
          rememberChange(client, `adding "${itemName}" to list "${list.name}"`, [result?.undo]);
          return textResponse(describeAdd(result, itemName, list.name));
        }
        case "add_items": {
          const entries = params.items;
          if (!entries || entries.length === 0) throw new Error(`Action "add_items" requires a non-empty "items" array`);
          const list = await client.connect(list_name);
          const added = [];
          const failed = [];
          const undo = [];
          for (const entry of entries) {
            const item = typeof entry === "string" ? { name: entry } : entry;
            try {
              if (item.category && !valid_categories.includes(item.category)) {
                throw new Error(`invalid category "${item.category}"`);
              }
              const { valid, message } = await validateStoreName(list, item.store_name);
              if (!valid) throw new Error(message);
              const result = await client.addItem(list, item.name, item.quantity ?? null, item.notes || null, item.category || "other", item.store_name || null);
              undo.push(result?.undo);
              added.push(!result?.outcome || result.outcome === "added" ? item.name : describeAdd(result, item.name, list.name));
            } catch (error) {
              failed.push(`${item.name}: ${error.message}`);
            }
          }
          rememberChange(client, `adding ${added.length} items to list "${list.name}"`, undo);
          const summary = [`Added ${added.length} of ${entries.length} items to list "${list.name}":`];
          added.forEach(n => summary.push(`  ✓ ${n}`));
          failed.forEach(f => summary.push(`  ✗ ${f}`));
          return failed.length > 0 ? errorResponse(summary.join("\n")) : textResponse(summary.join("\n"));
        }
        case "set_quantity": {
          if (!name) throw new Error('Action "set_quantity" requires parameter "name"');
          if (quantity === undefined) throw new Error('Action "set_quantity" requires parameter "quantity"');
          const list = await client.connect(list_name);
          const resolved = await resolveItemName(list, name);
          const result = await client.setQuantity(list, resolved, quantity);
          rememberChange(client, `changing the quantity of "${resolved}" on list "${list.name}"`, [result?.undo]);
          if (result && !result.undo) return textResponse(`"${resolved}" on list "${list.name}" already had quantity ${quantity}; nothing changed`);
          return textResponse(`Changed "${resolved}" on list "${list.name}" from ${result?.previousQuantity || "no quantity"} to ${quantity}`);
        }
        case "set_item_store": {
          if (!name) throw new Error('Action "set_item_store" requires parameter "name"');
          const list = await client.connect(list_name);
          const { valid, message } = await validateStoreName(list, params.store_name);
          if (!valid) return errorResponse(message);
          const resolved = await resolveItemName(list, name);
          const result = await client.setItemStore(list, resolved, params.store_name || null);
          rememberChange(client, `setting the store of "${resolved}" on list "${list.name}"`, [result?.undo]);
          return textResponse(params.store_name
            ? `Set the store of "${resolved}" to "${params.store_name}"`
            : `Cleared the store of "${resolved}"`);
        }
        case "check_item": {
          let itemName = name;
          if (!itemName) itemName = await elicitRequiredField("name", "What item would you like to check off?");
          const list = await client.connect(list_name);
          const resolvedCheck = await resolveItemName(list, itemName);
          const result = await client.removeItem(list, resolvedCheck);
          rememberChange(client, `checking off "${resolvedCheck}" on list "${list.name}"`, [result?.undo]);
          return textResponse(`Successfully checked off "${resolvedCheck}" from list "${list.name}"`);
        }
        case "uncheck_item": {
          let itemName = name;
          if (!itemName) itemName = await elicitRequiredField("name", "What item would you like to uncheck?");
          const list = await client.connect(list_name);
          const resolvedUncheck = await resolveCheckedItemName(list, itemName);
          const result = await client.uncheckItem(list, resolvedUncheck);
          rememberChange(client, `unchecking "${resolvedUncheck}" on list "${list.name}"`, [result?.undo]);
          return textResponse(`Successfully unchecked "${resolvedUncheck}" on list "${list.name}"`);
        }
        case "delete_item": {
          let itemName = name;
          if (!itemName) itemName = await elicitRequiredField("name", "What item would you like to delete?");
          const list = await client.connect(list_name);
          const resolvedDelete = requireExactItem(list, itemName);
          const result = await client.deleteItem(list, resolvedDelete);
          rememberChange(client, `deleting "${resolvedDelete}" from list "${list.name}"`, [result?.undo]);
          return textResponse(`Successfully deleted "${resolvedDelete}" from list "${list.name}"`);
        }
        case "get_favorites": {
          const list = await client.connect(list_name || null);
          const items = await client.getFavoriteItems(list);
          if (items.length === 0) return textResponse(`No favorite items for list "${list.name}".`);
          const lines = items.map(i => `- ${i.name}${i.details ? ` [${i.details}]` : ''}`).join('\n');
          return textResponse(`Favorite items for "${list.name}" (${items.length}):\n${lines}`);
        }
        case "get_recents": {
          const list = await client.connect(list_name || null);
          const items = await client.getRecentItems(list);
          if (items.length === 0) return textResponse(`No recent items for list "${list.name}".`);
          const lines = items.map(i => `- ${i.name}${i.details ? ` [${i.details}]` : ''}`).join('\n');
          return textResponse(`Recent items for "${list.name}" (${items.length}):\n${lines}`);
        }
        case "list_stores": {
          const list = await client.connect(list_name || null);
          const stores = list.stores || [];
          if (stores.length === 0) return textResponse(`No stores found for list "${list.name}".`);
          const lines = stores.map(s => `- ${s.name}`).join('\n');
          return textResponse(`Stores for "${list.name}" (${stores.length}):\n${lines}`);
        }
      }
    } catch (error) {
      return errorResponse(`Shopping ${action} failed: ${error.message}`);
    }
  });
}
