import { exec } from "herdr";
import { HISTORY_PY } from "./history.js";
import { machineOf } from "./source.js";
import { codexTitleIdentity } from "./title.js";

// Match only structured conversation bodies, never tool output. Shared fork
// history is deliberately present in every candidate so it cannot break ties.
export const SESSION_PY = `
import os, json, pathlib, sys, re, io, contextlib
screen, cwd, hint, history, *extra = json.loads(sys.argv[1])
identity = extra[0] if extra else None
previous = extra[1] if len(extra) > 1 else None
root = pathlib.Path.home()/".codex"/"sessions"
def primary(meta):
    # Codex subagents (including Guardian) can copy their parent's complete
    # conversation. Their content must never identify the terminal's thread.
    return (bool(re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", meta.get("id", "")))
            and not meta.get("parent_thread_id") and not isinstance(meta.get("source"), dict))
def read_meta(path):
    with pathlib.Path(path).open() as stream:
        item = json.loads(stream.readline())
    return item.get("payload", {}) if item.get("type") == "session_meta" else {}
try:
    previous_valid = not previous or primary(read_meta(previous))
except Exception:
    previous_valid = False
name_shared = named = False
def emit(**result):
    result["invalidPrevious"] = not previous_valid
    if name_shared: result["nameShared"] = True
    if named: result["titleNamed"] = True
    print(json.dumps(result)); sys.exit()
# The terminal supplied this identity. Never replace it with a cwd/text guess
# while its new log is being created or when the prefix is ambiguous.
if identity:
    prefix = identity.get("prefix", "")
    if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{5,12}", prefix):
        raise RuntimeError("Invalid terminal title identity")
    matches = []
    subagent_hits = 0
    for path in root.rglob("rollout-*" + prefix + "*.jsonl"):
        try:
            meta = read_meta(path)
            ident = meta.get("id", "")
            if ident.startswith(prefix) and re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", ident):
                if identity.get("complete") and ident != prefix: continue
                if not primary(meta):
                    subagent_hits += 1
                    continue
                matches.append((str(path), ident))
        except Exception: pass
    found = matches[0] if len(matches) == 1 else (None, None)
    emit(file=found[0], sessionId=found[1], evidence="title", matchCount=len(matches), subagent=bool(subagent_hits and not matches))
def norm(s):
    s = re.sub(r"\\x1b\\[[0-?]*[ -/]*[@-~]", "", s)
    return re.sub(r"[\\W_]+", "", s).casefold()
# A shared daemon can hold many threads. Trust only locks owned directly by
# the foreground process, never a child, daemon, or the newest file.
def writer_ids(pid):
    if not sys.platform.startswith("linux") or type(pid) is not int or pid <= 0:
        return set()
    try:
        with open("/proc/locks") as stream:
            keys = {row[5] for row in map(str.split, stream)
                    if len(row) >= 6 and row[1:5] == ["FLOCK", "ADVISORY", "WRITE", str(pid)]}
        ids = set()
        if keys:
            for path in (root.parent/"thread-writer-locks").glob("*.lock"):
                if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", path.stem): continue
                st = path.lstat()
                key = "%02x:%02x:%d" % (os.major(st.st_dev), os.minor(st.st_dev), st.st_ino)
                if key in keys: ids.add(path.stem)
        return ids
    except OSError:
        return set()
writers = writer_ids(extra[2] if len(extra) > 2 else None)
# Codex's default terminal title is "<thread name> | <project>", or only the
# project while the thread has no name. Recognize only that shape; the folder
# names the project, it never identifies a conversation.
def title_parts(text):
    text = re.sub(r"^[\\u2800-\\u28ff]+\\s+", "", text.strip())
    parts = [part.strip() for part in text.split(" | ")]
    if parts and re.fullmatch(r"\\[[^\\]]*\\]\\s*Action Required", parts[0], re.I): parts = parts[1:]
    return [part for part in parts if part]
title = extra[3] if len(extra) > 3 and isinstance(extra[3], str) else ""
projects = {p.name for p in [pathlib.Path(cwd), *pathlib.Path(cwd).parents] if p.name} if cwd else set()
shown = title_parts(title)
# Herdr can report the shell's launch directory after a cd. Only use its
# current directory to validate the project label for a foreground writer.
terminal_pid = extra[4] if len(extra) > 4 else None
live_project = False
if (sys.platform.startswith("linux") and shown and shown[-1] not in projects
        and len(extra) > 2 and type(extra[2]) is int and extra[2] > 0
        and type(terminal_pid) is int and terminal_pid > 0):
    try:
        if os.getsid(terminal_pid) == os.getsid(extra[2]):
            here = pathlib.Path(os.readlink("/proc/%d/cwd" % terminal_pid))
            live_project = shown[-1] in {p.name for p in [here, *here.parents]}
    except (OSError, OverflowError): pass
named = " | ".join(shown[:-1]) if len(shown) >= 2 and (shown[-1] in projects or live_project) else None
unnamed = len(shown) == 1 and (shown[0] in projects or live_project)
names = None
def thread_names():
    global names
    if names is None:
        names = {}
        try:
            with open(root.parent/"session_index.jsonl", encoding="utf-8", errors="replace") as stream:
                for line in stream:
                    try: item = json.loads(line)
                    except ValueError: continue
                    if isinstance(item, dict) and isinstance(item.get("id"), str) and isinstance(item.get("thread_name"), str):
                        names[item["id"]] = " ".join(item["thread_name"].split())
        except OSError: pass
    return names
def same_name(stored, text):
    text = " ".join(text.split())
    if not stored: return False
    cut = re.fullmatch(r"(.{8,}?)(?:\\.\\.\\.|…)", text, re.S)
    return stored == text or bool(cut and stored.startswith(cut.group(1)))
def previous_name():
    try: return thread_names().get(read_meta(previous).get("id"))
    except Exception: return None
# Threads some process has open now: this TUI, or a daemon serving it.
def open_ids():
    if not sys.platform.startswith("linux"): return None
    try:
        lockdir = root.parent/"thread-writer-locks"
        if not lockdir.is_dir(): return None
        with open("/proc/locks") as stream:
            keys = {row[5] for row in map(str.split, stream) if len(row) >= 6 and row[1] == "FLOCK" and row[3] == "WRITE"}
        ids = set()
        for path in lockdir.glob("*.lock"):
            if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", path.stem): continue
            st = path.lstat()
            if "%02x:%02x:%d" % (os.major(st.st_dev), os.minor(st.st_dev), st.st_ino) in keys: ids.add(path.stem)
        return ids
    except OSError:
        return None
subagents = set()
found = []
all_sessions = []
for path in root.rglob("rollout-*.jsonl"):
    try:
        meta = read_meta(path)
        if not primary(meta):
            if meta.get("parent_thread_id") or (isinstance(meta.get("source"), dict) and "subagent" in meta["source"]):
                subagents.add(meta.get("id"))
            continue
        all_sessions.append((str(path), meta.get("id")))
        if meta.get("cwd") == cwd: found.append((str(path), meta.get("id")))
    except Exception: pass
# Only a visible status panel can provide an exact identity. UUIDs in ordinary
# conversation text, command examples or scrollback are not identity evidence.
panels = list(re.finditer(
    r"(?m)^[ \\t]*>_[ \\t]+Session status(?:[ \\t]+v[^\\n]+)?[ \\t]*$\\n"
    r"(?:[ \\t]*\\n)*[ \\t]*Overview[ \\t]+Configuration[ \\t]+Session[ \\t]*$",
    screen,
))
if panels:
    rows = []
    remaining = iter(screen[panels[-1].end():].splitlines())
    for line in remaining:
        if not line.strip() or re.match(
            r"^[ \\t]*(?:Account|ChatGPT workspace|Thread name|Collaboration mode|Session|Forked from)[ \\t]*:",
            line,
        ):
            rows.append(line)
            continue
        # The modal footer ends the visible screen. A copy of the panel in
        # conversation text has normal input or further output below it.
        footer = re.fullmatch(
            r"[ \\t]*(?:.*\\bcopy all\\b.*\\bclose|←→.*\\ball\\b.*\\besc)[ \\t]*",
            line,
        )
        if footer and not any(rest.strip() for rest in remaining):
            break
        emit(file=None,evidence="ambiguous")
    else:
        emit(file=None,evidence="ambiguous")
    status_screen = "\\n".join(rows)
    status = True
else:
    status_screen = screen
    status = bool(re.search(r"(?i)context window\\s*:", screen) and re.search(r"(?i)(model|directory)\\s*:", screen))
ids = re.findall(r"(?mi)^\\s*[│┃]?\\s*Session(?: ID)?\\s*:\\s*([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\\s*[│┃]?\\s*$", status_screen)
if status and len(set(ids)) == 1:
    matches = [p for p, ident in all_sessions if ident == ids[0]]
    emit(file=matches[0] if len(matches)==1 else None,evidence="status")
if panels:
    emit(file=None,evidence="ambiguous")
# A changed directory also applies after /new. A lingering writer may
# still belong to the last named thread, even if it is the only writer.
if live_project and unnamed:
    emit(file=None, evidence="new", previousUnnamed=not previous_name(),
         previousLocked=any(p == previous and ident in writers for p, ident in all_sessions))
# The name Codex gave the thread, held open now by exactly one primary.
if named:
    # Count named threads from the index, not only those with a readable log.
    ids = {ident for ident, name in thread_names().items() if same_name(name, named)} - subagents
    live = open_ids()
    if live is not None: ids &= live
    # A TUI that holds its threads itself shows one of them.
    ids = {ident for ident in ids if not writers or ident in writers}
    hits = [p for p, ident in all_sessions if ident in ids]
    if not live_project or (writers and writer_ids(extra[2]) == writers):
        if len(ids) == 1 and len(hits) == 1: emit(file=hits[0], evidence="name")
    # The title names another thread, or a name several open threads share.
    if previous and not same_name(previous_name(), named): previous_valid = False
    name_shared = len(ids) > 1
    if live_project:
        # Never substitute another lock for a missing or ambiguous name.
        # Keep an explicit /status selection only if still locked and named.
        locked = writer_ids(extra[2]) if writers else live
        emit(file=None, evidence="writer", previousLocked=bool(locked) and
             any(p == previous and ident in locked and ident in ids for p, ident in all_sessions))
# A missing log may be a new primary being created during a switch. Below,
# a title without a name means "new" when no exact check finds the thread.
if writers:
    if writer_ids(extra[2]) != writers:
        emit(file=None, evidence="writer", previousLocked=False)
    matches = [(p, ident) for p, ident in all_sessions if ident in writers]
    if len(matches) == 1 and writers - subagents == {matches[0][1]}:
        emit(file=matches[0][0], evidence="writer")
    if unnamed: emit(file=None, evidence="new", previousUnnamed=not previous_name(), previousLocked=any(p == previous for p, _ in matches))
    emit(file=None, evidence="writer", previousLocked=any(p == previous for p, _ in matches))
# Bound the work. Never discard older candidates and select a newer one instead.
if len(found) > 40:
    if unnamed: emit(file=None, evidence="new", previousUnnamed=not previous_name())
    emit(file=None,evidence="too-many-candidates")
anchors = []
for line in screen.splitlines():
    line = re.sub(r"^\\s*[›❯•●│┃]+\\s*", "", line)
    if re.search(r"(?i)context left|shortcuts|esc to|tokens? used|gpt-|codex |session:|https?://|^[-+>$]|^\\s*\\d+[:|]", line): continue
    text = norm(line)
    if len(text) >= 24 and text not in anchors: anchors.append(text)
anchors = anchors[-24:]
scores = []
failed = False
for path, ident in found:
    try:
        output = io.StringIO()
        saved = sys.argv
        sys.argv = ["history", path]
        with contextlib.redirect_stdout(output): exec(history, {})
        sys.argv = saved
        records = json.loads(output.getvalue())["lines"]
        bodies = []
        for line in records:
            item = json.loads(line); p = item.get("payload", {})
            if item.get("type") == "event_msg" and p.get("type") in ("user_message", "agent_message"):
                bodies.append(norm(p.get("message", "")))
            elif item.get("type") == "response_item" and p.get("type") == "message" and p.get("role") in ("user", "assistant"):
                bodies.append(norm("".join(c.get("text", "") for c in p.get("content", []) if c.get("type") in ("input_text", "output_text"))))
        bodies = list(dict.fromkeys(bodies))
        positions = {i: next((j for j, body in enumerate(bodies) if a in body), -1) for i, a in enumerate(anchors)}
        hits = {i for i, j in positions.items() if j >= 0}
        scores.append((path, hits, positions))
    except Exception:
        sys.argv = saved; failed = True
winners = []
for path, hits, positions in scores:
    others = set().union(*(h for p, h, _ in scores if p != path))
    unique = sorted(hits - others)
    # Two lines of one message are insufficient. Require two distinct messages
    # appearing in terminal order, not two duplicated event/response records.
    ordered = any(positions[a] < positions[b] for a in unique for b in unique if a < b)
    if ordered: winners.append(path)
file = winners[0] if len(winners)==1 and not failed else None
# An unnamed title is not a named thread's, though after /new that thread's
# messages may still be on the screen.
if file and unnamed and thread_names().get(dict(found).get(file)): file = None
if not file and unnamed: emit(file=None, evidence="new", previousUnnamed=not previous_name())
emit(file=file,evidence="text" if file else "ambiguous")
`;

export async function resolveSession(term, screen, hint, previous = null) {
  const result = await exec("python3", ["-c", SESSION_PY, JSON.stringify([screen, term.foreground?.cwd ?? "", hint, HISTORY_PY, codexTitleIdentity(term), previous, term.foreground?.pid, term.title ?? "", term.pid])], { on: machineOf(term.address), timeout: 30000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not identify the conversation");
  return JSON.parse(result.stdout);
}
