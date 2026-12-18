import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../mods/chat/source.js", import.meta.url), "utf8");

test("Codex lookup recovers the foreground PID without mistaking the shell for Codex", async () => {
  const commands = [];
  const code = source.replace(/^import .*;\n/gm, "").replace(/export /g, "");
  const codexProcess = runInNewContext(`${code}\ncodexProcess`, {
    exec: async (cmd, args, options) => {
      commands.push([cmd, args.at(-1), options.on]);
      return args.at(-1) === "72" ? { code: 0, stdout: "84: Fri Dec 11 16:30:12 2026\n" }
        : { code: 1, stdout: "" };
    },
  });
  const terminal = { address: "host/t1", state: "live", pid: 72, foreground: {} };
  const process = await codexProcess(terminal);
  assert.equal(process.pid, 84);
  assert.equal(process.key, "84:Fri Dec 11 16:30:12 2026");
  assert.equal(await codexProcess({ ...terminal, pid: 73 }), null);
  assert.equal(await codexProcess({ ...terminal, pid: undefined }), null);
  assert.deepEqual(commands, [["sh", "72", "host"], ["sh", "73", "host"]]);
});

test("Codex lookup returns the argv Linux lists for that process", async () => {
  const code = source.replace(/^import .*;\n/gm, "").replace(/export /g, "");
  const codexProcess = runInNewContext(`${code}\ncodexProcess`, {
    exec: async () => ({ code: 0, stdout: '84: Fri Dec 11 16:30:12 2026\n/bin/codex\n-c\ntui.terminal_title=["thread-id"]\n' }),
  });
  const found = await codexProcess({ address: "t1", state: "live", pid: 72 });
  assert.equal(found.key, "84:Fri Dec 11 16:30:12 2026");
  assert.deepEqual([...found.argv], ["/bin/codex", "-c", 'tui.terminal_title=["thread-id"]']);
});

