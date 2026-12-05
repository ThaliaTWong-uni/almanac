import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'mirror-os.db');

export const db = new DatabaseSync(DB_PATH);

export function genId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

export function initSchema() {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS raw_entries (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL DEFAULT 'manual',
      filename TEXT,
      content TEXT NOT NULL,
      mood TEXT DEFAULT '平静',
      energy INTEGER DEFAULT 70,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS thoughts (
      id TEXT PRIMARY KEY,
      raw_entry_id TEXT,
      text TEXT NOT NULL,
      tag TEXT DEFAULT '随想',
      mood TEXT DEFAULT '平静',
      status TEXT DEFAULT 'active',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS experiences (
      id TEXT PRIMARY KEY,
      raw_entry_id TEXT,
      summary TEXT NOT NULL,
      category TEXT DEFAULT '日常',
      occurred_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS beliefs (
      id TEXT PRIMARY KEY,
      topic TEXT NOT NULL,
      current_statement TEXT NOT NULL,
      confidence INTEGER DEFAULT 80,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS belief_revisions (
      id TEXT PRIMARY KEY,
      belief_id TEXT NOT NULL,
      version_label TEXT NOT NULL,
      statement TEXT NOT NULL,
      trigger_event TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (belief_id) REFERENCES beliefs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS long_term_goals (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      horizon TEXT NOT NULL DEFAULT '3年',
      category TEXT NOT NULL DEFAULT '个人成长',
      current_vision TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      progress INTEGER NOT NULL DEFAULT 0,
      linked_belief_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS goal_revisions (
      id TEXT PRIMARY KEY,
      goal_id TEXT NOT NULL,
      version_label TEXT NOT NULL,
      vision TEXT NOT NULL,
      change_type TEXT NOT NULL DEFAULT 'refined',
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (goal_id) REFERENCES long_term_goals(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS principles (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      context TEXT DEFAULT '通用',
      linked_belief_id TEXT,
      linked_goal_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS habits (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cue TEXT NOT NULL,
      action TEXT DEFAULT '',
      status_label TEXT DEFAULT '养成中',
      positive INTEGER NOT NULL DEFAULT 1,
      streak INTEGER NOT NULL DEFAULT 0,
      linked_principle_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS routine_blocks (
      id TEXT PRIMARY KEY,
      time_str TEXT NOT NULL,
      title TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      energy INTEGER NOT NULL DEFAULT 70,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY,
      raw_entry_id TEXT,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Safe migrations for existing DBs
  for (const sql of [
    'ALTER TABLE chat_messages ADD COLUMN session_id TEXT',
    "ALTER TABLE habits ADD COLUMN source_quote TEXT DEFAULT ''",
    "ALTER TABLE principles ADD COLUMN source_quote TEXT DEFAULT ''",
    "ALTER TABLE belief_revisions ADD COLUMN source_quote TEXT DEFAULT ''",
    "ALTER TABLE goal_revisions ADD COLUMN source_quote TEXT DEFAULT ''"
  ]) {
    try {
      db.exec(sql);
    } catch {
      // column already exists
    }
  }

  // Ensure at least one session exists and attach any orphan messages
  ensureDefaultSession();

  const count = db.prepare('SELECT COUNT(*) as c FROM beliefs').get().c;
  const seeded = db.prepare("SELECT value FROM settings WHERE key = 'initialized'").get();
  if (count === 0 && !seeded) {
    seedDemoData();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('initialized', '1')").run();
  }
}

export function ensureDefaultSession() {
  const existing = db.prepare('SELECT id FROM chat_sessions ORDER BY updated_at DESC LIMIT 1').get();
  let defaultId = existing?.id;
  if (!defaultId) {
    const now = new Date();
    const label = `${now.getMonth() + 1}月${now.getDate()}日 · 日常对话`;
    defaultId = genId('sess');
    db.prepare('INSERT INTO chat_sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(defaultId, label, now.toISOString(), now.toISOString());
  }
  db.prepare('UPDATE chat_messages SET session_id = ? WHERE session_id IS NULL').run(defaultId);
  return defaultId;
}

export function clearAllData() {
  db.exec(`
    DELETE FROM proposals;
    DELETE FROM chat_messages;
    DELETE FROM chat_sessions;
    DELETE FROM thoughts;
    DELETE FROM experiences;
    DELETE FROM raw_entries;
    DELETE FROM belief_revisions;
    DELETE FROM beliefs;
    DELETE FROM goal_revisions;
    DELETE FROM long_term_goals;
    DELETE FROM principles;
    DELETE FROM habits;
    DELETE FROM routine_blocks;
  `);
  ensureDefaultSession();
}

export function seedDemoData() {
  clearAllData();
  const now = new Date().toISOString();

  // Beliefs
  const insertBelief = db.prepare(
    'INSERT INTO beliefs (id, topic, current_statement, confidence, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertBeliefRev = db.prepare(
    'INSERT INTO belief_revisions (id, belief_id, version_label, statement, trigger_event, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );

  insertBelief.run('b_energy', '时间 vs 精力管理', '精力质量远比工作时长重要，保护高精力窗口胜过填满日程', 92, '2023-03-10', now);
  insertBeliefRev.run('br_1', 'b_energy', 'v1 · 2023', '把每天日程排满、靠意志力硬扛才是自律和高效。', '早期追求高强度产出，频繁陷入晚间耗竭与报复性熬夜。', '2023-03-10');
  insertBeliefRev.run('br_2', 'b_energy', 'v2 · 2024', '用番茄钟与任务清单控制节奏，尽量减少多线程切换。', '意识到多任务并行导致注意力碎片化，尝试单线程推进。', '2024-06-15');
  insertBeliefRev.run('br_3', 'b_energy', 'v3 · 2026', '精力质量远比工作时长重要，上午 9-11:30 只做最难的创造性工作。', '连续 30 天记录精力曲线后，发现高能时段产出是低谷期的 3 倍。', '2026-10-01');

  insertBelief.run('b_perfect', '完成 vs 完美', '先跑通最小闭环拿到真实反馈，再在迭代中追求优雅', 85, '2022-08-01', now);
  insertBeliefRev.run('br_4', 'b_perfect', 'v1 · 2022', '必须把架构和细节全部想透彻再动手，否则宁可不开始。', '多个个人项目停留在“完美规划”阶段而流产。', '2022-08-01');
  insertBeliefRev.run('br_5', 'b_perfect', 'v2 · 2025', '先跑通最小闭环拿到真实反馈，再在迭代中追求优雅。', '一次 48 小时粗糙原型意外收获极佳反馈，打破了完美主义执念。', '2025-05-12');

  insertBelief.run('b_reflect', '复盘与自我认知', '没有被结构化回溯的经历不会自动变成经验，复盘才是复利开关', 88, '2023-11-01', now);
  insertBeliefRev.run('br_6', 'b_reflect', 'v1 · 2023', '记日记只是情绪宣泄，写完就放在一边很少回头看。', '发现自己在不同年份反复掉进同一种决策陷阱。', '2023-11-01');
  insertBeliefRev.run('br_7', 'b_reflect', 'v2 · 2026', '把日常思考结构化为信念、目标与原则，定期对比“过去与现在的我”。', '开始搭建个人认知建模系统，关注长期观念与目标的演进。', '2026-12-01');

  // Long-Term Goals + Goal Revisions
  const insertGoal = db.prepare(
    'INSERT INTO long_term_goals (id, title, horizon, category, current_vision, status, progress, linked_belief_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insertGoalRev = db.prepare(
    'INSERT INTO goal_revisions (id, goal_id, version_label, vision, change_type, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  insertGoal.run(
    'g_system',
    '建立持续进化的个人知识与认知系统',
    '3年',
    '自我认知',
    '拥有一个陪伴自己多年的本地数字自我系统，能清晰回溯思想演变、辅助重大人生决策。',
    'active',
    45,
    'b_reflect',
    '2024-01-15',
    now
  );
  insertGoalRev.run('gr_1', 'g_system', 'v1 · 2024', '用笔记软件把读过的书和文章全部整理归档，做成庞大的资料库。', 'created', '当时觉得“收藏得越多、分类越细”就等于学得越多。', '2024-01-15');
  insertGoalRev.run('gr_2', 'g_system', 'v2 · 2025', '减少纯资料囤积，只记录自己的独立思考和项目复盘。', 'pivoted', '发现 90% 的收藏从未打开过，信息囤积反而带来焦虑。', '2025-07-20');
  insertGoalRev.run('gr_3', 'g_system', 'v3 · 2026', '打造可交互的个人认知建模系统，追踪信念、目标、原则与日常节律的动态演进。', 'refined', '希望不仅记录静态文字，而是真正看清“自己是如何一步步变成现在的我”。', '2026-12-04');

  insertGoal.run(
    'g_work',
    '成为兼具产品直觉与工程落地能力的独立创造者',
    '5年',
    '事业创作',
    '每年打造 1–2 个解决真实痛点、有审美温度的数字产品，建立可持续的创作复利。',
    'active',
    35,
    'b_perfect',
    '2023-05-01',
    now
  );
  insertGoalRev.run('gr_4', 'g_work', 'v1 · 2023', '单纯追求把技术栈刷全，成为某一个细分框架的资深专家。', 'created', '早期把职业安全感完全寄托在纯技术深度上。', '2023-05-01');
  insertGoalRev.run('gr_5', 'g_work', 'v2 · 2026', '以解决真实人的问题为中心，结合 AI 工具链快速把想法做成完整作品。', 'pivoted', 'AI 时代编码门槛大幅下降，真正的稀缺能力转向问题定义、审美与闭环落地。', '2026-04-10');

  insertGoal.run(
    'g_health',
    '维持高精力与松弛感并存的长期身心节律',
    '长期',
    '健康节律',
    '全年保持稳定作息、每周 3 次力量或有氧运动，拒绝透支式努力。',
    'active',
    68,
    'b_energy',
    '2024-09-01',
    now
  );
  insertGoalRev.run('gr_6', 'g_health', 'v1 · 2024', '短期冲刺式减肥与打卡，追求 3 个月内体重快速下降。', 'created', '受短期外貌焦虑驱动，强度过大导致反弹。', '2024-09-01');
  insertGoalRev.run('gr_7', 'g_health', 'v2 · 2026', '把运动和睡眠当成日常精力基础设施，追求可持续的长期节律。', 'refined', '体会到稳定睡眠和散步带来的情绪平稳远比短期数字更重要。', '2026-08-15');

  // Principles
  const insertPrinciple = db.prepare(
    'INSERT INTO principles (id, title, description, context, linked_belief_id, linked_goal_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  insertPrinciple.run('p_1', '高能时段不处理杂务', '上午 9:00–11:30 屏蔽消息，只用于深度思考与核心构建。', '工作', 'b_energy', 'g_work', now);
  insertPrinciple.run('p_2', '先做最小原型再争论细节', '遇到方案犹豫时，用最快速度做出可交互版本验证直觉。', '创作', 'b_perfect', 'g_system', now);
  insertPrinciple.run('p_3', '情绪波动时先记录再决策', '避免在低精力或焦虑状态下做重要承诺，先写下触发点。', '决策', 'b_reflect', 'g_health', now);

  // Habits
  const insertHabit = db.prepare(
    'INSERT INTO habits (id, name, cue, action, status_label, positive, streak, linked_principle_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insertHabit.run('h_1', '晨间 10 分钟清脑写作', '喝完第一杯温水后', '打开 MirrorOS 写下今日最想推进的一件事', '稳定养成', 1, 18, 'p_3', now);
  insertHabit.run('h_2', '午后 15 分钟无手机散步', '下午 15:00 感到脑雾时', '放下手机下楼快走一圈，重启专注力', '养成中', 1, 7, 'p_1', now);
  insertHabit.run('h_3', '睡前无目的刷信息流', '23:00 感到疲惫但不想结束一天', '改为把手机放客厅充电，读 10 页纸质书', '待改善', 0, 0, 'p_3', now);

  // Routine blocks
  const insertRoutine = db.prepare(
    'INSERT INTO routine_blocks (id, time_str, title, done, energy, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insertRoutine.run('r_1', '07:30', '起床 + 温水 + 晨间清脑写作', 1, 70, 1);
  insertRoutine.run('r_2', '09:00', '深度创作窗口（核心项目）', 1, 95, 2);
  insertRoutine.run('r_3', '12:30', '午餐 + 20 分钟小憩', 1, 65, 3);
  insertRoutine.run('r_4', '15:00', '午后散步重启精力', 1, 55, 4);
  insertRoutine.run('r_5', '16:30', '沟通协作与轻度任务收尾', 0, 72, 5);
  insertRoutine.run('r_6', '22:00', '晚间 5 分钟复盘与今日建模', 0, 45, 6);

  // Thoughts
  const insertThought = db.prepare(
    'INSERT INTO thoughts (id, raw_entry_id, text, tag, mood, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  insertThought.run('t_1', null, '想做一个能准确建模自己的融合版应用，既看得到当下节律，又能追踪信念和长期目标的演变。', '自我建模', '兴奋', 'active', now);
  insertThought.run('t_2', null, '发现下午 3 点后硬撑着写复杂逻辑效率很低，去散步 15 分钟回来反而事半功倍。', '精力管理', '觉察', 'active', '2026-12-03T16:10:00.000Z');
  insertThought.run('t_3', null, '长期目标其实不是一成不变的，记录“为什么我调整了目标”比死磕旧目标更有价值。', '长期目标', '洞察', 'active', '2026-12-02T21:15:00.000Z');

  // Welcome chat message
  const defaultSessId = ensureDefaultSession();
  db.prepare('INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(
      'msg_welcome',
      defaultSessId,
      'assistant',
      '你好，我是你的个人认知镜像。你可以随时和我聊聊此刻的想法、困惑，或者点左下角 📎 导入以前的 Markdown 日记。在对话中，我会结合你已有的信念和长期目标与你探讨，并把值得沉淀的变化提炼到右侧供你确认。',
      now
    );
}

export function getFullState() {
  const thoughts = db.prepare('SELECT * FROM thoughts ORDER BY created_at DESC LIMIT 50').all();
  const experiences = db.prepare('SELECT * FROM experiences ORDER BY created_at DESC LIMIT 50').all();
  const beliefs = db.prepare('SELECT * FROM beliefs ORDER BY updated_at DESC').all();
  const beliefRevs = db.prepare('SELECT * FROM belief_revisions ORDER BY created_at ASC').all();
  const goals = db.prepare('SELECT * FROM long_term_goals ORDER BY updated_at DESC').all();
  const goalRevs = db.prepare('SELECT * FROM goal_revisions ORDER BY created_at ASC').all();
  const principles = db.prepare('SELECT * FROM principles ORDER BY created_at DESC').all();
  const habits = db.prepare('SELECT * FROM habits ORDER BY positive DESC, created_at DESC').all();
  const routine = db.prepare('SELECT * FROM routine_blocks ORDER BY sort_order ASC, time_str ASC').all();
  const proposals = db.prepare("SELECT * FROM proposals WHERE status = 'pending' ORDER BY created_at DESC").all()
    .map(p => ({ ...p, payload: JSON.parse(p.payload_json) }));
  const rawEntries = db.prepare('SELECT * FROM raw_entries ORDER BY created_at DESC LIMIT 30').all();
  ensureDefaultSession();
  const sessions = db.prepare('SELECT * FROM chat_sessions ORDER BY updated_at DESC LIMIT 50').all();
  const chatMessages = db.prepare('SELECT * FROM chat_messages ORDER BY created_at ASC LIMIT 300').all();
  const settingsRows = db.prepare('SELECT * FROM settings').all();
  const settings = Object.fromEntries(settingsRows.map(r => [r.key, r.value]));

  const beliefsWithRevs = beliefs.map(b => ({
    ...b,
    revisions: beliefRevs.filter(r => r.belief_id === b.id)
  }));

  const goalsWithRevs = goals.map(g => ({
    ...g,
    revisions: goalRevs.filter(r => r.goal_id === g.id)
  }));

  return {
    thoughts,
    experiences,
    beliefs: beliefsWithRevs,
    goals: goalsWithRevs,
    principles,
    habits,
    routine,
    proposals,
    rawEntries,
    sessions,
    chatMessages,
    settings: {
      aiMode: settings.aiMode || 'local',
      apiBaseUrl: settings.apiBaseUrl || 'https://api.openai.com/v1',
      apiModel: settings.apiModel || 'gpt-4o-mini',
      hasApiKey: Boolean(settings.apiKey)
    }
  };
}

export function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSettings(obj) {
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) {
      stmt.run(k, String(v));
    }
  }
}
