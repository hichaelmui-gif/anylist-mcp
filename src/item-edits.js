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

async function sendItem(anyList, listId, handlerId, message) {
  const { protobuf: pb } = anyList;
  const op = new pb.PBListOperation();
  op.setMetadata({ operationId: newId(), handlerId, userId: anyList.uid });
  op.setListId(listId);
  op.setListItemId(message.identifier);
  op.setListItem(message);
  const ops = new pb.PBListOperationList();
  ops.setOperations([op]);
  const form = new FormData();
  form.append('operations', ops.toBuffer());
  await anyList.client.post('data/shopping-lists/update', { body: form });
}

/**
 * Change an existing item's quantity; "" clears it.
 *
 * Uses the operations AnyList's own web app sends, as recorded in aioanylist
 * (MIT, https://github.com/BookCatKid/aioanylist). Neither Item.save()'s
 * set-list-item-quantity nor a whole-item update-list-item works: AnyList
 * answers 200 to both and changes nothing the apps show. So the quantity is
 * then read back.
 */
export async function setItemQuantity(anyList, listId, itemId, quantity) {
  const { protobuf: pb } = anyList;
  const text = quantityText(quantity);
  const { name, ingredients } = await wholeItem(anyList, listId, itemId);
  const [, amount, unit] = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(text) || [];
  const quantityPb = new pb.PBItemQuantity({ ...(text && { rawQuantity: text }), ...(amount && { amount }), ...(unit && { unit }) });

  await sendItem(anyList, listId, 'set-list-item-quantity-v2', new pb.ListItem({
    identifier: itemId, listId, quantityPb, ...(text && { deprecatedQuantity: text }),
  }));
  // Otherwise an item that came from a recipe goes on showing the recipe's amount.
  if (ingredients.length) {
    await sendItem(anyList, listId, 'set-item-quantity-should-override-ingredient-quantity', new pb.ListItem({
      identifier: itemId, listId, itemQuantityShouldOverrideIngredientQuantity: Boolean(text),
    }));
  }

  for (const wait of [0, 500, 1500]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    anyList._userDataStale = true; // read from AnyList, not from our copy
    await anyList.getLists();
    const saved = await wholeItem(anyList, listId, itemId);
    if (quantityText(saved.quantityPb?.rawQuantity) === text) return;
  }
  throw new Error(`AnyList didn't keep the new quantity for "${name}"`);
}

/** Put a deleted item back as it was. It gets a new id, since AnyList has retired the old one. */
export async function restoreItem(anyList, listId, message) {
  message.identifier = newId();
  message.serverModTime = null;
  await sendItem(anyList, listId, 'add-shopping-list-item', message);
}
