---
name: freepi-delegate
description: Delegate coding tasks to free-pi-cli (Freepi) using DeepSeek V4.1 Flash (`deepseek-v4.1-flash`) in a visible terminal window so the user can watch live agent progress. Use when the user asks to delegate work to Freepi / free-pi-cli.
---

# freepi-delegate — Orchestrated Terminal Delegation to `free-pi-cli`

`freepi-delegate` launches `npx -y free-pi-cli@latest` in a **new visible terminal window** in the current workspace with `--model deepseek-v4.1-flash` (since `free-pi-cli` is an interactive TUI agent).

## Orchestrator Role (Mandatory When Triggered)

Whenever `freepi-delegate` is invoked, **you (the current host model) MUST act as the orchestrator**:
1. **Delegate, don't implement directly:** Frame a clear, self-contained task brief (goal, target files, constraints, verification command, and ask Freepi to end with 1–2 short suggestions), then launch Freepi via `launch-freepi.mjs` instead of editing the delegated files yourself.
2. **Ask for progress check interval before launching:** Unless the user already specified an interval in their message (e.g., `"check every 30s"`, `"no check"`, `--check-interval 45`), call `ask_question` **before** running `launch-freepi.mjs`:
   - Question: `"How often should I check Freepi's progress while the terminal is open?"`
   - Options: `["(Recommended) 120s", "60s", "No check"]` *(the UI automatically adds `Other` for manual custom input like `45s` or `300s`)*.
   - Pass the chosen value as `--check-interval <sec>` (`0` for `"No check"`) to `launch-freepi.mjs` and use that `DurationSeconds` in `schedule` with `TimerCondition: 'any'` (skip `schedule` if `0`).
   - `TimerCondition: 'any'` automatically cancels the timer if `launch-freepi.mjs` finishes early on `/quit`.
3. **Review & integrate:** Once Freepi completes its turn (detected by `--status` or when the terminal closes), run the staged post-run review (Section 4) before accepting or building on the changes.

## How to Delegate

0. **Structure the task with a scoped roadmap (for non-trivial work):**
   - Do a quick, targeted lookup first (symbols/structure/entry points—avoid reading whole files unnecessarily), then give Freepi a clear file/symbol-level roadmap rather than an open-ended prompt or brittle line-by-line code.
   - Format `--prompt` / `--prompt-file` with:
     - **Goal & Non-Goals:** what "done" looks like and what *not* to touch.
     - **Phased Roadmap:** target files/symbols and expected behavior per phase (let Freepi read full file details and implement).
     - **Verification:** exact check/test command(s) Freepi should run before finishing.

