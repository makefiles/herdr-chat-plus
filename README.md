# Herdr Chat Plus

A native [Herdr](https://herdr.dev) layout for existing Claude Code, Codex, and Antigravity (Agy) terminals. **Chat / TUI** switches how you see the same running terminal. Chat does not create another shared terminal pane; TUI keeps Herdr's normal splits.

Based on [naruse/herdr-chat](https://github.com/naruse/herdr-chat). The original MIT license and author attribution are retained. Herdr Chat Plus is an independent layout project, not an official Herdr distribution.

![Herdr Chat Plus in dark theme](screenshots/chat-dark.png)

![Herdr Chat Plus in light theme](screenshots/chat-light.png)

## Features

- **Chat and TUI, one agent.** Switch views of the same Claude Code, Codex, or Antigravity (Agy) terminal, including agents on remote machines.
- **Files and changes beside the conversation.** Preview Markdown, source files and recorded diffs in a sidebar; hover a changed file for a quick diff preview. HTML, PDF, SVG, video and audio links open in the web browser.
- **The agent's task list in view.** A card beside the conversation shows, under each of your requests, what the agent has finished and what it is on, and when it waits for you.
- **Follow-ups without interrupting.** Queue messages while the agent works, send a selected message instantly, and retry failed deliveries.
- **A comfortable native chat UI.** Rich Markdown, attachments, image preview with zoom and copy, and matching Catppuccin light and dark themes.

### Multiple routes to one machine

In **Settings → Machines**, save multiple SSH addresses or aliases for the same machine. Add a route, switch with **Use**, or remove an unused route; the current route is highlighted. This lets you choose the appropriate connection for your network without adding the same machine again.

![Machine settings with multiple SSH routes and the current route highlighted](screenshots/machine-routes.png)

### The agent's task list

The card reads the list each agent keeps with its own tool, and stays hidden while there is none. Whether an agent keeps one depends on its settings:

| Agent | Tool | To turn it on |
|---|---|---|
| Claude Code | `TaskCreate`, `TaskUpdate` | `"env": { "CLAUDE_CODE_ENABLE_TODO_TOOLS": "1" }` in `~/.claude/settings.json`; newer models leave the tools out otherwise |
| Codex | `update_plan` | `[tools.update_plan]` with `enabled = true` in `~/.codex/config.toml` |
| Antigravity (Agy) | `update_steps` | Nothing, from 1.5.16 |

Claude Code and Codex seldom use the tool on their own. A line in `CLAUDE.md` or `AGENTS.md` that asks for it by name helps. For Codex, ask for every step and status as plain strings: the card reads the call and never runs its script.

### Mermaid diagrams

A `` ```mermaid `` block in a reply shows as a picture, with **Code** to see its source. The picture comes from [merman](https://github.com/Latias94/merman), a Mermaid renderer that needs no browser, in Mermaid's own light or dark theme and its Recursive font. Install `merman-cli` as in step 3 below. Without it, or when a diagram has an error, the block stays as code.

## Install and update

Requirements: Herdr App, Python 3.9+, and Claude Code, Codex, or Antigravity (Agy) on the machine running the agent. Development checks currently use **Herdr App 0.1.15 on macOS**. This is a development snapshot, not a validated cross-platform release.

Project repository: [AIPIXZ/herdr-chat-plus](https://github.com/AIPIXZ/herdr-chat-plus).

Install in these steps, in order. An agent given this repository's address can follow them as written.

1. Install Herdr App and start it once. The installer stops if it cannot find it.
2. Install the layout and mods:

   ```sh
   git clone https://github.com/AIPIXZ/herdr-chat-plus.git
   cd herdr-chat-plus
   python3 scripts/install.py --install
   ```

   If Chat is already installed, `--install` stops; update with `python3 scripts/deploy-mods.py --apply` instead.
3. For Mermaid diagrams, install `merman-cli` 0.12.4, the version Chat is tested with. On macOS, and on Linux with glibc 2.38 or newer:

   ```sh
   curl --proto '=https' --tlsv1.2 -LsSf https://github.com/Latias94/merman/releases/download/v0.12.4/merman-cli-installer.sh | sh -s -- --no-modify-path
   ```

   The installer checks the download's SHA-256 and, with that option, leaves your shell profile alone. On older Linux, build it with Rust 1.95 or newer: `cargo install merman-cli --version 0.12.4 --locked`. Chat looks for `merman-cli` on `PATH`, then in `~/.cargo/bin` (where both commands put it) and `~/.local/bin`. `install.py` ends by saying whether it found one.
4. Ask the person before the rest, which changes their own settings: the task list setting of each agent (see [The agent's task list](#the-agents-task-list)) and routes to other machines (**Settings → Machines**).

For a checkout already on this machine:

```sh
python3 scripts/deploy-mods.py --check  # detect stale/overwritten installed code
python3 scripts/deploy-mods.py --apply  # backed-up mod-only update; preserve the current layout
python3 scripts/install.py --diagnose  # read-only file/routing checks
python3 scripts/install.py --update   # back up and replace the layout/mod files
```

Use only this Herdr Chat Plus checkout for updates. The old `herdr-chat/customized` tree shares mod names and can overwrite fixes if copied over this installation.

Read `~/.config/herdr-app/AGENTS.md` before installing. `--install` refuses existing Chat names. `--update` backs up replaced files, preserves a conflicting New Chat shortcut, and selects the Chat layout. `--home PATH` or `HERDR_APP_HOME` chooses another app home. Without a mode, the installer only prints a dry run.

The seven mods and the runtime layout still use their established names: `chat`, `chat-file`, `chat-preview`, `chat-pane`, `chat-tabs`, `spaces-chat`, and `agents-chat`. This is intentional for existing customized installations. **The package shares the `chat` namespace with the original layout; they cannot be installed side by side under those names.** No session migration or core-document reset is part of the installer. Another Mac must separately configure its connection to the terminal's machine.

## Development

Node.js 22+ and Python 3.9+ are needed for local checks. There are no npm dependencies.

```sh
python3 scripts/check.py           # structure, syntax, shared copies, JS/Python tests
python3 scripts/check.py --native  # also check all seven mods in the installed Herdr runtime
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for module ownership and shared-code rules, [RECIPE.md](RECIPE.md) for the layout contract, and the [release checklist](docs/release-checklist.md) for remaining manual validation. The version and mod manifest live in [package.json](package.json); `private: true` prevents accidental npm publication; the GitHub repository is public.

## Limits

- Transcript adapters currently support Claude Code, Codex, and Antigravity (Agy). Other agents, including Grok, need an adapter.
- Existing Codex terminals may require `/status` to establish identity. Chat does not choose the newest log as a substitute for identity.
- Queue state is local to this Chat client. Automatic delivery requires Herdr running; other clients have separate queues.
- File previews are read-only and refresh on request. Diff is the historical patch recorded in the transcript; File is current disk content. Source previews stop at 400,000 characters; binary image previews are limited to 5 MiB and can be opened in the zoom window. Line references are displayed in the path but do not yet move the code editor cursor.
- Native terminal drawing, scrollback and multi-client TUI behavior belong to Herdr App/Core; this layout cannot replace their renderer.

## Attribution

Original Herdr Chat by naruse, under [MIT](LICENSE). Catppuccin palettes retain their [MIT notice](docs/CATPPUCCIN-LICENSE). The Recursive font for diagrams is under the [SIL Open Font License](mods/chat/fonts/LICENSE). Earlier screenshots and documentation are preserved in the [historical README archive](docs/upstream-original.md), rather than presented as the current UI. Changes in this development version are listed in [CHANGELOG.md](CHANGELOG.md).
