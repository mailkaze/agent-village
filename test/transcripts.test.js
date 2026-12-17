const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  analyzeEntries,
  readTail,
  scanProjects,
  summarizeTool,
  PENDING_AFTER_MS,
  SLEEP_AFTER_MS,
} = require('../src/transcripts');

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();

const userPrompt = (text, msAgo) => ({
  type: 'user',
  timestamp: iso(msAgo),
  cwd: '/Users/me/code/shop',
  gitBranch: 'main',
  message: { role: 'user', content: text },
});
const toolUse = (id, name, input, msAgo, stop = 'tool_use') => ({
  type: 'assistant',
  timestamp: iso(msAgo),
  message: {
    role: 'assistant',
    model: 'claude-opus-5-5',
    stop_reason: stop,
    content: [{ type: 'tool_use', id, name, input }],
  },
});
const toolResult = (id, msAgo) => ({
  type: 'user',
  timestamp: iso(msAgo),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
});
const assistantText = (text, msAgo, stop = 'end_turn') => ({
  type: 'assistant',
  timestamp: iso(msAgo),
  message: { role: 'assistant', model: 'claude-opus-5-5', stop_reason: stop, content: [{ type: 'text', text }] },
});

test('a fresh user prompt means the agent is working', () => {
  const info = analyzeEntries([userPrompt('fix the login bug', 2000)], { now: NOW, kind: 'session' });
  assert.equal(info.state, 'working');
  assert.equal(info.activity, 'Thinking…');
  assert.equal(info.lastPrompt, 'fix the login bug');
  assert.equal(info.cwd, '/Users/me/code/shop');
  assert.equal(info.branch, 'main');
});

test('a recent pending tool call is shown as the current activity', () => {
  const entries = [userPrompt('run tests', 9000), toolUse('t1', 'Bash', { command: 'npm test', description: 'Run unit tests' }, 3000)];
  const info = analyzeEntries(entries, { now: NOW, kind: 'session' });
  assert.equal(info.state, 'working');
  assert.equal(info.activity, 'Bash: Run unit tests');
  assert.equal(info.model, 'claude-opus-5-5');
  assert.deepEqual(info.recent, ['Bash: Run unit tests']);
});

test('a tool pending for too long asks for attention (maybe waiting for approval)', () => {
  const entries = [userPrompt('deploy', PENDING_AFTER_MS + 10000), toolUse('t1', 'Bash', { command: 'rm -rf build' }, PENDING_AFTER_MS + 5000)];
  const info = analyzeEntries(entries, { now: NOW, kind: 'session' });
  assert.equal(info.state, 'attention');
  assert.match(info.activity, /^Bash: rm -rf build/);
  assert.match(info.activity, /approval/);
});

test('a non-interactive agent with a slow tool keeps working because it cannot ask for approval', () => {
  const entries = [userPrompt('scan', PENDING_AFTER_MS + 10000), toolUse('t1', 'Bash', { command: 'npm test' }, PENDING_AFTER_MS + 5000)];
  const info = analyzeEntries(entries, { now: NOW, kind: 'subagent', interactive: false });
  assert.equal(info.state, 'working');
  assert.match(info.activity, /^Bash: npm test — running \d+s$/);
});

test('pending Agent calls mean the session is supervising subagents', () => {
  const entries = [
    userPrompt('audit the repo', 60000),
    toolUse('a1', 'Agent', { description: 'Map auth flow', prompt: '...' }, 50000),
    toolUse('a2', 'Task', { description: 'Check tests', prompt: '...' }, 50000),
  ];
  const info = analyzeEntries(entries, { now: NOW, kind: 'session' });
  assert.equal(info.state, 'delegating');
  assert.equal(info.activity, 'Waiting for 2 subagents: Map auth flow, Check tests');
});

test('resolved tool calls are no longer pending', () => {
  const entries = [userPrompt('go', 9000), toolUse('t1', 'Read', { file_path: '/a/b/app.js' }, 8000), toolResult('t1', 7000)];
  const info = analyzeEntries(entries, { now: NOW, kind: 'session' });
  assert.equal(info.state, 'working');
  assert.equal(info.activity, 'Thinking…');
  assert.deepEqual(info.recent, ['Read: app.js']);
});

