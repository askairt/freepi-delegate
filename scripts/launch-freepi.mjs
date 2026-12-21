#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { findLatestSessionFile, readLastAssistantResponse } from './read-freepi-result.mjs';

function parseArgs(argv) {
  const opts = {
    workspace: process.cwd(),
    model: 'deepseek-v4.1-flash',
    prompt: '',
    promptFile: '',
    session: '',
    continueSession: false,
    newSession: false,
    noClipboard: false,
    noAutoPaste: false,
    raw: false,
    checkIntervalSeconds: 120,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--workspace' || arg === '-w') {
      opts.workspace = argv[++i] || opts.workspace;
    } else if (arg === '--model' || arg === '-m') {
      opts.model = argv[++i] || opts.model;
    } else if (arg === '--prompt' || arg === '-p') {
      opts.prompt = argv[++i] ?? '';
    } else if (arg === '--prompt-file' || arg === '-f') {
      opts.promptFile = argv[++i] || '';
    } else if (arg === '--session' || arg === '-s') {
      opts.session = argv[++i] || '';
    } else if (arg === '--continue' || arg === '-c') {
      opts.continueSession = true;
    } else if (arg === '--new' || arg === '-n') {
      opts.newSession = true;
    } else if (arg === '--no-clipboard') {
      opts.noClipboard = true;
    } else if (arg === '--no-auto-paste') {
      opts.noAutoPaste = true;
    } else if (arg === '--raw') {
      opts.raw = true;
    } else if (arg === '--check-interval') {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 0) opts.checkIntervalSeconds = Math.round(n);
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: launch-freepi.mjs [options]',
          '',
          'Options:',
          '  --workspace, -w <dir>     Working directory for free-pi-cli (default: cwd)',
          '  --model, -m <id>          Model ID (default: deepseek-v4.1-flash)',
          '  --prompt, -p <text>       Task prompt to save & copy to clipboard',
          '  --prompt-file, -f <path>  Read task prompt from a file',
          '  --session, -s <id>        Pass --session <id> to free-pi-cli',
          '  --continue, -c            Pass --continue to free-pi-cli',
          '  --new, -n                 Pass --new to free-pi-cli',
          '  --no-clipboard            Do not overwrite the system clipboard',
          '  --no-auto-paste           Do not send Ctrl+V + Enter to Freepi',
          '  --raw                     Do not prepend OS/PATH/workspace context',
          '  --check-interval <sec>    Progress check interval in seconds (default: 120, 0 disables)',
        ].join('\n')
      );
      process.exit(0);
    }
  }
  return opts;
}

function syncSkillsToFreepi() {
  const srcRoot = path.join(os.homedir(), '.gemini', 'config', 'skills');
  const dstRoot = path.join(os.homedir(), '.free-pi', 'agent', 'skills');
  if (!fs.existsSync(srcRoot)) return [];

  fs.mkdirSync(dstRoot, { recursive: true });
  const synced = [];
  for (const entry of fs.readdirSync(srcRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'freepi-delegate') continue;
    const srcDir = path.join(srcRoot, entry.name);
    const dstDir = path.join(dstRoot, entry.name);
    try {
      fs.cpSync(srcDir, dstDir, { recursive: true, force: true });
      synced.push(entry.name);
    } catch {
      // Ignore individual copy errors
    }
  }
  return synced.sort();
}

function commandExists(cmd) {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const res = spawnSync(finder, [cmd], { encoding: 'utf8', timeout: 2000 });
    return res.status === 0 && Boolean(res.stdout?.trim());
  } catch {
    return false;
  }
}

function resolveToolPaths() {
  const isWin = process.platform === 'win32';
  const tools = isWin
    ? ['node', 'npm', 'npx', 'git', 'python', 'powershell', 'bun', 'pnpm', 'dsh']
    : ['node', 'npm', 'npx', 'git', 'python3', 'python', 'bash', 'bun', 'pnpm', 'dsh'];
  const finder = isWin ? 'where.exe' : 'which';
  const found = [];
  for (const tool of tools) {
    try {
      const res = spawnSync(finder, [tool], { encoding: 'utf8', timeout: 2000 });
      if (res.status === 0 && res.stdout) {
        const first = res.stdout.split(/\r?\n/).find((l) => l.trim());
        if (first) found.push(`${tool}: ${first.trim()}`);
      }
    } catch {
      // ignore
    }
  }
  return found;
}