1. Run the launcher script with **`IsDaemon: false`** (the default) and `WaitMsBeforeAsync: 2000`. Because `launch-freepi.mjs` waits for the visible terminal window to close (`cmd.exe` on Windows, `gnome-terminal`/`konsole`/`xfce4-terminal`/`kitty`/`alacritty`/`wezterm`/`xterm` on Linux, `Terminal.app` on macOS, or direct foreground `npx` when headless), keeping `IsDaemon: false` lets Antigravity **automatically wake up and deliver Freepi's final response** as soon as the Freepi session exits:
   - **Windows (PowerShell):**
     ```powershell
     node "$HOME/.gemini/config/skills/freepi-delegate/scripts/launch-freepi.mjs" `
       --workspace "<workspace-path>" `
       --model "deepseek-v4.1-flash" `
       --prompt "<clear task instructions>"
     ```
   - **Linux / macOS (bash/zsh):**
     ```bash
     node "$HOME/.gemini/config/skills/freepi-delegate/scripts/launch-freepi.mjs" \
       --workspace "<workspace-path>" \
       --model "deepseek-v4.1-flash" \
       --prompt "<clear task instructions>"
     ```
   - For long or multi-paragraph prompts, write the prompt to a scratch file first and pass `--prompt-file "<path>"` instead of `--prompt`.
   - Optional session flags: `--continue`, `--new`, or `--session "<id>"`.

2. What the launcher does automatically:
   - Syncs all Antigravity user skills (`~/.gemini/config/skills/*`, excluding `freepi-delegate`) into `~/.free-pi/agent/skills/`.
   - Prepends an **OS-adaptive shell & environment guide** (Windows/PowerShell rules on Windows; POSIX `bash`/`sh` rules on Linux/macOS), **resolved essential tool PATHs** (`node`, `npm`, `npx`, `git`, `python`/`python3`, `powershell`/`bash`, `dsh`, etc.), **workspace folder/file tree (depth 2)**, and the **synced skills list** to the prompt (pass `--raw` to skip this header).
   - Saves the delegated prompt out-of-tree under `~/.freepi-delegate/tasks/task-<timestamp>.md` (keeping the repo's `git status` clean).
   - Automatically passes `--continue` when a previous Freepi session exists in `--workspace` (so Freepi never prompts `y/n continue the previous session?`; pass `--new` to force a fresh session).
   - Copies the full prompt to the system clipboard (`clip.exe` on Windows, `wl-copy`/`xclip`/`xsel` on Linux, `pbcopy` on macOS) and, on Windows, auto-submits `"Read <taskFile> and execute the Task section."` into the Freepi TUI via `WScript.Shell` (pass `--no-auto-paste` to disable).
   - Opens a visible terminal window in `--workspace` running `npx -y free-pi-cli@latest --model deepseek-v4.1-flash`.

3. Monitoring progress & reading Freepi's response automatically (no manual copy-paste):
   - **Check progress while the terminal is still open** (using the chosen check interval, default **120s**, via `schedule` with `TimerCondition: 'any'`):
     ```powershell
     node "$HOME/.gemini/config/skills/freepi-delegate/scripts/read-freepi-result.mjs" --workspace "<workspace-path>" --status
     ```
     This returns a compact JSON status (`state`: `'working'` | `'turn_complete'`, `lastActivityAgoSec`, `lastTool`, `filesTouched`, and `textPreview`/`text`).
     - If `state === 'working'`, report a brief 1–2 line progress update (or note if `lastActivityAgoSec > 180` in case Freepi is waiting for input) and schedule the next 60s check.
     - If `state === 'turn_complete'`, you can immediately run Section 4 (`--json --check` + staged review) without waiting for `/quit`.
   - **Read full response directly** (when needed):
     ```powershell
     node "$HOME/.gemini/config/skills/freepi-delegate/scripts/read-freepi-result.mjs" --workspace "<workspace-path>"
     ```
     Pass `--json` for structured metadata (`sessionFile`, `model`, `usage`, `filesTouched`, `text`).
   - **When the user closes the Freepi terminal window**, `launch-freepi.mjs` automatically extracts the final assistant response (and `filesTouched`) from the session `.jsonl`, saves it to `~/.freepi-delegate/tasks/result-<timestamp>.md`, and prints it.

4. **Token-Efficient Post-Run Code Review (Structure, Syntax, Logic, Suggestions):**
   - **If no files were touched** (`filesTouched` is empty), skip file reads (0 extra tokens) and present Freepi's response plus any suggestions it made.
   - **If files were created or modified**, run zero-token checks first:
     ```powershell
     node "$HOME/.gemini/config/skills/freepi-delegate/scripts/read-freepi-result.mjs" --workspace "<workspace-path>" --json --check
     ```
     and `git diff --stat -- <files>` (for tracked modified files).
   - **Inspect code economically:**
     - For modified files, review `git diff -- <file>` instead of reading the entire file.
     - For newly created files, check structure/exports/entry points and read only the key logic sections needed to verify correctness (avoid reading huge unchanged files).
   - **Report clearly:** summarize syntax check results, structure/logic review findings, and explicitly surface any **suggestions** Freepi included in its response.
