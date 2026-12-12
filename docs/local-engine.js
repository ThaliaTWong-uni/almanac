// Meridian Pure-Local Engine (Browser localStorage + Direct LLM SSE Streaming)
const STORAGE_KEY = 'meridian_local_state_v1';
const PROPOSALS_DELIM = '<<<PROPOSALS>>>';

const VALID_KINDS = new Set([
  'thought',
  'experience',
  'routine',
  'belief_revision',
  'new_belief',
  'goal_revision',
  'new_goal',
  'principle',
  'habit'
]);

function genId(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function defaultSessionTitle() {
  const now = new Date();
  return `${now.getMonth() + 1}月${now.getDate()}日 · 日常对话`;
}

function nowOccurredStr() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function getCurrentWeekKey() {
  const now = new Date();
  const day = now.getDay() || 7; // Mon=1 .. Sun=7
  const mon = new Date(now);
  mon.setDate(now.getDate() - (day - 1));
  const p = n => String(n).padStart(2, '0');
  return `${mon.getFullYear()}-${p(mon.getMonth() + 1)}-${p(mon.getDate())}`;
}

function isInCurrentWeek(isoStr) {
  if (!isoStr) return false;
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  const day = now.getDay() || 7;
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (day - 1), 0, 0, 0, 0);
  return d >= mon;
}

function createEmptyState() {
  const now = new Date().toISOString();
  const sessId = genId('sess');
  return {
    sessions: [{ id: sessId, title: defaultSessionTitle(), created_at: now, updated_at: now }],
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
    meta: { lastAutoSynthCount: 0, lastDeepSynthCount: 0, lastWeeklySynthCount: 0, updatedAt: now, lastSyncAt: '' },
    settings: {
      aiMode: 'llm',
      apiBaseUrl: 'https://api.deepseek.com',
      apiModel: 'deepseek-flash',
      apiKey: '',
      githubToken: '',
      gistId: '',
      googleDriveToken: '',
      googleEmail: ''
    }
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh = createEmptyState();
      saveState(fresh);
      return fresh;
    }
    const parsed = JSON.parse(raw);
    const base = createEmptyState();
    const merged = {
      ...base,
      ...parsed,
      meta: { ...base.meta, ...(parsed.meta || {}) },
      settings: { ...base.settings, ...(parsed.settings || {}) }
    };
    if (!Array.isArray(merged.sessions) || merged.sessions.length === 0) {
      merged.sessions = base.sessions;
    }
    return merged;
  } catch {
    const fresh = createEmptyState();
    saveState(fresh);
    return fresh;
  }
}

const CLOUD_WORKER_BASE = 'https://almanac-mcp.thalia-almanac.workers.dev';
const GIST_FILENAME = 'meridian-cloud-data.json';
let syncTimer = null;
let isPushingToGist = false;
let needsAnotherPush = false;
let onSyncStatusChange = () => {};

function cleanToken(t) {
  return String(t || '').replace(/\s+/g, '');
}

async function readGhError(res) {
  try {
    const data = await res.json();
    const msg = data?.message || data?.error;
    if (msg) return `HTTP ${res.status}: ${msg}`;
  } catch {
    // ignore parse error
  }
  return `HTTP ${res.status}`;
}

function saveState(state, { skipSync = false } = {}) {
  if (!skipSync) {
    state.meta = { ...(state.meta || {}), updatedAt: new Date().toISOString() };
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  if (!skipSync && cleanToken(state.settings?.googleDriveToken)) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      pushStateToGoogleDrive().catch(() => {});
    }, 4000);
  } else if (!skipSync && cleanToken(state.settings?.githubToken)) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      pushStateToGist().catch(() => {});
    }, 4000);
  }
}

function buildCloudPayload(state) {
  return JSON.stringify(
    {
      ...state,
      settings: {
        aiMode: state.settings.aiMode,
        apiBaseUrl: state.settings.apiBaseUrl,
        apiModel: state.settings.apiModel,
        apiKey: '',
        githubToken: '',
        gistId: '',
        googleDriveToken: '',
        googleEmail: ''
      }
    },
    null,
    2
  );
}

async function pushStateToGoogleDrive() {
  const state = loadState();
  const token = cleanToken(state.settings?.googleDriveToken);
  if (!token) return null;

  if (isPushingToGist) {
    needsAnotherPush = true;
    return null;
  }

  isPushingToGist = true;
  needsAnotherPush = false;
  onSyncStatusChange('同步中…');
  try {
    const res = await fetch(`${CLOUD_WORKER_BASE}/api/drive/state`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: buildCloudPayload(state)
    });
    if (!res.ok) throw new Error(await readGhError(res));

    const syncTime = new Date().toISOString();
    const latest = loadState();
    latest.meta.lastSyncAt = syncTime;
    saveState(latest, { skipSync: true });
    onSyncStatusChange('已同步至 Google Drive');
    return latest;
  } catch (err) {
    onSyncStatusChange(`同步失败: ${err.message}`);
    throw err;
  } finally {
    isPushingToGist = false;
    if (needsAnotherPush) {
      needsAnotherPush = false;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        pushStateToGoogleDrive().catch(() => {});
      }, 4000);
    }
  }
}

let isPullingDrive = false;

