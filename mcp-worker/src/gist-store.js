// Almanac Cloudflare Worker — GitHub Private Gist Store (Pure Web APIs)
// Shares the exact same `meridian-cloud-data.json` schema with Almanac PWA.

export const GIST_FILENAME = 'meridian-cloud-data.json';

export function genId(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

// Default to UTC+8 (Asia/Shanghai) for human-readable MM-DD HH:mm timestamps on edge workers
function nowInTz(offsetHours = 8) {
  const now = new Date();
  return new Date(now.getTime() + offsetHours * 3600000);
}

export function nowOccurredStr(offsetHours = 8) {
  const d = nowInTz(offsetHours);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function currentWeekKey(offsetHours = 8) {
  const d = nowInTz(offsetHours);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
}

export function normalizeCategory(cat) {
  const s = String(cat || '').trim();
  if (/工作|学习|职业|项目|创作/.test(s)) return '工作';
  if (/健康|运动|睡眠|身体/.test(s)) return '健康';
  if (/饮食|吃|餐|美食/.test(s)) return '饮食';
  if (/关系|社交|朋友|家人|恋/.test(s)) return '关系';
  return '日常';
}

export function normalizeValence(v) {
  const s = String(v || '').toLowerCase().trim();
  if (/^(pos|positive|正向|积极|正面|insight|蓝)/.test(s)) return 'positive';
  if (/^(neg|negative|负向|消极|负面|tension|红)/.test(s)) return 'negative';
  return 'neutral';
}

export function createEmptyState() {
  const now = new Date().toISOString();
  return {
    sessions: [{ id: genId('sess'), title: '日常对话', created_at: now, updated_at: now }],
    chatMessages: [],
    experiences: [],
    thoughts: [],
    routine: [],
    weeklyDone: [],
    habits: [],
    principles: [],
    goals: [],
    beliefs: [],
    proposals: [],
    meta: {
      lastAutoSynthCount: 0,
      lastDeepSynthCount: 0,
      lastWeeklySynthCount: 0,
      lastMcpSummaryAt: '',
      lastMcpEvolutionAt: '',
      updatedAt: now,
      lastSyncAt: ''
    },
    settings: {
      aiMode: 'llm',
      apiBaseUrl: 'https://api.deepseek.com',
      apiModel: 'deepseek-v4-pro',
      apiKey: '',
      githubToken: '',
      gistId: ''
    }
  };
}

function getToken(env) {
  return String(env.ALMANAC_GITHUB_TOKEN || '').replace(/\s+/g, '').trim();
}

function ghHeaders(token) {
  return {
    Authorization: `token ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'Almanac-MCP-Worker/1.0'
  };
}

async function readGhError(res) {
  try {
    const j = await res.json();
    return j?.message ? `HTTP ${res.status} (${j.message})` : `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

function sanitizeForCloud(state) {
  return {
    ...state,
    settings: {
      ...(state.settings || {}),
      apiKey: '',
      githubToken: ''
    }
  };
}

async function resolveGist(token, env) {
  const configuredId = String(env.ALMANAC_GIST_ID || '').trim();
  if (configuredId) {
    const res = await fetch(`https://api.github.com/gists/${configuredId}`, {
      headers: ghHeaders(token)
    });
    if (res.ok) return res.json();
  }

  const listRes = await fetch('https://api.github.com/gists?per_page=100', {
    headers: ghHeaders(token)
  });
  if (!listRes.ok) {
    throw new Error(`无法读取 GitHub Gists：${await readGhError(listRes)}（请确认 ALMANAC_GITHUB_TOKEN 含 gist 权限）`);
  }
  const gists = await listRes.json();
  const existing = gists.find(g => g.files && g.files[GIST_FILENAME]);
  if (existing) {
    const detailRes = await fetch(`https://api.github.com/gists/${existing.id}`, {
      headers: ghHeaders(token)
    });
    if (!detailRes.ok) throw new Error(`读取 Gist 详情失败：${await readGhError(detailRes)}`);
    return detailRes.json();
  }

  const initial = createEmptyState();
  const createRes = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers: ghHeaders(token),
    body: JSON.stringify({
      description: 'Almanac Private Personal Data (Auto Sync)',
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(sanitizeForCloud(initial), null, 2)
        }
      }
    })
  });
  if (!createRes.ok) throw new Error(`创建私有 Gist 失败：${await readGhError(createRes)}`);
  return createRes.json();
}

export async function readGistState(env) {
  const token = getToken(env);
  if (!token) {
    throw new Error('Worker 缺少密钥 ALMANAC_GITHUB_TOKEN（请运行 wrangler secret put ALMANAC_GITHUB_TOKEN）');
  }
  const gist = await resolveGist(token, env);
  const fileObj = gist.files?.[GIST_FILENAME];
  let content = fileObj?.content || '';
  if (!content && fileObj?.raw_url) {
    const rawRes = await fetch(fileObj.raw_url);
    if (rawRes.ok) content = await rawRes.text();
  }
  let parsed = {};
  if (content) {
    try {
      parsed = JSON.parse(content);
    } catch {
      parsed = {};
    }
  }
  const base = createEmptyState();
  const state = {
    ...base,
    ...parsed,
    meta: { ...base.meta, ...(parsed.meta || {}) },
    settings: { ...base.settings, ...(parsed.settings || {}), gistId: gist.id }
  };
  return { gistId: gist.id, state };
}

export async function writeGistState(env, gistId, state) {
  const token = getToken(env);
  if (!token) throw new Error('Worker 缺少密钥 ALMANAC_GITHUB_TOKEN');
  const now = new Date().toISOString();
  state.meta = {
    ...(state.meta || {}),
    updatedAt: now,
    lastSyncAt: now
  };
  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    method: 'PATCH',
    headers: ghHeaders(token),
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(sanitizeForCloud(state), null, 2)
        }
      }
    })
  });
  if (!res.ok) throw new Error(`写入私有 Gist 失败：${await readGhError(res)}`);
  return state;
}
