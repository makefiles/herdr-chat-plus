// Finds the session log an agent terminal is writing, and reads it as it grows.
import { exec } from "herdr";

// Start this far from the end of a long log; earlier history is skipped.
const TAIL_BYTES = 4 * 1024 * 1024;
const TAIL_CHUNK_BYTES = 4 * 1024 * 1024;

const sh = (script, args, on) => exec("sh", ["-c", script, "sh", ...args], { on });

export const machineOf = (address) => (address?.includes("/") ? address.split("/")[0] : null);

// Whether a shell waits for input in the terminal. An agent that quit may leave
// its last status behind, and a message would run as a shell command.
function atPrompt(term) {
  const { name, argv } = term?.foreground ?? {};
  return /^-?(?:ba|z|fi|da|k)?sh$/.test(name ?? "") && Array.isArray(argv)
    && argv.slice(1).every((arg) => /^(?:--.*|-[^c]*)$/.test(arg));
}

// Whether the terminal shows Claude's list of conversations, as after /exit in
// one that runs in the background. A message typed there starts a new one.
export const atClaudeList = (term) => !term?.report && /^(?:.* · )?claude agents$/.test(term?.title ?? "");

export function agentKind(term) {
  if (atPrompt(term) || atClaudeList(term)) return null;
  const argv0 = term?.argv?.[0]?.split("/").pop() ?? "";
  const what = `${term?.report?.app ?? ""} ${term?.foreground?.name ?? ""} ${term?.program?.key ?? ""} ${argv0}`.toLowerCase();
  return what.includes("claude") ? "claude" : what.includes("codex") ? "codex" : /\b(agy|antigravity)\b/.test(what) ? "agy" : null;
}

export async function codexProcess(term) {
  if (term?.state !== "live") return null;
  const on = machineOf(term.address);
  const pid = term.foreground?.pid;
  if (Number.isSafeInteger(pid) && pid > 0) {
    const started = await exec("ps", ["-p", String(pid), "-o", "lstart="], { on });
    return started.code === 0 && started.stdout.trim() ? { pid, key: `${pid}:${started.stdout.trim()}` } : null;
  }
  if (!Number.isSafeInteger(term.pid) || term.pid <= 0) return null;
  // The terminal PID may be a shell and the foreground group leader may be
  // a wrapper. Require one Codex in that same foreground group. macOS prints
  // the command with its path, and its ps has no session ID.
  const result = await sh(`
set -f
set -- $(ps -p "$1" -o tpgid=)
case "$1" in ''|0|*[!0-9]*) exit 1 ;; esac
pid=$(ps -e -o pid= -o pgid= -o tpgid= -o comm= |
  awk -v group="$1" '
    $2 == group && $3 == group && /[ \\/]codex([.]exe)?$/ { pid = $1; count++ }
    END { if (count == 1) print pid; else exit 1 }
  ') || exit 1
printf '%s:' "$pid"
ps -p "$pid" -o lstart= || exit 1
# Linux: its exact argv, one per line, for the terminal-title identity check.
if [ -r "/proc/$pid/cmdline" ]; then tr '\\0' '\\n' < "/proc/$pid/cmdline"; fi
`, [String(term.pid)], on);
  const [first = "", ...rest] = result.stdout.split("\n");
  const match = /^(\d+):\s*(\S.+)$/.exec(first.trim());
  if (result.code !== 0 || !match) return null;
  const argv = rest.at(-1) === "" ? rest.slice(0, -1) : rest;
  return { pid: Number(match[1]), key: `${match[1]}:${match[2].trim()}`, argv: argv.length ? argv : null };
}