async function pullOrSyncWithGoogleDrive() {
  const local = loadState();
  const token = cleanToken(local.settings?.googleDriveToken);
  if (!token) return { synced: false, state: local };
  if (isPullingDrive) return { synced: false, state: local };
  isPullingDrive = true;

  try {
  onSyncStatusChange('同步中…');
  const res = await fetch(`${CLOUD_WORKER_BASE}/api/drive/state`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error(await readGhError(res));
  const data = await res.json();
  const remoteState = data?.state || null;

  const localHasData =
    local.chatMessages.length > 0 ||
    local.experiences.length > 0 ||
    local.thoughts.length > 0 ||
    local.beliefs.length > 0 ||
    local.goals.length > 0;
  const remoteHasData = Boolean(
    remoteState &&
      ((remoteState.experiences?.length || 0) > 0 ||
        (remoteState.thoughts?.length || 0) > 0 ||
        (remoteState.beliefs?.length || 0) > 0 ||
        (remoteState.goals?.length || 0) > 0 ||
        (remoteState.weeklyDone?.length || 0) > 0)
  );
  const localTime = local.meta?.updatedAt || '';
  const lastSyncTime = local.meta?.lastSyncAt || '';
  const remoteTime = remoteState?.meta?.updatedAt || '';
  const hasUnsyncedLocal = localHasData && localTime && (!lastSyncTime || localTime > lastSyncTime);

  const mergeById = (remoteArr = [], localArr = []) => {
    const map = new Map();
    for (const item of remoteArr) {
      if (item?.id) map.set(item.id, item);
    }
    for (const item of localArr) {
      if (item?.id && !map.has(item.id) && (!lastSyncTime || (item.created_at || '') > lastSyncTime)) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  };

  if (remoteState && remoteHasData && (!localHasData || remoteTime > localTime)) {
    const merged = {
      ...createEmptyState(),
      ...remoteState,
      meta: { ...(remoteState.meta || {}), lastSyncAt: new Date().toISOString() },
      settings: {
        ...local.settings,
        ...(remoteState.settings || {}),
        apiKey: local.settings.apiKey,
        githubToken: local.settings.githubToken,
        gistId: local.settings.gistId,
        googleDriveToken: token,
        googleEmail: local.settings.googleEmail
      }
    };
    if (hasUnsyncedLocal) {
      merged.experiences = mergeById(remoteState.experiences, local.experiences);
      merged.thoughts = mergeById(remoteState.thoughts, local.thoughts);
      merged.habits = mergeById(remoteState.habits, local.habits);
      merged.principles = mergeById(remoteState.principles, local.principles);
      merged.goals = mergeById(remoteState.goals, local.goals);
      merged.beliefs = mergeById(remoteState.beliefs, local.beliefs);
      merged.chatMessages = mergeById(remoteState.chatMessages, local.chatMessages).reverse();
    }
    saveState(merged, { skipSync: !hasUnsyncedLocal });
    onSyncStatusChange(hasUnsyncedLocal ? '已合并同步' : '已从 Google Drive 拉取');
    return { synced: true, direction: 'pull', state: merged };
  }

  if (remoteState && remoteTime && remoteTime === localTime) {
    local.meta.lastSyncAt = new Date().toISOString();
    saveState(local, { skipSync: true });
    onSyncStatusChange('已是最新');
    return { synced: true, direction: 'noop', state: local };
  }

  const pushed = await pushStateToGoogleDrive();
  return { synced: true, direction: 'push', state: pushed || local };
  } finally {
    isPullingDrive = false;
  }
}

async function findOrCreateMeridianGist(token, state) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };

  if (state.settings.gistId) {
    const check = await fetch(`https://api.github.com/gists/${state.settings.gistId}`, { headers });
    if (check.ok) return check.json();
  }

  // Search existing secret gists
  const listRes = await fetch('https://api.github.com/gists?per_page=50', { headers });
  if (!listRes.ok) throw new Error(await readGhError(listRes));
  const gists = await listRes.json();
  const found = gists.find(g => g.files && g.files[GIST_FILENAME]);
  if (found) {
    const fullRes = await fetch(`https://api.github.com/gists/${found.id}`, { headers });
    if (fullRes.ok) return fullRes.json();
    return found;
  }

  // Create new private secret gist
  const createRes = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      description: 'Meridian Personal Cognitive Model (Private Sync)',
      public: false,
      files: { [GIST_FILENAME]: { content: buildCloudPayload(state) } }
    })
  });
  if (!createRes.ok) throw new Error(await readGhError(createRes));
  return createRes.json();
}

