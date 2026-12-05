import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, genId, initSchema, getFullState, getSetting, setSettings, clearAllData, seedDemoData, ensureDefaultSession } from './db.js';
import { extractProposals, chatAndExtract, chatAndExtractStream, synthesizeRoutineFromData, classifyTimelineEntry, synthesizeDeepPatterns } from './ai-extractor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DOCS_DIR = path.join(__dirname, 'docs');
const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '0.0.0.0';
const ACCESS_PASSWORD = (process.env.ACCESS_PASSWORD || '').trim();
const AUTH_TOKEN = ACCESS_PASSWORD
  ? crypto.createHmac('sha256', ACCESS_PASSWORD).update('meridian-auth-v1').digest('hex')
  : '';

function isAuthenticated(req) {
  if (!ACCESS_PASSWORD) return true;
  const cookie = req.headers.cookie || '';
  return cookie.split(';').some(part => part.trim() === `meridian_auth=${AUTH_TOKEN}`);
}

initSchema();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function generateMarkdownExport(state) {
  const lines = [
    `# Meridian · 个人认知与生活模型备份`,
    `导出时间：${new Date().toLocaleString('zh-CN')}`,
    '',
    `## 1. 核心信念与演化`,
    ...state.beliefs.flatMap(b => [
      `### ${b.topic}（确信度 ${b.confidence}%）`,
      `- **当前信念**：${b.current_statement}`,
      ...b.revisions.map(r => `  - \`${r.version_label}\` ${r.statement} *(触发：${r.trigger_event})*`),
      ''
    ]),
    `## 2. 长期目标及其演变`,
    ...state.goals.flatMap(g => [
      `### ${g.title} [${g.horizon} · ${g.category} · 进度 ${g.progress}%]`,
      `- **当前愿景**：${g.current_vision}`,
      ...g.revisions.map(r => `  - \`${r.version_label} · ${r.change_type}\` ${r.vision} *(原因：${r.reason})*`),
      ''
    ]),
    `## 3. 个人行动原则`,
    ...state.principles.map((p, i) => `${i + 1}. **${p.title}**（${p.context}）：${p.description}`),
    '',
    `## 4. 行为习惯与触发模式`,
    ...state.habits.map(h => `- ${h.positive ? '✅' : '⚠️'} **${h.name}** | 触发：${h.cue} | 行为：${h.action}（${h.status_label}）`),
    '',
    `## 5. 日常节律（Daily Routine）`,
    ...state.routine.map(r => `- \`${r.time_str}\` ${r.title}（精力 ${r.energy}%）`),
    '',
    `## 6. 近期思绪`,
    ...state.thoughts.map(t => `- [${t.tag} · ${t.mood}] ${t.text}`),
    '',
    `## 7. 近期经历`,
    ...(state.experiences || []).map(e => `- \`${e.occurred_at}\` [${e.category}] ${e.summary}`)
  ];
  return lines.join('\n');
}

let isAutoSynthesizing = false;
let isDeepSynthesizing = false;

function triggerAutoDeepSynthesis() {
  if (isDeepSynthesizing) return;
  const expCount = db.prepare('SELECT COUNT(*) as c FROM experiences').get().c;
  const thoughtCount = db.prepare('SELECT COUNT(*) as c FROM thoughts').get().c;
  const total = expCount + thoughtCount;
  const lastDeep = Number(getSetting('lastDeepSynthCount', '0'));

  if (total < 6 || total - lastDeep < 10) return;

  isDeepSynthesizing = true;
  setSettings({ lastDeepSynthCount: String(total) });

  synthesizeDeepPatterns(getFullState())
    .then(proposals => {
      if (!proposals.length) return;
      const now = new Date().toISOString();
      const insertProp = db.prepare("INSERT INTO proposals (id, raw_entry_id, kind, payload_json, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)");
      for (const prop of proposals) {
        if (!prop || typeof prop.kind !== 'string' || !prop.payload) continue;
        insertProp.run(genId('prop'), 'auto_deep_synthesis', prop.kind, JSON.stringify(prop.payload), now);
      }
    })
    .catch(err => console.error('Auto deep synthesis skipped:', err.message))
    .finally(() => {
      isDeepSynthesizing = false;
    });
}

