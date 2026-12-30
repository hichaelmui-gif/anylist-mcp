# Tool Reference

Functionality is organized by domain. Most domains have two tools, so that a client can let you look without asking and still ask before a change:

| To look | To change |
|---|---|
| `shopping_view` | `shopping` |
| `recipes_view` | `recipes` |
| `meal_plan_view` | `meal_plan` |
| `recipe_collections_view` | `recipe_collections` |
| `plan_to_shop` | `plan_to_shop_confirm` |
| `health_check` | `undo_last_change` |

Most take an `action` plus action-specific parameters. The sections below describe each domain as a whole. Reading actions (`list_...`, `get_...`, `list`, `get`) belong to the `_view` tool. `src/tools/split.js` holds the division.

If you set foods to avoid, recipe tools and additions to a list start their answer with a warning when one is named.

```json
{ "name": "shopping", "arguments": { "action": "add_item", "name": "Milk", "quantity": 2 } }
```

---

## `health_check`

Tests the connection to AnyList and verifies access to the target list.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `list_name` | string | No | List to test (defaults to configured default) |

---

## `shopping`

Manage shopping lists and items.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `action` | enum | Yes | See actions below |
| `list_name` | string | No | Target list (defaults to configured default) |
| `name` | string | For item actions | Item name |
| `quantity` | number or string | For set_quantity | Item quantity, e.g. `2` or `"500 g"` (add_item, set_quantity) |
| `notes` | string | No | Item notes (add_item only) |
| `include_checked` | boolean | No | Include checked-off items (list_items only) |
| `include_notes` | boolean | No | Include item notes in output (list_items only) |
| `store_name` | string | No | Filter items by store (add_items, set_item_category only) |
| `category` | string | No | Category for item (add_item only) |

**Actions:**

```json
// List all shopping lists with item counts
{ "name": "shopping_view", "arguments": { "action": "list_lists" } }

// List items on a list, grouped by category
{ "name": "shopping_view", "arguments": { "action": "list_items", "list_name": "Costco", "include_notes": true } }

// Add an item
{ "name": "shopping", "arguments": { "action": "add_item", "name": "Eggs", "quantity": 2, "notes": "organic", "store": "Costco"} }

// Adding an item that is already there updates it. Its quantity and notes change
// only if you give new ones; a checked-off item comes back without its old quantity.

// Change the quantity of an item already on the list
{ "name": "shopping", "arguments": { "action": "set_quantity", "name": "Eggs", "quantity": 12 } }

// Check off an item (supports partial name matching)
{ "name": "shopping", "arguments": { "action": "check_item", "name": "Eggs" } }

// Uncheck a checked-off item (supports partial matching against checked items)
{ "name": "shopping", "arguments": { "action": "uncheck_item", "name": "Eggs" } }

// Delete an item permanently. Needs the item's exact name, ignoring capitals:
// "milk" won't delete "Milk chocolate"
{ "name": "shopping", "arguments": { "action": "delete_item", "name": "Eggs" } }

// Get favorite items for a list
{ "name": "shopping_view", "arguments": { "action": "get_favorites" } }

// Get recently added items for a list
{ "name": "shopping_view", "arguments": { "action": "get_recents" } }

// Set store for an item
{ "name": "shopping", "arguments": { "action": "set_item_store", "name": "Milk", "store_name": "Costco" } }

// Set category for an item
```

---

## `recipes`

Manage AnyList recipes, including URL import and text parsing.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `action` | enum | Yes | See actions below |
| `name` | string | For most actions | Recipe name |
| `new_name` | string | No | Rename the recipe (update only) |
| `search` | string | No | Filter recipes by name (list only) |
| `ingredients` | array | No | `[{ name, quantity }]` (create, update — replaces list on update) |
| `steps` | string[] | No | Preparation steps (create, update — replaces list on update). A step that is only `# Sauce` is an unnumbered section heading; `**bold**` and `_italic_` render; a multi-line step is one entry with `\n\n` between its lines. Don't send the web editor's leading `>`: it is stored as a literal character |
| `note` | string | No | Recipe notes (create, update) |
| `source_name` | string | No | Source attribution (create, update) |
| `source_url` | string | No | Source URL (create, update) |
| `prep_time` | number | No | Prep time in minutes (create, update) |
| `cook_time` | number | No | Cook time in minutes (create, update) |
| `servings` | string | No | e.g. `"4"` or `"4-6"` (create, update) |
| `url` | string | For import/normalize | URL to fetch recipe from |
| `text` | string | For normalize | Raw recipe text to parse |
| `save` | boolean | No | Save normalized result to AnyList (normalize only) |

**Actions:**