test("the Codex lookup works with the ps of Linux and of macOS, and only finds one in the foreground", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chat-ps-"));
  try {
    // A ps that knows these columns only; macOS has no "sid" and prints the command's path.
    writeFileSync(join(dir, "ps"), `#!/bin/sh
case "$*" in
  "-p 72 -o tpgid=") echo "  80" ;;
  "-e -o pid= -o pgid= -o tpgid= -o comm=") cat "$TABLE" ;;
  "-p 84 -o lstart=") echo "Fri Dec 11 16:30:12 2026" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
    const code = source.replace(/^import .*;\n/gm, "").replace(/export /g, "");
    const look = async (table) => {
      writeFileSync(join(dir, "table"), table);
      const exec = async (cmd, args) => {
        try { return { code: 0, stdout: execFileSync(cmd, args, { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, TABLE: join(dir, "table") } }) }; }
        catch { return { code: 1, stdout: "" }; }
      };
      return (await runInNewContext(`${code}\ncodexProcess`, { exec })({ address: "t1", state: "live", pid: 72 }))?.pid ?? null;
    };
    const shell = "   72    72    80 bash\n   80    80    80 node\n";
    assert.equal(await look(`${shell}   84    80    80 codex\n   91    91    91 codex\n`), 84);
    assert.equal(await look(`${shell}   84    80    80 /opt/homebrew/bin/codex\n`), 84);
    assert.equal(await look(`${shell}   84    80    80 codex\n   85    80    80 codex\n`), null, "two of them");
    assert.equal(await look(`${shell}   84    80    80 not-codex\n`), null);
  } finally { rmSync(dir, { recursive: true }); }
});

function createTailClass(chunkOverride = null) {
  let code = source.replace(/^import .*;\n/gm, "").replace(/export /g, "");
  if (chunkOverride != null) {
    code = code.replace("const TAIL_CHUNK_BYTES = 4 * 1024 * 1024;", `const TAIL_CHUNK_BYTES = ${chunkOverride};`);
  }
  const execMock = async (cmd, args) => {
    const out = execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    return { code: 0, stdout: out, stderr: "" };
  };
  return runInNewContext(`${code}\nTail`, { exec: execMock });
}

test("Tail preserves exact byte offsets when initial tail boundary splits multi-byte UTF-8 characters", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chat-tail-"));
  const file = join(dir, "session.jsonl");
  try {
    const line1 = JSON.stringify({ id: 1, text: "中文🚀".repeat(20) }) + "\n";
    const line2 = JSON.stringify({ id: 2, text: "完整的第二条消息" }) + "\n";
    const buf1 = Buffer.from(line1, "utf8");
    const buf2 = Buffer.from(line2, "utf8");
    writeFileSync(file, Buffer.concat([buf1, buf2]));

    // Pick a byte budget that lands mid-codepoint inside line1's UTF-8 sequence
    const Tail = createTailClass();
    const budget = buf2.length + 11; // 11 bytes into the end of line1 (inside 3/4-byte UTF-8 sequence)
    const tail = new Tail(file, null, budget);

    const initial = await tail.read();
    assert.equal(tail.truncated, true);
    assert.equal(initial.length, 1);
    assert.equal(JSON.parse(initial[0]).id, 2);
    assert.equal(tail.offset, buf1.length + buf2.length);

    // Append line3 and ensure zero byte drift (the opening '{"id":3' is not eaten!)
    const line3 = JSON.stringify({ id: 3, text: "后续新增消息不会丢失" }) + "\n";
    appendFileSync(file, line3);
    const next = await tail.read();
    assert.equal(next.length, 1);
    assert.deepEqual(JSON.parse(next[0]), { id: 3, text: "后续新增消息不会丢失" });
    assert.equal(tail.replaced, false);

    // A shorter log in its place is another conversation.
    writeFileSync(file, line2);
    await tail.read();
    assert.equal(tail.replaced, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Tail paginates large reads across chunks and preserves skipFirst across unfinished lines", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chat-tail-chunk-"));
  const file = join(dir, "session.jsonl");
  try {
    const records = Array.from({ length: 25 }, (_, i) => JSON.stringify({ i, body: "x".repeat(120) }) + "\n");
    writeFileSync(file, records.join(""));

    // Small chunk cap (600 bytes) forces multiple Python invocations inside a single tail.read()
    const Tail = createTailClass(600);
    const tail = new Tail(file, null, 100_000);
    const all = await tail.read();
    assert.equal(tail.truncated, false);
    assert.equal(all.length, 25);
    assert.deepEqual(
      Array.from(all, (l) => JSON.parse(l).i),
      Array.from({ length: 25 }, (_, i) => i),
    );

    // Now test initial read landing inside an unfinished line (no newline yet in tail window)
    const file2 = join(dir, "unfinished.jsonl");
    const firstLine = JSON.stringify({ i: 0, body: "a".repeat(200) }) + "\n";
    const partialSecond = '{"i":1,"body":"still-writing';
    writeFileSync(file2, firstLine + partialSecond);

    const tail2 = new Tail(file2, null, 15); // lands inside partialSecond, no '\n' yet
    assert.deepEqual(Array.from(await tail2.read()), []);
    assert.equal(tail2.skipFirst, true);

    // Complete partialSecond (skipped because truncated) and write line 2
    appendFileSync(file2, '"}\n{"i":2,"body":"complete"}\n');
    const afterFinish = await tail2.read();
    assert.equal(afterFinish.length, 1);
    assert.equal(JSON.parse(afterFinish[0]).i, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Claude lookup follows a conversation moved to the background, and stays once someone goes on in the old one", () => {
  const home = mkdtempSync(join(tmpdir(), "chat-claude-"));
  try {
    const script = runInNewContext(source.replace(/^import .*;\n/gm, "").replace(/export /g, "") + "\nCLAUDE", {})
      .replace('sys.platform.startswith("linux")', "False");
    execFileSync("mkdir", ["-p", join(home, ".claude/sessions"), join(home, ".claude/projects/a"), join(home, ".claude/projects/b")]);
    const log = (folder, id) => join(home, `.claude/projects/${folder}/${id}.jsonl`);
    const line = (entry) => JSON.stringify(entry) + "\n";
    const said = line({ parentUuid: null, type: "user", message: { role: "user", content: 'quoted {"type":"continued-in","continuedInSessionId":"nope"}' } });
    const moved = (id) => line({ type: "continued-in", sessionId: "x", continuedInSessionId: id });
    const find = () => execFileSync("sh", ["-c", script, "sh", "999999999"], { encoding: "utf8", env: { ...process.env, HOME: home } }).trim();
    writeFileSync(join(home, ".claude/sessions/999999999.json"), JSON.stringify({ pid: 999999999, sessionId: "one", parkedJobId: "two" }));
    writeFileSync(log("a", "one"), said);
    assert.equal(find(), log("a", "one"));
    appendFileSync(log("a", "one"), moved("../b/two"));
    writeFileSync(log("b", "two"), said);
    assert.equal(find(), log("a", "one"), "an id is never a path");
    rmSync(log("b", "two"));
    appendFileSync(log("a", "one"), moved("two"));
    assert.equal(find(), log("a", "one"), "the new log isn't there yet");
    writeFileSync(log("b", "two"), said);
    assert.equal(find(), log("b", "two"));
    appendFileSync(log("a", "one"), line({ type: "mode", mode: "default" }));
    assert.equal(find(), log("b", "two"), "bookkeeping after the move");
    appendFileSync(log("b", "two"), moved("three")); writeFileSync(log("b", "three"), said);
    assert.equal(find(), log("b", "three"), "moved twice");
    appendFileSync(log("a", "one"), said);
    assert.equal(find(), log("a", "one"), "someone went on in the old one");
  } finally { rmSync(home, { recursive: true }); }
});

test("Claude lookup takes the conversation the process is in, not one it was named in before /clear", () => {
  const home = mkdtempSync(join(tmpdir(), "chat-claude-"));
  try {
    const script = runInNewContext(source.replace(/^import .*;\n/gm, "").replace(/export /g, "") + "\nCLAUDE", {})
      .replace('sys.platform.startswith("linux")', "False");
    execFileSync("mkdir", ["-p", join(home, ".claude/sessions"), join(home, ".claude/projects/a")]);
    const log = (id) => join(home, `.claude/projects/a/${id}.jsonl`);
    for (const id of ["old", "new"]) writeFileSync(log(id), JSON.stringify({ type: "user", message: { role: "user", content: "hi" } }) + "\n");
    writeFileSync(join(home, ".claude/sessions/999999999.json"), JSON.stringify({ pid: 999999999, sessionId: "new", name: "b",
      formerNames: [{ name: "a", until: 1, sessionId: "old" }] }));
    const find = () => execFileSync("sh", ["-c", script, "sh", "999999999"], { encoding: "utf8", env: { ...process.env, HOME: home } }).trim();
    assert.equal(find(), log("new"));
  } finally { rmSync(home, { recursive: true }); }
});

test("a terminal back at its shell has no agent, even with the last status left behind", () => {
  const agentKind = runInNewContext(source.replace(/^import .*;\n/gm, "").replace(/export /g, "") + "\nagentKind", {});
  const term = (foreground, argv = ["/bin/bash"]) => ({ pid: 10, argv, foreground, report: { app: "antigravity" } });
  for (const argv of [["/bin/bash"], ["bash", "-i"], ["bash", "--norc"]]) assert.equal(agentKind(term({ pid: 10, name: "bash", argv })), null);
  assert.equal(agentKind(term({ pid: 10, name: "zsh", argv: ["-zsh"] })), null);
  assert.equal(agentKind(term({ pid: 20, name: "agy", argv: ["agy"] })), "agy");
  assert.equal(agentKind(term({ pid: 10, name: "bash", argv: ["bash", "-c", "agy; echo"] })), "agy", "a script that runs it");
  assert.equal(agentKind(term({ pid: 10, name: "bash", argv: ["bash", "run.sh"] })), "agy");
  assert.equal(agentKind({ pid: 10, report: { app: "codex" } }), "codex", "no foreground process known");
  assert.equal(agentKind({ pid: 10, argv: ["claude"], foreground: { pid: 10, name: "claude", argv: ["claude"] } }), "claude");
});

test("Claude's list of conversations is not an agent to talk to", () => {
  const agentKind = runInNewContext(source.replace(/^import .*;\n/gm, "").replace(/export /g, "") + "\nagentKind", {});
  const term = (title, report) => ({ title, report, foreground: { pid: 20, name: "claude", argv: ["claude"] } });
  assert.equal(agentKind(term("claude agents")), null);
  assert.equal(agentKind(term("3 awaiting input · claude agents")), null);
  assert.equal(agentKind(term("Claude Code")), "claude");
  assert.equal(agentKind(term("compare claude agents")), "claude");
  assert.equal(agentKind(term("claude agents", { app: "claude-code", state: "idle" })), "claude", "a conversation with that name");
});

test("Claude uses the live PID's account for both the session and background logs", () => {
  const home = mkdtempSync(join(tmpdir(), "chat-accounts-"));
  try {
    const script = runInNewContext(source.replace(/^import .*;\n/gm, "").replace(/export /g, "") + "\nCLAUDE", {})
      .replace('sys.platform.startswith("linux")', "True").replaceAll("/proc/", home + "/proc/");
    const find = (pid, children = []) => execFileSync("sh", ["-c", script, "sh", String(pid)], {
      encoding: "utf8", env: { ...process.env, HOME: home, PATH: home + ":" + process.env.PATH, CHILDREN: children.join(" ") },
    }).trim();
    writeFileSync(join(home, "pgrep"), '#!/bin/sh\necho "$CHILDREN"\n', {mode: 0o755});
    const roots = [".claude", ".claude-2", "custom [team] profile"].map(name => join(home, name));
    const log = (root, id) => join(root, "projects/work", id + ".jsonl");
    const env = (pid, root) => writeFileSync(join(home, "proc", String(pid), "environ"),
      "HOME=" + home + "\0OTHER=value\0" + (root ? "CLAUDE_CONFIG_DIR=" + root + "\0" : ""));
    for (const [i, root] of roots.entries()) {
      execFileSync("mkdir", ["-p", join(home, "proc", String(910001 + i)), join(root, "sessions"), join(root, "projects/work")]);
      env(910001 + i, i ? root : null);
      for (const pid of [910001, 910002, 910003]) {
        writeFileSync(join(root, "sessions", pid + ".json"), JSON.stringify({pid, sessionId: "same"}));
      }
      writeFileSync(log(root, "same"), '{"type":"continued-in","continuedInSessionId":"next"}\n');
      if (i !== 1) writeFileSync(log(root, "next"), '{"type":"assistant"}\n');
    }
    assert.equal(find(910001), log(roots[0], "next"));
    assert.equal(find(910002), log(roots[1], "same"));
    assert.equal(find(910003), log(roots[2], "next"));
    execFileSync("mkdir", ["-p", join(home, "proc/910004")]);
    assert.equal(find(910004), "", "unreadable environment");
    env(910004, null);
    assert.equal(find(910004, [910002]), log(roots[1], "same"), "wrapper and child can use different profiles");
    assert.equal(find(910004, [910005, 910002]), log(roots[1], "same"), "another child exited");
    assert.equal(find(910004, [910002, 910003]), "", "ambiguous children");
    writeFileSync(join(home, "proc/910001/environ"), "HOME=" + join(home, "other") + "\0");
    assert.equal(find(910001), "", "never substitute the helper's home");
    env(910003, join(home, "absent"));
    assert.equal(find(910003), "", "no fallback to another account");
    env(910003, "relative");
    assert.equal(find(910003), "");
  } finally { rmSync(home, { recursive: true }); }
});
