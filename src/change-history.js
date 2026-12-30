// Recent changes made through this server, so the last can be undone. Kept in
// memory per AnyList account: it outlives an idle session but not a restart.
const LIMIT = 20;
const histories = new Map(); // account → [{ label, steps }], oldest first

function changesFor(client) {
  const account = client.accountKey;
  if (!histories.has(account)) histories.set(account, []);
  return histories.get(account);
}

/**
 * Record one change. Each step is an async function that takes the client to
 * use, since the one that made the change may have been closed by then.
 */
export function rememberChange(client, label, steps) {
  const undoable = steps.filter(Boolean);
  if (!undoable.length || !client.accountKey) return;
  const changes = changesFor(client);
  changes.push({ label, steps: undoable });
  if (changes.length > LIMIT) changes.shift();
}

/**
 * Undo the most recent change. Returns null when there is none, else its label,
 * what went wrong (if anything) and the label of the change before it.
 */
export async function undoLastChange(client) {
  const changes = changesFor(client);
  const change = changes.pop();
  if (!change) return null;
  const errors = [];
  for (const step of [...change.steps].reverse()) {
    try {
      await step(client);
    } catch (error) {
      errors.push(error.message);
    }
  }
  return { label: change.label, steps: change.steps.length, errors, next: changes.at(-1)?.label ?? null };
}
