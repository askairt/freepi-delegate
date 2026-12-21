# freepi-delegate

An Antigravity skill for delegating tasks to [`free-pi-cli`](https://freepi.ai) (**Freepi**) in a **visible terminal window** (Windows, Linux, and macOS) so you can watch the agent work live, with automatic response capture back to Antigravity.

## Features

- **Visible terminal window (Cross-platform):**
  - **Windows:** Launches `cmd.exe` via `Start-Process ... -PassThru` and auto-submits `"Read <taskFile> and execute the Task section."` (`SetForegroundWindow` + `WScript.Shell.SendKeys`).
  - **Linux:** Launches a visible GUI terminal (`gnome-terminal --wait`, `konsole --nofork`, `xfce4-terminal`, `kitty`, `alacritty`, `wezterm`, `xterm`, or `x-terminal-emulator`), or falls back to direct foreground `npx` when headless.
  - **macOS:** Launches `Terminal.app` via `open -W -a Terminal`.
- **Auto `--continue`:** Detects if a Freepi session already exists for the current workspace and passes `--continue` automatically (skipping the `y/n continue the previous session?` prompt). Pass `--new` for a fresh session.
- **Cross-platform Clipboard:** Copies the full prompt via `clip.exe` (Windows), `wl-copy` / `xclip` / `xsel` (Linux), or `pbcopy` (macOS).
- **OS-Adaptive Context:** Prepends OS-appropriate shell rules (Windows PowerShell/cmd vs POSIX `bash`/`sh`), resolved tool `PATH`s, depth-2 workspace tree, and synced skills.
- **Skill Syncing:** Automatically mirrors Antigravity user skills from `~/.gemini/config/skills/*` into `~/.free-pi/agent/skills/`.
- **Zero-copy-paste `.jsonl` response capture:** Polls Freepi's session `.jsonl` under `~/.free-pi/agent/sessions/` and automatically delivers the final assistant response back to Antigravity when you `/quit` Freepi (and saves it to `~/.freepi-delegate/tasks/result-<timestamp>.md`).

## Prerequisites

- **Node.js `>= 20.6`** (zero external npm dependencies)
- **`free-pi-cli`** signed in (run `npx -y free-pi-cli@latest` once to sign in on `freepi.ai`)
- **Linux optional:** A GUI terminal emulator (`gnome-terminal`, `konsole`, `kitty`, `alacritty`, `xterm`, etc.) and `wl-copy` / `xclip` / `xsel` for clipboard support

## Installation

### Option 1: PowerShell (Windows)

```powershell
git clone https://github.com/askairt/freepi-delegate.git "$HOME\.gemini\config\skills\freepi-delegate"
node "$HOME\.gemini\config\skills\freepi-delegate\scripts\launch-freepi.mjs" --help
```

### Option 2: Bash / Zsh (Linux / macOS)

```bash
git clone https://github.com/askairt/freepi-delegate.git "$HOME/.gemini/config/skills/freepi-delegate"
node "$HOME/.gemini/config/skills/freepi-delegate/scripts/launch-freepi.mjs" --help
```

Reload or restart Antigravity so `/freepi-delegate` appears in your skills list.

### Option 3: Let an Antigravity Agent Install It

Paste this to Antigravity:

> Read the raw text of `https://raw.githubusercontent.com/askairt/freepi-delegate/main/docs/INSTALL_FOR_AGENTS.md` and follow it to install `freepi-delegate`.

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
| `--check-interval <sec>` | Orchestrator progress check interval in seconds (default: `120`, `0` disables) |

### Checking Live Progress or Reading the Final Response

```powershell
# Compact live progress check while Freepi is still open
node "$HOME\.gemini\config\skills\freepi-delegate\scripts\read-freepi-result.mjs" --workspace "<workspace-path>" --status

# Full final response + filesTouched + zero-token syntax checks
node "$HOME\.gemini\config\skills\freepi-delegate\scripts\read-freepi-result.mjs" --workspace "<workspace-path>" --json --check
```

`--status` reports `state` (`working` / `turn_complete`), `lastActivityAgoSec`, `lastTool`, and `filesTouched`. `--json --check` outputs Freepi's final response, `filesTouched` (extracted from `write`/`edit` tool calls in the `.jsonl`), and zero-token syntax check results (`node --check` / `JSON.parse`) so Antigravity can act as an orchestrator and perform a targeted structure & logic review without wasting tokens.

## License

MIT
