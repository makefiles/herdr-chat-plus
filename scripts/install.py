#!/usr/bin/env python3
"""Install/update Herdr Chat Plus files, or diagnose an existing installation."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from datetime import datetime

ROOT = Path(__file__).resolve().parents[1]
PROJECT = json.loads((ROOT/'package.json').read_text())
MODS = PROJECT['herdr']['mods']

def files():
    result = [Path('layouts/chat.json'), Path('layouts/chat.svg'),
              Path('themes/chat-catppuccin-mocha.json'), Path('themes/chat-catppuccin-latte.json')]
    for name in MODS:
        for path in sorted((ROOT / 'mods' / name).rglob('*')):
            if path.is_file() and (path.suffix in ('.js', '.svg', '.ttf') or path.name in ('mod.json', 'LICENSE')):
                result.append(path.relative_to(ROOT))
    return result

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None

def matches(path, home):
    if str(path) != 'layouts/chat.json':
        return digest(ROOT/path) == digest(home/path)
    # Herdr rewrites personal layout JSON after clicks/layout.set. Compare
    # required routing, not whitespace, preview metadata or runtime focus color.
    try:
        tree = json.loads((home/path).read_text())
        nodes = {}
        def walk(node):
            nodes[node.get('id')] = node
            for child in node.get('children', []):
                walk(child)
        walk(tree)
        header = nodes['main']['content']['pane']['header']
        return (tree.get('type') == 'column'
                and 'workspace' in nodes and 'brand' not in nodes
                and header['content']['mod'] == 'chat-pane' and header['height'] == 44
                and nodes['tabs']['content']['mod'] == 'chat-tabs'
                and nodes['spaces']['content']['mod'] == 'spaces-chat'
                and nodes['agents']['content']['mod'] == 'agents-chat'
                and nodes['conversation-view']['type'] == 'stack'
                and nodes['conversation-chat']['content']['mod'] == 'chat'
                and nodes['conversation-chat']['content']['props']['presentation'] is True
                and nodes['conversation-header']['content']['mod'] == 'chat-pane'
                and nodes['chat-preview']['content']['mod'] == 'chat-preview')
    except (OSError, ValueError, KeyError, TypeError):
        return False

def cli():
    candidates = [shutil.which('herdr-app'), str(Path.home()/'.local/bin/herdr-app'),
                  '/Applications/Agents/Herdr.app/Contents/MacOS/Herdr',
                  '/Applications/Herdr.app/Contents/MacOS/Herdr']
    return next((path for path in candidates if path and Path(path).is_file()), None)

# merman-cli draws Mermaid diagrams in replies. Chat finds it where these do.
MERMAN = '0.12.4'

def merman():
    candidates = [shutil.which('merman-cli'), str(Path.home()/'.cargo/bin/merman-cli'), str(Path.home()/'.local/bin/merman-cli')]
    return next((path for path in candidates if path and os.access(path, os.X_OK)), None)

def diagram_note():
    found = merman()
    if found:
        print('Mermaid diagrams: merman-cli found at', found)
        return
    print('Mermaid diagrams show as code until merman-cli is installed (optional). Install it with:')
    print(f"  curl --proto '=https' --tlsv1.2 -LsSf https://github.com/Latias94/merman/releases/download/v{MERMAN}/merman-cli-installer.sh | sh -s -- --no-modify-path")
    print(f'  On Linux with glibc older than 2.38, build it instead: cargo install merman-cli --version {MERMAN} --locked')

# The task card shows the list each agent keeps with its own tool. Chats started
# from Chat turn the tool on; agents started elsewhere need it in their settings.
# Each check gives None when it can't tell, so nobody is told to add what is there.
def claude_tasks_on(user):
    try:
        settings = json.loads((user/'.claude/settings.json').read_text(encoding='utf-8'))
    except FileNotFoundError:
        return False
    except (OSError, ValueError):
        return None
    env = settings.get('env') if isinstance(settings, dict) else None
    return isinstance(env, dict) and env.get('CLAUDE_CODE_ENABLE_TODO_TOOLS') == '1'

# TOML spells one table several ways, and a second [tools.update_plan] makes
# Codex refuse the file.
def codex_tasks_on(user):
    try:
        text = (user/'.codex/config.toml').read_text(encoding='utf-8')
    except FileNotFoundError:
        return False
    except (OSError, ValueError):
        return None
    try:
        import tomllib
    except ImportError:
        return codex_usual_spelling(text)
    try:
        tools = tomllib.loads(text).get('tools')
    except ValueError:
        return None
    plan = tools.get('update_plan') if isinstance(tools, dict) else None
    return isinstance(plan, dict) and plan.get('enabled') is True

# Without a TOML reader: the usual spelling only, a [tools.update_plan] table
# with its own enabled line. Any other mention of update_plan is unclear.
def codex_usual_spelling(text):
    text = re.sub(r"'''.*?'''|\"\"\".*?\"\"\"", '', text, flags=re.S)
    table = re.search(r'^[ \t]*\[[ \t]*tools\.update_plan[ \t]*\][ \t]*(?:#.*)?$((?:\n(?![ \t]*\[).*)*)', text, re.M)
    enabled = table and re.search(r'^[ \t]*enabled[ \t]*=[ \t]*(true|false)\b', table.group(1), re.M)
    if enabled:
        return enabled.group(1) == 'true'
    return None if re.search(r'^[^#\n]*update_plan', text, re.M) else False

def task_settings_off(user):
    agents = [('claude', 'Claude Code', claude_tasks_on, '~/.claude/settings.json',
               '"env": {"CLAUDE_CODE_ENABLE_TODO_TOOLS": "1"} in ~/.claude/settings.json, '
               'and a line in CLAUDE.md asking for TaskCreate and TaskUpdate'),
              ('codex', 'Codex', codex_tasks_on, '~/.codex/config.toml',
               'tools.update_plan.enabled = true in ~/.codex/config.toml (change the value where the file already sets it: '
               'a second [tools.update_plan] table breaks the file), '
               'and a line in AGENTS.md asking for update_plan with every step written out')]
    lines = []
    for command, label, on, path, wanted in agents:
        if not ((user/('.'+command)).is_dir() or shutil.which(command)):
            continue
        state = on(user)
        if state is None:
            lines.append(f'{label}: could not tell from {path}; check it before changing anything. Wanted: {wanted}')
        elif not state:
            lines.append(f'{label}: {wanted}')
    return lines

def task_note(user=None):
    lines = task_settings_off(user or Path.home())
    if not lines:
        print('Task card: no task setting found off for Claude Code or Codex here.')
        return
    print('Task card: on in chats started from Chat. For agents started elsewhere, offer the person these changes to their own settings:')
    for line in lines:
        print('  '+line)

def run(command, home, check=True):
    return subprocess.run(command, env={**os.environ, 'HERDR_APP_HOME': str(home)}, check=check)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--home', type=Path, default=Path(os.environ.get('HERDR_APP_HOME', str(Path.home()/'.config/herdr-app'))))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--install', action='store_true', help='fresh install; refuse existing Chat layout/mod names')
    mode.add_argument('--update', action='store_true', help='back up and replace only Herdr Chat Plus files, validate, then select chat')
    mode.add_argument('--diagnose', action='store_true', help='read-only version/file/status checks')
    args = parser.parse_args()
    home = args.home.expanduser().resolve()
    binary = cli()
    if not binary:
        parser.error('Herdr App was not found. Install/start it once, then run this script again.')
    run([binary, '--version'], home)
    if args.diagnose:
        mismatches = [str(path) for path in files() if not matches(path, home)]
        for path in mismatches:
            print('MISSING OR DIFFERENT:', path)
        if not mismatches:
            print('All Herdr Chat Plus layout/mod files match this checkout.')
        run([binary, 'status'], home, check=False)
        diagram_note()
        task_note()
        return 1 if mismatches else 0
    if not (args.install or args.update):
        print('Would install/update', len(files()), 'files in', home)
        print('Use --install for a fresh install, --update for file-only updates, or --diagnose for read-only checks.')
        return 0
    if args.install:
        occupied = [path for path in [Path('layouts/chat.json'), Path('layouts/chat.svg'),
                     *[Path('mods')/name for name in MODS]] if (home/path).exists()]
        if occupied:
            parser.error('Chat names already exist: '+', '.join(map(str, occupied))+'. Use --update to replace only the layout/mod files with backups.')
    # Validate source against the installed runtime before touching the installed files.
    for name in MODS:
        run([binary, 'check', str(ROOT/'mods'/name)], home)
    keyfile = home/'keys.json'
    keys = json.loads(keyfile.read_text()) if keyfile.is_file() else {}
    global_keys = keys.setdefault('global', {})
    key = 'cmd-shift-n' if sys.platform == 'darwin' else 'ctrl-shift-n'
    aliases = (key, 'secondary-shift-n')
    conflict = any(k in global_keys and global_keys[k] != 'mod.open:chat' for k in aliases)
    backup = home/'backups'/('herdr-chat-plus-'+datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
    backup.mkdir(parents=True, exist_ok=False)
    for path in files():
        target = home/path
        if target.exists():
            saved = backup/path
            saved.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(target, saved)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT/path, target)
    if conflict:
        print('Kept your existing new-chat shortcut binding; use the sidebar New Chat button.')
    elif not any(k in global_keys for k in aliases):
        if keyfile.exists():
            shutil.copy2(keyfile, backup/'keys.json')
        global_keys[key] = 'mod.open:chat'
        keyfile.write_text(json.dumps(keys, indent=2, ensure_ascii=False)+'\n')
    for name in MODS:
        run([binary, 'check', str(home/'mods'/name)], home)
    run([binary, 'do', 'layout.switch', json.dumps({'name':'chat'})], home)
    run([binary, 'status'], home)
    print('Backup:', backup)
    print('Updated. Supported Claude/Codex terminals now show Chat / TUI, even before a chat exists.')
    print('Only layout/mod files and a non-conflicting shortcut were installed. Existing sessions and Chat bindings were not changed.')
    diagram_note()
    task_note()
    return 0

if __name__ == '__main__':
    sys.exit(main())
