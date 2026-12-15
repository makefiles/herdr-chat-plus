// A long paste goes with the message as a text file, as in Ovis, so the
// message box and the conversation stay readable.

const LONG_CHARS = 1500, LONG_LINES = 25;

export const lineCount = (text) => text.replace(/\n$/, "").split("\n").length;

export const isLongPaste = (text) => text.length >= LONG_CHARS || lineCount(text) >= LONG_LINES;

// What one change put into the text: where, and what. Null when nothing was
// put in. The cursor sits at the end of what was put in, which tells "ab"
// pasted before "ab" from "ab" pasted after it. Over a selection the start
// can't be told: a paste starting like the selection starts after the shared
// characters, which then stay in the text around it.
export function inserted(before, after, cursor = after.length) {
  let end = 0;
  while (end < before.length && end < after.length - cursor && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  let start = 0;
  while (start < before.length - end && start < after.length - end && before[start] === after[start]) start++;
  // Never split a character made of two UTF-16 units, such as an emoji.
  if (start > 0 && /[\uD800-\uDBFF]/.test(after[start - 1])) start--;
  if (end > 0 && /[\uDC00-\uDFFF]/.test(after[after.length - end])) end--;
  const text = after.slice(start, after.length - end);
  return text ? { at: start, text } : null;
}
