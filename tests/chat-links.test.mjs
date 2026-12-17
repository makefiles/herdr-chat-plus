import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const load = (path) => import("data:text/javascript;base64," + Buffer.from(readFileSync(new URL(path, import.meta.url), "utf8")).toString("base64"));
const links = await load("../mods/chat/links.js");
const { fileNames, linkFiles, FIND_FILES } = links;
const { fileLink } = await load("../mods/chat/preview.js");

test("only inline code that can be a path is looked up", () => {
  assert.deepEqual(fileNames("See `docs/a.md`, `/tmp/x.diff:12` and ``b`c.md``. Not `npm`, `https://a.dev/x.md` or `a.js\tb`.\n```sh\ncat `c.md`\n```\n`d.md`"),
    ["docs/a.md", "/tmp/x.diff", "b`c.md", "d.md"]);
});

test("found files become links that open the same file and line; the rest stays as written", () => {
  const files = new Map([["docs/a.md", "/repo/docs/a.md"], ["/tmp/x.diff", "/tmp/x.diff"], ["b c#1.md", "/repo/한글 b c#1.md"]]);
  const text = linkFiles("`docs/a.md` `/tmp/x.diff:12` `b c#1.md` `gone.md`", files);
  const urls = [...text.matchAll(/\]\(<(.*?)>\)/g)].map((m) => m[1]);
  assert.deepEqual(urls.map((url) => fileLink(url, "/other")),
    [{ file: "/repo/docs/a.md", line: null }, { file: "/tmp/x.diff", line: 12 }, { file: "/repo/한글 b c#1.md", line: null }]);
  assert.ok(text.startsWith("[`docs/a.md`](<") && text.endsWith(" `gone.md`"));
  for (const same of ["[`docs/a.md`](https://a.dev)", "```\n`docs/a.md`\n```", "~~~\n`docs/a.md`\n~~~"]) assert.equal(linkFiles(same, files), same);
  assert.equal(linkFiles(text, files), text, "linking twice changes nothing");
});

test("the shell finds files from the folder, home and the root, and skips folders", () => {
  const root = mkdtempSync(join(tmpdir(), "chat-links-"));
  try {
    mkdirSync(join(root, "docs")); writeFileSync(join(root, "docs/a b.md"), "");
    const find = (...names) => execFileSync("sh", ["-c", FIND_FILES, "sh", root, ...names], { encoding: "utf8", env: { ...process.env, HOME: root } }).split("\n");
    const file = `${root}/docs/a b.md`;
    assert.deepEqual(find("docs/a b.md", "docs/", "gone.md", "~/docs/a b.md", file), ["docs/a b.md", file, "~/docs/a b.md", file, file, file, ""]);
  } finally { rmSync(root, { recursive: true }); }
});

const source = readFileSync(new URL("../mods/chat/main.js", import.meta.url), "utf8").replace(/^import[\s\S]*?;\n/gm, "").replace("export default class Chat", "class Chat");
test("existing links, quoted and listed code blocks and unclosed code stay as written", () => {
  const files = new Map([["a.md", "/repo/a.md"]]), link = "[`a.md`](</repo/a.md>)";
  for (const same of ["[see `a.md` here](https://a.dev)", "[`a.md`][ref]", "[see [this] `a.md`](https://a.dev)", "> ~~~\n> cat `a.md`\n> ~~~", "> ```sh\n> cat `a.md`\n> ```", "- ```\n  `a.md`\n  ```", "`open\n\na.md`"])
    assert.equal(linkFiles(same, files), same);
  assert.equal(linkFiles("```\nx\n````\n`a.md`", files), "```\nx\n````\n" + link, "a longer closing fence");
  assert.equal(linkFiles("It's ` odd\n\n`a.md`", files), "It's ` odd\n\n" + link, "a stray backtick above");
  assert.equal(linkFiles("[x] `a.md`", files), "[x] " + link, "a task box");
  const started = performance.now();
  for (const text of ["x " + "`".repeat(20000), "`a ".repeat(6001), "[".repeat(20000), "``x ".repeat(6001)]) linkFiles(text, files);
  assert.ok(performance.now() - started < 500);
});

test("each message is looked up once, from the folder of that moment, and only its own names become links", async () => {
  const asked = []; let disk = ["/one/README.md"], folder = "/one";
  const exec = async (_sh, [, , , from, ...names]) => { asked.push([from, ...names]); return { stdout: names.filter((n) => disk.includes(`${from}/${n}`)).map((n) => `${n}\n${from}/${n}\n`).join("") }; };
  const Chat = runInNewContext(source + "\nChat", { View: class {}, ...links, exec, machineOf: () => null });
  const tasks = []; let redraws = 0;
  const cx = { spawn: (run) => tasks.push(run), notify: () => redraws++ };
  const chat = Object.assign(Object.create(Chat.prototype), { gen: 1, terminal: () => ({ cwd: folder }) });
  Object.defineProperty(chat, "term", { value: "t1" });
  const look = async (...entries) => { chat.findFiles(entries, cx); while (tasks.length) await tasks.shift()(cx); };
  const say = (key, text) => ({ kind: "assistant", key, text });
  const drawn = (e) => chat.withFileLinks(e, e.text);
  const first = say("a", "See `README.md`, I'll write `a.md`"), second = say("b", "Wrote `a.md`, see `README.md`");
  await look(first); await look(first, { kind: "tools", key: "t", text: "`b.md`" });
  assert.deepEqual(asked, [["/one", "README.md", "a.md"]]); assert.equal(redraws, 1);
  assert.equal(drawn(first), "See [`README.md`](</one/README.md>), I'll write `a.md`");
  folder = "/two"; disk = ["/one/README.md", "/two/README.md", "/two/a.md"];
  await look(first, second);
  assert.equal(asked.length, 2);
  assert.equal(drawn(second), "Wrote [`a.md`](</two/a.md>), see [`README.md`](</two/README.md>)");
  assert.equal(drawn(first), "See [`README.md`](</one/README.md>), I'll write `a.md`", "an earlier message keeps its folder");
  const grown = say("b", second.text + " and `README.md`");
  await look(grown);
  assert.equal(asked.length, 2, "nothing new to ask");
  assert.ok(drawn(grown).endsWith(" and [`README.md`](</two/README.md>)"));
  chat.gen = 2; await look(say("c", "x"));
  assert.equal(drawn(first), first.text, "another conversation starts over");
});