function triggerAutoRoutineSynthesis(force = false) {
  if (isAutoSynthesizing) return;
  const userMsgCount = db.prepare("SELECT COUNT(*) as c FROM chat_messages WHERE role = 'user'").get().c;
  const expCount = db.prepare('SELECT COUNT(*) as c FROM experiences').get().c;
  const totalSignal = userMsgCount + expCount;
  const lastCount = Number(getSetting('lastAutoSynthCount', '0'));

  if (!force && totalSignal - lastCount < 4) return;
  if (totalSignal === 0) return;

  isAutoSynthesizing = true;
  setSettings({ lastAutoSynthCount: String(totalSignal) });

  synthesizeRoutineFromData(getFullState())
    .then(result => {
      const items = result?.items || [];
      if (items.length > 0) {
        db.prepare('DELETE FROM routine_blocks').run();
        const insert = db.prepare('INSERT INTO routine_blocks (id, time_str, title, done, energy, sort_order) VALUES (?, ?, ?, 0, ?, ?)');
        items.forEach((it, idx) => {
          if (!it || !it.title) return;
          insert.run(genId('r'), String(it.timeStr || '09:00'), String(it.title).trim(), Number(it.energy || 65), idx + 1);
        });
      }
    })
    .catch(err => console.error('Auto routine synthesis skipped:', err.message))
    .finally(() => {
      isAutoSynthesizing = false;
    });
}

