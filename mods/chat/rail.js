// The rail beside the conversation with a short line for each of the person's
// requests, after Ovis's chat minimap: a line leads to its request. When they
// don't fit, one line stands for several.

export const RAIL_MIN = 4;
const STEP = 8, TICK_MIN = 4;

// The rail's height within `room`, and its lines: where each sits (0 at the
// top, 1 at the bottom) and which request it leads to.
export function railTicks(count, room) {
  const height = Math.max(0, Math.min((count - 1) * STEP, room));
  const slots = height > 0 ? Math.min(count, Math.floor(height / TICK_MIN) + 1) : 0;
  if (count < RAIL_MIN || slots < RAIL_MIN) return { height: 0, ticks: [] };
  const ticks = Array.from({ length: slots }, (_, slot) => ({
    at: slot / (slots - 1),
    index: slot === slots - 1 ? count - 1 : slots >= count ? slot : Math.floor((slot * count) / slots),
  }));
  return { height, ticks };
}

// The line of the request being read: of the first request whose top is on
// screen, or of the last one above the screen. `tops` are the requests' tops
// from the top of the screen, NaN for one not placed.
export function railCurrent(tops, viewH, slots) {
  let index = -1;
  for (const [i, top] of tops.entries()) {
    if (!Number.isFinite(top)) continue;
    if (top >= 0 && top < viewH) { index = i; break; }
    if (top < 0) index = i;
  }
  if (index < 0) return null;
  const count = tops.length;
  return slots >= count ? index : Math.min(slots - 1, Math.floor(((index + 1) * slots - 1) / count));
}

// One of the person's requests, as the rail counts them.
export const isAsk = (e) => e.kind === "user" && !e.command && Boolean(e.text?.trim());

// How many of a long log's requests come before the ones read from its end.
// `all` are the texts of every request in the log when it was indexed;
// `loaded`, those read, may go on with newer ones. Null when they don't line up.
export function olderCount(all, loaded) {
  const run = (from, at, n) => { for (let i = 0; i < n; i++) if (all[from + i] !== loaded[at + i]) return false; return true; };
  // The longest end of `all` that starts `loaded`.
  for (let q = 0; q < all.length; q++) if (all.length - q <= loaded.length && run(q, 0, all.length - q)) return q;
  // All of it inside `loaded`, after older messages the index doesn't have
  // (a Codex conversation's parent).
  for (let at = 1; at + all.length <= loaded.length; at++) if (run(0, at, all.length)) return 0;
  // None read yet are in the index: all of it is older, unless they disagree.
  return loaded.length && all.includes(loaded[0]) ? null : all.length;
}

// What a line shows on hover: the request's start, on one line.
export function railLabel(text, n) {
  const line = Array.from(String(text ?? "").replace(/\s+/g, " ").trim());
  return `${n}. ${line.length > 120 ? `${line.slice(0, 119).join("")}…` : line.join("")}`;
}
