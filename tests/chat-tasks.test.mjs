import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const data = (source) => "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const file = (name) => readFileSync(new URL(`../mods/chat/${name}`, import.meta.url), "utf8");
const source = file("tasks.js").replace('"./activity.js"', JSON.stringify(data(file("activity.js")))).replace('import { exec } from "herdr";', "const exec = (...args) => globalThis.taskExec(...args);");
const { TaskList, taskLines } = await import(data(source));

const assistant = (id, name, input) => JSON.stringify({ type: "assistant", isSidechain: false, message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } });
const answer = (id, content) => JSON.stringify({ type: "user", isSidechain: false, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
const read = (lines) => { const list = new TaskList(); for (const line of lines) { let entry; try { entry = JSON.parse(line); } catch { continue; } list.read(entry); } return list; };
const log = [
  assistant("u1", "TaskCreate", { subject: "Read the code", activeForm: "Reading the code" }),
  assistant("u2", "TaskCreate", { subject: "Fix it" }),
  answer("u1", "Task #1 created successfully: Read the code"),
  answer("u2", [{ type: "text", text: "Task #2 created successfully: Fix it" }]),
  assistant("u3", "TaskUpdate", { taskId: "1", status: "in_progress" }),
  answer("u3", "Updated task #1 status"),
  assistant("u4", "TaskUpdate", { taskId: "1", status: "completed" }),
  answer("u4", "Updated task #1 status"),
  assistant("u5", "TaskUpdate", { taskId: "2", status: "in_progress", subject: "Fix the parser" }),
  answer("u5", "Updated task #2 status, subject"),
];

test("Claude's tasks follow their creation, changes and removal", () => {
  assert.deepEqual(read(log).list(), [
    { text: "Read the code", activeForm: "Reading the code", status: "completed" },
    { text: "Fix the parser", activeForm: "", status: "in_progress" },
  ]);
  assert.deepEqual(read([...log, assistant("u6", "TaskUpdate", { taskId: "1", status: "deleted" }), answer("u6", "Updated task #1 deleted")]).list().map((task) => task.text), ["Fix the parser"]);
});

test("reading the end of a log again changes nothing", () => {
  for (let from = 0; from < log.length; from++) assert.deepEqual(read([...log, ...log.slice(from)]).list(), read(log).list());
});

test("a subagent's tasks, failed calls and other lines are left out", () => {
  const side = JSON.stringify({ ...JSON.parse(log[0]), isSidechain: true });
  assert.deepEqual(read([side, log[2], assistant("u9", "TaskCreate", { subject: "Denied" }), answer("u9", "Permission denied"),
    assistant("u8", "Bash", { command: "echo 'Task #7 created'" }), "{broken TaskCreate"]).list(), []);
  const refused = [assistant("u7", "TaskUpdate", { taskId: "2", status: "completed" }), answer("u7", "A hook stopped task #2 from completing")];
  assert.deepEqual(read([...log, ...refused]).list(), read(log).list());
});

test("a line in an unknown shape changes nothing and leaves the rest readable", () => {
  const odd = (content) => JSON.stringify({ type: "assistant", message: { content } });
  const lines = [odd([null, { type: "tool_use", name: "TodoWrite" }]), odd([{ type: "tool_use", name: "TodoWrite", input: { todos: 3 } }]), odd(null).replace("null", '{"name":"TaskCreate"}'),
    JSON.stringify({ payload: { name: "update_plan", arguments: "{" } }).replace('"name":', '"name": ')];
  assert.deepEqual(read([...log, ...lines]).list(), read(log).list());
});

test("TodoWrite, Codex's update_plan and Antigravity's update_steps replace the whole list", () => {
  const todo = (todos) => assistant("t", "TodoWrite", { todos });
  assert.deepEqual(read([todo([{ content: "a", status: "pending" }, { content: "b", status: "pending" }]), todo([{ content: "a", status: "completed" }])]).list().map((task) => [task.text, task.status]), [["a", "completed"]]);
  assert.deepEqual(read([todo([{ content: "a", status: "pending" }]), todo([])]).list(), []);
  const plan = { plan: [{ step: "Look", status: "completed" }, { step: "Write", status: "in_progress" }] };
  const call = JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "update_plan", arguments: JSON.stringify(plan) } });
  assert.deepEqual(read([call]).list().map((task) => [task.text, task.status]), [["Look", "completed"], ["Write", "in_progress"]]);
  const script = 'const r = await tools.exec_command({cmd:"ls"});\nawait tools.update_plan({explanation:"x", plan:[{step:"Look: first", status:"completed"}, {"status":"in_progress","step":"Write"}]});';
  assert.deepEqual(read([JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: script } })]).list().map((task) => [task.text, task.status]), [["Look: first", "completed"], ["Write", "in_progress"]]);
  const steps = JSON.stringify([{ title: "Look", status: "done" }, { title: "Write", status: "skipped" }, { title: "Check", status: "pending" }]);
  assert.deepEqual(read([JSON.stringify({ type: "PLANNER_RESPONSE", tool_calls: [{ name: "update_steps", args: { steps } }, { name: "view_file", args: {} }] })]).list().map((task) => [task.text, task.status]), [["Look", "completed"], ["Write", "skipped"], ["Check", "pending"]]);
});

