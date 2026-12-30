import { textResponse, errorResponse } from "./helpers.js";
import { undoLastChange } from "../change-history.js";

export function register(server, getClient) {
  server.registerTool("undo_last_change", {
    title: "Undo Last Change",
    description: `Undo the most recent change made to AnyList through this server: to lists, recipes, the meal plan or collections. Call again to undo the one before. Only call it when the user asks to undo or reverse something. It doesn't cover changes made in the AnyList app, and is cleared when the server restarts.`,
    inputSchema: {},
  }, async () => {
    try {
      const client = await getClient();
      await client.login();
      const result = await undoLastChange(client);
      if (!result) return textResponse("Nothing to undo: no changes have been made here since the server started.");
      if (result.errors.length) {
        const done = result.steps - result.errors.length;
        return errorResponse(`Undoing "${result.label}" worked for ${done} of ${result.steps} parts. Problems: ${result.errors.join("; ")}`);
      }
      return textResponse(`Undone: ${result.label}.${result.next ? ` The change before that was: ${result.next}.` : ""}`);
    } catch (error) {
      return errorResponse(`Undo failed: ${error.message}`);
    }
  });
}
