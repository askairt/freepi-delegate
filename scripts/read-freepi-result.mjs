#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function encodeFreepiWorkspaceDir(workspace) {
  const resolved = path.resolve(workspace);
  const encoded = resolved.replace(/:/g, '-').replace(/[\\/]+/g, '-').replace(/^-+|-+$/g, '');
  return `--${encoded}--`;
}

export function findLatestSessionFile(workspace, { sinceMs = 0, allowFallback = sinceMs > 0 } = {}) {
  const sessionsRoot = path.join(os.homedir(), '.free-pi', 'agent', 'sessions');
  if (!fs.existsSync(sessionsRoot)) return null;

  const targetDir = path.join(sessionsRoot, encodeFreepiWorkspaceDir(workspace));
  let candidateDirs = [];
  if (fs.existsSync(targetDir)) {
    candidateDirs = [targetDir];
  } else if (allowFallback) {
    candidateDirs = fs
      .readdirSync(sessionsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(sessionsRoot, d.name));
  } else {
    return null;
  }

  let latest = null;
  for (const dir of candidateDirs) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      if (sinceMs && stat.mtimeMs < sinceMs) continue;
      if (!latest || stat.mtimeMs > latest.mtimeMs) {
        latest = { file: fullPath, mtimeMs: stat.mtimeMs };
      }
    }
  }
  return latest?.file || null;
}

export function readLastAssistantResponse(sessionFile, { sinceMs = 0 } = {}) {
  if (!sessionFile || !fs.existsSync(sessionFile)) return null;
  const lines = fs.readFileSync(sessionFile, 'utf8').split(/\r?\n/).filter(Boolean);

  const touchedSet = new Set();
  let lastAssistant = null;
  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj?.type !== 'message' || obj?.message?.role !== 'assistant') continue;
    const msgTs = obj.message.timestamp || Date.parse(obj.timestamp || '') || 0;
    if (sinceMs && msgTs && msgTs < sinceMs) continue;

    const content = Array.isArray(obj.message.content) ? obj.message.content : [];
    for (const part of content) {
      if (part?.type === 'toolCall' && (part.name === 'write' || part.name === 'edit')) {
        const targetPath = part.arguments?.path || part.arguments?.file_path;
        if (typeof targetPath === 'string' && targetPath.trim()) {
          touchedSet.add(targetPath.trim());
        }
      }
    }

    const text = content
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n')
      .trim();

    if (text) {
      lastAssistant = {
        sessionFile,
        model: obj.message.model || null,
        stopReason: obj.message.stopReason || null,
        timestamp: obj.timestamp || null,
        usage: obj.message.usage || null,
        filesTouched: Array.from(touchedSet),
        text,
      };
    }
  }
  if (lastAssistant) {
    lastAssistant.filesTouched = Array.from(touchedSet);
  }
  return lastAssistant;
}

export function readSessionStatus(sessionFile, { sinceMs = 0 } = {}) {
  if (!sessionFile || !fs.existsSync(sessionFile)) return null;
  const stat = fs.statSync(sessionFile);
  const lines = fs.readFileSync(sessionFile, 'utf8').split(/\r?\n/).filter(Boolean);

  const touchedSet = new Set();
  let lastRole = null;
  let lastStopReason = null;
  let lastTool = null;
  let lastText = '';

  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj?.type !== 'message' || !obj.message) continue;
    const msgTs = obj.message.timestamp || Date.parse(obj.timestamp || '') || 0;
    if (sinceMs && msgTs && msgTs < sinceMs) continue;

    lastRole = obj.message.role || lastRole;
    if (obj.message.role === 'assistant') {
      lastStopReason = obj.message.stopReason || null;
      const content = Array.isArray(obj.message.content) ? obj.message.content : [];
      for (const part of content) {
        if (part?.type === 'toolCall') {
          const arg = part.arguments?.path || part.arguments?.file_path || part.arguments?.command || '';
          const argShort = typeof arg === 'string' && arg.trim() ? ` (${arg.trim().slice(0, 60)})` : '';
          lastTool = `${part.name || 'tool'}${argShort}`;
          if (part.name === 'write' || part.name === 'edit') {
            const targetPath = part.arguments?.path || part.arguments?.file_path;
            if (typeof targetPath === 'string' && targetPath.trim()) {
              touchedSet.add(targetPath.trim());
            }
          }
        }
      }
      const text = content
        .filter((part) => part?.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n')
        .trim();
      if (text) lastText = text;
    }
  }

  const turnComplete = lastRole === 'assistant' && Boolean(lastText) && lastStopReason !== 'toolUse';
  return {
    sessionFile,
    state: turnComplete ? 'turn_complete' : 'working',
    lastActivityAgoSec: Math.max(0, Math.round((Date.now() - stat.mtimeMs) / 1000)),
    lastRole,
    lastStopReason,
    lastTool,
    filesTouched: Array.from(touchedSet),
    ...(turnComplete
      ? { text: lastText }
      : lastText
        ? { textPreview: lastText.slice(-400) }
        : {}),
  };
}

export function runSyntaxChecks(workspace, filesTouched = []) {
  const results = [];
  for (const relOrAbs of filesTouched) {
    const full = path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(workspace, relOrAbs);
    if (!fs.existsSync(full)) continue;
    if (/\.(mjs|cjs|js)$/i.test(full)) {
      const res = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
      results.push({
        file: relOrAbs,
        check: 'node --check',
        ok: res.status === 0,
        ...(res.status !== 0 ? { error: (res.stderr || res.stdout || '').trim() } : {}),
      });
    } else if (/\.json$/i.test(full)) {
      try {
        JSON.parse(fs.readFileSync(full, 'utf8'));
        results.push({ file: relOrAbs, check: 'JSON.parse', ok: true });
      } catch (err) {
        results.push({ file: relOrAbs, check: 'JSON.parse', ok: false, error: err.message });
      }
    }
  }
  return results;
}

function parseArgs(argv) {
  const opts = { workspace: process.cwd(), sinceMs: 0, json: false, check: false, status: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--workspace' || arg === '-w') opts.workspace = argv[++i] || opts.workspace;
    else if (arg === '--since') {
      const raw = argv[++i];
      opts.sinceMs = /^\d+$/.test(raw || '') ? Number(raw) : Date.parse(raw || '') || 0;
    } else if (arg === '--json') opts.json = true;
    else if (arg === '--check') opts.check = true;
    else if (arg === '--status') opts.status = true;
  }
  return opts;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isCli) {
  const opts = parseArgs(process.argv.slice(2));
  const sessionFile = findLatestSessionFile(opts.workspace, { sinceMs: opts.sinceMs });
  if (!sessionFile) {
    console.error(`No Freepi session .jsonl found for workspace: ${path.resolve(opts.workspace)}`);
    process.exit(1);
  }
  if (opts.status) {
    const status = readSessionStatus(sessionFile, { sinceMs: opts.sinceMs });
    if (!status) {
      console.error(`No session messages found in: ${sessionFile}`);
      process.exit(1);
    }
    if (opts.check && status.filesTouched?.length) {
      status.syntaxChecks = runSyntaxChecks(opts.workspace, status.filesTouched);
    }
    console.log(JSON.stringify(status, null, 2));
    process.exit(0);
  }
  const result = readLastAssistantResponse(sessionFile, { sinceMs: opts.sinceMs });
  if (!result) {
    console.error(`No assistant text response found in: ${sessionFile}`);
    process.exit(1);
  }
  if (opts.check) {
    result.syntaxChecks = runSyntaxChecks(opts.workspace, result.filesTouched);
  }
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.text);
  }
}
