# Herdr Chat Plus

A [Herdr](https://herdr.dev) layout that shows a Claude Code, Codex or Antigravity (Agy) terminal as a chat. One switch turns the pane back into the terminal itself.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/chat-dark.png">
  <img alt="Herdr Chat Plus: a conversation with an agent, and the files it changed in the sidebar" src="screenshots/chat-light.png">
</picture>

Based on [naruse/herdr-chat](https://github.com/naruse/herdr-chat), with its MIT license and author attribution kept. Not an official Herdr distribution.

## One terminal, two views

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/structure-dark.png">
  <img alt="Chat reads the agent's conversation log and types your message into the agent's terminal. TUI shows that same terminal. A Chat / TUI switch in the pane flips between them, for agents on this machine or over SSH." src="screenshots/structure-light.png" width="760">
</picture>

Chat opens no second terminal, and TUI keeps Herdr's normal splits.

## Features

### Jump to any request

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/rail-dark.png">
  <img alt="Marks on the right edge of the chat that lead to your requests; hovering one shows the start of the request" src="screenshots/rail-light.png" width="630">
</picture>

The marks on the right lead to your requests: hover one to see the start of the request, click it to go there. Search results (Ctrl+F, or ⌘F on macOS) jump the same way, and PageUp / PageDown turn a page.

### The agent's task list

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/tasks-dark.png">
  <img alt="Task card: two steps done, one in progress, two to do" src="screenshots/tasks-light.png" width="300">
</picture>

Under each of your requests, what the agent has finished, what it is on, and when it waits for you. The card reads the list each agent keeps with its own tool, and stays hidden while there is none:

| Agent | Tool | To turn it on |
|---|---|---|
| Claude Code | `TaskCreate`, `TaskUpdate` | `"env": { "CLAUDE_CODE_ENABLE_TODO_TOOLS": "1" }` in `~/.claude/settings.json`; newer models leave the tools out otherwise |
| Codex | `update_plan` | `[tools.update_plan]` with `enabled = true` in `~/.codex/config.toml` |
| Antigravity (Agy) | `update_steps` | Nothing, from 1.5.16 |

Chats started from Chat turn the tool on for that session, and ask Claude to keep the list. The settings above are for agents started elsewhere; `install.py` says which are off. Claude Code and Codex seldom use the tool on their own, so add a line in `CLAUDE.md` or `AGENTS.md` that asks for it by name. For Codex, ask for every step and status as plain strings: the card reads the call and never runs its script.

### Diagrams in replies

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/mermaid-dark.png">
  <img alt="A Mermaid state diagram drawn inside a reply, with a Code button beside it" src="screenshots/mermaid-light.png">
</picture>

A `` ```mermaid `` block shows as a picture, and **Code** shows its source. Pictures come from [merman](https://github.com/Latias94/merman), which needs no browser: install `merman-cli` as in step 3 below. Without it, or when a diagram has an error, the block stays code.

### Quote a reply

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/quote-dark.png">
  <img alt="Text selected in a reply with a Quote button, then that text quoted in the message box above a question" src="screenshots/quote-light.png">
</picture>

Select text in a reply and press **Quote**: it goes into your message as a quote.

### Also

- Files and diffs beside the conversation, with a quick diff when you hover a changed file. HTML, PDF, SVG, video and audio open in the browser.
- Messages typed while the agent works wait in a queue. **Instant** sends one now, and a failed send can be retried.
- A paste of 25 lines or 1,500 characters goes as a text file, so the message box stays readable.
- Image preview with zoom and copy, attachments, Markdown tables, and Catppuccin light and dark themes.
- Several SSH routes to one machine, switched in **Settings → Machines** ([screenshot](screenshots/machine-routes.png)).

## Install and update

Requirements: Herdr App, Python 3.9+, and Claude Code, Codex, or Antigravity (Agy) on the machine running the agent. Development checks currently use **Herdr App 0.1.15 on macOS**. This is a development snapshot, not a validated cross-platform release.

Project repository: [makefiles/herdr-chat-plus](https://github.com/makefiles/herdr-chat-plus), a fork of [AIPIXZ/herdr-chat-plus](https://github.com/AIPIXZ/herdr-chat-plus). Install from this fork: the original has no task card, request marks or diagrams.

Install in these steps, in order. An agent given this repository's address can follow them as written.

1. Install Herdr App and start it once. The installer stops if it cannot find it.
2. Install the layout and mods:

   ```sh
   git clone https://github.com/makefiles/herdr-chat-plus.git
   cd herdr-chat-plus
   python3 scripts/install.py --install
   ```

   If Chat is already installed, `--install` stops; update with `python3 scripts/deploy-mods.py --apply` instead.
3. For Mermaid diagrams, install `merman-cli` 0.12.4, the version Chat is tested with. On macOS, and on Linux with glibc 2.38 or newer:

   ```sh
   curl --proto '=https' --tlsv1.2 -LsSf https://github.com/Latias94/merman/releases/download/v0.12.4/merman-cli-installer.sh | sh -s -- --no-modify-path
   ```

   The installer checks the download's SHA-256 and, with that option, leaves your shell profile alone. On older Linux, build it with Rust 1.95 or newer: `cargo install merman-cli --version 0.12.4 --locked`. Chat looks for `merman-cli` on `PATH`, then in `~/.cargo/bin` (where both commands put it) and `~/.local/bin`, and, while a chat with a diagram is shown, looks again about every 30 seconds until it finds one, so a later install needs no restart. `install.py` ends by saying whether it found one.
4. The installer, and `deploy-mods.py --apply` for an update, ends by naming any agent whose task list setting is off. Offer the person to turn each one on, since it changes their own settings, and do it if they agree (see [The agent's task list](#the-agents-task-list)). Ask before setting up routes to other machines (**Settings → Machines**) too.

For a checkout already on this machine (one of the original repository: first `git remote set-url origin https://github.com/makefiles/herdr-chat-plus.git` and `git pull`):

```sh
python3 scripts/deploy-mods.py --check  # detect stale/overwritten installed code
python3 scripts/deploy-mods.py --apply  # backed-up mod-only update; preserve the current layout
python3 scripts/install.py --diagnose  # read-only file/routing checks
python3 scripts/install.py --update   # back up and replace the layout/mod files
```

<details>
<summary>What the installer touches</summary>

Use only this Herdr Chat Plus checkout for updates. The old `herdr-chat/customized` tree shares mod names and can overwrite fixes if copied over this installation.

Read `~/.config/herdr-app/AGENTS.md` before installing. `--install` refuses existing Chat names. `--update` backs up replaced files, preserves a conflicting New Chat shortcut, and selects the Chat layout. `--home PATH` or `HERDR_APP_HOME` chooses another app home. Without a mode, the installer only prints a dry run.

The seven mods and the runtime layout keep their established names: `chat`, `chat-file`, `chat-preview`, `chat-pane`, `chat-tabs`, `spaces-chat`, and `agents-chat`, so existing customized installations keep working. **The package shares the `chat` namespace with the original layout; they cannot be installed side by side under those names.** The installer migrates no sessions and resets no core documents. Another computer must set up its own connection to the terminal's machine.

</details>

## Development

Node.js 22+ and Python 3.9+ are needed for local checks. There are no npm dependencies.

```sh
python3 scripts/check.py           # structure, syntax, shared copies, JS/Python tests
python3 scripts/check.py --native  # also check all seven mods in the installed Herdr runtime
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for module ownership and shared-code rules, [RECIPE.md](RECIPE.md) for the layout contract, and the [release checklist](docs/release-checklist.md) for remaining manual validation. The version and mod manifest live in [package.json](package.json); `private: true` prevents accidental npm publication.

## Limits

- Transcript adapters cover Claude Code, Codex, and Antigravity (Agy). Other agents, including Grok, need an adapter.
- A Codex terminal started outside Chat is found by the thread name Codex shows in its title, a few seconds after the first message; until then Chat shows an empty conversation. If two open conversations share that name, run `/status`. Chat never takes the newest log as a substitute.
- The queue belongs to this Chat client and sends only while Herdr runs. Other clients keep their own.
- File previews are read-only and refresh on request. Diff is the patch recorded in the transcript; File is what is on disk now. Source previews stop at 400,000 characters and image previews at 5 MiB; an image preview opens in the zoom window. Line references show in the path but do not move the editor cursor yet.
- Terminal drawing, scrollback and multi-client TUI behavior belong to Herdr App and Core; this layout cannot replace their renderer.

## Attribution

Original Herdr Chat by naruse, under [MIT](LICENSE). Catppuccin palettes keep their [MIT notice](docs/CATPPUCCIN-LICENSE). The Recursive font for diagrams is under the [SIL Open Font License](mods/chat/fonts/LICENSE). Earlier screenshots and documentation are in the [historical README archive](docs/upstream-original.md). Changes in this development version are listed in [CHANGELOG.md](CHANGELOG.md).