test("looking up files leaves naming the new space alone", () => {
  const ran = [];
  const Chat = runInNewContext(source + "\nChat", { View: class {}, ...links, machineOf: () => null, spaces: () => [{ id: "s1" }], run: (...a) => ran.push(a[0]) });
  const chat = Object.assign(Object.create(Chat.prototype), { gen: 1, started: true, t: { title: "Fix it" }, label: () => "s1", terminal: () => null });
  Object.defineProperty(chat, "term", { value: "t1" });
  chat.findFiles([{ kind: "user", key: "a", text: "hi" }], {});
  chat.nameSpace(); chat.nameSpace();
  assert.deepEqual(ran, ["space.rename"]);
});

test("a new chat's first message can start with a dash", async () => {
  const asked = [];
  const Chat = runInNewContext(source + "\nChat", { View: class {}, shared: () => [], setShared() {}, launchArgv: () => ["claude"], presentationLayoutReady: () => true, layout: () => ({}),
    shellEscape: (x) => x, exec: async (_py, [, , spec]) => { asked.push(JSON.parse(spec).task); return { code: 0 }; }, closeOverlay() {}, props: () => ({}) });
  for (const text of ["- fix it", "fix - it"]) {
    const jobs = [], cx = { spawn: (run) => jobs.push(run), notify() {} };
    const chat = Object.assign(Object.create(Chat.prototype), { cfg: { kind: "claude", folder: "/repo" } });
    chat.loadCatalog = () => ({}); chat.startChat(text, [], cx);
    for (const job of jobs) await job(cx);
  }
  assert.deepEqual(asked, [" - fix it", "fix - it"]);
});

test("a single tilde stays a tilde; two strike out, and code and addresses stay as written", () => {
  const { keepTildes } = links;
  assert.equal(keepTildes("23~34ms, 12~15ms"), "23\\~34ms, 12\\~15ms");
  for (const same of ["~~gone~~", "`a~b~c`", "~~~\na~b~c\n~~~", "https://a.dev/~me/~you"]) assert.equal(keepTildes(same), same);
});

test("the line breaks a person typed are drawn; blank lines and code stay as written", () => {
  const { keepBreaks } = links;
  assert.equal(keepBreaks("one\ntwo `a.md`\n\nthree \n- four\n"), "one  \ntwo `a.md`\n\nthree  \n- four\n");
  for (const same of ["one line", "```\na\nb\n```", "> ~~~\n> a\n> ~~~", "`a\nb`"]) assert.equal(keepBreaks(same), same);
  const bubble = source.slice(source.indexOf('settings().dark ? "#4e3087"'));
  assert.match(bubble.slice(0, 250), /keepBreaks\(emojify\(e\.text\)\)/);
});

test("reply highlights use UTF-16 source offsets without changing links or fenced code", () => {
  const text = "😀 [`a.md`](</a.md>) and `git status`\n- **완료** 작업\n주의: 확인\n**오류:** 확인\n실패하지 않았습니다\n성공 여부\n~~~\n오류: `raw`\n~~~\nWarning: check\n성공\r\n다음 내용\n`unfinished";
  const ranges = [];
  const view = { highlight_range(start, end, color) { ranges.push([text.slice(start, end), color]); } };
  assert.equal(links.highlightReply(view, text), view);
  assert.deepEqual(ranges.map(([label]) => label), ["git status", "완료", "주의", "오류", "Warning", "성공"]);
  assert.equal(new Set(ranges.map(([, color]) => color)).size, 4);
  assert.equal(ranges[2][1], ranges[4][1]);
});

test("reply analysis is reused until source text or rendered links change", () => {
  let splits = 0;
  const Chat = runInNewContext(source + "\nChat", { View: class {}, ...links,
    splitMarkdownTables: md => { splits++; return [{md}]; } });
  const chat = Object.create(Chat.prototype);
  const entry = {key:"streaming", text:"`a.md` |"};
  const current = chat.replyParts(entry);
  assert.equal(chat.replyParts({...entry}), current);
  assert.equal(splits, 1);
  const seen = [];
  const view = {highlight_range: (a,b) => seen.push([a,b])};
  links.highlightReply(view, entry.text, current.highlights);
  links.highlightReply(view, entry.text, current.highlights);
  links.highlightReply(view, "[`a.md`](</a.md>)", current.highlights);
  assert.deepEqual(seen, [[1,5],[1,5]]);
  entry.text = "`b.md` |";
  assert.equal(chat.replyParts(entry).parts[0].md,entry.text);
  assert.equal(splits,2);
});

test("reply cache is bounded and resets when switching conversations", () => {
  const Chat = runInNewContext(source + "\nChat", { View: class {} });
  const chat = Object.create(Chat.prototype);
  const first = {key:"first", text:"hello"};
  const initial = chat.replyParts(first);
  for (let i=0; i<100; i++) chat.replyParts({key:String(i), text:"answer"});
  const next = chat.replyParts(first);
  assert.notEqual(next,initial);
  chat.gen=2;
  assert.notEqual(chat.replyParts(first),next);
});