```json
// Browse all recipes (summaries: name, rating, times, servings)
{ "name": "recipes_view", "arguments": { "action": "list" } }

// Search recipes
{ "name": "recipes_view", "arguments": { "action": "list", "search": "chicken" } }

// Get full details — ingredients and steps
{ "name": "recipes_view", "arguments": { "action": "get", "name": "Chicken Tikka Masala" } }

// Create a recipe
{ "name": "recipes", "arguments": {
    "action": "create",
    "name": "Simple Pasta",
    "ingredients": [
      { "name": "spaghetti", "quantity": "1 lb" },
      { "name": "garlic cloves", "quantity": "2" },
      { "name": "olive oil", "quantity": "1/4 cup" }
    ],
    "steps": ["Boil pasta", "Sauté garlic in oil", "Toss together"],
    "servings": "4"
} }

// Partially update a recipe — only the fields you pass change; the rest
// (identifier, note, photos, collection membership, meal-plan links) are kept.
// ingredients and steps, when provided, replace the whole array.
{ "name": "recipes", "arguments": { "action": "update", "name": "Simple Pasta", "servings": "6", "note": "Doubled the garlic" } }

// Rename a recipe in place (fails if another recipe already has the new name)
{ "name": "recipes", "arguments": { "action": "update", "name": "Simple Pasta", "new_name": "Garlic Pasta" } }

// Delete a recipe
{ "name": "recipes", "arguments": { "action": "delete", "name": "Simple Pasta" } }

// Import a recipe from a website URL
{ "name": "recipes", "arguments": { "action": "import_url", "url": "https://..." } }

// Parse and preview a recipe without saving (set save=true to also save)
{ "name": "recipes", "arguments": { "action": "normalize", "url": "https://..." } }
{ "name": "recipes", "arguments": { "action": "normalize", "text": "Pasta\n\n1 lb spaghetti\n\n1. Boil pasta", "save": true } }
```

---

## `meal_plan`

Manage the AnyList meal planning calendar.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `action` | enum | Yes | See actions below |
| `date` | string | For create | Date in `YYYY-MM-DD` format |
| `title` | string | No | Event title (use this or `recipe_id`) |
| `recipe_id` | string | No | Link an existing recipe by ID |
| `label_id` | string | No | Meal type label ID (get from `list_labels`) |
| `details` | string | No | Additional notes |
| `event_id` | string | For delete | Event ID to delete |

**Actions:**

```json
// View all meal plan events, sorted by date
{ "name": "meal_plan_view", "arguments": { "action": "list_events" } }

// Get available labels (Breakfast, Lunch, Dinner, etc.) with their IDs
{ "name": "meal_plan_view", "arguments": { "action": "list_labels" } }

// Schedule a meal
{ "name": "meal_plan", "arguments": {
    "action": "create_event",
    "date": "2025-02-15",
    "title": "Pizza Night",
    "label_id": "<id from list_labels>"
} }

// Delete an event
{ "name": "meal_plan", "arguments": { "action": "delete_event", "event_id": "<id>" } }
```

---

## `recipe_collections`

Organize recipes into named collections.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `action` | enum | Yes | `list` or `create` |
| `name` | string | For create | Collection name |
| `recipe_names` | string[] | No | Recipes to include on creation |

**Actions:**

```json
// List all collections
{ "name": "recipe_collections_view", "arguments": {} }

// Create a collection
{ "name": "recipe_collections", "arguments": {
    "action": "create",
    "name": "Weeknight Dinners",
    "recipe_names": ["Simple Pasta", "Chicken Tikka Masala"]
} }
```

---

## `plan_to_shop`

Turns saved recipes into one shopping list. It works in steps, and nothing changes in AnyList until `plan_to_shop_confirm`.

```json
// 1. Work out a plan and show it. "people" is required for each meal: ask the user.
{ "name": "plan_to_shop", "arguments": { "action": "preview", "meals": [
    { "recipe": "Beef Stroganoff", "people": 5, "date": "2027-01-04" },
    { "recipe": "Maple Pork", "people": 5, "servings": 2 }
] } }

// 2. Change lines, as often as needed: name, quantity, skip, include, merge_into
{ "name": "plan_to_shop", "arguments": { "action": "revise", "plan_id": "1a2b3c4d", "changes": [
    { "line": 3, "name": "Rib eye" }, { "line": 9, "skip": true }, { "line": 12, "merge_into": 4 }
] } }

// 3. Add it to the list and the meal plan, once the user has approved
{ "name": "plan_to_shop_confirm", "arguments": { "plan_id": "1a2b3c4d" } }
```

- **Scaling** divides people by the recipe's servings. "4 - 6" counts as 5. If a recipe doesn't say how many it serves, amounts stay as written and the plan says so; pass `servings` once you know.
- **Combining** adds amounts that share a kind (weight, volume or count). Amounts that don't are shown together: `1 bunch + 20 g`. Ranges use the upper figure, and totals round up.
- **Already on the list** means unticked items only. Those are left out unless you `include` them. A ticked item with the same name is brought back, which keeps its category and store.
- **Meal plan:** meals with a `date` are added as dinners. A recipe already planned for that date isn't added twice.
- **Undo:** `undo_last_change` reverses a confirmed plan as one change.
- Plans expire after six hours, or when the server restarts.

### Household rules

Foods to avoid are checked against recipe names and ingredients, and the preview warns about any it finds. The check can't see inside sauces or packaged foods. Set them in the desktop extension's settings, or for a server in the file named by `HOUSEHOLD_FILE`:

```
Foods to avoid: peanuts, shellfish
```

---

## `undo_last_change`

Reverses the latest change made through this server to lists, recipes, the meal plan or collections. Takes no parameters. A batch from `add_items` counts as one change. Call it again to go back further, up to 20 changes.

```json
{ "name": "undo_last_change", "arguments": {} }
```

- It doesn't cover changes made in the AnyList app.
- Changes are remembered in memory, separately for each AnyList account, and forgotten when the server restarts.
- A restored recipe isn't put back into its collections.

---

## Typical multi-step interaction

1. **Browse recipes** — `recipes_view` → `list`
2. **Plan** — `plan_to_shop` → `preview`, then `revise` if needed
3. **Add it all** — `plan_to_shop_confirm`
