// Fixed-window request limiter, held in memory. One process serves everything,
// so counts need no shared store; a restart clears them.
//
// maxPerIp stops one client guessing quickly. maxTotal is a ceiling across all
// clients, for guesses spread over many addresses. It also bounds the CPU that
// strangers can make bcrypt burn on a small home server.
export function createRateLimiter({ windowMs, maxPerIp, maxTotal = Infinity, now = Date.now }) {
  let windowStart = now();
  let total = 0;
  const perIp = new Map();

  return function rateLimit(req, res, next) {
    const time = now();
    if (time - windowStart >= windowMs) {
      windowStart = time;
      total = 0;
      perIp.clear(); // also keeps the map from growing for ever
    }

    const count = perIp.get(req.ip) || 0;
    if (count >= maxPerIp || total >= maxTotal) {
      const retryAfter = Math.ceil((windowStart + windowMs - time) / 1000);
      console.log(`[rate-limit] refused ${req.method} ${req.path} ip=${req.ip} (${count >= maxPerIp ? "per-client" : "overall"} limit)`);
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).send("Too many attempts. Please wait a few minutes and try again.");
    }
    perIp.set(req.ip, count + 1);
    total += 1;
    next();
  };
}
