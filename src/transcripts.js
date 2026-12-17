const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const MINUTE = 60_000;
// Una herramienta pendiente más tiempo que esto suele significar que espera aprobación.
const PENDING_AFTER_MS = 20_000;
const SLEEP_AFTER_MS = 15 * MINUTE;
const VISIBLE_MS = 60 * MINUTE;
const DONE_LINGER_MS = 15 * MINUTE;
const TAIL_BYTES = 256 * 1024;
const MAX_TAIL_BYTES = 8 * 1024 * 1024;
const AGENT_TOOLS = new Set(['Agent', 'Task']);

const defaultRoot = () => path.join(os.homedir(), '.claude', 'projects');

const clean = (text, max = 220) => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const baseName = (p) => (typeof p === 'string' && p ? path.basename(p) : '');

function summarizeTool(name, input = {}) {
  input = input || {};
  if (name.startsWith('mcp__')) {
    const [, server, ...rest] = name.split('__');
    return clean(`${server} · ${rest.join('__')}`, 80);
  }
  const detail =
    {
      Bash: input.description || input.command,
      Read: baseName(input.file_path),
      Edit: baseName(input.file_path),
      MultiEdit: baseName(input.file_path),
      Write: baseName(input.file_path),
      NotebookEdit: baseName(input.notebook_path),
      Grep: input.pattern,
      Glob: input.pattern,
      WebFetch: input.url,
      WebSearch: input.query,
      Agent: input.description,
      Task: input.description,
      Skill: input.skill,
      TodoWrite: 'updating todo list',
    }[name] ?? Object.values(input).find((v) => typeof v === 'string');
  return clean(detail ? `${name}: ${detail}` : name, 80);
}

// Lee solo el final del fichero: los transcripts pueden pesar decenas de MB.
function readTail(file, maxBytes = TAIL_BYTES) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const start = Math.max(0, size - maxBytes);
    const buffer = Buffer.alloc(size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    const lines = buffer.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    const entries = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line));
      } catch {
        // Línea a medio escribir: se ignora.
      }
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

