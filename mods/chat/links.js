// Files named in a message as inline code (`docs/a.md`, `~/x.diff:12`) become
// links, once the shell has found them: a name alone doesn't say it's a file.

// A fenced block or a link's label, both kept as they are, or one inline code
// span (the last two groups), which never runs past a blank line.
const CODE = new RegExp([
  /(?:^|\n)[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?![^\n]*`)|~{3,})[\s\S]*?(?:\n[ \t>]*\1[`~]*[ \t]*(?=\n|$)|$)/,
  /\[(?:[^\[\]`\n]|`[^`\n]*`|\[[^\[\]\n]*\])*\][(\[]/,
  /(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])*?[^`])\2(?!`)/,
].map((part) => part.source).join("|"), "g");

function named(code) {
  const text = code.trim();
  if (!/[/.]/.test(text) || text.length > 300 || /[\n\t]/.test(text) || /^[a-z][\w+.-]*:\/\//i.test(text)) return null;
  const [, name, line] = /^(.*?)(?::(\d+)(?::\d+)?)?$/.exec(text);
  return name ? { name, line } : null;
}

export function fileNames(text) {
  const names = new Set();
  for (const [, , , code] of text.matchAll(CODE)) {
    const file = code ? named(code) : null;
    if (file) names.add(file.name);
  }
  return [...names];
}

// `files` maps a name to the file's full path.
export function linkFiles(text, files) {
  return text.replace(CODE, (whole, _fence, _ticks, code) => {
    const file = code ? named(code) : null, path = file && files.get(file.name);
    return path ? `[${whole}](<${path.split("/").map(encodeURIComponent).join("/")}${file.line ? `#L${file.line}` : ""}>)` : whole;
  });
}

// "3~5 ms, 7~9 ms" would be drawn with a line through "5 ms, 7": a single
// tilde stands for itself here, and only ~~two~~ strike text out.
const TILDE = new RegExp(`${CODE.source}|(?<![~/])~(?!~)`, "g");
export function keepTildes(text) {
  return text.replace(TILDE, (whole) => whole === "~" ? "\\~" : whole);
}

// Markdown joins lines with a space; two spaces at the end of a line keep the
// break a person typed.
const BREAK = new RegExp(`${CODE.source}|(?<=\\S)[ \\t]*\\n(?=[ \\t]*\\S)`, "g");
export function keepBreaks(text) {
  return text.replace(BREAK, (whole) => /^[ \t]*\n$/.test(whole) ? "  \n" : whole);
}

// Prints each name that is a file, then its full path. Args: the folder, names.
export const FIND_FILES = `cd "$1" 2>/dev/null || cd /; shift
for name; do
  case "$name" in "~/"*) file="$HOME/\${name#"~/"}" ;; /*) file="$name" ;; *) file="$PWD/$name" ;; esac
  [ -f "$file" ] && printf '%s\\n%s\\n' "$name" "$file"
done; true`;

// Match explicit status labels, not prose like "성공 여부". Use the final
// Markdown offsets so links, selection and copying share the original text.
const LABEL = /(?:^|\n)[ \t]*(?:(?:[-*+>]|\d+[.)]|#{1,6})[ \t]+)?(?:\*\*)?(완료|성공|주의|경고|오류|실패|done|success|warning|caution|error|failed|failure)(?=[:：]|\*\*(?:\s|[:：]|$)|[ \t]*(?:\r?\n|$))/;
const REPLY = new RegExp(CODE.source + "|" + LABEL.source, "gi");

function replyRanges(text) {
  const ranges = [];
  for (const match of text.matchAll(REPLY)) {
    const [whole, , ticks, code, label] = match;
    if (code) {
      const start = match.index + ticks.length;
      ranges.push([start, start + code.length, "#a855f74d"]);
    } else if (label) {
      const end = match.index + whole.length;
      const color = /^(완료|성공|done|success)$/i.test(label) ? "#22c55e50"
        : /^(주의|경고|warning|caution)$/i.test(label) ? "#fbbf2466" : "#ef44444d";
      ranges.push([end - label.length, end, color]);
    }
  }
  return ranges;
}

export function highlightReply(view, text, cache) {
  let ranges = cache?.get(text);
  if (!ranges) {
    ranges = replyRanges(text);
    cache?.set(text, ranges);
  }
  for (const [start, end, color] of ranges) view.highlight_range(start, end, color);
  return view;
}
