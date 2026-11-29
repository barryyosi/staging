// A comment written or edited a moment ago (its `timestamp` moves on every
// edit) replaces the focused form in the same spot. Its bubble starts with the
// form's focus ring and lets it go, so posting reads as the draft settling in
// place. Read once, when the bubble mounts.
const FRESH_MS = 1000;

export const isFreshComment = (comment) =>
  Date.now() - (comment.timestamp || 0) < FRESH_MS;
