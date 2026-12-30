import { z } from "zod";
import { foodsToAvoidIn, household } from "../household.js";

// Clients ask before running a tool that can change something, and go by the
// whole tool, not the action. So each tool that both reads and writes is offered
// as two: looking at a list then needs no approval, and approval covers changes
// only. The tools themselves don't know: this sits between them and the server.

const VIEW = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const CHANGE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

const TOOLS = {
  health_check: [{ name: "health_check", annotations: VIEW }],
  shopping: [
    {
      name: "shopping_view", title: "View Shopping Lists", intro: "Look at AnyList shopping lists. Changes nothing.",
      actions: ["list_lists", "list_items", "get_favorites", "get_recents", "list_stores"],
      params: ["list_name", "include_checked", "include_notes"], annotations: VIEW,
    },
    {
      name: "shopping", title: "Change Shopping Lists", intro: "Change AnyList shopping lists. To look at one, use shopping_view.",
      without: ["include_checked", "include_notes"], annotations: CHANGE,
    },
  ],
  recipes: [
    {
      name: "recipes_view", title: "View Recipes", intro: "Look at saved AnyList recipes. Changes nothing.",
      actions: ["list", "get"], params: ["name", "search"], annotations: VIEW,
    },
    {
      name: "recipes", title: "Change Recipes", intro: "Add, import, change or delete AnyList recipes. To look at them, use recipes_view.",
      without: ["search"], annotations: { ...CHANGE, openWorldHint: true },
    },
  ],
  meal_plan: [
    {
      name: "meal_plan_view", title: "View Meal Plan", intro: "Look at the AnyList meal plan. Changes nothing.",
      actions: ["list_events", "list_labels"], params: ["start_date", "end_date"], annotations: VIEW,
    },
    {
      name: "meal_plan", title: "Change Meal Plan", intro: "Change the AnyList meal plan. To look at it, use meal_plan_view.",
      without: ["start_date", "end_date"], annotations: CHANGE,
    },
  ],
  recipe_collections: [
    { name: "recipe_collections_view", title: "View Recipe Collections", description: "Show all AnyList recipe collections and what is in them. Changes nothing.", actions: ["list"], params: [], annotations: VIEW },
    { name: "recipe_collections", title: "Change Recipe Collections", intro: "Change AnyList recipe collections. To look at them, use recipe_collections_view.", annotations: CHANGE },
  ],
  plan_to_shop: [
    { name: "plan_to_shop", actions: ["preview", "revise"], annotations: VIEW },
    {
      name: "plan_to_shop_confirm", title: "Add Plan to AnyList",
      description: "Add a plan from plan_to_shop to the shopping list and the meal plan. Only after the user has seen that plan and said yes.",
      actions: ["confirm"], params: ["plan_id"], required: ["plan_id"], annotations: { ...CHANGE, destructiveHint: false },
    },
  ],
  undo_last_change: [{ name: "undo_last_change", annotations: CHANGE }],
};

// Where a food to avoid could come in unnoticed. plan_to_shop does its own check.
const CHECKED = { recipes: ["get", "create", "update", "import_url", "normalize"], shopping: ["add_item", "add_items"] };

/** Add a warning to a result that names a food to avoid, so that no client can miss it. */
function warn(tool, params, result) {
  if (result.isError || !CHECKED[tool]?.includes(params.action)) return result;
  const text = [JSON.stringify(params), ...result.content.map((c) => c.text)].join(" ");
  const foods = foodsToAvoidIn(text, household().avoid);
  if (!foods) return result;
  return { ...result, content: [{ type: "text", text: `⚠️ FOODS TO AVOID: this names ${foods.join(", ")}, which someone in this household must avoid. Tell the user.` }, ...result.content] };
}

/** A description with its own first line, and only the lines about these actions. */
function describe(description, intro, actions) {
  const lines = description.split("\n").filter((line) => {
    const action = /^- (\w+): /.exec(line)?.[1];
    return !action || actions.includes(action);
  });
  if (intro) lines[0] = `${intro} Actions:`;
  return lines.join("\n");
}

/** A stand-in for the server that registers each tool the way TOOLS says. */
export function splitting(server) {
  return {
    server: server.server,
    registerTool(tool, config, handler) {
      const every = config.inputSchema.action?.options ?? [];
      const claimed = TOOLS[tool].flatMap((part) => part.actions ?? []);
      const parts = TOOLS[tool].map((part) => {
        const actions = part.actions ?? every.filter((a) => !claimed.includes(a));
        const inputSchema = Object.fromEntries(Object.entries(config.inputSchema)
          .filter(([key]) => key !== "action" && (!part.params || part.params.includes(key)) && !part.without?.includes(key))
          .map(([key, type]) => [key, part.required?.includes(key) ? type.unwrap() : type]));
        // With one action there is nothing to choose.
        const action = actions.length === 1 ? { action: actions[0] } : {};
        const write = (description) => part.description ?? describe(description, part.intro, actions);
        const registered = server.registerTool(part.name, {
          title: part.title ?? config.title,
          description: write(config.description),
          inputSchema: actions.length > 1 ? { action: z.enum(actions).describe("The action to perform"), ...inputSchema } : inputSchema,
          annotations: part.annotations,
        }, async (params, extra) => {
          const full = { ...params, ...action };
          return warn(tool, full, await handler(full, extra));
        });
        return { registered, write };
      });
      return {
        update: ({ description }) => parts.forEach(({ registered, write }) => registered.update({ description: write(description) })),
      };
    },
  };
}