test("a forked Codex conversation goes on with its parent's plan, up to the fork", async () => {
  const home = mkdtempSync(join(tmpdir(), "chat-tasks-"));
  globalThis.taskExec = async (command, args) => ({ stdout: execFileSync(command, args, { env: { ...process.env, HOME: home } }).toString() });
  try {
    const folder = join(home, ".codex/sessions/2026/01/01"), parent = "01a00000-0000-7000-8000-000000000001", child = "01a00000-0000-7000-8000-000000000002";
    const path = (id) => join(folder, `rollout-2026-01-01T00-00-00-${id}.jsonl`);
    const meta = (payload) => JSON.stringify({ type: "session_meta", payload }) + "\n";
    const plan = (step) => JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: `await tools.update_plan({plan:[{step:"${step}",status:"pending"}]})` } }) + "\n";
    const steps = async (id) => { const list = new TaskList(); for (const line of await taskLines(path(id))) list.read(JSON.parse(line)); return list.list().map((task) => task.text); };
    const ask = (text) => JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }) + "\n";
    const asks = async (id) => (await taskLines(path(id))).map((line) => JSON.parse(line).payload).filter((p) => p.role).map((p) => p.content[0].text);
    const before = meta({ id: parent }) + ask("First") + plan("Before the fork");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path(parent), before + ask("x".repeat(70000)) + plan("After the fork"));
    // Output that only names the tool is not a list of the fork's own.
    const output = (text) => JSON.stringify({ type: "response_item", payload: { type: "function_call_output", output: text } }) + "\n";
    writeFileSync(path(child), meta({ id: child, history_base: { thread_id: parent, end_byte_offset: Buffer.byteLength(before) } }) + ask("Second") + output("tasks.js: tools.update_plan"));
    assert.deepEqual(await steps(parent), ["After the fork"]);
    assert.deepEqual(await steps(child), ["Before the fork"]);
    // The person's messages come along in order; a very long one is left out.
    assert.deepEqual(await asks(parent), ["First"]);
    assert.deepEqual(await asks(child), ["First", "Second"]);
    writeFileSync(path(child), meta({ id: child, history_base: { thread_id: parent, end_byte_offset: Buffer.byteLength(before) } }) + plan("The fork's own"));
    assert.deepEqual(await steps(child), ["The fork's own"]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the search keeps messages sent during a turn, pictured requests and long plan scripts", async () => {
  const home = mkdtempSync(join(tmpdir(), "chat-tasks-"));
  globalThis.taskExec = async (command, args) => ({ stdout: execFileSync(command, args, { env: { ...process.env, HOME: home } }).toString() });
  try {
    const path = join(home, "log.jsonl");
    const queued = JSON.stringify({ type: "attachment", isSidechain: false, attachment: { type: "queued_command", prompt: "Second", origin: { kind: "human" } } });
    const pictured = JSON.stringify({ type: "user", isSidechain: false, message: { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(100000) } }, { type: "text", text: "Third" }] } });
    const script = JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: `await tools.update_plan({plan:[{step:"Long",status:"completed"}]}); // ${"word ".repeat(14000)}` } });
    const output = JSON.stringify({ type: "response_item", payload: { type: "function_call_output", output: `tools.update_plan ${"word ".repeat(14000)}` } });
    writeFileSync(path, [queued, pictured, script, output].join("\n") + "\n");
    const lines = (await taskLines(path)).map((line) => JSON.parse(line));
    assert.equal(lines.length, 3);
    assert.equal(lines[0].attachment?.prompt, "Second");
    assert.equal(lines[1].message?.content[1].text, "Third");
    assert.equal(lines[1].message.content[0].source.data, "");
    assert.equal(read(lines.slice(2).map((line) => JSON.stringify(line))).list()[0]?.status, "completed");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the steps still open are those of the request the agent works on", () => {
  const plan = (steps) => JSON.parse(JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "update_plan", arguments: JSON.stringify({ plan: steps }) } }));
  const codex = new TaskList();
  codex.read(plan([{ step: "Look", status: "completed" }]), "First");
  assert.equal(codex.open(), false);
  // A new step may come before the finished ones.
  codex.read(plan([{ step: "Write", status: "pending" }, { step: "Look", status: "completed" }]), "Second");
  assert.equal(codex.open(), true);
  // A later request that adds no step leaves the one that did.
  codex.read(plan([{ step: "Write", status: "pending" }, { step: "Look", status: "completed" }]), "Third");
  assert.equal(codex.open(), true);
  codex.read(plan([{ step: "Write", status: "completed" }, { step: "Look", status: "completed" }]), "Third");
  assert.equal(codex.open(), false);
});