const isConversation = (e) => e && (e.type === 'user' || e.type === 'assistant');
const contentBlocks = (e) => {
  const c = e.message?.content;
  if (Array.isArray(c)) return c;
  return typeof c === 'string' ? [{ type: 'text', text: c }] : [];
};
const promptText = (e) =>
  contentBlocks(e)
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join(' ');
const isToolResultEntry = (e) => contentBlocks(e).some((b) => b.type === 'tool_result');
const isInterrupt = (text) => /^\[Request interrupted by user/.test(text.trim());
const isRealPrompt = (e) => {
  if (e.isMeta || isToolResultEntry(e)) return false;
  const text = promptText(e).trim();
  return text && !isInterrupt(text) && !text.startsWith('<');
};

function readTailWithConversation(file) {
  let size = TAIL_BYTES;
  let entries = readTail(file, size);
  while (!entries.some(isConversation) && size < MAX_TAIL_BYTES) {
    size *= 4;
    const bigger = readTail(file, size);
    if (bigger.length === entries.length) break;
    entries = bigger;
  }
  return entries;
}

function analyzeEntries(entries, { now = Date.now(), kind = 'session', extraActivityMs = 0, fallbackMs = 0, interactive = true } = {}) {
  const pending = new Map();
  const recent = [];
  let title = { custom: null, agent: null, ai: null };
  let lastConv = null;
  let lastConvMs = 0;
  let lastText = '';
  let lastPrompt = '';
  let cwd = '';
  let branch = '';
  let model = '';

  for (const e of entries) {
    if (e.type === 'custom-title') title.custom = e.customTitle || title.custom;
    else if (e.type === 'agent-name') title.agent = e.agentName || title.agent;
    else if (e.type === 'ai-title') title.ai = e.aiTitle || title.ai;
    else if (e.type === 'last-prompt' && e.lastPrompt) lastPrompt = clean(e.lastPrompt);
    if (!isConversation(e)) continue;

    lastConv = e;
    const ts = Date.parse(e.timestamp);
    if (!Number.isNaN(ts)) lastConvMs = Math.max(lastConvMs, ts);
    if (e.cwd) cwd = e.cwd;
    if (e.gitBranch) branch = e.gitBranch;

    if (e.type === 'assistant') {
      if (e.message?.model && e.message.model !== '<synthetic>') model = e.message.model;
      for (const b of contentBlocks(e)) {
        if (b.type === 'text' && b.text?.trim()) lastText = clean(b.text);
        if (b.type === 'tool_use') {
          const summary = summarizeTool(b.name, b.input);
          pending.set(b.id, { name: b.name, input: b.input || {}, summary, ts: Number.isNaN(ts) ? lastConvMs : ts });
          recent.push(summary);
        }
      }
    } else if (isToolResultEntry(e)) {
      for (const b of contentBlocks(e)) if (b.type === 'tool_result') pending.delete(b.tool_use_id);
    } else {
      // Un nuevo mensaje del usuario abre turno: lo pendiente del anterior ya no cuenta.
      pending.clear();
      if (isRealPrompt(e)) lastPrompt = clean(promptText(e));
    }
  }

  const lastActivityAt = Math.max(lastConvMs || fallbackMs, extraActivityMs);
  let state = 'working';
  let activity = 'Thinking…';
  let tool = null;

  if (!lastConv) {
    state = 'waiting';
    activity = 'Starting up';
  } else if (lastConv.type === 'assistant' && lastConv.isApiErrorMessage) {
    state = 'error';
    activity = lastText || 'API error';
  } else if (pending.size > 0) {
    const calls = [...pending.values()];
    const tools = calls.filter((c) => !AGENT_TOOLS.has(c.name));
    if (tools.length === 0) {
      state = 'delegating';
      const names = calls.map((c) => c.input.description).filter(Boolean);
      activity = clean(`Waiting for ${calls.length} subagent${calls.length > 1 ? 's' : ''}${names.length ? `: ${names.join(', ')}` : ''}`, 120);
    } else {
      const current = tools[tools.length - 1];
      const waited = now - current.ts;
      tool = current.name;
      activity = current.summary;
      if (waited > PENDING_AFTER_MS && interactive) {
        state = 'attention';
        activity = `${current.summary} — running ${formatDuration(waited)} (may be waiting for your approval)`;
      } else if (waited > PENDING_AFTER_MS) {
        activity = `${current.summary} — running ${formatDuration(waited)}`;
      }
    }
  } else if (lastConv.type === 'user') {
    if (isInterrupt(promptText(lastConv))) {
      state = 'waiting';
      activity = 'Interrupted by you';
    }
  } else {
    const stop = lastConv.message?.stop_reason;
    if (stop && stop !== 'tool_use') {
      state = kind === 'subagent' ? 'done' : 'waiting';
      activity = kind === 'subagent' ? 'Finished its task' : 'Finished — waiting for your reply';
    } else if (contentBlocks(lastConv).some((b) => b.type === 'text')) {
      activity = 'Writing…';
    }
  }

  if (state !== 'done' && now - lastActivityAt > SLEEP_AFTER_MS) {
    activity = `Idle for ${formatDuration(now - lastActivityAt)} · ${activity}`;
    state = 'sleeping';
  }

  return {
    state,
    activity,
    tool,
    title: title.custom || title.agent || title.ai || null,
    lastText,
    lastPrompt,
    recent: recent.slice(-5),
    cwd,
    branch,
    model,
    lastActivityAt,
  };
}

function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

const safeStat = (p) => fsp.stat(p).catch(() => null);
const safeReaddir = (p) => fsp.readdir(p, { withFileTypes: true }).catch(() => []);

// Evita releer ficheros que no han cambiado entre escaneos.
function cachedEntries(cache, file, stat) {
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.entries;
  const entries = readTailWithConversation(file);
  cache.set(file, { ...hit, mtimeMs: stat.mtimeMs, size: stat.size, entries });
  return entries;
}

const COUNT_CHUNK = 4 * 1024 * 1024;

// Cuenta las herramientas usadas en toda la sesión leyendo solo los bytes añadidos desde la última vez.
function countToolUses(cache, file, size) {
  const hit = cache.get(file) || {};
  let tally = hit.tally && hit.tally.offset <= size ? hit.tally : { offset: 0, count: 0, partial: Buffer.alloc(0) };
  if (tally.offset === size) return tally.count;
  const fd = fs.openSync(file, 'r');
  try {
    let { offset, count, partial } = tally;
    while (offset < size) {
      const buffer = Buffer.alloc(Math.min(COUNT_CHUNK, size - offset));
      fs.readSync(fd, buffer, 0, buffer.length, offset);
      offset += buffer.length;
      const chunk = Buffer.concat([partial, buffer]);
      const end = chunk.lastIndexOf(10);
      partial = Buffer.from(end >= 0 ? chunk.subarray(end + 1) : chunk);
      if (end < 0) continue;
      for (const line of chunk.subarray(0, end).toString('utf8').split('\n')) {
        if (!line.includes('"tool_use"')) continue;
        try {
          const entry = JSON.parse(line);
          if (entry.type === 'assistant') count += contentBlocks(entry).filter((b) => b.type === 'tool_use').length;
        } catch {
          // Línea corrupta: no cuenta.
        }
      }
    }
    tally = { offset, count, partial };
  } finally {
    fs.closeSync(fd);
  }
  cache.set(file, { ...cache.get(file), tally });
  return tally.count;
}

async function readMeta(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return {};
  }
}

