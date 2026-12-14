# freepi-delegate

An Antigravity skill for delegating tasks to [`free-pi-cli`](https://freepi.ai) (**Freepi**) in a **visible Windows terminal window** so you can watch the agent work live, with automatic response capture back to Antigravity.

## Features

- **Visible `cmd.exe` terminal window:** Runs `npx -y free-pi-cli@latest` in your project workspace using `Start-Process ... -PassThru` inside a daemon task so Antigravity doesn't kill the window prematurely.
- **Auto `--continue`:** Detects if a Freepi session already exists for the workspace and passes `--continue` automatically (skipping the `y/n continue the previous session?` prompt). Pass `--new` for a fresh session.
- **Auto-submit:** Safely focuses the launched `cmd.exe` window (`GetForegroundWindow()` verified) and submits `"Read <taskFile> and execute the Task section."`, while also copying the full prompt to the Windows clipboard as a backup.
- **Automatic Windows & Project Context:** Prepends:
  - Windows OS & PowerShell command rules (prevents Linux-only commands like `rm -rf`, `cat`, `grep`)
  - Resolved essential tool `PATH`s (`node`, `npm`, `npx`, `git`, `python`, `powershell`, etc.)
  - Depth-2 workspace folder/file tree
  - List of synced skills
- **Skill Syncing:** Automatically mirrors Antigravity user skills from `~/.gemini/config/skills/*` into `~/.free-pi/agent/skills/`.
- **Zero-copy-paste `.jsonl` response capture:** Polls Freepi's session `.jsonl` under `~/.free-pi/agent/sessions/` and automatically delivers the final assistant response back to Antigravity when you `/quit` Freepi (and saves it to `~/.cospan/freepi-tasks/result-<timestamp>.md`).

## Prerequisites

- **Windows** (for visible `cmd.exe` + `SetForegroundWindow` auto-submit; non-Windows falls back to detached `npx`)
- **Node.js `>= 20.6`** (zero external npm dependencies)
- **`free-pi-cli`** signed in (run `npx -y free-pi-cli@latest` once to sign in on `freepi.ai`)

## Installation

### Option 1: PowerShell (Windows)

```powershell
git clone https://github.com/askairt/freepi-delegate.git "$HOME\.gemini\config\skills\freepi-delegate"
```

Verify the scripts:

```powershell
node "$HOME\.gemini\config\skills\freepi-delegate\scripts\launch-freepi.mjs" --help
```

Reload or restart Antigravity so `/freepi-delegate` appears in your skills list.

### Option 2: Let an Antigravity Agent Install It

Paste this to Antigravity:

> Read the raw text of `https://raw.githubusercontent.com/askairt/freepi-delegate/master/docs/INSTALL_FOR_AGENTS.md` and follow it to install `freepi-delegate`.

## Usage

In Antigravity, invoke `/freepi-delegate`:

```text
/freepi-delegate inspect the auth flow in src/ and fix the token refresh bug
```

### CLI Options (`launch-freepi.mjs`)

| Flag | Description |
|---|---|
| `--workspace, -w <dir>` | Working directory for `free-pi-cli` (default: `cwd`) |
| `--model, -m <id>` | Freepi model ID (default: `deepseek-v4.1-flash`) |
| `--prompt, -p <text>` | Task prompt to save, copy, and auto-submit |
| `--prompt-file, -f <path>` | Read task prompt from a file |
| `--session, -s <id>` | Pass `--session <id>` to `free-pi-cli` |
| `--continue, -c` | Force `--continue` |
| `--new, -n` | Force `--new` (fresh session) |
| `--no-auto-paste` | Do not auto-submit into the terminal |
| `--no-clipboard` | Do not overwrite the Windows clipboard |
| `--raw` | Do not prepend OS/PATH/workspace/skills context |

### Reading the Latest Response Manually

```powershell
node "$HOME\.gemini\config\skills\freepi-delegate\scripts\read-freepi-result.mjs" --workspace "<workspace-path>" --json
```

## License

MIT