// A Claude process can have its own config directory. Keep session discovery
// and background continuations inside that directory, even for identical IDs.
const CLAUDE = `
python3 - "$1" $(pgrep -P "$1" 2>/dev/null) <<'PY'
import json, os, re, sys
from pathlib import Path

def session(pid):
    root = Path.home() / ".claude"
    if sys.platform.startswith("linux"):
        data = Path("/proc/" + pid + "/environ").read_bytes()
        paths = {}
        for entry in data.split(b"\\0"):
            name, _, value = entry.partition(b"=")
            if name in (b"HOME", b"CLAUDE_CONFIG_DIR"):
                paths[name] = Path(os.fsdecode(value))
        root = paths[b"CLAUDE_CONFIG_DIR"] if b"CLAUDE_CONFIG_DIR" in paths else paths[b"HOME"] / ".claude"
        if not root.is_absolute() or any(c in str(root) for c in "\\r\\n"):
            raise ValueError()
    try:
        record = (root / "sessions" / (pid + ".json")).read_text()
    except FileNotFoundError:
        return None
    info = json.loads(record)
    if str(info.get("pid", pid)) != pid:
        raise ValueError()
    return root / "projects", info["sessionId"]

def log(projects, key):
    if not isinstance(key, str) or not re.fullmatch("[A-Za-z0-9-]+", key):
        return None
    files = list(projects.glob("*/" + key + ".jsonl"))
    return files[0] if len(files) == 1 else None

try:
    match = session(sys.argv[1])
    if not match:
        children = []
        for pid in sys.argv[2:]:
            try:
                child = session(pid)
            except FileNotFoundError:
                continue  # Child exited after pgrep.
            if child:
                children.append(child)
        if len(children) != 1:
            sys.exit()
        match = children[0]
    projects, key = match
    path = log(projects, key)
    if not path:
        sys.exit()
    # Follow moves until someone resumes the old conversation.
    for _ in range(5):
        with path.open("rb") as f:
            size = f.seek(0, 2)
            f.seek(max(0, size - 65536))
            lines = f.read().splitlines()
        for line in reversed(lines):
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if isinstance(event, dict) and event.get("type") in ("user", "assistant", "continued-in"):
                break
        else:
            break
        if event.get("type") != "continued-in":
            break
        moved = log(projects, event.get("continuedInSessionId"))
        if not moved:
            break
        path = moved
    print(path)
except (OSError, ValueError, KeyError, TypeError):
    pass
PY`;

// An open rollout is a candidate, not proof after an in-process fork.
const CODEX = `
kids=$(pgrep -P "$1" | tr '\\n' ' ')
grand=$(for k in $kids; do pgrep -P "$k"; done | tr '\\n' ' ')
for p in "$1" $kids $grand; do
  { lsof -nP -p "$p" -Fn 2>/dev/null | sed -n 's/^n//p'; ls -l "/proc/$p/fd" 2>/dev/null | sed 's/.* -> //'; } | grep '/sessions/.*rollout-.*\\.jsonl$'
done | sort -u | { files=$(cat); [ "$(printf '%s\\n' "$files" | grep -c .)" = 1 ] && printf '%s\\n' "$files"; }`;

// Antigravity (agy) writes ~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl.
// Root user conversations always begin at step 0 with USER_INPUT; subagents begin with SYSTEM_MESSAGE.
const AGY = `
kids=$(pgrep -P "$1" 2>/dev/null | tr '\\n' ' ')
grand=$(for k in $kids; do pgrep -P "$k" 2>/dev/null; done | tr '\\n' ' ')
pids="$1 $kids $grand"
ids=$(ps -o args= -p $pids 2>/dev/null | grep -Eo -- '--conversation[= ][0-9a-fA-F-]{36}' | grep -Eo '[0-9a-fA-F-]{36}')
if [ -z "$ids" ]; then
  ids=$(for p in $pids; do
    { lsof -nP -p "$p" -Fn 2>/dev/null | sed -n 's/^n//p'; ls -l "/proc/$p/fd" 2>/dev/null | sed 's/.* -> //'; }
  done | grep -Eo '/antigravity-cli/(presence|conversations|brain)/[0-9a-fA-F-]{36}' | grep -Eo '[0-9a-fA-F-]{36}$' | sort -u)
fi
best=""
for id in $ids; do
  d="$HOME/.gemini/antigravity-cli/brain/$id/.system_generated/logs"
  log=""
  if [ -f "$d/transcript_full.jsonl" ]; then log="$d/transcript_full.jsonl"
  elif [ -f "$d/transcript.jsonl" ]; then log="$d/transcript.jsonl"
  fi
  [ -n "$log" ] || continue
  head -n 1 "$log" 2>/dev/null | grep -q '"USER_INPUT"' || continue
  if [ -z "$best" ] || [ "$log" -nt "$best" ]; then best="$log"; fi
done
[ -n "$best" ] && printf '%s\\n' "$best"`;

export async function locate(term, kind) {
  const pid = term?.foreground?.pid;
  if (!pid) return null;
  const on = machineOf(term.address);
  const script = kind === "codex" ? CODEX : kind === "agy" ? AGY : CLAUDE;
  const r = await sh(script, [String(pid), term.foreground.cwd ?? ""], on);
  return r.stdout.trim().split("\n")[0] || null;
}

// Track raw byte offsets in Python before UTF-8 decoding so splitting a
// multi-byte character at the tail boundary never shifts future offsets, and
// cap each read well below Herdr's 8 MiB exec stdout limit.
export const TAIL_PY = `
import os, sys
path, off, budget, skip, cap = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4] == "1", int(sys.argv[5])
size = os.path.getsize(path)
trunc = False
if off < 0:
    off = max(0, size - budget)
    skip = off > 0
    trunc = skip
elif off > size:
    off = 0
    skip = False
end = min(size, off + cap)
with open(path, "rb") as f:
    f.seek(off)
    data = f.read(max(0, end - off))
    while end < size and b"\\n" not in data and len(data) < 6 * 1024 * 1024:
        extra = f.read(min(1024 * 1024, size - end))
        if not extra: break
        data += extra
        end += len(extra)
cut = data.rfind(b"\\n")
if cut < 0:
    sys.stdout.write(f"{off} {int(trunc)} {int(skip)} {size}\\n")
    sys.exit(0)
chunk = data[:cut + 1]
off += cut + 1
if skip:
    chunk = chunk.split(b"\\n", 1)[1]
    skip = False
sys.stdout.write(f"{off} {int(trunc)} {int(skip)} {size}\\n")
sys.stdout.write(chunk.decode("utf-8", errors="replace"))
`;