test('a finished turn waits for the user in a session and is done in a subagent', () => {
  const entries = [userPrompt('hi', 9000), assistantText('All   tests\npass now.', 5000)];
  const session = analyzeEntries(entries, { now: NOW, kind: 'session' });
  assert.equal(session.state, 'waiting');
  assert.equal(session.lastText, 'All tests pass now.');
  const sub = analyzeEntries(entries, { now: NOW, kind: 'subagent' });
  assert.equal(sub.state, 'done');
});

test('an interrupted turn waits for the user', () => {
  const entries = [
    userPrompt('go', 9000),
    toolUse('t1', 'Bash', { command: 'sleep 100' }, 8000),
    userPrompt([{ type: 'text', text: '[Request interrupted by user for tool use]' }], 5000),
  ];
  const info = analyzeEntries(entries, { now: NOW, kind: 'session' });
  assert.equal(info.state, 'waiting');
  assert.equal(info.activity, 'Interrupted by you');
  assert.equal(info.lastPrompt, 'go');
});

test('an API error message is an error state', () => {
  const err = assistantText('API Error: 529 overloaded', 2000, 'stop_sequence');
  err.isApiErrorMessage = true;
  const info = analyzeEntries([userPrompt('go', 9000), err], { now: NOW, kind: 'session' });
  assert.equal(info.state, 'error');
  assert.equal(info.activity, 'API Error: 529 overloaded');
});

test('long inactivity puts a session to sleep but keeps done subagents done', () => {
  const entries = [userPrompt('hi', SLEEP_AFTER_MS + 60000), assistantText('bye', SLEEP_AFTER_MS + 30000)];
  assert.equal(analyzeEntries(entries, { now: NOW, kind: 'session' }).state, 'sleeping');
  assert.equal(analyzeEntries(entries, { now: NOW, kind: 'subagent' }).state, 'done');
});

test('recent subagent activity keeps a delegating session awake', () => {
  const entries = [userPrompt('audit', SLEEP_AFTER_MS + 90000), toolUse('a1', 'Agent', { description: 'Deep scan' }, SLEEP_AFTER_MS + 60000)];
  const info = analyzeEntries(entries, { now: NOW, kind: 'session', extraActivityMs: NOW - 1000 });
  assert.equal(info.state, 'delegating');
  assert.equal(info.lastActivityAt, NOW - 1000);
});

test('session title prefers custom title, then agent name, then ai title', () => {
  const base = [userPrompt('hi', 1000)];
  assert.equal(analyzeEntries([{ type: 'ai-title', aiTitle: 'AI' }, ...base], { now: NOW }).title, 'AI');
  assert.equal(analyzeEntries([{ type: 'agent-name', agentName: 'Agent' }, { type: 'ai-title', aiTitle: 'AI' }, ...base], { now: NOW }).title, 'Agent');
  assert.equal(
    analyzeEntries([{ type: 'custom-title', customTitle: 'Custom' }, { type: 'agent-name', agentName: 'Agent' }, ...base], { now: NOW }).title,
    'Custom',
  );
  assert.equal(analyzeEntries(base, { now: NOW }).title, null);
});

test('the running tool name is exposed only while a tool is pending', () => {
  const running = [userPrompt('go', 9000), toolUse('t1', 'Edit', { file_path: '/a/b.js' }, 2000)];
  assert.equal(analyzeEntries(running, { now: NOW }).tool, 'Edit');
  assert.equal(analyzeEntries([...running, toolResult('t1', 1000)], { now: NOW }).tool, null);
  assert.equal(analyzeEntries([userPrompt('hi', 9000), assistantText('done', 5000)], { now: NOW }).tool, null);
});

test('summarizeTool gives short human readable descriptions', () => {
  assert.equal(summarizeTool('Edit', { file_path: '/x/y/main.js' }), 'Edit: main.js');
  assert.equal(summarizeTool('Grep', { pattern: 'TODO' }), 'Grep: TODO');
  assert.equal(summarizeTool('WebSearch', { query: 'pixel art' }), 'WebSearch: pixel art');
  assert.equal(summarizeTool('mcp__engram__mem_save', { title: 'x' }), 'engram · mem_save');
  assert.equal(summarizeTool('Bash', { command: 'x'.repeat(200) }).length <= 80, true);
});

