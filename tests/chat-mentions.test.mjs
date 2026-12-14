import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const { PROJECT_PATHS, FOLDER_PATHS, splitMention, pathList, matchPaths, matchFolder } = await import(
  "data:text/javascript;base64," + Buffer.from(readFileSync(new URL("../mods/chat/mentions.js", import.meta.url), "utf8")).toString("base64"));

function project(files) {
  const root = mkdtempSync(join(tmpdir(), "chat-mentions-"));
  for (const file of files) { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), ""); }
  return root;
}
const list = (script, args, env = {}) =>
  execFileSync("sh", ["-c", script, "sh", ...args], { encoding: "utf8", env: { ...process.env, ...env } }).split("\n").filter(Boolean);

test("outside git the nearest files come first, each folder once, without .git and node_modules", () => {
  const root = project(["z.md", "a/b/c/deep.txt", "a/near.txt", "a/node_modules/x.js", "a/.git/HEAD", "1/2/3/4/5/6/7/far.txt"]);
  try {
    assert.deepEqual(list(PROJECT_PATHS, [root], { GIT_CEILING_DIRECTORIES: dirname(root) }), ["z.md", "a/", "a/near.txt", "a/b/c/", "a/b/", "a/b/c/deep.txt",
      "1/2/3/4/5/6/7/", "1/2/3/4/5/6/", "1/2/3/4/5/", "1/2/3/4/", "1/2/3/", "1/2/", "1/", "1/2/3/4/5/6/7/far.txt"]);
  } finally { rmSync(root, { recursive: true }); }
});

test("in git the list is git's: ignored files stay out", () => {
  const root = project(["src/main.js", "build/out.js", ".gitignore", "é.md"]);
  try {
    writeFileSync(join(root, ".gitignore"), "build/\n");
    execFileSync("git", ["init", "-q", root]);
    assert.deepEqual(list(PROJECT_PATHS, [root]).sort(), [".gitignore", "src/", "src/main.js", "é.md"]);
  } finally { rmSync(root, { recursive: true }); }
});

test("a typed folder is listed from home, the root or the project", () => {
  const root = project(["Downloads/a b.pdf", "Downloads/sub/x"]);
  try {
    for (const dir of ["~/Downloads/", `${root}/Downloads/`, "Downloads/", "./Downloads/"])
      assert.deepEqual(list(FOLDER_PATHS, [root, dir], { HOME: root }).sort(), ["a b.pdf", "sub/"], dir);
    assert.deepEqual(list(FOLDER_PATHS, [root, "missing/"]), []);
    mkdirSync(join(root, "elsewhere/Downloads"), { recursive: true });
    assert.deepEqual(list(FOLDER_PATHS, [root, "Downloads/"], { CDPATH: join(root, "elsewhere") }).sort(), ["a b.pdf", "sub/"], "CDPATH");
  } finally { rmSync(root, { recursive: true }); }
});

test("a query splits into its folder and the name being typed", () => {
  assert.deepEqual(splitMention("~"), { dir: "~/", name: "" });
  assert.deepEqual(splitMention("~/Down"), { dir: "~/", name: "Down" });
  assert.deepEqual(splitMention("src/app/"), { dir: "src/app/", name: "" });
  assert.deepEqual(splitMention("main"), { dir: "", name: "main" });
});

test("project matches rank by name start, name, then path, shorter first", () => {
  const paths = pathList("main/deep/other.txt\nsrc/domain.js\nsrc/app/Main.js\nmain.js\nmain/");
  assert.deepEqual(matchPaths(paths, "main"), ["main/", "main.js", "src/app/Main.js", "src/domain.js", "main/deep/other.txt"]);
  assert.deepEqual(matchPaths(paths, "main", 2), ["main/", "main.js"]);
  assert.equal(matchPaths(paths, "").length, 5);
});

test("folder matches put hidden entries last and keep the typed folder", () => {
  const entries = pathList(".cache/\nDownloads/\nmy-down.txt\nDocuments/", "~/");
  assert.deepEqual(matchFolder(entries, "~/", "down"), ["~/Downloads/", "~/my-down.txt"]);
  assert.deepEqual(matchFolder(entries, "~/", "").at(-1), "~/.cache/");
});
