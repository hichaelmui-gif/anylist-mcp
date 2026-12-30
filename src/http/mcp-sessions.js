// In-memory registry of live MCP transport sessions, each owned by the user
// who created it. Sessions are keyed by the transport's session id, but a
// lookup also requires the requesting user's id to match: a valid bearer
// token for one user must not be able to drive another user's session (and so
// reach another user's AnyList account) by presenting their Mcp-Session-Id.
//
// Clients often go away without ending their session, so an always-on server
// would collect them for ever. sweep() closes those unused for idleMs. A client
// that comes back gets the same 404 as after a restart and starts a new one.
export function createSessionStore({ idleMs = 12 * 60 * 60 * 1000, now = Date.now } = {}) {
  const sessions = new Map();
  return {
    set(id, entry) {
      entry.lastUsed = now();
      sessions.set(id, entry);
    },
    delete(id) {
      sessions.delete(id);
    },
    // Return the session only if it exists and belongs to userId; otherwise
    // null, which callers treat the same as an unknown session.
    get(id, userId) {
      const entry = sessions.get(id);
      if (!entry || entry.userId !== userId) return null;
      entry.lastUsed = now();
      return entry;
    },
    // Entries marked endsWithConnection (SSE) remove themselves when their
    // connection drops, and may be quiet while still in use: leave them alone.
    // Returns how many sessions were closed.
    sweep() {
      let closed = 0;
      for (const [id, entry] of sessions) {
        if (entry.endsWithConnection || now() - entry.lastUsed < idleMs) continue;
        sessions.delete(id);
        entry.server?.close().catch((err) => console.error("Closing idle MCP session failed:", err.message));
        closed += 1;
      }
      return closed;
    },
  };
}