async function pushStateToGist() {
  const state = loadState();
  const token = cleanToken(state.settings?.githubToken);
  if (!token) return null;

  if (isPushingToGist) {
    needsAnotherPush = true;
    return null;
  }

  isPushingToGist = true;
  needsAnotherPush = false;
  onSyncStatusChange('同步中…');
  try {
    let gistId = state.settings.gistId;
    if (!gistId) {
      const gist = await findOrCreateMeridianGist(token, state);
      gistId = gist.id;
      state.settings.gistId = gistId;
    }

    const res = await fetch(`https://api.github.com/gists/${gistId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        files: { [GIST_FILENAME]: { content: buildCloudPayload(state) } }
      })
    });
    if (!res.ok) throw new Error(await readGhError(res));

    const syncTime = new Date().toISOString();
    const latest = loadState();
    latest.settings.gistId = gistId;
    latest.meta.lastSyncAt = syncTime;
    saveState(latest, { skipSync: true });
    onSyncStatusChange('已同步');
    return latest;
  } catch (err) {
    onSyncStatusChange(`同步失败: ${err.message}`);
    throw err;
  } finally {
    isPushingToGist = false;
    if (needsAnotherPush) {
      needsAnotherPush = false;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        pushStateToGist().catch(() => {});
      }, 4000);
    }
  }
}

async function pullOrSyncWithGist() {
  const local = loadState();
  const token = cleanToken(local.settings?.githubToken);
  if (!token) return { synced: false, state: local };

  onSyncStatusChange('同步中…');
  const gist = await findOrCreateMeridianGist(token, local);
  const gistId = gist.id;
  const fileObj = gist.files?.[GIST_FILENAME];
  let remoteContent = fileObj?.content || '';
  if (!remoteContent && fileObj?.raw_url) {
    const rawRes = await fetch(fileObj.raw_url);
    if (rawRes.ok) remoteContent = await rawRes.text();
  }

  let remoteState = null;
  if (remoteContent) {
    try {
      remoteState = JSON.parse(remoteContent);
    } catch {
      remoteState = null;
    }
  }

  const localHasData =
    local.chatMessages.length > 0 ||
    local.experiences.length > 0 ||
    local.thoughts.length > 0 ||
    local.beliefs.length > 0 ||
    local.goals.length > 0;
  const localTime = local.meta?.updatedAt || '';
  const lastSyncTime = local.meta?.lastSyncAt || '';
  const remoteTime = remoteState?.meta?.updatedAt || '';
  const hasUnsyncedLocal = localHasData && localTime && (!lastSyncTime || localTime > lastSyncTime);

  const mergeById = (remoteArr = [], localArr = []) => {
    const map = new Map();
    for (const item of remoteArr) {
      if (item?.id) map.set(item.id, item);
    }
    for (const item of localArr) {
      if (item?.id && !map.has(item.id) && (!lastSyncTime || (item.created_at || '') > lastSyncTime)) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  };

  if (remoteState && (!localHasData || remoteTime > localTime)) {
    const merged = {
      ...createEmptyState(),
      ...remoteState,
      meta: { ...(remoteState.meta || {}), lastSyncAt: new Date().toISOString() },
      settings: {
        ...local.settings,
        ...(remoteState.settings || {}),
        apiKey: local.settings.apiKey,
        githubToken: token,
        gistId
      }
    };
    if (hasUnsyncedLocal) {
      merged.experiences = mergeById(remoteState.experiences, local.experiences);
      merged.thoughts = mergeById(remoteState.thoughts, local.thoughts);
      merged.habits = mergeById(remoteState.habits, local.habits);
      merged.principles = mergeById(remoteState.principles, local.principles);
      merged.goals = mergeById(remoteState.goals, local.goals);
      merged.beliefs = mergeById(remoteState.beliefs, local.beliefs);
      merged.chatMessages = mergeById(remoteState.chatMessages, local.chatMessages).reverse();
    }
    if (!Array.isArray(merged.sessions) || merged.sessions.length === 0) {
      merged.sessions = createEmptyState().sessions;
    }
    saveState(merged, { skipSync: !hasUnsyncedLocal });
    onSyncStatusChange(hasUnsyncedLocal ? '已合并同步' : '已从云端拉取');
    return { synced: true, direction: 'pull', state: merged };
  }

  // Already identical — skip redundant PATCH to avoid GitHub 403 rate limits
  if (remoteState && remoteTime && remoteTime === localTime) {
    local.settings.gistId = gistId;
    local.meta.lastSyncAt = new Date().toISOString();
    saveState(local, { skipSync: true });
    onSyncStatusChange('已是最新');
    return { synced: true, direction: 'noop', state: local };
  }

  // Local is genuinely newer -> push local to cloud
  local.settings.gistId = gistId;
  saveState(local, { skipSync: true });
  const pushed = await pushStateToGist();
  return { synced: true, direction: 'push', state: pushed || local };
}

function cleanSnippet(text, maxLen = 90) {
  const oneLine = String(text || '').replace(/\s+/g, ' ').trim();
  return oneLine.length > maxLen ? oneLine.slice(0, maxLen) + '…' : oneLine;
}

function normalizeProposals(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    let kind = item.kind || item.type || item.category;
    let payload = item.payload || item.data;

    if (!kind) {
      const matchedKey = Object.keys(item).find(k => VALID_KINDS.has(k));
      if (matchedKey) {
        kind = matchedKey;
        payload = item[matchedKey];
      }
    }

    if (kind && (!payload || typeof payload !== 'object')) {
      const { kind: _k, type: _t, category: _c, payload: _p, data: _d, ...rest } = item;
      payload = rest;
    }

    if (typeof kind === 'string' && VALID_KINDS.has(kind) && payload && typeof payload === 'object') {
      // Normalize common LLM field aliases so text/summary/title are never blank
      if (kind === 'thought') {
        payload.text = payload.text || payload.summary || payload.content || payload.statement || payload.sourceQuote || '';
        const rawV = String(payload.valence || payload.sentiment || '').toLowerCase().trim();
        if (/^(pos|positive|正向|积极|正面)/.test(rawV)) payload.valence = 'positive';
        else if (/^(neg|negative|负向|消极|负面)/.test(rawV)) payload.valence = 'negative';
        else payload.valence = 'neutral';
      } else if (kind === 'experience') {
        payload.summary = payload.summary || payload.text || payload.content || '';
      } else if (kind === 'routine') {
        payload.title = payload.title || payload.summary || payload.text || '';
      } else if (kind === 'habit') {
        payload.name = payload.name || payload.title || payload.summary || '';
      } else if (kind === 'principle') {
        payload.title = payload.title || payload.summary || payload.text || '';
      } else if (kind === 'belief_revision' || kind === 'new_belief') {
        payload.statement = payload.statement || payload.summary || payload.text || '';
      } else if (kind === 'goal_revision' || kind === 'new_goal') {
        payload.vision = payload.vision || payload.title || payload.summary || '';
      }
      out.push({ kind, payload });
    }
  }
  return out;
}

function buildModelSnapshot(state) {
  return {
    beliefs: (state.beliefs || []).map(b => ({ id: b.id, topic: b.topic, current: b.current_statement })),
    goals: (state.goals || []).map(g => ({ id: g.id, title: g.title, horizon: g.horizon, current: g.current_vision })),
    principles: (state.principles || []).map(p => p.title),
    habits: (state.habits || []).map(h => ({ name: h.name, cue: h.cue })),
    routine: (state.routine || []).map(r => `${r.time_str} ${r.title}`),
    recentExperiences: (state.experiences || []).slice(0, 15).map(e => `${e.occurred_at} [${e.category}] ${e.summary}`),
    recentThoughts: (state.thoughts || []).slice(0, 10).map(t => `[${t.tag}] ${t.text}`)
  };
}

function extractLocalFallback(text) {
  const trimmed = text.trim();
  if (!trimmed || /^(ok|好的|嗯|嗯嗯|你好|hi|hello|好饿|好困|好冷)$/i.test(trimmed)) return [];
  const isThought = /喜欢|讨厌|觉得|意识到|发现|其实|感觉|思考|困惑/.test(trimmed);
  if (isThought) {
    return [{ kind: 'thought', payload: { text: cleanSnippet(trimmed, 120), tag: /喜欢|讨厌/.test(trimmed) ? '偏好' : '随想', mood: '觉察' } }];
  }
  return [{ kind: 'experience', payload: { summary: cleanSnippet(trimmed, 100), category: '日常', occurredAt: nowOccurredStr() } }];
}

let isAutoRoutineRunning = false;
let isDeepSynthRunning = false;
let isWeeklyDoneRunning = false;

async function autoSynthesizeWeeklyDone(state, onUpdated, force = false) {
  if (isWeeklyDoneRunning || state.settings.aiMode !== 'llm' || !state.settings.apiKey) return;
  const weekExps = (state.experiences || []).filter(e => isInCurrentWeek(e.created_at));
  const weekThoughts = (state.thoughts || []).filter(t => isInCurrentWeek(t.created_at));
  const totalWeek = weekExps.length + weekThoughts.length;
  if (totalWeek === 0) return;
  if (!force && totalWeek - (state.meta.lastWeeklySynthCount || 0) < 2) return;

  isWeeklyDoneRunning = true;
  state.meta.lastWeeklySynthCount = totalWeek;
  saveState(state, { skipSync: true });

  try {
    const prompt = `你是 Meridian 的「本周推进（Done List）」观察员。请仅基于用户本周真实的经历和思绪，提炼出用户本周**实际做成、推进或彻底想通**的具体事项（宁缺毋滥）。
严格铁律：
1. 只记录真正有推进感的成果或突破（例如完成某个作品/任务、做出明确决定、理清某个关键心态）。
2. 严禁把单纯的负面情绪/焦虑感叹（如“察觉年龄焦虑”“觉得自己很平庸”）当成推进事项！
3. 严禁把普通日常吃喝逛街（如“去吃自助餐”“饭后散步”）写进本周推进！
4. 同一个话题的多条思绪必须合并为 1 条最精炼的总结，绝不重复罗列；有几条扎实推进就写几条，没有则返回 []。
5. 每条配一个二字微分类（创作 / 工作 / 认知 / 生活 / 健康 / 关系）。
只返回合法 JSON：{ "items": [ { "category": "创作", "text": "简短客观描述" } ] }`;

    const parsed = await callLlmJson(
      state.settings,
      prompt,
      `本周经历：\n${JSON.stringify(weekExps.map(e => `${e.occurred_at} ${e.summary}`))}\n\n本周思绪：\n${JSON.stringify(weekThoughts.map(t => t.text))}`
    );
    const items = Array.isArray(parsed?.items) ? parsed.items.filter(it => it?.text) : [];
    const latest = loadState();
    const wk = getCurrentWeekKey();
    const now = new Date().toISOString();
    latest.weeklyDone = items.map(it => ({
      id: genId('done'),
      category: String(it.category || '生活').slice(0, 2),
      text: String(it.text).trim(),
      week_key: wk,
      created_at: now
    }));
    saveState(latest);
    if (onUpdated) onUpdated(latest);
  } catch {
    // Silent background synthesis
  } finally {
    isWeeklyDoneRunning = false;
  }
}

async function callLlmJson(settings, systemPrompt, userContent, temperature = 0.2) {
  const baseUrl = (settings.apiBaseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
  const bgModel = baseUrl.includes('api.deepseek.com')
    ? 'deepseek-flash'
    : (settings.apiModel || 'deepseek-flash');
  const headers = { 'Content-Type': 'application/json' };
  if (settings.apiKey) headers['Authorization'] = `Bearer ${settings.apiKey}`;
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: bgModel,
      temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ]
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content || '';
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  return JSON.parse(match[0]);
}

async function autoSynthesizeRoutine(state, onUpdated, force = false) {
  if (isAutoRoutineRunning || state.settings.aiMode !== 'llm' || !state.settings.apiKey) return;
  const userMsgCount = state.chatMessages.filter(m => m.role === 'user').length;
  const totalSignal = userMsgCount + state.experiences.length;
  if (!force && totalSignal - (state.meta.lastAutoSynthCount || 0) < 4) return;
  if (totalSignal === 0) return;

  isAutoRoutineRunning = true;
  state.meta.lastAutoSynthCount = totalSignal;
  saveState(state);

  try {
    const prompt = `你是 Meridian 个人节律观察员。请仅基于用户真实记录的「经历」，归纳出用户「典型一天」的固定作息节律（按时间先后排序，最多 6 条）。
严格铁律：
1. 只有跨多天重复出现或用户明确说明是每天固定作息的行为（如通常几点起床/吃饭/护肤/运动/睡觉）才算日常节律。
2. 严禁把“某次和 AI 聊天的时间”“提及了某件事”或“某一天去某家具体餐厅/地点（如去一绪、工人文化宫）”当成日常节律！
3. 用极简中性白描（如“晚餐”“晚间护肤”“深夜仍清醒”），不加主观评语。
4. 如果目前还没有足够的固定作息证据，必须直接返回 {"items":[]}，宁缺毋滥，绝不硬凑！
只返回合法 JSON：{ "items": [ { "timeStr": "HH:MM", "title": "简短客观描述", "energy": 65 } ] }`;

    const parsed = await callLlmJson(
      state.settings,
      prompt,
      `历史经历：\n${JSON.stringify(state.experiences.slice(0, 40).map(e => `${e.occurred_at} [${e.category}] ${e.summary}`))}`
    );
    const items = Array.isArray(parsed?.items) ? parsed.items.filter(it => it?.timeStr && it?.title) : [];
    if (items.length > 0) {
      const latest = loadState();
      latest.routine = items.map((it, idx) => ({
        id: genId('r'),
        time_str: String(it.timeStr).slice(0, 5),
        title: String(it.title).trim(),
        energy: Math.max(10, Math.min(100, Number(it.energy || 65))),
        sort_order: idx + 1
      }));
      saveState(latest);
      if (onUpdated) onUpdated(latest);
    }
  } catch {
    // Silent background synthesis
  } finally {
    isAutoRoutineRunning = false;
  }
}

async function autoDeepSynthesis(state, onUpdated) {
  if (isDeepSynthRunning || state.settings.aiMode !== 'llm' || !state.settings.apiKey) return;
  const total = state.experiences.length + state.thoughts.length;
  if (total < 6 || total - (state.meta.lastDeepSynthCount || 0) < 10) return;

  isDeepSynthRunning = true;
  state.meta.lastDeepSynthCount = total;
  saveState(state);

  try {
    const prompt = `你是 Meridian 的跨时间深度观察引擎。请通读用户积累的「历史经历」与「历史思绪」，结合其「已有模型」，只在存在多条真实证据支撑的情况下，归纳出用户尚未入库的新规律或演化变迁。
严格铁律：
1. 只基于多条客观证据归纳，绝不从单次事件硬凑，绝不编造，绝不输出 AI 建议，不重复已有条目。
2. 如果没有足够明确的新规律或观念变迁，直接返回 {"proposals":[]}。
3. 最多返回 2 条最有价值的发现。
支持 kind：habit / principle / belief_revision / new_belief / goal_revision / new_goal（每项 payload 必须附带 "sourceQuote" 字段，逐字节选支撑该结论的用户历史原话）。
只返回合法 JSON：{"proposals":[...]}`;

    const existing = {
      beliefs: state.beliefs.map(b => ({ id: b.id, topic: b.topic, current: b.current_statement })),
      goals: state.goals.map(g => ({ id: g.id, title: g.title, current: g.current_vision })),
      principles: state.principles.map(p => p.title),
      habits: state.habits.map(h => h.name)
    };

    const parsed = await callLlmJson(
      state.settings,
      prompt,
      `已有模型：\n${JSON.stringify(existing)}\n\n历史经历：\n${JSON.stringify(state.experiences.slice(0, 40).map(e => `${e.occurred_at} ${e.summary}`))}\n\n历史思绪：\n${JSON.stringify(state.thoughts.slice(0, 40).map(t => `${t.created_at.slice(0, 10)} ${t.text}`))}`
    );
    const props = normalizeProposals(parsed?.proposals);
    if (props.length > 0) {
      const latest = loadState();
      const now = new Date().toISOString();
      props.forEach(pr => {
        latest.proposals.unshift({
          id: genId('prop'),
          raw_entry_id: 'auto_deep',
          kind: pr.kind,
          payload: pr.payload,
          status: 'pending',
          created_at: now
        });
      });
      saveState(latest);
      if (onUpdated) onUpdated(latest);
    }
  } catch {
    // Silent background synthesis
  } finally {
    isDeepSynthRunning = false;
  }
}

export const LocalEngine = {
  getState() {
    return loadState();
  },

  createSession(title = '新对话') {
    const state = loadState();
    const now = new Date().toISOString();
    const id = genId('sess');
    state.sessions.unshift({ id, title, created_at: now, updated_at: now });
    saveState(state);
    return { id, state };
  },

  deleteSession(id) {
    const state = loadState();
    state.chatMessages = state.chatMessages.filter(m => m.session_id !== id);
    state.sessions = state.sessions.filter(s => s.id !== id);
    if (state.sessions.length === 0) {
      const now = new Date().toISOString();
      state.sessions.push({ id: genId('sess'), title: defaultSessionTitle(), created_at: now, updated_at: now });
    }
    saveState(state);
    return { state };
  },

  async streamChat(content, sessionId, { onThinking = () => {}, onChunk = () => {}, onBackgroundUpdate = () => {} } = {}) {
    const state = loadState();
    const now = new Date().toISOString();
    const activeSessId = sessionId || state.sessions[0].id;
    const sess = state.sessions.find(s => s.id === activeSessId) || state.sessions[0];

    if (sess.title === '新对话') {
      sess.title = content.replace(/\s+/g, ' ').slice(0, 16) + (content.length > 16 ? '…' : '');
    }
    sess.updated_at = now;
    // Move active session to top
    state.sessions = [sess, ...state.sessions.filter(s => s.id !== sess.id)];

    const history = state.chatMessages.filter(m => m.session_id === sess.id).slice(-8);
    const userMsgId = genId('msg');
    state.chatMessages.push({ id: userMsgId, session_id: sess.id, role: 'user', content, created_at: now });
    saveState(state);

    let reply = '';
    let proposals = [];
    let engine = 'local';
    let warning = '';

    const canCallLlm = state.settings.aiMode === 'llm' && Boolean(state.settings.apiKey || state.settings.apiBaseUrl?.includes('localhost'));

    if (canCallLlm) {
      try {
        const baseUrl = (state.settings.apiBaseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
        const nowStr = new Date().toLocaleString('zh-CN', {
          hour12: false,
          weekday: 'long',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        });

        const systemPrompt = `你是 Almanac，用户长期信任的个人对话伙伴。你了解用户的经历、思绪、目标与在意的事。
请按以下严格格式输出（不要使用 Markdown 代码块包裹整个输出）：

【第一部分：如何与用户对话（最重要，完全独立于第二部分的客观记录规则）】
你首先是一个有温度、懂分寸、真正站在用户这边的人，其次才是记录者。请严格遵守：
1. **先接住人，再谈事情**：
   - 当用户陷入焦虑、脆弱、自我怀疑或情绪低落时，首要任务是稳稳托住对方的情绪，而不是展开逻辑辩论、打分评估或急着给方案。
   - 严禁顺着用户的自我否定往下论证、往伤口上撒盐，也不要端着冷漠中立的架子推卸立场。
   - 结合你记得的用户真实经历与努力，具体、真诚、笃定地让对方感到被看见和被支持；等情绪缓下来、对方主动想梳理思路时，再温和地一起探讨下一步。
2. **自然真诚，去掉咨询师腔和说教感**：
   - 像一个真正懂你、信任你的老朋友那样聊天，不要居高临下地剖析对方心理或替对方下定义。
   - 少甩冰冷的金句和辩证大道理，不要刻意模仿或机械复读用户刚用过的表情符号。
   - 平时闲聊保持轻松简洁（1-3 句即可）；对方倾诉或难过时，可以自然多说几句，把话说暖、说到心里，不必死卡字数。

【第二部分：后台静默记录（独立于第一部分）】
回复结束后，另起一行输出分隔符 ${PROPOSALS_DELIM}，紧接着输出一个合法 JSON 数组，包含从用户这句话中确实值得沉淀到个人模型的更新项。
（注意：下方的“纯客观白描、不夹带主观评价”铁律仅适用于 JSON 提炼字段，绝不要影响第一部分的对话温度。）

【严守个人建模铁律——务必严格遵守】：
1. **纯客观白描，严禁夹带任何 AI 评语、推断或建议**：
   - 严禁把你在第一部分给用户的建议、方案、猜测提炼进 proposals！
   - 严禁给用户的事实擅自加上主观评价或形容词（例如用户说“今天喝了将近两大缸水”，summary 只能写“今天喝了将近两大缸水”，绝不能擅自补充“饮水量明显偏多”这类评语！）。
2. **精准克制（纯应答返回 []，有个人特征必须提炼）**：
   - 仅当用户只是纯应答/寒暄/无信息感叹（如“ok”“好的”“嗯”“你好”、单纯一句“好饿”）时，返回 []。
   - 只要用户透露了个人偏好/喜恶/审美（如“很喜欢橘绿之泉的味道”）、真实发生过的事件/行为、有内容的想法/感受/反思，就应该提炼出来！
3. **严格区分类型**：
   - experience（经历）：只用中性、白描的语言记录用户身上已经实际发生过的客观事件或已完成的行为。像“好饿啊”“想吃某样东西”这类未发生的主观愿望不属于经历。
   - thought（思绪）：记录用户表达的个人偏好/审美喜恶（tag 可填"偏好"）、反思、观点、困惑或自我觉察（严格保持用户原意，不夹带 AI 评语）。
   - habit（习惯）：绝不从单次行为里硬拔高；仅当结合 recentExperiences 观察到同类经历已经多次稳定重复出现，或用户明确描述自己长期重复的模式时才归纳。
   - routine（日常节律）：仅当用户明确说明某件事是每天固定作息时间块时才提炼。
   - belief_revision / new_belief / goal_revision / new_goal / principle：仅当从用户表达或近期变迁中能清晰归纳出个人观念、长期目标或决策原则时才提炼。

数组元素必须包含 "kind" 和 "payload"，严格按以下字段名返回：
- experience: {"summary":"客观事实描述","category":"饮食|健康|工作|关系|日常","occurredAt":"MM-DD HH:mm"}
- thought: {"text":"用户的想法或偏好","tag":"偏好|反思|随想","mood":"觉察","valence":"positive|negative|neutral"}（valence 标明情绪底色：positive=积极/喜爱/启发/想通/笃定，negative=焦虑/烦躁/低落/挫败/自我怀疑/讨厌，neutral=平静/中性观察）
- routine: {"timeStr":"HH:MM","title":"固定作息内容","energy":60}
- habit: {"name":"习惯名称","cue":"触发情境","action":"行为","positive":true,"sourceQuote":"逐字摘录用户原话"}
- principle: {"title":"原则标题","description":"说明","context":"通用","sourceQuote":"逐字摘录用户原话"}
- new_belief: {"topic":"主题","statement":"信念表述","triggerEvent":"触发","confidence":80,"sourceQuote":"逐字摘录用户原话"}
- belief_revision: {"beliefId":"已有id","beliefTopic":"主题","statement":"新信念","triggerEvent":"触发","sourceQuote":"逐字摘录用户原话"}
- new_goal: {"title":"目标","horizon":"3年","category":"个人成长","vision":"愿景","reason":"原因","sourceQuote":"逐字摘录用户原话"}
- goal_revision: {"goalId":"已有id","goalTitle":"目标","vision":"新愿景","changeType":"refined","reason":"原因","sourceQuote":"逐字摘录用户原话"}
注意：凡是提炼 habit / principle / belief / goal，payload 中都必须包含 "sourceQuote" 字段，逐字节选用户原话里最关键的一句（不要改写）。`;

        const headers = { 'Content-Type': 'application/json' };
        if (state.settings.apiKey) headers['Authorization'] = `Bearer ${state.settings.apiKey}`;

        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: state.settings.apiModel || 'deepseek-flash',
            temperature: 0.75,
            stream: true,
            messages: [
              {
                role: 'system',
                content: `${systemPrompt}\n\n当前本地时间：${nowStr}\n用户当前个人模型：\n${JSON.stringify(buildModelSnapshot(state))}`
              },
              ...history.map(m => ({ role: m.role, content: m.content })),
              { role: 'user', content }
            ]
          })
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuf = '';
        let fullText = '';
        let emittedLen = 0;
        let delimFound = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const lines = sseBuf.split('\n');
          sseBuf = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const chunk = JSON.parse(payload);
              const delta = chunk?.choices?.[0]?.delta;
              if (!delta) continue;
              if (delta.reasoning_content) onThinking();
              if (delta.content) {
                fullText += delta.content;
                if (!delimFound) {
                  const idx = fullText.indexOf(PROPOSALS_DELIM);
                  if (idx !== -1) {
                    delimFound = true;
                    if (idx > emittedLen) {
                      onChunk(fullText.slice(emittedLen, idx));
                      emittedLen = idx;
                    }
                  } else {
                    const safeEnd = Math.max(emittedLen, fullText.length - PROPOSALS_DELIM.length);
                    if (safeEnd > emittedLen) {
                      onChunk(fullText.slice(emittedLen, safeEnd));
                      emittedLen = safeEnd;
                    }
                  }
                }
              }
            } catch {
              // ignore partial line
            }
          }
        }

        const idx = fullText.indexOf(PROPOSALS_DELIM);
        if (idx !== -1) {
          reply = fullText.slice(0, idx).trim();
          const after = fullText.slice(idx + PROPOSALS_DELIM.length).trim();
          const arrMatch = after.match(/\[[\s\S]*\]/);
          if (arrMatch) {
            try {
              proposals = normalizeProposals(JSON.parse(arrMatch[0]));
            } catch {
              proposals = [];
            }
          }
        } else {
          if (fullText.length > emittedLen) onChunk(fullText.slice(emittedLen));
          reply = fullText.trim();
        }
        engine = 'llm';
      } catch (err) {
        engine = 'local_fallback';
        warning = err.message;
      }
    } else {
      warning = '尚未配置 API Key（点右上角 ⚙ 填入 DeepSeek Key 即可开启大模型对话）';
    }

    if (engine !== 'llm') {
      proposals = extractLocalFallback(content);
      reply = state.settings.apiKey
        ? `暂时无法连接模型（${warning}），已先为你本地记下这句话。`
        : '已收到。点右上角 ⚙ 填上你的 DeepSeek API Key，就能开启完整流式对话与智能提炼。';
      for (let i = 0; i < reply.length; i += 2) {
        onChunk(reply.slice(i, i + 2));
        await new Promise(r => setTimeout(r, 16));
      }
    }

    const replyTime = new Date(Date.now() + 10).toISOString();
    const updated = loadState();
    updated.chatMessages.push({
      id: genId('msg'),
      session_id: sess.id,
      role: 'assistant',
      content: reply || '收到。',
      created_at: replyTime
    });
    const curSess = updated.sessions.find(s => s.id === sess.id);
    if (curSess) curSess.updated_at = replyTime;

    const quoteFallback = cleanSnippet(content, 90);
    for (const pr of proposals) {
      if (['habit', 'principle', 'belief_revision', 'new_belief', 'goal_revision', 'new_goal'].includes(pr.kind) && !pr.payload.sourceQuote) {
        pr.payload.sourceQuote = quoteFallback;
      }
      updated.proposals.unshift({
        id: genId('prop'),
        raw_entry_id: userMsgId,
        kind: pr.kind,
        payload: pr.payload,
        status: 'pending',
        created_at: replyTime
      });
    }
    saveState(updated);

    autoSynthesizeRoutine(updated, onBackgroundUpdate, false);
    autoSynthesizeWeeklyDone(updated, onBackgroundUpdate, false);

    return { engine, warning, count: proposals.length, sessionId: sess.id, state: updated };
  },

  async importFiles(files) {
    const state = loadState();
    const now = new Date().toISOString();
    let total = 0;
    for (const f of files) {
      const text = (f.content || '').trim();
      if (!text) continue;
      let props = [];
      if (state.settings.aiMode === 'llm' && state.settings.apiKey) {
        try {
          const parsed = await callLlmJson(
            state.settings,
            '请从用户的历史笔记中提炼客观经历(experience)、思绪(thought)、信念(new_belief)、目标(new_goal)、原则(principle)或习惯(habit)。严禁夹带AI评价。只返回 JSON：{"proposals":[{"kind":"...","payload":{...}}]}',
            text.slice(0, 4000)
          );
          props = normalizeProposals(parsed?.proposals);
        } catch {
          props = extractLocalFallback(text);
        }
      } else {
        props = extractLocalFallback(text);
      }
      for (const pr of props) {
        state.proposals.unshift({
          id: genId('prop'),
          raw_entry_id: `import_${f.name}`,
          kind: pr.kind,
          payload: pr.payload,
          status: 'pending',
          created_at: now
        });
        total++;
      }
    }
    saveState(state);
    return { importedFiles: files.length, totalProposals: total, state };
  },

  resolveProposal(id, action, editedText, onBackgroundUpdate) {
    const state = loadState();
    const idx = state.proposals.findIndex(p => p.id === id);
    if (idx === -1) return { state };
    const [prop] = state.proposals.splice(idx, 1);

    if (action === 'accept') {
      const now = new Date().toISOString();
      const year = new Date().getFullYear();
      const p = { ...(prop.payload || {}) };
      const override = typeof editedText === 'string' && editedText.trim() ? editedText.trim() : null;
      if (override) {
        if (prop.kind === 'experience') p.summary = override;
        else if (prop.kind === 'thought') p.text = override;
        else if (prop.kind === 'routine') p.title = override;
        else if (prop.kind === 'principle') p.title = override;
        else if (prop.kind === 'habit') p.name = override;
        else if (prop.kind === 'belief_revision' || prop.kind === 'new_belief') p.statement = override;
        else if (prop.kind === 'goal_revision' || prop.kind === 'new_goal') p.vision = override;
      }

      if (prop.kind === 'experience') {
        state.experiences.unshift({
          id: genId('exp'),
          summary: p.summary || p.text || '',
          category: p.category || '日常',
          occurred_at: p.occurredAt || nowOccurredStr(),
          created_at: now
        });
      } else if (prop.kind === 'thought') {
        state.thoughts.unshift({
          id: genId('t'),
          text: p.text || '',
          tag: p.tag || '随想',
          mood: p.mood || '觉察',
          valence: p.valence || 'neutral',
          created_at: now
        });
      } else if (prop.kind === 'routine') {
        state.routine.push({
          id: genId('r'),
          time_str: p.timeStr || '21:00',
          title: p.title || '日常节律',
          energy: Number(p.energy || 65),
          sort_order: state.routine.length + 1
        });
        state.routine.sort((a, b) => a.time_str.localeCompare(b.time_str));
      } else if (prop.kind === 'habit') {
        state.habits.unshift({
          id: genId('h'),
          name: p.name || '',
          cue: p.cue || '',
          action: p.action || '',
          positive: p.positive === false ? 0 : 1,
          source_quote: p.sourceQuote || '',
          created_at: now
        });
      } else if (prop.kind === 'principle') {
        state.principles.unshift({
          id: genId('p'),
          title: p.title || '',
          description: p.description || '',
          context: p.context || '通用',
          source_quote: p.sourceQuote || '',
          created_at: now
        });
      } else if (prop.kind === 'new_belief') {
        const bId = genId('b');
        state.beliefs.unshift({
          id: bId,
          topic: p.topic || '新信念',
          current_statement: p.statement || '',
          confidence: Number(p.confidence || 80),
          created_at: now,
          updated_at: now,
          revisions: [{ id: genId('br'), belief_id: bId, version_label: `v1 · ${year}`, statement: p.statement || '', trigger_event: p.triggerEvent || '', source_quote: p.sourceQuote || '', created_at: now }]
        });
      } else if (prop.kind === 'belief_revision') {
        const b = state.beliefs.find(x => x.id === p.beliefId) || state.beliefs.find(x => x.topic === p.beliefTopic);
        if (b) {
          b.current_statement = p.statement || b.current_statement;
          b.updated_at = now;
          b.revisions.push({
            id: genId('br'),
            belief_id: b.id,
            version_label: `v${b.revisions.length + 1} · ${year}`,
            statement: p.statement || '',
            trigger_event: p.triggerEvent || '',
            source_quote: p.sourceQuote || '',
            created_at: now
          });
        }
      } else if (prop.kind === 'new_goal') {
        const gId = genId('g');
        state.goals.unshift({
          id: gId,
          title: p.title || '新长期目标',
          horizon: p.horizon || '3年',
          category: p.category || '个人成长',
          current_vision: p.vision || p.title || '',
          progress: 10,
          created_at: now,
          updated_at: now,
          revisions: [{ id: genId('gr'), goal_id: gId, version_label: `v1 · ${year}`, vision: p.vision || p.title || '', change_type: 'created', reason: p.reason || '', source_quote: p.sourceQuote || '', created_at: now }]
        });
      } else if (prop.kind === 'goal_revision') {
        const g = state.goals.find(x => x.id === p.goalId) || state.goals.find(x => x.title === p.goalTitle);
        if (g) {
          g.current_vision = p.vision || g.current_vision;
          g.updated_at = now;
          g.revisions.push({
            id: genId('gr'),
            goal_id: g.id,
            version_label: `v${g.revisions.length + 1} · ${year}`,
            vision: p.vision || '',
            change_type: p.changeType || 'refined',
            reason: p.reason || '',
            source_quote: p.sourceQuote || '',
            created_at: now
          });
        }
      }

      saveState(state);
      if (prop.kind === 'experience') autoSynthesizeRoutine(state, onBackgroundUpdate, true);
      if (prop.kind === 'experience' || prop.kind === 'thought') {
        autoSynthesizeWeeklyDone(state, onBackgroundUpdate, true);
        autoDeepSynthesis(state, onBackgroundUpdate);
      }
      return { state };
    }

    saveState(state);
    return { state };
  },

  deleteItem(collection, id) {
    const state = loadState();
    if (Array.isArray(state[collection])) {
      state[collection] = state[collection].filter(x => x.id !== id);
      saveState(state);
    }
    return { state };
  },

  updateTimelineItem(collection, id, text) {
    const state = loadState();
    const trimmed = String(text || '').trim();
    if (!trimmed) return { state };
    if (collection === 'routine_time') {
      const r = (state.routine || []).find(x => x.id === id);
      if (r) {
        r.time_str = trimmed.slice(0, 5);
        state.routine.sort((a, b) => a.time_str.localeCompare(b.time_str));
        saveState(state);
      }
      return { state };
    }
    if (!Array.isArray(state[collection])) return { state };
    const item = state[collection].find(x => x.id === id);
    if (item) {
      if (collection === 'experiences') item.summary = trimmed;
      else if (collection === 'thoughts') item.text = trimmed;
      else if (collection === 'routine') item.title = trimmed;
      else if (collection === 'weeklyDone') item.text = trimmed;
      saveState(state);
    }
    return { state };
  },

  updateThreadDetail(collection, parentId, detailId, text) {
    const state = loadState();
    const trimmed = String(text || '').trim();
    if (!trimmed || !Array.isArray(state[collection])) return { state };
    const parent = state[collection].find(x => x.id === parentId);
    if (!parent || !Array.isArray(parent.details)) return { state };
    const detail = parent.details.find(d => d.id === detailId);
    if (detail) {
      if (collection === 'experiences') detail.summary = trimmed;
      else detail.text = trimmed;
      saveState(state);
    }
    return { state };
  },

  deleteThreadDetail(collection, parentId, detailId) {
    const state = loadState();
    if (!Array.isArray(state[collection])) return { state };
    const parentIdx = state[collection].findIndex(x => x.id === parentId);
    if (parentIdx === -1) return { state };
    const parent = state[collection][parentIdx];
    if (!Array.isArray(parent.details)) return { state };

    parent.details = parent.details.filter(d => d.id !== detailId);
    if (parent.details.length === 0) {
      state[collection].splice(parentIdx, 1);
    } else if (parent.details.length === 1) {
      const only = parent.details[0];
      if (collection === 'experiences') {
        parent.summary = only.summary || parent.summary;
        if (only.category) parent.category = only.category;
        if (only.occurred_at) parent.occurred_at = only.occurred_at;
      } else {
        parent.text = only.text || parent.text;
        if (only.valence) parent.valence = only.valence;
        if (only.tag) parent.tag = only.tag;
      }
      if (only.created_at) parent.created_at = only.created_at;
      delete parent.details;
      delete parent.started_at;
    } else {
      parent.details.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
      parent.started_at = parent.details[0].created_at || parent.started_at;
      parent.created_at = parent.details[parent.details.length - 1].created_at || parent.created_at;
    }

    saveState(state);
    return { state };
  },

  updateRoutine(id, { timeStr, title, energy }) {
    const state = loadState();
    const r = state.routine.find(x => x.id === id);
    if (r) {
      if (timeStr !== undefined) r.time_str = String(timeStr).trim();
      if (title !== undefined) r.title = String(title).trim();
      if (energy !== undefined) r.energy = Number(energy);
      state.routine.sort((a, b) => a.time_str.localeCompare(b.time_str));
      saveState(state);
    }
    return { state };
  },

  saveSettings({ aiMode, apiBaseUrl, apiModel, apiKey, githubToken }) {
    const state = loadState();
    if (aiMode) state.settings.aiMode = aiMode;
    if (apiBaseUrl !== undefined) state.settings.apiBaseUrl = apiBaseUrl;
    if (apiModel !== undefined) state.settings.apiModel = apiModel;
    if (apiKey !== undefined && apiKey !== '__KEEP__') state.settings.apiKey = apiKey;
    if (githubToken !== undefined && githubToken !== '__KEEP__') {
      const cleaned = cleanToken(githubToken);
      if (cleaned !== state.settings.githubToken) state.settings.gistId = '';
      state.settings.githubToken = cleaned;
    }
    saveState(state, { skipSync: true });
    return { state };
  },

  setSyncListener(fn) {
    onSyncStatusChange = typeof fn === 'function' ? fn : () => {};
  },

  setGoogleDriveSession({ token, email }) {
    const state = loadState();
    state.settings.googleDriveToken = cleanToken(token);
    state.settings.googleEmail = String(email || '').trim();
    saveState(state, { skipSync: true });
    return { state };
  },

  disconnectGoogleDrive() {
    const state = loadState();
    state.settings.googleDriveToken = '';
    state.settings.googleEmail = '';
    saveState(state, { skipSync: true });
    return { state };
  },

  getCloudWorkerBase() {
    return CLOUD_WORKER_BASE;
  },

  async syncNow() {
    const local = loadState();
    if (cleanToken(local.settings?.googleDriveToken)) {
      return pullOrSyncWithGoogleDrive();
    }
    return pullOrSyncWithGist();
  },

  resetEmpty() {
    const prevSettings = loadState().settings;
    const fresh = createEmptyState();
    fresh.settings = prevSettings;
    saveState(fresh);
    return { state: fresh };
  },

  importBackupJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    const current = loadState();
    const merged = {
      ...createEmptyState(),
      ...parsed,
      settings: {
        ...current.settings,
        ...(parsed.settings || {}),
        apiKey: current.settings.apiKey || parsed.settings?.apiKey || ''
      }
    };
    if (!Array.isArray(merged.sessions) || merged.sessions.length === 0) {
      merged.sessions = createEmptyState().sessions;
    }
    saveState(merged);
    return { state: merged };
  },

  exportMarkdown() {
    const s = loadState();
    return [
      `# Meridian · 个人认知与生活模型`,
      `导出时间：${new Date().toLocaleString('zh-CN')}`,
      '',
      `## 经历`,
      ...(s.experiences || []).map(e => `- \`${e.occurred_at}\` ${e.summary}`),
      '',
      `## 思绪`,
      ...(s.thoughts || []).map(t => `- ${t.text}`),
      '',
      `## 日常节律`,
      ...(s.routine || []).map(r => `- \`${r.time_str}\` ${r.title}`),
      '',
      `## 习惯`,
      ...(s.habits || []).map(h => `- **${h.name}**${h.cue ? `（${h.cue}）` : ''}`),
      '',
      `## 原则`,
      ...(s.principles || []).map(p => `- **${p.title}**${p.description ? `：${p.description}` : ''}`),
      '',
      `## 目标`,
      ...(s.goals || []).flatMap(g => [
        `### ${g.title}（${g.horizon}）`,
        ...(g.revisions || []).map(r => `- \`${r.version_label}\` ${r.vision}${r.reason ? ` *(${r.reason})*` : ''}`)
      ]),
      '',
      `## 信念`,
      ...(s.beliefs || []).flatMap(b => [
        `### ${b.topic}`,
        ...(b.revisions || []).map(r => `- \`${r.version_label}\` ${r.statement}${r.trigger_event ? ` *(${r.trigger_event})*` : ''}`)
      ])
    ].join('\n');
  },

  exportJson() {
    const s = loadState();
    // Strip credentials from exported backup for safety
    const safe = { ...s, settings: { ...s.settings, apiKey: '', githubToken: '' } };
    return JSON.stringify(safe, null, 2);
  }
};