function scanWorkspaceTree(workspace, { maxDepth = 2, maxEntries = 80 } = {}) {
  const skip = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.venv']);
  const lines = [];

  function walk(dir, depth, prefix) {
    if (depth > maxDepth || lines.length >= maxEntries) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const entry of entries) {
      if (lines.length >= maxEntries) {
        lines.push(`${prefix}... (truncated)`);
        return;
      }
      if (skip.has(entry.name) || entry.name.startsWith('.tmp-')) continue;
      const isDir = entry.isDirectory();
      lines.push(`${prefix}${entry.name}${isDir ? '/' : ''}`);
      if (isDir && depth < maxDepth) {
        walk(path.join(dir, entry.name), depth + 1, `${prefix}  `);
      }
    }
  }

  walk(workspace, 1, '- ');
  return lines;
}

function buildEnvironmentContext(workspace, skills) {
  const isWin = process.platform === 'win32';
  const osLabel = isWin ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';
  const shellRule = isWin
    ? '- **Shell / Command Rules:** You are on **Windows**. Use your built-in file tools (`read`, `edit`, `write`, `grep`, `find`, `ls`) first. When running shell commands, use Windows/PowerShell (`powershell.exe` or `cmd.exe`) or `node`. **NEVER** run Linux-only commands like `rm -rf`, `cat`, `grep`, `which`, `chmod`, `head`, `tail`, or `ls -la` directly in Windows cmd/PowerShell.'
    : `- **Shell / Command Rules:** You are on **${osLabel}**. Use your built-in file tools (\`read\`, \`edit\`, \`write\`, \`grep\`, \`find\`, \`ls\`) first. When running shell commands, use standard POSIX \`bash\`/\`sh\` or \`node\`.`;

  const toolPaths = resolveToolPaths();
  const treeLines = scanWorkspaceTree(workspace);
  const skillsDir = path.join(os.homedir(), '.free-pi', 'agent', 'skills');

  const sections = [
    '## Environment & OS Rules (IMPORTANT)',
    `- **OS:** ${osLabel} (${process.platform}, ${process.arch}) — Node ${process.version}`,
    `- **Workspace:** \`${workspace}\``,
    shellRule,
    '',
    '## Essential Tool PATHs',
    ...(toolPaths.length ? toolPaths.map((t) => `- \`${t}\``) : ['- (none detected)']),
    '',
    '## Workspace Structure (depth 2)',
    ...(treeLines.length ? treeLines : ['- (empty directory)']),
  ];

  if (skills.length) {
    sections.push(
      '',
      `## Available Skills (\`${skillsDir}\`)`,
      `Read the relevant \`SKILL.md\` before using a skill: ${skills.map((s) => `\`${s}\``).join(', ')}`
    );
  }

  return sections.join('\n');
}

function copyToClipboard(text) {
  if (!text) return false;
  const candidates =
    process.platform === 'win32'
      ? [['clip.exe', []]]
      : process.platform === 'darwin'
        ? [['pbcopy', []]]
        : [
            ['wl-copy', []],
            ['xclip', ['-selection', 'clipboard']],
            ['xsel', ['--clipboard', '--input']],
          ];

  for (const [cmd, args] of candidates) {
    try {
      const res = spawnSync(cmd, args, { input: text, encoding: 'utf8', timeout: 2000 });
      if (res.status === 0) return true;
    } catch {
      // try next clipboard utility
    }
  }
  return false;
}

function escapeSendKeys(text) {
  return String(text).replace(/([+^%~(){}[\]])/g, '{$1}');
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function findLinuxTerminal(shFile) {
  const quotedSh = shellQuote(shFile);
  const specs = [
    ['gnome-terminal', ['--wait', '--', 'bash', shFile]],
    ['konsole', ['--nofork', '-e', 'bash', shFile]],
    ['xfce4-terminal', ['--disable-server', '-e', `bash ${quotedSh}`]],
    ['kitty', ['bash', shFile]],
    ['alacritty', ['-e', 'bash', shFile]],
    ['wezterm', ['start', '--', 'bash', shFile]],
    ['xterm', ['-e', 'bash', shFile]],
    ['x-terminal-emulator', ['-e', 'bash', shFile]],
  ];
  for (const [bin, args] of specs) {
    if (commandExists(bin)) return { bin, args };
  }
  return null;
}

function attachResultCapture(child, workspace, tasksDir, stamp, startedAt) {
  let lastPrintedTs = '';
  const emitResult = (label, requireStop) => {
    const sessionFile = findLatestSessionFile(workspace, { sinceMs: startedAt });
    const result = readLastAssistantResponse(sessionFile, { sinceMs: startedAt });
    if (!result || !result.text) return;
    if (requireStop && result.stopReason === 'toolUse') return;
    if (result.timestamp && result.timestamp === lastPrintedTs) return;
    lastPrintedTs = result.timestamp || String(Date.now());
    const resultFile = path.join(tasksDir, `result-${stamp}.md`);
    const touchedLine = result.filesTouched?.length
      ? `Files   : ${result.filesTouched.join(', ')}\n`
      : '';
    fs.writeFileSync(resultFile, `${touchedLine}${result.text}\n`, 'utf8');
    console.log(`\n=== ${label} ===`);
    console.log(`Session : ${result.sessionFile}`);
    console.log(`Saved   : ${resultFile}`);
    if (result.filesTouched?.length) {
      console.log(`Files   : ${result.filesTouched.join(', ')}`);
    }
    console.log(result.text);
  };

  const pollTimer = setInterval(() => {
    try {
      emitResult('Freepi Turn Complete', true);
    } catch {
      // ignore transient read errors while jsonl is being written
    }
  }, 2000);
  pollTimer.unref();

  child.on('exit', (code) => {
    clearInterval(pollTimer);
    try {
      emitResult('Freepi Final Response', false);
    } catch {
      // ignore
    }
    process.exit(code ?? 0);
  });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const workspace = path.resolve(opts.workspace);
  if (!fs.existsSync(workspace)) {
    console.error(`Workspace does not exist: ${workspace}`);
    process.exit(1);
  }

  let promptText = opts.prompt;
  if (opts.promptFile) {
    promptText = fs.readFileSync(path.resolve(opts.promptFile), 'utf8');
  }
  promptText = String(promptText || '').trim();

  const syncedSkills = syncSkillsToFreepi();
  const effectivePrompt =
    promptText && !opts.raw
      ? `${buildEnvironmentContext(workspace, syncedSkills)}\n\n## Task\n${promptText}`
      : promptText;

  let taskFile = null;
  let copiedToClipboard = false;

  if (effectivePrompt) {
    const tasksDir = path.join(os.homedir(), '.freepi-delegate', 'tasks');
    fs.mkdirSync(tasksDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    taskFile = path.join(tasksDir, `task-${stamp}.md`);
    const content = [
      `# Delegated Task for Freepi (${opts.model})`,
      `- Workspace: ${workspace}`,
      `- Created: ${new Date().toISOString()}`,
      '',
      effectivePrompt,
      '',
    ].join('\n');
    fs.writeFileSync(taskFile, content, 'utf8');

    if (!opts.noClipboard) {
      copiedToClipboard = copyToClipboard(effectivePrompt);
    }
  }

  const freepiArgs = ['-y', 'free-pi-cli@latest', '--model', opts.model];
  if (opts.session) {
    freepiArgs.push('--session', opts.session);
  } else if (opts.newSession) {
    freepiArgs.push('--new');
  } else if (opts.continueSession || findLatestSessionFile(workspace)) {
    freepiArgs.push('--continue');
  }

  const tasksDir = path.join(os.homedir(), '.freepi-delegate', 'tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const startedAt = Date.now();

  if (process.platform === 'win32') {
    const cmdFile = path.join(tasksDir, `launch-${stamp}.cmd`);
    const title = `Freepi - ${path.basename(workspace)} (${opts.model})`;
    const npxArgsStr = freepiArgs.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');

    const cmdLines = [
      '@echo off',
      `title ${title}`,
      `cd /d "${workspace}"`,
      'echo === Freepi Delegated Session ===',
      `echo Workspace : ${workspace}`,
      `echo Model     : ${opts.model}`,
      ...(taskFile
        ? [
            `echo Task file : ${taskFile}`,
            copiedToClipboard
              ? 'echo Clipboard : Prompt copied (press Ctrl+V in Freepi to paste)'
              : 'echo Tip       : Ask Freepi to read the task file above',
          ]
        : []),
      'echo.',
      `call npx.cmd ${npxArgsStr}`,
      'echo.',
      'echo [Freepi exited with code %ERRORLEVEL%]',
      'exit /b %ERRORLEVEL%',
    ];
    fs.writeFileSync(cmdFile, cmdLines.join('\r\n') + '\r\n', 'utf8');

    console.log(
      JSON.stringify(
        {
          status: 'launching',
          platform: process.platform,
          workspace,
          model: opts.model,
          taskFile,
          launcherFile: cmdFile,
          copiedToClipboard,
          checkIntervalSeconds: opts.checkIntervalSeconds,
        },
        null,
        2
      )
    );

    const escapePs = (v) => String(v).replace(/'/g, "''");
    const gravitySession = path.join(os.homedir(), '.free-pi', 'gravity', 'session.json');
    const shouldAutoSubmit = Boolean(taskFile && !opts.noAutoPaste);

    const psLines = [
      `$p = Start-Process -FilePath 'cmd.exe' -WorkingDirectory '${escapePs(workspace)}' -ArgumentList @('/c', '${escapePs(cmdFile)}') -PassThru`,
    ];
    if (shouldAutoSubmit) {
      const msg = escapeSendKeys(`Read ${taskFile} and execute the Task section.`);
      psLines.push(
        `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class Win32FG { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); }'`,
        `$t = Get-Date`,
        `$d = $t.AddSeconds(20)`,
        `while (-not $p.HasExited -and (Get-Date) -lt $d) {`,
        `  if (Test-Path '${escapePs(gravitySession)}') {`,
        `    if ((Get-Item '${escapePs(gravitySession)}').LastWriteTime -gt $t) { break }`,
        `  }`,
        `  Start-Sleep -Milliseconds 300`,
        `}`,
        `Start-Sleep -Milliseconds 1800`,
        `$p.Refresh()`,
        `$hwnd = $p.MainWindowHandle`,
        `if (-not $p.HasExited -and $hwnd -ne [IntPtr]::Zero) {`,
        `  [void][Win32FG]::SetForegroundWindow($hwnd)`,
        `  Start-Sleep -Milliseconds 250`,
        `  if ([Win32FG]::GetForegroundWindow() -eq $hwnd) {`,
        `    $w = New-Object -ComObject WScript.Shell`,
        `    $w.SendKeys('${escapePs(msg)}{ENTER}')`,
        `  }`,
        `}`
      );
    }
    psLines.push(`$p.WaitForExit()`, `exit $p.ExitCode`);
    const encodedPs = Buffer.from(psLines.join('\n'), 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-EncodedCommand', encodedPs], {
      stdio: 'inherit',
    });
    attachResultCapture(child, workspace, tasksDir, stamp, startedAt);
    return;
  }

  // Linux / macOS: write a launcher shell script and open in a visible terminal when a GUI is available
  const shFile = path.join(tasksDir, `launch-${stamp}.sh`);
  const npxArgsStr = freepiArgs.map(shellQuote).join(' ');
  const shLines = [
    '#!/usr/bin/env bash',
    `cd ${shellQuote(workspace)} || exit 1`,
    'echo "=== Freepi Delegated Session ==="',
    `echo "Workspace : ${workspace}"`,
    `echo "Model     : ${opts.model}"`,
    ...(taskFile
      ? [
          `echo "Task file : ${taskFile}"`,
          copiedToClipboard
            ? 'echo "Clipboard : Prompt copied (paste or ask Freepi: Read the task file above)"'
            : `echo "Prompt    : Read ${taskFile} and execute the Task section."`,
        ]
      : []),
    'echo ""',
    `npx ${npxArgsStr}`,
    'EXIT_CODE=$?',
    'echo ""',
    'echo "[Freepi exited with code $EXIT_CODE]"',
    'exit $EXIT_CODE',
  ];
  fs.writeFileSync(shFile, shLines.join('\n') + '\n', { mode: 0o755 });

  const hasGui =
    process.platform === 'darwin' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  const terminal =
    process.platform === 'linux' && hasGui
      ? findLinuxTerminal(shFile)
      : process.platform === 'darwin'
        ? { bin: 'open', args: ['-W', '-a', 'Terminal', shFile] }
        : null;

  console.log(
    JSON.stringify(
      {
        status: 'launching',
        platform: process.platform,
        terminal: terminal ? terminal.bin : 'direct',
        workspace,
        model: opts.model,
        taskFile,
        launcherFile: shFile,
        copiedToClipboard,
      },
      null,
      2
    )
  );

  if (terminal) {
    const child = spawn(terminal.bin, terminal.args, { cwd: workspace, stdio: 'inherit' });
    attachResultCapture(child, workspace, tasksDir, stamp, startedAt);
    return;
  }

  // Headless / no GUI terminal fallback: run npx directly in foreground with full capture
  const child = spawn('npx', freepiArgs, { cwd: workspace, stdio: 'inherit' });
  attachResultCapture(child, workspace, tasksDir, stamp, startedAt);
}

main();
