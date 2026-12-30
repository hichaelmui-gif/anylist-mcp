import { z } from "zod";
import { textResponse, errorResponse } from "./helpers.js";
import { rememberChange } from "../change-history.js";
import { confirmPlan, describePlan, makePlan, revisePlan } from "../plan-to-shop.js";

export function register(server, getClient) {
  server.registerTool("plan_to_shop", {
    title: "Plan to Shop",
    description: `Turn one or more saved recipes into a shopping list: scales each to the number of people, combines matching ingredients, leaves out what is already waiting on the list, and puts dated meals on the meal plan. Use this whenever the user wants to shop for recipes or plan meals. Actions:
- preview: Work out the plan and show it. Changes nothing. Needs meals
- revise: Change lines of a plan (rename, set a quantity, skip, merge) and show it again. Needs plan_id and changes
- confirm: Add the plan to AnyList. Needs plan_id. Only after the user has seen this plan and said yes

To add an approved plan to AnyList, use plan_to_shop_confirm.
Before preview, ask how many people each meal is for. Never assume it, even if the user planned for some number before.`,
    inputSchema: {
      action: z.enum(["preview", "revise", "confirm"]).describe("The step to perform"),
      meals: z.array(z.object({
        recipe: z.string().describe("Exact name of a saved recipe"),
        people: z.number().positive().describe("How many people this meal is for, as the user said"),
        servings: z.number().positive().optional().describe("How many the recipe serves, only if the recipe doesn't say and the user told you"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Date for the meal plan, YYYY-MM-DD. Leave out to keep it off the meal plan"),
      })).min(1).max(21).optional().describe("The meals to shop for (preview)"),
      list_name: z.string().optional().describe("Shopping list (preview; defaults to the configured list)"),
      plan_id: z.string().optional().describe("The plan's id, from preview (revise, confirm)"),
      changes: z.array(z.object({
        line: z.number().int().describe("Line number in the plan"),
        name: z.string().min(1).optional().describe("New name for the shopping list"),
        quantity: z.union([z.number().positive(), z.string()]).optional().describe("New quantity; \"\" for none"),
        skip: z.boolean().optional().describe("true to leave this line out"),
        include: z.boolean().optional().describe("true to set the quantity of an item that is already on the list, instead of leaving it as it is"),
        merge_into: z.number().int().optional().describe("Add this line's amounts to that line and drop this one"),
      })).min(1).optional().describe("Changes to lines (revise)"),
    },
  }, async ({ action, meals, list_name, plan_id, changes }) => {
    try {
      const need = (value, name) => {
        if (value === undefined) throw new Error(`"${name}" is required`);
      };
      const client = await getClient();
      switch (action) {
        case "preview":
          need(meals, "meals");
          return textResponse(describePlan(await makePlan(client, list_name ?? null, meals)));
        case "revise":
          need(plan_id, "plan_id");
          need(changes, "changes");
          return textResponse(describePlan(await revisePlan(client, plan_id, changes)));
        case "confirm": {
          need(plan_id, "plan_id");
          const result = await confirmPlan(client, plan_id);
          rememberChange(client, result.label, result.undo);
          return result.problems.length
            ? errorResponse(`${result.text} Some of it failed: ${result.problems.join("; ")}`)
            : textResponse(result.text);
        }
      }
    } catch (error) {
      return errorResponse(`Plan to shop ${action} failed: ${error.message}`);
    }
  });
}
