# Installing & Upgrading `freepi-delegate` — A Guide for Coding Agents

Follow these steps to install or upgrade **freepi-delegate** for Antigravity.

## 0. Prerequisites

1. **Node.js `>= 20.6`** and **`git`** (`node --version`, `git --version`).
2. **OS**: Windows, Linux, or macOS (on Linux, a GUI terminal like `gnome-terminal`/`konsole`/`kitty`/`xterm` and `wl-copy`/`xclip`/`xsel` are optional for visible window + clipboard support).
3. **`free-pi-cli`** signed in (`npx -y free-pi-cli@latest`).

## 1a. Install / Upgrade — Windows (PowerShell)

**Install:**

```powershell
git clone https://github.com/askairt/freepi-delegate.git "$HOME\.gemini\config\skills\freepi-delegate"
```

**Upgrade:**

```powershell
git -C "$HOME\.gemini\config\skills\freepi-delegate" pull --ff-only
```

## 1b. Install / Upgrade — Linux / macOS (bash/zsh)

**Install:**

```bash
git clone https://github.com/askairt/freepi-delegate.git "$HOME/.gemini/config/skills/freepi-delegate"
```

**Upgrade:**

```bash
git -C "$HOME/.gemini/config/skills/freepi-delegate" pull --ff-only
```

## 2. Verify

```bash
node --check "$HOME/.gemini/config/skills/freepi-delegate/scripts/launch-freepi.mjs"
node --check "$HOME/.gemini/config/skills/freepi-delegate/scripts/read-freepi-result.mjs"
node "$HOME/.gemini/config/skills/freepi-delegate/scripts/launch-freepi.mjs" --help
```

## 3. Report Back

1. Confirm whether install/upgrade succeeded.
2. Tell the user to reload/restart Antigravity if `/freepi-delegate` does not appear immediately.
