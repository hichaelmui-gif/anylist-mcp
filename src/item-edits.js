import { randomUUID } from 'node:crypto';
import FormData from 'form-data';

const newId = () => randomUUID().replaceAll('-', '');
const sameName = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();

/**
 * The item with this name, ignoring case and stray spaces. A list can hold two
 * items of one name, usually an old ticked one and a current one: preferChecked
 * says which to return.
 */
export function findItem(list, name, { preferChecked = false } = {}) {
  const named = (list.items || []).filter((i) => sameName(i.name, name));
  return named.find((i) => Boolean(i.checked) === preferChecked) || named[0] || null;
}

/** A quantity as text, with "" for none. */
export function quantityText(quantity) {
  return quantity == null ? '' : String(quantity).trim();
}

/**
 * The item exactly as AnyList sent it. anylist-js's own Item keeps only some
 * fields, so an item restored from that would lose its photo, prices and link
 * to a recipe.
 */
export async function wholeItem(anyList, listId, itemId) {
  const find = () => anyList._userData.shoppingLists.get(listId)?.items.find((i) => i.identifier === itemId);
  if (!find()) await anyList.getLists(); // added moments ago
  const message = find();
  if (!message) throw new Error('AnyList no longer has this item');
  return anyList.protobuf.ListItem.decode(message.toBuffer()); // a copy, safe to change
}

function operation(anyList, listId, handlerId, itemId, { item, value } = {}) {
  const { protobuf: pb } = anyList;
  const op = new pb.PBListOperation();
  op.setMetadata({ operationId: newId(), handlerId, userId: anyList.uid });
  op.setListId(listId);
  op.setListItemId(itemId);
  if (item) op.setListItem(new pb.ListItem({ identifier: itemId, listId, ...item }));
  if (value !== undefined) op.setUpdatedValue(value);
  return op;
}

/** Send operations in one request, so AnyList applies them together. */
async function send(anyList, operations) {
  if (!operations.length) return;
  const ops = new anyList.protobuf.PBListOperationList();
  ops.setOperations(operations);
  const form = new FormData();
  form.append('operations', ops.toBuffer());
  await anyList.client.post('data/shopping-lists/update', { body: form });
}

function quantityMessage(pb, text) {
  const [, amount, unit] = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(text) || [];
  return new pb.PBItemQuantity({ ...(text && { rawQuantity: text }), ...(amount && { amount }), ...(unit && { unit }) });
}

/**
 * The operations that set an existing item's quantity.
 *
 * These are the ones AnyList's own web app sends, as recorded in aioanylist
 * (MIT, https://github.com/BookCatKid/aioanylist). Neither Item.save()'s
 * set-list-item-quantity nor a whole-item update-list-item works: AnyList
 * answers 200 to both and changes nothing the apps show.
 */
function quantityOperations(anyList, listId, item, text) {
  const ops = [operation(anyList, listId, 'set-list-item-quantity-v2', item.identifier, {
    item: { quantityPb: quantityMessage(anyList.protobuf, text), ...(text && { deprecatedQuantity: text }) },
  })];
  // Otherwise an item that came from a recipe goes on showing the recipe's amount.
  if (item.ingredients.length) {
    ops.push(operation(anyList, listId, 'set-item-quantity-should-override-ingredient-quantity', item.identifier, {
      item: { itemQuantityShouldOverrideIngredientQuantity: Boolean(text) },
    }));
  }
  return ops;
}

const shownQuantity = (item) => quantityText(item.quantityPb?.rawQuantity);

/** Sync until `done(items)` holds, since AnyList answers 200 to changes it ignores. */
async function confirmed(anyList, listId, done) {
  for (const wait of [0, 500, 1500]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    anyList._userDataStale = true; // read from AnyList, not from our copy
    await anyList.getLists();
    if (done(anyList._userData.shoppingLists.get(listId)?.items ?? [])) return true;
  }
  return false;
}

/** Change an existing item's quantity; "" clears it. */
export async function setItemQuantity(anyList, listId, itemId, quantity) {
  const text = quantityText(quantity);
  const item = await wholeItem(anyList, listId, itemId);
  await send(anyList, quantityOperations(anyList, listId, item, text));
  if (!await confirmed(anyList, listId, (items) => items.some((i) => i.identifier === itemId && shownQuantity(i) === text))) {
    throw new Error(`AnyList didn't keep the new quantity for "${item.name}"`);
  }
}

/** Put a deleted item back as it was. It gets a new id, since AnyList has retired the old one. */
export async function restoreItem(anyList, listId, message) {
  const identifier = newId();
  const op = operation(anyList, listId, 'add-shopping-list-item', identifier);
  message.identifier = identifier;
  message.serverModTime = null;
  op.setListItem(message);
  await send(anyList, [op]);
}

/**
 * Add many items in one request. Each is { name, quantity, notes, reuseId }:
 * reuseId names a ticked item to untick instead, which keeps the category and
 * store the user gave it. Returns { missing, undo }: the names AnyList didn't
 * keep, and a step for change-history.js.
 */
export async function addItemsTogether(anyList, listId, wanted) {
  await anyList.getLists();
  const current = new Map((anyList._userData.shoppingLists.get(listId)?.items ?? []).map((i) => [i.identifier, i]));
  const ops = [];
  const undo = []; // (anyList, item as it now is) => operations
  const placed = wanted.map(({ name, quantity, notes, reuseId }) => {
    const text = quantityText(quantity);
    const old = current.get(reuseId);
    if (old?.checked) {
      ops.push(
        ...quantityOperations(anyList, listId, old, text),
        operation(anyList, listId, 'set-list-item-details', reuseId, { value: notes ?? '' }),
        operation(anyList, listId, 'set-list-item-checked', reuseId, { value: 'n' }),
      );
      const before = { quantity: shownQuantity(old), details: old.details ?? '' };
      undo.push([reuseId, (list, item) => [
        ...quantityOperations(list, listId, item, before.quantity),
        operation(list, listId, 'set-list-item-details', reuseId, { value: before.details }),
        operation(list, listId, 'set-list-item-checked', reuseId, { value: 'y' }),
      ]]);
      return { id: reuseId, name, text };
    }
    const id = newId();
    ops.push(operation(anyList, listId, 'add-shopping-list-item', id, {
      item: {
        name, checked: false, userId: anyList.uid, categoryMatchId: 'other', ...(notes && { details: notes }),
        ...(text && { quantityPb: quantityMessage(anyList.protobuf, text) }),
      },
    }));
    undo.push([id, (list, item) => {
      const op = operation(list, listId, 'remove-shopping-list-item', id);
      op.setListItem(item);
      return [op];
    }]);
    return { id, name, text };
  });
  await send(anyList, ops);

  let missing = [];
  await confirmed(anyList, listId, (items) => {
    const now = new Map(items.map((i) => [i.identifier, i]));
    missing = placed.filter(({ id, text }) => !now.has(id) || now.get(id).checked || shownQuantity(now.get(id)) !== text).map((p) => p.name);
    return !missing.length;
  });
  return {
    missing,
    undo: async (client) => {
      const list = client.client;
      await list.getLists();
      const now = new Map((list._userData.shoppingLists.get(listId)?.items ?? []).map((i) => [i.identifier, i]));
      // Items deleted since need nothing.
      await send(list, undo.flatMap(([id, reverse]) => (now.has(id) ? reverse(list, now.get(id)) : [])));
    },
  };
}