// The person's messages anywhere in a log, each with the byte where its line
// starts, for the request rail: the lines the task list reads, without pictures
// or Codex compaction records, in pages that fit what exec returns.
const REQUESTS = `grep -abE "$1" "$2" | grep -av '^[0-9]*:{"type":"api-request' | grep -av '^[0-9]*:{"timestamp":"[^"]*",\\("ordinal":[0-9]*,\\)\\?"type":"compacted"' | sed -E 's#"(data|image_url)": ?"[^"]*"#"\\1":""#g' | LC_ALL=C awk -v from="$3" 'NR > from { n += length($0) + 1; if (n > 6000000 && NR > from + 1) { cut = 1; exit } print NR ":" $0 } END { if (!cut) print "done" }'`;
const USER = `"role": ?"user", ?"content": ?("|\\[\\{"type": ?"(text|image|input_text|input_image)")|"type": ?"(USER_INPUT|queued_command)"`;
// Null unless every page came.
export async function requestLines(file, on) {
  const out = [];
  for (let from = 0, page = 0; page < 16; page++) {
    const r = await exec("sh", ["-c", REQUESTS, "sh", USER, file, String(from)], { on, timeout: 10000 });
    const before = from;
    for (const line of r.stdout.split("\n")) {
      const m = /^(\d+):(\d+):(\{[\s\S]*)$/.exec(line);
      if (m) { from = Number(m[1]); out.push({ at: Number(m[2]), line: m[3] }); }
    }
    if (/(^|\n)done\n$/.test(r.stdout)) return out;
    if (from === before) break;
  }
  return null;
}

// Reads complete new lines from `file` since the last call.
export class Tail {
  constructor(file, on, bytes = TAIL_BYTES) {
    this.bytes = bytes;
    this.file = file;
    this.on = on;
    this.offset = null;
    this.skipFirst = false;
    this.truncated = false;
    // The log got shorter: another one took its place.
    this.replaced = false;
  }

  async read() {
    const out = [];
    let targetSize = null;
    for (let guard = 0; guard < 64; guard++) {
      const first = this.offset === null;
      const r = await exec("python3", [
        "-c", TAIL_PY, this.file, String(first ? -1 : this.offset),
        String(this.bytes), this.skipFirst ? "1" : "0", String(TAIL_CHUNK_BYTES),
      ], { on: this.on });
      if (r.code !== 0) throw new Error(r.stderr.trim() || "can't read the session log");
      const nl = r.stdout.indexOf("\n");
      const [nextOff, trunc, nextSkip, fileSize] = (nl < 0 ? r.stdout : r.stdout.slice(0, nl)).trim().split(" ").map(Number);
      const prevOff = this.offset;
      this.offset = nextOff;
      if (first) this.truncated = Boolean(trunc);
      else if (fileSize < prevOff) this.replaced = true;
      this.skipFirst = Boolean(nextSkip);
      if (targetSize === null) targetSize = fileSize;
      const body = nl < 0 ? "" : r.stdout.slice(nl + 1);
      if (body) out.push(...body.split("\n").filter(Boolean));
      if (this.offset >= targetSize || this.offset === prevOff || !body && first) break;
    }
    return out;
  }
}

// Fork candidates are offered explicitly: a sibling branch is not proof of
// which thread the running TUI currently owns.
export async function forkCandidates(file, term) {
  const script = `
import json,pathlib,sys
cwd=sys.argv[2]
root=pathlib.Path.home()/".codex"/"sessions"
found=[]
for path in root.rglob("rollout-*.jsonl"):
    try:
        with path.open() as stream: m=json.loads(stream.readline()).get("payload",{})
        if m.get("cwd")==cwd and m.get("originator")=="codex-tui":
            found.append({"file":str(path),"id":m["id"],"timestamp":m.get("timestamp","")})
    except Exception: pass
print(json.dumps(sorted(found,key=lambda x:x["timestamp"],reverse=True)))
`;
  const result = await exec("python3", ["-c", script, file ?? "", term.foreground?.cwd ?? ""], { on: machineOf(term.address) });
  if (result.code !== 0) return [];
  try { return JSON.parse(result.stdout); } catch { return []; }
}
