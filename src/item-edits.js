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
 * fields, so anything that sends a whole item back must start from this, or
 * the item loses its photo, prices and link to a recipe.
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
 * AnyList's single-field operation (Item.save() in anylist-js) sets an old
 * field that the apps don't show, so this sends the whole item instead. It then
 * reads the item back, because AnyList answers 200 to changes it ignores.
 */
export async function setItemQuantity(anyList, listId, itemId, quantity) {
  const text = quantityText(quantity);
  await anyList.getLists(); // the whole item goes back, so it must be current
  const item = await wholeItem(anyList, listId, itemId);
  const [, amount, unit] = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(text) || [];
  item.quantityPb = text
    ? new anyList.protobuf.PBItemQuantity({ rawQuantity: text, ...(amount && { amount }), ...(unit && { unit }) })
    : null;
  item.deprecatedQuantity = null;
  // Otherwise an item that came from a recipe goes on showing the recipe's amount.
  if (item.ingredients.length) item.itemQuantityShouldOverrideIngredientQuantity = Boolean(text);
  await sendItem(anyList, listId, 'update-list-item', item);

  for (const wait of [0, 500, 1500]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    anyList._userDataStale = true; // read from AnyList, not from our copy
    await anyList.getLists();
    const saved = anyList.getListById(listId)?.getItemById(itemId);
    if (saved && quantityText(saved.quantity) === text) return;
  }
  throw new Error(`AnyList didn't keep the new quantity for "${item.name}"`);
}

/** Put a deleted item back as it was. It gets a new id, since AnyList has retired the old one. */
export async function restoreItem(anyList, listId, message) {
  message.identifier = newId();
  message.serverModTime = null;
  await sendItem(anyList, listId, 'add-shopping-list-item', message);
}
