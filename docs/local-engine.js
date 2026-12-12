// Almanac Local Store & Google Drive Sync Engine
const STORAGE_KEY = 'meridian_local_state_v1';
const CLOUD_WORKER_BASE = 'https://almanac-mcp.thalia-almanac.workers.dev';

let syncTimer = null;
let isPushingDrive = false;
let isPullingDrive = false;
let needsAnotherPush = false;
let onSyncStatusChange = () => {};

function createEmptyState() {
  const now = new Date().toISOString();
  return {
    experiences: [],
    thoughts: [],
    routine: [],
    weeklyDone: [],
    habits: [],
    principles: [],
    goals: [],
    beliefs: [],
    meta: { updatedAt: now, lastSyncAt: '' },
    settings: {
      googleDriveToken: '',
      googleEmail: ''
    }
  };
}

function cleanToken(t) {
  return String(t || '').replace(/\s+/g, '');
}

async function readApiError(res) {
  try {
    const data = await res.json();
    const msg = data?.message || data?.error;
    if (msg) return `HTTP ${res.status}: ${msg}`;
  } catch {
    // ignore parse error
  }
  return `HTTP ${res.status}`;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh = createEmptyState();
      saveState(fresh, { skipSync: true });
      return fresh;
    }
    const parsed = JSON.parse(raw);
    const base = createEmptyState();
    return {
      ...base,
      ...parsed,
      meta: { ...base.meta, ...(parsed.meta || {}) },
      settings: { ...base.settings, ...(parsed.settings || {}) }
    };
  } catch {
    const fresh = createEmptyState();
    saveState(fresh, { skipSync: true });
    return fresh;
  }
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
  }
}

function buildCloudPayload(state) {
  return JSON.stringify(
    {
      ...state,
      settings: {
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

  if (isPushingDrive) {
    needsAnotherPush = true;
    return null;
  }

  isPushingDrive = true;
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
    if (!res.ok) throw new Error(await readApiError(res));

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
    isPushingDrive = false;
    if (needsAnotherPush) {
      needsAnotherPush = false;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        pushStateToGoogleDrive().catch(() => {});
      }, 4000);
    }
  }
}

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
    if (!res.ok) throw new Error(await readApiError(res));
    const data = await res.json();
    const remoteState = data?.state || null;

    const localHasData =
      local.experiences.length > 0 ||
      local.thoughts.length > 0 ||
      local.beliefs.length > 0 ||
      local.goals.length > 0 ||
      local.weeklyDone.length > 0;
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

export const LocalEngine = {
  getState() {
    return loadState();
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
    return pullOrSyncWithGoogleDrive();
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
        googleDriveToken: current.settings.googleDriveToken || '',
        googleEmail: current.settings.googleEmail || ''
      }
    };
    saveState(merged);
    return { state: merged };
  },

  exportMarkdown() {
    const s = loadState();
    return [
      `# Almanac · 个人历书与认知演化`,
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
    const safe = {
      ...s,
      settings: { googleDriveToken: '', googleEmail: '' }
    };
    return JSON.stringify(safe, null, 2);
  }
};
