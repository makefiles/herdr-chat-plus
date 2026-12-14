// Paths for the composer's @ menu. The shell does the listing and the folder
// names, so the interface thread only filters.

// The project's files: git's list, or a walk outside git, nearest files first.
export const PROJECT_PATHS = `cd "$1" 2>/dev/null || exit 0
{ git -c core.quotepath=off ls-files -co --exclude-standard 2>/dev/null ||
  { find . -mindepth 1 -maxdepth 6 \\( -name node_modules -o -name .git \\) -prune -o -type f -print 2>/dev/null |
    awk -F/ '{ print NF "\\t" $0 }' | sort -n | cut -f2-
    find . -mindepth 7 -type f -not -path '*/node_modules/*' -not -path '*/.git/*' 2>/dev/null; } | sed 's|^./||'; } | head -20000 |
awk '{ path = $0
  while (match(path, "/[^/]*$")) { path = substr(path, 1, RSTART - 1); if (seen[path]++) break; print path "/" }
  print }'`;

// One folder's entries, for a path being typed ("~/", "/", "../" or inside the project).
export const FOLDER_PATHS = `unset CDPATH; cd "$1" 2>/dev/null || exit 0
case "$2" in "~/"*) dir="$HOME/\${2#"~/"}" ;; *) dir="$2" ;; esac
cd "$dir" 2>/dev/null || exit 0
ls -1ApL 2>/dev/null | head -20000`;

// "~/Down" is the folder "~/" and the name "Down" in it; a bare name has no folder.
export function splitMention(query) {
  if (query === "~") return { dir: "~/", name: "" };
  const at = query.lastIndexOf("/") + 1;
  return { dir: query.slice(0, at), name: query.slice(at) };
}

export function pathList(text, prefix = "") {
  const paths = text.split("\n").filter(Boolean).map((path) => prefix + path);
  return { paths, lower: paths.map((path) => path.toLowerCase()) };
}

// The best matches: names that start with the query, then names that contain
// it, then paths that do; shorter paths first. Keeps only the best while it
// walks the list, because sorting every path took longer than a keystroke.
export function matchPaths({ paths, lower }, query, limit = 50) {
  const q = query.toLowerCase(), best = [];
  for (let i = 0; i < lower.length; i++) {
    const path = lower[i];
    if (q && !path.includes(q)) continue;
    const base = path.lastIndexOf("/", path.length - 2) + 1;
    const group = !q || path.startsWith(q, base) ? 0 : path.includes(q, base) ? 1 : 2;
    const rank = group * 100000 + path.length;
    const last = best.length === limit ? best[limit - 1] : null;
    if (last && (rank > last.rank || (rank === last.rank && path > last.path))) continue;
    let at = best.length;
    while (at > 0 && (best[at - 1].rank > rank || (best[at - 1].rank === rank && best[at - 1].path > path))) at--;
    best.splice(at, 0, { rank, path, index: i });
    if (best.length > limit) best.pop();
  }
  return best.map((hit) => paths[hit.index]);
}

// A folder's entries that fit the name being typed; hidden ones last.
export function matchFolder({ paths, lower }, dir, name) {
  const q = name.toLowerCase();
  const hits = paths.map((path, i) => ({ path, name: lower[i].slice(dir.length) })).filter((x) => x.name.includes(q));
  const rank = (x) => (x.name.startsWith(q) ? 0 : 2) + (x.name.startsWith(".") && !q.startsWith(".") ? 1 : 0);
  return hits.map((x) => ({ ...x, rank: rank(x) })).sort((a, b) => a.rank - b.rank || (a.name < b.name ? -1 : 1)).map((x) => x.path);
}