function applyProposal(proposal, editedText) {
  const now = new Date().toISOString();
  const p = JSON.parse(proposal.payload_json);
  const override = typeof editedText === 'string' && editedText.trim() ? editedText.trim() : null;
  if (override) {
    if (proposal.kind === 'experience') p.summary = override;
    else if (proposal.kind === 'thought') p.text = override;
    else if (proposal.kind === 'routine') p.title = override;
    else if (proposal.kind === 'principle') p.title = override;
    else if (proposal.kind === 'habit') p.name = override;
    else if (proposal.kind === 'belief_revision' || proposal.kind === 'new_belief') p.statement = override;
    else if (proposal.kind === 'goal_revision' || proposal.kind === 'new_goal') p.vision = override;
  }

  switch (proposal.kind) {
    case 'thought':
      db.prepare('INSERT INTO thoughts (id, raw_entry_id, text, tag, mood, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(genId('t'), proposal.raw_entry_id, p.text, p.tag || '随想', p.mood || '平静', 'active', now);
      break;

    case 'experience': {
      const d = new Date();
      const fallbackTime = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      db.prepare('INSERT INTO experiences (id, raw_entry_id, summary, category, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(genId('exp'), proposal.raw_entry_id, p.summary || p.text || '', p.category || '日常', p.occurredAt || fallbackTime, now);
      break;
    }

    case 'belief_revision': {
      const belief = db.prepare('SELECT * FROM beliefs WHERE id = ?').get(p.beliefId);
      if (belief) {
        const revCount = db.prepare('SELECT COUNT(*) as c FROM belief_revisions WHERE belief_id = ?').get(belief.id).c;
        const year = new Date().getFullYear();
        db.prepare('INSERT INTO belief_revisions (id, belief_id, version_label, statement, trigger_event, source_quote, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(genId('br'), belief.id, `v${revCount + 1} · ${year}`, p.statement, p.triggerEvent || '基于新思考更新', p.sourceQuote || '', now);
        db.prepare('UPDATE beliefs SET current_statement = ?, confidence = MIN(99, confidence + 3), updated_at = ? WHERE id = ?')
          .run(p.statement, now, belief.id);
      }
      break;
    }

    case 'new_belief': {
      const id = genId('b');
      const year = new Date().getFullYear();
      db.prepare('INSERT INTO beliefs (id, topic, current_statement, confidence, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, p.topic || '新信念', p.statement, p.confidence || 80, now, now);
      db.prepare('INSERT INTO belief_revisions (id, belief_id, version_label, statement, trigger_event, source_quote, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(genId('br'), id, `v1 · ${year}`, p.statement, p.triggerEvent || '首次提炼', p.sourceQuote || '', now);
      break;
    }

    case 'goal_revision': {
      const goal = db.prepare('SELECT * FROM long_term_goals WHERE id = ?').get(p.goalId);
      if (goal) {
        const revCount = db.prepare('SELECT COUNT(*) as c FROM goal_revisions WHERE goal_id = ?').get(goal.id).c;
        const year = new Date().getFullYear();
        const nextStatus = p.changeType === 'abandoned' ? 'abandoned' : p.changeType === 'achieved' ? 'achieved' : 'active';
        db.prepare('INSERT INTO goal_revisions (id, goal_id, version_label, vision, change_type, reason, source_quote, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(genId('gr'), goal.id, `v${revCount + 1} · ${year}`, p.vision, p.changeType || 'refined', p.reason || '目标演进', p.sourceQuote || '', now);
        db.prepare('UPDATE long_term_goals SET current_vision = ?, status = ?, updated_at = ? WHERE id = ?')
          .run(p.vision, nextStatus, now, goal.id);
      }
      break;
    }

    case 'new_goal': {
      const id = genId('g');
      const year = new Date().getFullYear();
      db.prepare('INSERT INTO long_term_goals (id, title, horizon, category, current_vision, status, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, p.title || '新长期目标', p.horizon || '3年', p.category || '个人成长', p.vision || p.title, 'active', 10, now, now);
      db.prepare('INSERT INTO goal_revisions (id, goal_id, version_label, vision, change_type, reason, source_quote, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(genId('gr'), id, `v1 · ${year}`, p.vision || p.title, 'created', p.reason || '首次设立', p.sourceQuote || '', now);
      break;
    }

    case 'principle':
      db.prepare('INSERT INTO principles (id, title, description, context, source_quote, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(genId('p'), p.title, p.description || p.title, p.context || '通用', p.sourceQuote || '', now);
      break;

    case 'habit':
      db.prepare('INSERT INTO habits (id, name, cue, action, status_label, positive, streak, source_quote, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(genId('h'), p.name, p.cue || '日常触发', p.action || '', p.positive === false ? '待改善' : '养成中', p.positive === false ? 0 : 1, 0, p.sourceQuote || '', now);
      break;

    case 'routine': {
      const count = db.prepare('SELECT COUNT(*) as c FROM routine_blocks').get().c;
      db.prepare('INSERT INTO routine_blocks (id, time_str, title, done, energy, sort_order) VALUES (?, ?, ?, 1, ?, ?)')
        .run(genId('r'), p.timeStr || '21:00', p.title || '日常节律', Number(p.energy || 65), count + 1);
      break;
    }
  }

  db.prepare("UPDATE proposals SET status = 'accepted' WHERE id = ?").run(proposal.id);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;
  const method = req.method;

  try {
    // Auth endpoints (always accessible)
    if (pathname === '/api/auth/status' && method === 'GET') {
      return sendJson(res, 200, { locked: Boolean(ACCESS_PASSWORD), authenticated: isAuthenticated(req) });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readBody(req);
      if (!ACCESS_PASSWORD || body.password === ACCESS_PASSWORD) {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': `meridian_auth=${AUTH_TOKEN}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`
        });
        return res.end(JSON.stringify({ ok: true }));
      }
      return sendJson(res, 401, { error: '密码不正确' });
    }

    // Protect all other /api/* routes when ACCESS_PASSWORD is set
    if (pathname.startsWith('/api/') && !isAuthenticated(req)) {
      return sendJson(res, 401, { error: 'Unauthorized', locked: true });
    }

    // API Routes
    if (pathname === '/api/state' && method === 'GET') {
      return sendJson(res, 200, getFullState());
    }

    if (pathname === '/api/thoughts' && method === 'POST') {
      const body = await readBody(req);
      const now = new Date().toISOString();
      const id = genId('t');
      db.prepare('INSERT INTO thoughts (id, text, tag, mood, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, body.text, body.tag || '随想', body.mood || '平静', 'active', now);
      return sendJson(res, 201, { id, state: getFullState() });
    }

    if (pathname.startsWith('/api/thoughts/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      db.prepare('DELETE FROM thoughts WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/timeline/auto' && method === 'POST') {
      const body = await readBody(req);
      const content = (body.content || '').trim();
      if (!content) return sendJson(res, 400, { error: '内容不能为空' });

      const now = new Date().toISOString();
      const cls = await classifyTimelineEntry(content);
      if (cls.kind === 'thought') {
        db.prepare('INSERT INTO thoughts (id, text, tag, mood, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(genId('t'), content, cls.tag || '随想', cls.mood || '觉察', 'active', now);
      } else {
        const d = new Date();
        const occurredAt = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        db.prepare('INSERT INTO experiences (id, summary, category, occurred_at, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(genId('exp'), content, cls.category || '日常', occurredAt, now);
      }
      return sendJson(res, 201, { kind: cls.kind, state: getFullState() });
    }

    if (pathname === '/api/experiences' && method === 'POST') {
      const body = await readBody(req);
      const now = new Date().toISOString();
      const d = new Date();
      const fallbackTime = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const id = genId('exp');
      db.prepare('INSERT INTO experiences (id, summary, category, occurred_at, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, body.summary, body.category || '日常', body.occurredAt || fallbackTime, now);
      return sendJson(res, 201, { id, state: getFullState() });
    }

    if (pathname.startsWith('/api/experiences/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      db.prepare('DELETE FROM experiences WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/beliefs' && method === 'POST') {
      const body = await readBody(req);
      const now = new Date().toISOString();
      const id = genId('b');
      const year = new Date().getFullYear();
      db.prepare('INSERT INTO beliefs (id, topic, current_statement, confidence, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, body.topic, body.statement, Number(body.confidence || 80), now, now);
      db.prepare('INSERT INTO belief_revisions (id, belief_id, version_label, statement, trigger_event, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(genId('br'), id, `v1 · ${year}`, body.statement, body.triggerEvent || '初始确立', now);
      return sendJson(res, 201, { id, state: getFullState() });
    }

    if (pathname.match(/^\/api\/beliefs\/[^/]+\/revisions$/) && method === 'POST') {
      const beliefId = pathname.split('/')[3];
      const body = await readBody(req);
      const now = new Date().toISOString();
      const revCount = db.prepare('SELECT COUNT(*) as c FROM belief_revisions WHERE belief_id = ?').get(beliefId).c;
      const year = new Date().getFullYear();
      db.prepare('INSERT INTO belief_revisions (id, belief_id, version_label, statement, trigger_event, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(genId('br'), beliefId, `v${revCount + 1} · ${year}`, body.statement, body.triggerEvent || '认知演进', now);
      db.prepare('UPDATE beliefs SET current_statement = ?, confidence = ?, updated_at = ? WHERE id = ?')
        .run(body.statement, Number(body.confidence || 85), now, beliefId);
      return sendJson(res, 201, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/goals' && method === 'POST') {
      const body = await readBody(req);
      const now = new Date().toISOString();
      const id = genId('g');
      const year = new Date().getFullYear();
      db.prepare('INSERT INTO long_term_goals (id, title, horizon, category, current_vision, status, progress, linked_belief_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, body.title, body.horizon || '3年', body.category || '个人成长', body.vision || body.title, 'active', Number(body.progress || 0), body.linkedBeliefId || null, now, now);
      db.prepare('INSERT INTO goal_revisions (id, goal_id, version_label, vision, change_type, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(genId('gr'), id, `v1 · ${year}`, body.vision || body.title, 'created', body.reason || '首次设定长期目标', now);
      return sendJson(res, 201, { id, state: getFullState() });
    }

    if (pathname.match(/^\/api\/goals\/[^/]+\/revisions$/) && method === 'POST') {
      const goalId = pathname.split('/')[3];
      const body = await readBody(req);
      const now = new Date().toISOString();
      const revCount = db.prepare('SELECT COUNT(*) as c FROM goal_revisions WHERE goal_id = ?').get(goalId).c;
      const year = new Date().getFullYear();
      const changeType = body.changeType || 'refined';
      const nextStatus = changeType === 'abandoned' ? 'abandoned' : changeType === 'achieved' ? 'achieved' : 'active';
      db.prepare('INSERT INTO goal_revisions (id, goal_id, version_label, vision, change_type, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(genId('gr'), goalId, `v${revCount + 1} · ${year}`, body.vision, changeType, body.reason || '目标演进调整', now);
      db.prepare('UPDATE long_term_goals SET current_vision = ?, status = ?, progress = COALESCE(?, progress), updated_at = ? WHERE id = ?')
        .run(body.vision, nextStatus, body.progress !== undefined ? Number(body.progress) : null, now, goalId);
      return sendJson(res, 201, { ok: true, state: getFullState() });
    }

    if (pathname.match(/^\/api\/goals\/[^/]+$/) && method === 'PATCH') {
      const goalId = pathname.split('/').pop();
      const body = await readBody(req);
      const now = new Date().toISOString();
      if (body.progress !== undefined) {
        db.prepare('UPDATE long_term_goals SET progress = ?, updated_at = ? WHERE id = ?')
          .run(Math.max(0, Math.min(100, Number(body.progress))), now, goalId);
      }
      if (body.status) {
        db.prepare('UPDATE long_term_goals SET status = ?, updated_at = ? WHERE id = ?')
          .run(body.status, now, goalId);
      }
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/principles' && method === 'POST') {
      const body = await readBody(req);
      const now = new Date().toISOString();
      const id = genId('p');
      db.prepare('INSERT INTO principles (id, title, description, context, linked_belief_id, linked_goal_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, body.title, body.description || '', body.context || '通用', body.linkedBeliefId || null, body.linkedGoalId || null, now);
      return sendJson(res, 201, { id, state: getFullState() });
    }

    if (pathname === '/api/habits' && method === 'POST') {
      const body = await readBody(req);
      const now = new Date().toISOString();
      const id = genId('h');
      db.prepare('INSERT INTO habits (id, name, cue, action, status_label, positive, streak, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, body.name, body.cue || '日常触发', body.action || '', body.positive === false ? '待改善' : '养成中', body.positive === false ? 0 : 1, 0, now);
      return sendJson(res, 201, { id, state: getFullState() });
    }

    if (pathname.match(/^\/api\/habits\/[^/]+$/) && method === 'PATCH') {
      const id = pathname.split('/').pop();
      const body = await readBody(req);
      if (body.incrementStreak) {
        db.prepare('UPDATE habits SET streak = streak + 1 WHERE id = ?').run(id);
      }
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/routine/synthesize' && method === 'POST') {
      const state = getFullState();
      const result = await synthesizeRoutineFromData(state);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/routine/replace' && method === 'POST') {
      const body = await readBody(req);
      const items = Array.isArray(body.items) ? body.items : [];
      db.prepare('DELETE FROM routine_blocks').run();
      const insert = db.prepare('INSERT INTO routine_blocks (id, time_str, title, done, energy, sort_order) VALUES (?, ?, ?, 0, ?, ?)');
      items.forEach((it, idx) => {
        if (!it || !it.title) return;
        insert.run(genId('r'), String(it.timeStr || '09:00'), String(it.title).trim(), Number(it.energy || 65), idx + 1);
      });
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/routine' && method === 'POST') {
      const body = await readBody(req);
      const id = genId('r');
      const count = db.prepare('SELECT COUNT(*) as c FROM routine_blocks').get().c;
      db.prepare('INSERT INTO routine_blocks (id, time_str, title, done, energy, sort_order) VALUES (?, ?, ?, 0, ?, ?)')
        .run(id, body.timeStr || '08:00', body.title, Number(body.energy || 70), count + 1);
      return sendJson(res, 201, { id, state: getFullState() });
    }

    if (pathname.match(/^\/api\/routine\/[^/]+$/) && method === 'PATCH') {
      const id = pathname.split('/').pop();
      const body = await readBody(req);
      if (body.done !== undefined) {
        db.prepare('UPDATE routine_blocks SET done = ? WHERE id = ?').run(body.done ? 1 : 0, id);
      }
      if (body.timeStr !== undefined || body.title !== undefined || body.energy !== undefined) {
        const existing = db.prepare('SELECT * FROM routine_blocks WHERE id = ?').get(id);
        if (existing) {
          db.prepare('UPDATE routine_blocks SET time_str = ?, title = ?, energy = ? WHERE id = ?').run(
            body.timeStr !== undefined ? String(body.timeStr).trim() : existing.time_str,
            body.title !== undefined ? String(body.title).trim() : existing.title,
            body.energy !== undefined ? Number(body.energy) : existing.energy,
            id
          );
        }
      }
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname.match(/^\/api\/routine\/[^/]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      db.prepare('DELETE FROM routine_blocks WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/sessions' && method === 'POST') {
      const body = await readBody(req);
      const now = new Date().toISOString();
      const id = genId('sess');
      const title = (body.title || '').trim() || '新对话';
      db.prepare('INSERT INTO chat_sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
        .run(id, title, now, now);
      return sendJson(res, 201, { id, state: getFullState() });
    }

    if (pathname.match(/^\/api\/sessions\/[^/]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      db.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(id);
      db.prepare('DELETE FROM chat_sessions WHERE id = ?').run(id);
      ensureDefaultSession();
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/chat/stream' && method === 'POST') {
      const body = await readBody(req);
      const content = (body.content || '').trim();
      if (!content) return sendJson(res, 400, { error: '消息不能为空' });

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });

      const sendEvent = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`);

      const now = new Date().toISOString();
      const state = getFullState();
      const sessionId = body.sessionId || state.sessions[0]?.id || ensureDefaultSession();
      const sessionMsgs = state.chatMessages.filter(m => m.session_id === sessionId);

      // Auto-title new session from first user message
      const sess = db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(sessionId);
      if (sess && sess.title === '新对话') {
        const autoTitle = content.replace(/\s+/g, ' ').slice(0, 16) + (content.length > 16 ? '…' : '');
        db.prepare('UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?').run(autoTitle, now, sessionId);
      } else {
        db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
      }

      const userMsgId = genId('msg');
      db.prepare('INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(userMsgId, sessionId, 'user', content, now);

      const { engine, warning, reply, proposals } = await chatAndExtractStream(content, sessionMsgs, state, {
        onThinking: () => sendEvent({ type: 'thinking' }),
        onChunk: text => sendEvent({ type: 'chunk', text })
      });

      const replyTime = new Date(Date.now() + 10).toISOString();
      db.prepare('INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(genId('msg'), sessionId, 'assistant', String(reply || '收到，我记下了。'), replyTime);
      db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(replyTime, sessionId);

      const insertProp = db.prepare("INSERT INTO proposals (id, raw_entry_id, kind, payload_json, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)");
      let savedCount = 0;
      const quoteFallback = content.replace(/\s+/g, ' ').slice(0, 90) + (content.length > 90 ? '…' : '');
      for (const prop of proposals || []) {
        if (!prop || typeof prop.kind !== 'string' || !prop.payload) continue;
        if (['habit', 'principle', 'belief_revision', 'new_belief', 'goal_revision', 'new_goal'].includes(prop.kind) && !prop.payload.sourceQuote) {
          prop.payload.sourceQuote = quoteFallback;
        }
        insertProp.run(genId('prop'), userMsgId, prop.kind, JSON.stringify(prop.payload), replyTime);
        savedCount++;
      }

      sendEvent({ type: 'done', engine, warning, count: savedCount, sessionId, state: getFullState() });
      triggerAutoRoutineSynthesis(false);
      return res.end();
    }

    if (pathname === '/api/chat' && method === 'POST') {
      const body = await readBody(req);
      const content = (body.content || '').trim();
      if (!content) return sendJson(res, 400, { error: '消息不能为空' });

      const now = new Date().toISOString();
      const state = getFullState();
      const userMsgId = genId('msg');
      db.prepare('INSERT INTO chat_messages (id, role, content, created_at) VALUES (?, ?, ?, ?)')
        .run(userMsgId, 'user', content, now);

      const { engine, warning, reply, proposals } = await chatAndExtract(content, state.chatMessages, state);

      const replyTime = new Date(Date.now() + 10).toISOString();
      db.prepare('INSERT INTO chat_messages (id, role, content, created_at) VALUES (?, ?, ?, ?)')
        .run(genId('msg'), 'assistant', String(reply || '收到，我记下了。'), replyTime);

      const insertProp = db.prepare("INSERT INTO proposals (id, raw_entry_id, kind, payload_json, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)");
      let savedCount = 0;
      const quoteFallback = content.replace(/\s+/g, ' ').slice(0, 90) + (content.length > 90 ? '…' : '');
      for (const prop of proposals || []) {
        if (!prop || typeof prop.kind !== 'string' || !prop.payload) continue;
        if (['habit', 'principle', 'belief_revision', 'new_belief', 'goal_revision', 'new_goal'].includes(prop.kind) && !prop.payload.sourceQuote) {
          prop.payload.sourceQuote = quoteFallback;
        }
        insertProp.run(genId('prop'), userMsgId, prop.kind, JSON.stringify(prop.payload), replyTime);
        savedCount++;
      }

      return sendJson(res, 201, { engine, warning, count: savedCount, state: getFullState() });
    }

    if (pathname === '/api/chat' && method === 'DELETE') {
      db.prepare('DELETE FROM chat_messages').run();
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/capture' && method === 'POST') {
      const body = await readBody(req);
      const content = (body.content || '').trim();
      if (!content) return sendJson(res, 400, { error: '内容不能为空' });

      const now = new Date().toISOString();
      const entryId = genId('raw');
      db.prepare('INSERT INTO raw_entries (id, source, filename, content, mood, energy, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(entryId, body.source || 'manual', body.filename || null, content, body.mood || '觉察', Number(body.energy || 70), now);

      const state = getFullState();
      const { engine, warning, proposals } = await extractProposals(content, state, body.mood);
      const insertProp = db.prepare("INSERT INTO proposals (id, raw_entry_id, kind, payload_json, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)");
      for (const prop of proposals) {
        insertProp.run(genId('prop'), entryId, prop.kind, JSON.stringify(prop.payload), now);
      }

      return sendJson(res, 201, { engine, warning, count: proposals.length, state: getFullState() });
    }

    if (pathname === '/api/import' && method === 'POST') {
      const body = await readBody(req);
      const files = Array.isArray(body.files) ? body.files : [];
      if (files.length === 0) return sendJson(res, 400, { error: '没有可导入的笔记文件' });

      const now = new Date().toISOString();
      let totalProposals = 0;
      const state = getFullState();
      const insertRaw = db.prepare('INSERT INTO raw_entries (id, source, filename, content, mood, energy, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const insertProp = db.prepare("INSERT INTO proposals (id, raw_entry_id, kind, payload_json, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)");

      for (const file of files) {
        const text = (file.content || '').trim();
        if (!text) continue;
        const entryId = genId('raw');
        insertRaw.run(entryId, 'import', file.name || 'imported.md', text, '洞察', 70, now);
        const { proposals } = await extractProposals(text, state);
        for (const prop of proposals) {
          insertProp.run(genId('prop'), entryId, prop.kind, JSON.stringify(prop.payload), now);
          totalProposals++;
        }
      }

      return sendJson(res, 201, { importedFiles: files.length, totalProposals, state: getFullState() });
    }

    if (pathname.match(/^\/api\/beliefs\/[^/]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      db.prepare('DELETE FROM beliefs WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname.match(/^\/api\/goals\/[^/]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      db.prepare('DELETE FROM long_term_goals WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname.match(/^\/api\/principles\/[^/]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      db.prepare('DELETE FROM principles WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname.match(/^\/api\/habits\/[^/]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      db.prepare('DELETE FROM habits WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname.match(/^\/api\/proposals\/[^/]+\/accept$/) && method === 'POST') {
      const id = pathname.split('/')[3];
      const body = await readBody(req).catch(() => ({}));
      const prop = db.prepare("SELECT * FROM proposals WHERE id = ? AND status = 'pending'").get(id);
      if (!prop) return sendJson(res, 404, { error: '提案不存在' });
      applyProposal(prop, body.text);
      if (prop.kind === 'experience') triggerAutoRoutineSynthesis(true);
      if (prop.kind === 'experience' || prop.kind === 'thought') triggerAutoDeepSynthesis();
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname.match(/^\/api\/proposals\/[^/]+\/dismiss$/) && method === 'POST') {
      const id = pathname.split('/')[3];
      db.prepare("UPDATE proposals SET status = 'dismissed' WHERE id = ?").run(id);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/settings' && method === 'PUT') {
      const body = await readBody(req);
      const updates = {};
      if (body.aiMode) updates.aiMode = body.aiMode;
      if (body.apiBaseUrl !== undefined) updates.apiBaseUrl = body.apiBaseUrl;
      if (body.apiModel !== undefined) updates.apiModel = body.apiModel;
      if (body.apiKey !== undefined && body.apiKey !== '__KEEP__') updates.apiKey = body.apiKey;
      setSettings(updates);
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    if (pathname === '/api/export' && method === 'GET') {
      const format = url.searchParams.get('format') || 'markdown';
      const state = getFullState();
      if (format === 'json') {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="meridian-backup.json"'
        });
        return res.end(JSON.stringify(state, null, 2));
      }
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': 'attachment; filename="meridian-self-model.md"'
      });
      return res.end(generateMarkdownExport(state));
    }

    if (pathname === '/api/reset' && method === 'POST') {
      const body = await readBody(req);
      if (body.mode === 'demo') {
        seedDemoData();
      } else {
        clearAllData();
      }
      return sendJson(res, 200, { ok: true, state: getFullState() });
    }

    // Preview pure-local PWA at /pwa/
    if (pathname === '/pwa') {
      res.writeHead(302, { Location: '/pwa/' });
      return res.end();
    }
    if (pathname.startsWith('/pwa/')) {
      const rel = pathname === '/pwa/' ? 'index.html' : pathname.slice(5);
      const pwaPath = path.join(DOCS_DIR, rel);
      if (pwaPath.startsWith(DOCS_DIR) && fs.existsSync(pwaPath) && fs.statSync(pwaPath).isFile()) {
        const ext = path.extname(pwaPath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        return fs.createReadStream(pwaPath).pipe(res);
      }
    }

    // Static files
    const filePath = pathname === '/' ? path.join(PUBLIC_DIR, 'index.html') : path.join(PUBLIC_DIR, pathname);
    if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Meridian running at http://${HOST}:${PORT}`);
});