test("each new task keeps the request it was made under", () => {
  const list = new TaskList();
  const feed = (lines, request) => lines.forEach((line) => list.read(JSON.parse(line), request));
  feed(log.slice(0, 4), "Fix the parser\nand test it");
  feed(log.slice(4), "Also the docs");
  feed([assistant("u6", "TaskCreate", { subject: "Docs" }), answer("u6", "Task #3 created successfully: Docs")], "Also the docs");
  assert.deepEqual(list.list().map((task) => [task.text, task.req]), [["Read the code", "Fix the parser\nand test it"], ["Fix the parser", "Fix the parser\nand test it"], ["Docs", "Also the docs"]]);
  const plan = (steps) => JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "update_plan", arguments: JSON.stringify({ plan: steps.map((step) => ({ step, status: "pending" })) }) } });
  const codex = new TaskList();
  codex.read(JSON.parse(plan(["Look"])), "First");
  codex.read(JSON.parse(plan(["Look", "Write"])), "Second");
  assert.deepEqual(codex.list().map((task) => [task.text, task.req]), [["Look", "First"], ["Write", "Second"]]);

});

test("Codex plan steps after an async reply keep the original request on replay", async () => {
  const { Transcript } = await import("../mods/chat/parse.js");
  const t = new Transcript("codex");
  t.tasks = new TaskList();
  const user = text => ({ type:"message", role:"user", content:[{type:"input_text",text}] });
  const plan = step => ({ type:"function_call", name:"update_plan", arguments:JSON.stringify({plan:[{step,status:"in_progress"}]}) });
  const pairs = [{question:"Pick one",answer:"A",questionItemId:"a"}];
  for (const payload of [user("Review"), user(`<send_user_message_question_reply>\n${JSON.stringify(pairs)}\n</send_user_message_question_reply>`), plan("Verify")]) {
    t.feed(JSON.stringify({type:"response_item",payload}));
  }
  assert.equal(t.tasks.list()[0].req, "Review");
  assert.equal(t.tasks.open(), true);
});

test("a restored plan retains its request when the recent Codex log starts with a reply", async () => {
  const { Transcript } = await import("../mods/chat/parse.js");
  const whole = new Transcript("codex"), recent = new Transcript("codex");
  const user = text => JSON.stringify({type:"response_item",payload:{type:"message",role:"user",content:[{type:"input_text",text}]}});
  const reply = user('<send_user_message_question_reply>[{"question":"Which?","answer":"A"}]</send_user_message_question_reply>');
  whole.tasks = new TaskList();
  whole.feed(user("Review"));
  whole.feed(reply);
  recent.feed(reply);
  recent.tasks = whole.tasks;
  const step = name => JSON.stringify({type:"response_item",payload:{type:"function_call",name:"update_plan",
    arguments:JSON.stringify({plan:[{step:name,status:"in_progress"}]})}});
  recent.feed(step("Verify"));
  assert.equal(recent.tasks.list()[0].req, "Review");
  recent.feed(user("Another request"));
  recent.feed(step("Document"));
  assert.equal(recent.tasks.list()[0].req, "Another request");
});
