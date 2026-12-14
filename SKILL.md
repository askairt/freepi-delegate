---
name: freepi-delegate
description: Delegate coding tasks to free-pi-cli (Freepi) using DeepSeek V4.1 Flash (`deepseek-v4.1-flash`) in a visible terminal window so the user can watch live agent progress. Use when the user asks to delegate work to Freepi / free-pi-cli.
---

# freepi-delegate — Visible Terminal Delegation to `free-pi-cli`

`freepi-delegate` launches `npx -y free-pi-cli@latest` in a **new visible terminal window** in the current workspace with `--model deepseek-v4.1-flash` (since `free-pi-cli` is an interactive TUI agent).

## How to Delegate

1. Run the launcher script with **`IsDaemon: false`** (the default) and `WaitMsBeforeAsync: 2000`. Because `launch-freepi.mjs` waits for the visible `cmd.exe` window (`Start-Process ... -Wait`), keeping `IsDaemon: false` lets Antigravity **automatically wake up and deliver Freepi's final response** as soon as the Freepi window closes:
   ```powershell
   node "$HOME/.gemini/config/skills/freepi-delegate/scripts/launch-freepi.mjs" `
     --workspace "<workspace-path>" `
     --model "deepseek-v4.1-flash" `
     --prompt "<clear task instructions>"
   ```
   - For long or multi-paragraph prompts, write the prompt to a scratch file first and pass `--prompt-file "<path>"` instead of `--prompt`.
   - Optional session flags: `--continue`, `--new`, or `--session "<id>"`.

2. What the launcher does automatically:
   - Syncs all Antigravity user skills (`~/.gemini/config/skills/*`, excluding `freepi-delegate`) into `~/.free-pi/agent/skills/`.
   - Prepends a **Windows OS & Shell guide** (no Linux-only commands), **resolved essential tool PATHs** (`node`, `npm`, `npx`, `git`, `python`, `powershell`, `dsh`, etc.), **workspace folder/file tree (depth 2)**, and the **synced skills list** to the prompt (pass `--raw` to skip this header).
   - Saves the delegated prompt out-of-tree under `~/.cospan/freepi-tasks/task-<timestamp>.md` (keeping the repo's `git status` clean).
   - Automatically passes `--continue` when a previous Freepi session exists in `--workspace` (so Freepi never prompts `y/n continue the previous session?`; pass `--new` to force a fresh session).
   - Auto-submits `"Read <taskFile> and execute the Task section."` into the Freepi TUI via `WScript.Shell` once Freepi boots (and also copies the full prompt to the Windows clipboard as backup; pass `--no-auto-paste` to disable).
   - Opens a new visible `cmd.exe` window in `--workspace` running `npx.cmd -y free-pi-cli@latest --model deepseek-v4.1-flash`.

3. Reading Freepi's response automatically (no manual copy-paste):
   - **While the terminal is still open** (or after Freepi finishes a turn), read the latest assistant response directly from `~/.free-pi/agent/sessions/`:
     ```powershell
     node "$HOME/.gemini/config/skills/freepi-delegate/scripts/read-freepi-result.mjs" --workspace "<workspace-path>"
     ```
     Pass `--json` for structured metadata (`sessionFile`, `model`, `usage`, `text`).
   - **When the user closes the Freepi terminal window**, `launch-freepi.mjs` automatically extracts the final assistant response from the session `.jsonl`, saves it to `~/.cospan/freepi-tasks/result-<timestamp>.md`, and prints it.
