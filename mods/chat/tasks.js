// The list an agent keeps of its own work, read off its log: Claude Code's
// TaskCreate and TaskUpdate (TodoWrite before them), Codex's update_plan and
// Antigravity's update_steps.
import { exec } from "herdr";
import { calls, planItems } from "./activity.js";

const CALLS = `"name": ?"(TaskCreate|TaskUpdate|TodoWrite|update_plan|update_steps)"|tools[.]update_plan|Task #[0-9]+ created|Updated task #[0-9]+`;
// The person's messages too, which tell what each task was made for.
const PATTERN = `${CALLS}|"role": ?"user", ?"content": ?("|\\[\\{"type": ?"(text|image|input_text|input_image)")|"type": ?"(USER_INPUT|queued_command)"`;

export class TaskList {
  constructor() {
    this.tasks = new Map();
    this.calls = new Map();
  }

  // Entries already read may come again, as long as all the later ones follow.
  // One in an unknown shape is skipped. A new task belongs to the request
  // the person made last.
  read(entry, request) {
    this.request = request;
    try { this.take(entry); } catch {}
  }

  take({ isSidechain, payload, message, tool_calls }) {
    if (isSidechain) return;
    if (payload?.name === "update_plan") this.replace({ name: payload.name, input: JSON.parse(payload.arguments) });
    // Codex may call its tools from a script.
    if (payload?.name === "exec" && payload.input?.includes("update_plan")) calls(payload.input).forEach((call) => this.replace(call));
    if (Array.isArray(tool_calls)) tool_calls.forEach((call) => this.replace({ name: call?.name, input: call?.args }));
    if (!Array.isArray(message?.content)) return;
    for (const part of message.content) {
      if (part?.type === "tool_result") this.answer(part);
      else if (part?.name === "TaskCreate" || part?.name === "TaskUpdate") this.calls.set(part.id, part.input);
      else if (part?.name === "TodoWrite") this.replace(part);
    }
  }

  // A call counts once its answer says it went through. A new task gets its number there.
  answer({ tool_use_id, content }) {
    const input = this.calls.get(tool_use_id);
    const [, made, changed] = /^(?:Task #(\d+) created|Updated task #(\d+))/.exec(typeof content === "string" ? content : content?.[0]?.text ?? "") ?? [];
    if (!input) return;
    if (made && !this.tasks.has(made)) {
      this.tasks.set(made, { text: String(input.subject ?? ""), activeForm: input.activeForm ?? "", status: "pending", ...this.of() });
      this.latest = this.request;
    }
    if (changed) this.update(changed, input);
  }

  update(id, { status, subject, activeForm }) {
    const task = this.tasks.get(id);
    if (!task) return;
    if (status === "deleted") { this.tasks.delete(id); return; }
    if (status) task.status = status;
    if (subject) task.text = subject;
    if (activeForm) task.activeForm = activeForm;
  }

  // The other tools send the whole list each time. A step kept from before keeps its request.
  replace(call) {
    const items = planItems(call);
    if (!items) return;
    const before = new Map(this.list().map((task) => [task.text, task.req]));
    if (items.some((item) => !before.has(item.text))) this.latest = this.request;
    this.tasks = new Map(items.map((item, i) => [`${i}`, { ...item, ...this.of(before.get(item.text)) }]));
  }

  of(req = this.request) { return req ? { req } : {}; }

  // Whether the last request that added steps has some still open.
  open() {
    return this.list().some((task) => task.req === this.latest && (task.status === "pending" || task.status === "in_progress"));
  }

  list() { return [...this.tasks.values()]; }
}

// Every line of a log that the list needs. The chat itself reads only the end of a long one.
// A forked Codex conversation without a list of its own goes on with its parent's,
// up to where it left it. Pictures leave requests; other long lines are injected
// files or tool output, kept only when they are a call.
const FIND = `
f=$2 end= out= call='"type": ?"(custom_tool_call|function_call)"'
for hop in 1 2 3 4 5; do
  lines=$({ if [ -n "$end" ]; then head -c "$end" "$f"; else cat "$f"; fi; } | grep -aE "$1" | grep -av '^{"type":"api-request' |
    sed -E 's#"(data|image_url)": ?"[^"]*"#"\\1":""#g' | C="$call" awk 'length($0) < 65536 || $0 ~ ENVIRON["C"]')
  out="$lines
$out"
  printf %s "$lines" | grep -aE "$call" | grep -qaE "$3" && break
  base=$(head -n 1 "$f" | sed -n 's/.*"history_base": *{\\([^}]*\\)}.*/\\1/p')
  id=$(printf %s "$base" | sed -n 's/.*"thread_id": *"\\([0-9a-fA-F-]*\\)".*/\\1/p')
  end=$(printf %s "$base" | sed -n 's/.*"end_byte_offset": *\\([0-9]*\\).*/\\1/p')
  [ -n "$id" ] && [ -n "$end" ] || break
  f=$(find "$HOME/.codex/sessions" "$HOME/.codex/archived_sessions" -name "rollout-*$id.jsonl" 2>/dev/null | head -n 1)
  [ -n "$f" ] || break
done
printf %s "$out" | tail -c 6000000`;
export async function taskLines(file, on) {
  const r = await exec("sh", ["-c", FIND, "sh", PATTERN, file, CALLS], { on, timeout: 5000 });
  return r.stdout.split("\n").filter(Boolean);
}
