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

function resolveToolPaths() {
  const tools = ['node', 'npm', 'npx', 'git', 'python', 'powershell', 'bun', 'pnpm', 'dsh'];
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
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
  const toolPaths = resolveToolPaths();
  const treeLines = scanWorkspaceTree(workspace);
  const skillsDir = path.join(os.homedir(), '.free-pi', 'agent', 'skills');

  const sections = [
    '## Environment & OS Rules (IMPORTANT)',
    `- **OS:** Windows (${process.platform}, ${process.arch}) — Node ${process.version}`,
    `- **Workspace:** \`${workspace}\``,
    '- **Shell / Command Rules:** You are on **Windows**. Use your built-in file tools (`read`, `edit`, `write`, `grep`, `find`, `ls`) first. When running shell commands, use Windows/PowerShell (`powershell.exe` or `cmd.exe`) or `node`. **NEVER** run Linux-only commands like `rm -rf`, `cat`, `grep`, `which`, `chmod`, `head`, `tail`, or `ls -la` directly in Windows cmd/PowerShell.',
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

function copyToClipboardWindows(text) {
  if (!text) return false;
  try {
    const res = spawnSync('clip.exe', [], { input: text, encoding: 'utf8' });
    return res.status === 0;
  } catch {
    return false;
  }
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
    const tasksDir = path.join(os.homedir(), '.cospan', 'freepi-tasks');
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

    if (!opts.noClipboard && process.platform === 'win32') {
      copiedToClipboard = copyToClipboardWindows(effectivePrompt);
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

  if (process.platform === 'win32') {
    const tasksDir = path.join(os.homedir(), '.cospan', 'freepi-tasks');
    fs.mkdirSync(tasksDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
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
          workspace,
          model: opts.model,
          taskFile,
          cmdFile,
          copiedToClipboard,
        },
        null,
        2
      )
    );

    const startedAt = Date.now();
    const escapePs = (v) => String(v).replace(/'/g, "''");
    const gravitySession = path.join(os.homedir(), '.free-pi', 'gravity', 'session.json');
    const shouldAutoSubmit = Boolean(taskFile && !opts.noAutoPaste);

    const psLines = [
      `$p = Start-Process -FilePath 'cmd.exe' -WorkingDirectory '${escapePs(workspace)}' -ArgumentList @('/c', '${escapePs(cmdFile)}') -PassThru`,
    ];
    if (shouldAutoSubmit) {
      const msg = `Read ${taskFile} and execute the Task section.`;
      psLines.push(
        `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class Win32FG { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); }'`,
        `$t = Get-Date`,
        `$d = $t.AddSeconds(12)`,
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

    let lastPrintedTs = '';
    const emitResult = (label, requireStop) => {
      const sessionFile = findLatestSessionFile(workspace, { sinceMs: startedAt });
      const result = readLastAssistantResponse(sessionFile, { sinceMs: startedAt });
      if (!result || !result.text) return;
      if (requireStop && result.stopReason === 'toolUse') return;
      if (result.timestamp && result.timestamp === lastPrintedTs) return;
      lastPrintedTs = result.timestamp || String(Date.now());
      const resultFile = path.join(tasksDir, `result-${stamp}.md`);
      fs.writeFileSync(resultFile, result.text + '\n', 'utf8');
      console.log(`\n=== ${label} ===`);
      console.log(`Session : ${result.sessionFile}`);
      console.log(`Saved   : ${resultFile}`);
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
    return;
  } else {
    // Fallback for non-Windows environments: spawn detached
    const child = spawn('npx', freepiArgs, {
      cwd: workspace,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  }

  console.log(
    JSON.stringify(
      {
        status: 'launched',
        workspace,
        model: opts.model,
        taskFile,
        copiedToClipboard,
      },
      null,
      2
    )
  );
}

main();