const tmpDirs = [];
const makeTmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-village-test-'));
  tmpDirs.push(dir);
  return dir;
};
after(() => tmpDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const writeJsonl = (file, rows) => fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

test('readTail parses only complete lines from the end of a big file', () => {
  const dir = makeTmp();
  const file = path.join(dir, 's.jsonl');
  const rows = Array.from({ length: 200 }, (_, i) => ({ type: 'user', n: i, pad: 'x'.repeat(100) }));
  writeJsonl(file, rows);
  const entries = readTail(file, 2048);
  assert.ok(entries.length > 0 && entries.length < 200);
  assert.equal(entries.at(-1).n, 199);
  entries.forEach((e, i, all) => i > 0 && assert.equal(e.n, all[i - 1].n + 1));
});

test('scanProjects finds recent sessions with their subagents and hides old ones', async () => {
  const root = makeTmp();
  const proj = path.join(root, '-Users-me-code-shop');
  fs.mkdirSync(path.join(proj, 'sess-1', 'subagents'), { recursive: true });

  writeJsonl(path.join(proj, 'sess-1.jsonl'), [
    { type: 'custom-title', customTitle: 'Shop checkout' },
    userPrompt('build checkout', 30000),
    toolUse('a1', 'Agent', { description: 'Explore payments' }, 20000),
  ]);
  writeJsonl(path.join(proj, 'sess-1', 'subagents', 'agent-abc.jsonl'), [
    userPrompt('Explore the payments module', 20000),
    toolUse('t9', 'Grep', { pattern: 'stripe' }, 1000),
  ]);
  fs.writeFileSync(
    path.join(proj, 'sess-1', 'subagents', 'agent-abc.meta.json'),
    JSON.stringify({ agentType: 'Explore', description: 'Explore payments', model: 'sonnet' }),
  );
  writeJsonl(path.join(proj, 'sess-1', 'subagents', 'agent-old.jsonl'), [assistantText('old result', 5 * 3600000)]);
  fs.utimesSync(path.join(proj, 'sess-1', 'subagents', 'agent-old.jsonl'), (NOW - 5 * 3600000) / 1000, (NOW - 5 * 3600000) / 1000);

  writeJsonl(path.join(proj, 'sess-old.jsonl'), [userPrompt('ancient', 5 * 3600000)]);
  const oldTime = (NOW - 5 * 3600000) / 1000;
  fs.utimesSync(path.join(proj, 'sess-old.jsonl'), oldTime, oldTime);

  const sessions = await scanProjects({ root, now: NOW });
  assert.equal(sessions.length, 1);
  const [s] = sessions;
  assert.equal(s.id, 'sess-1');
  assert.equal(s.title, 'Shop checkout');
  assert.equal(s.project, 'shop');
  assert.equal(s.state, 'delegating');
  assert.equal(s.subagents.length, 1);
  assert.deepEqual(
    { id: s.subagents[0].id, description: s.subagents[0].description, agentType: s.subagents[0].agentType, state: s.subagents[0].state, activity: s.subagents[0].activity },
    { id: 'abc', description: 'Explore payments', agentType: 'Explore', state: 'working', activity: 'Grep: stripe' },
  );
});

test('scanProjects counts every tool used in the whole session and keeps counting new lines', async () => {
  const root = makeTmp();
  const proj = path.join(root, '-Users-me-code-api');
  fs.mkdirSync(proj, { recursive: true });
  const file = path.join(proj, 'sess-2.jsonl');
  const filler = { type: 'attachment', pad: 'x'.repeat(400 * 1024) };
  writeJsonl(file, [
    userPrompt('mentions "tool_use" in plain text', 9000),
    toolUse('t1', 'Read', { file_path: '/a.js' }, 8000),
    toolResult('t1', 7900),
    toolUse('t2', 'Grep', { pattern: 'x' }, 7000),
    toolResult('t2', 6900),
    filler,
    toolUse('t3', 'Bash', { command: 'ls' }, 6000),
  ]);
  const cache = new Map();
  assert.equal((await scanProjects({ root, now: NOW, cache }))[0].toolCount, 3);

  fs.appendFileSync(file, [toolResult('t3', 5000), toolUse('t4', 'Edit', { file_path: '/a.js' }, 4000)].map((r) => JSON.stringify(r)).join('\n') + '\n');
  assert.equal((await scanProjects({ root, now: NOW, cache }))[0].toolCount, 4);
});

test('scanProjects returns an empty list when the projects folder does not exist', async () => {
  assert.deepEqual(await scanProjects({ root: path.join(os.tmpdir(), 'agent-village-missing-dir'), now: NOW }), []);
});