async function scanSubagents(dir, { now, cache, visibleMs, doneLingerMs }) {
  const agents = [];
  for (const entry of await safeReaddir(dir)) {
    const match = /^agent-(.+)\.jsonl$/.exec(entry.name);
    if (!match) continue;
    const file = path.join(dir, entry.name);
    const stat = await safeStat(file);
    if (!stat || now - stat.mtimeMs > visibleMs) continue;
    const meta = await readMeta(path.join(dir, `agent-${match[1]}.meta.json`));
    const info = analyzeEntries(cachedEntries(cache, file, stat), {
      now,
      kind: 'subagent',
      fallbackMs: stat.mtimeMs,
      interactive: !meta.requestNonInteractive,
    });
    const age = now - info.lastActivityAt;
    if (info.state === 'done' ? age > doneLingerMs : age > visibleMs) continue;
    agents.push({
      id: match[1],
      description: clean(meta.description || info.lastPrompt || 'Subagent', 80),
      agentType: meta.agentType || 'agent',
      ...info,
      model: info.model || meta.model || '',
      startedAt: stat.birthtimeMs,
    });
  }
  return agents.sort((a, b) => a.startedAt - b.startedAt);
}

async function scanProjects({
  root = defaultRoot(),
  now = Date.now(),
  cache = new Map(),
  visibleMs = VISIBLE_MS,
  doneLingerMs = DONE_LINGER_MS,
} = {}) {
  const sessions = [];
  for (const projectDir of await safeReaddir(root)) {
    if (!projectDir.isDirectory()) continue;
    const dir = path.join(root, projectDir.name);
    for (const entry of await safeReaddir(dir)) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const id = entry.name.slice(0, -'.jsonl'.length);
      const file = path.join(dir, entry.name);
      const subDir = path.join(dir, id, 'subagents');
      const [stat, subStat] = await Promise.all([safeStat(file), safeStat(subDir)]);
      if (!stat) continue;
      const recentMain = now - stat.mtimeMs < visibleMs;
      const recentSub = subStat && now - subStat.mtimeMs < visibleMs;
      if (!recentMain && !recentSub) continue;

      const subagents = subStat ? await scanSubagents(subDir, { now, cache, visibleMs, doneLingerMs }) : [];
      const extraActivityMs = Math.max(0, ...subagents.filter((a) => a.state !== 'done').map((a) => a.lastActivityAt));
      const info = analyzeEntries(cachedEntries(cache, file, stat), { now, kind: 'session', extraActivityMs, fallbackMs: stat.mtimeMs });
      if (now - info.lastActivityAt > visibleMs && subagents.length === 0) continue;

      const project = baseName(info.cwd) || projectDir.name.split('-').filter(Boolean).pop() || 'project';
      const toolCount = countToolUses(cache, file, stat.size);
      sessions.push({ id, ...info, title: info.title || info.lastPrompt || project, project, toolCount, startedAt: stat.birthtimeMs, subagents });
    }
  }
  // Olvida ficheros que ya no están activos para que la caché no crezca sin límite.
  for (const [file, hit] of cache) if (now - hit.mtimeMs > visibleMs * 2) cache.delete(file);
  return sessions.sort((a, b) => a.startedAt - b.startedAt);
}

module.exports = {
  analyzeEntries,
  readTail,
  scanProjects,
  summarizeTool,
  formatDuration,
  PENDING_AFTER_MS,
  SLEEP_AFTER_MS,
  VISIBLE_MS,
  DONE_LINGER_MS,
};
