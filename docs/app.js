import { LocalEngine } from './local-engine.js';

let appState = LocalEngine.getState();
let currentTab = 'mirror';
let activeSessionId = appState.sessions?.[0]?.id || null;
let modelTab = 'habits';
let timelineFilter = null; // null = recent, or 'YYYY-MM'
let timelinePickerYear = new Date().getFullYear();
let timelineLimit = 10;
let timelineFocus = 'both'; // 'both' | 'experience' | 'thought'

const changeTypeMap = {
  created: '初次确立',
  refined: '方向深化',
  pivoted: '战略转向',
  achieved: '阶段达成',
  abandoned: '主动放下'
};

const propLabel = {
  experience: '经历',
  thought: '思绪',
  routine: '日常节律',
  belief_revision: '信念更新',
  new_belief: '新信念',
  goal_revision: '目标演变',
  new_goal: '新目标',
  principle: '原则',
  habit: '习惯'
};

const THINKING_HTML = `
  <span class="thinking-logo" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9" stroke="var(--accent)" stroke-width="1.8" stroke-dasharray="14 8" stroke-linecap="round" />
      <circle class="core" cx="12" cy="12" r="3.2" fill="var(--accent)" />
    </svg>
  </span>
  <span>思考中…</span>
`;

function getGreetingText() {
  const h = new Date().getHours();
  return h < 6 ? '夜深了' : h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
}

function formatLocalTime(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr || '').slice(5, 16).replace('T', ' ');
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg) {
  const c = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  c.appendChild(el);
  setTimeout(() => el.remove(), 2800);
}

// Theme
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.getElementById('theme-color-meta');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0e1015' : '#fafafa');
}
const savedTheme = localStorage.getItem('meridian_theme') || 'light';
applyTheme(savedTheme);
document.getElementById('theme-toggle').addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  localStorage.setItem('meridian_theme', next);
});

// Top Navigation
document.querySelectorAll('.nav-link').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.nav-link').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
  if (tab === 'explore') renderModelList();
}

function setModelTab(tab) {
  modelTab = tab;
  ['habits', 'principles', 'goals', 'beliefs'].forEach(t => {
    document.getElementById(`model-tab-${t}`)?.classList.toggle('active', t === tab);
  });
  renderModelList();
}

// Custom Session Dropdown
function toggleSessionMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('session-menu');
  const trigger = document.getElementById('session-trigger');
  const isHidden = menu.classList.contains('hidden');
  menu.classList.toggle('hidden', !isHidden);
  trigger.classList.toggle('open', isHidden);
}

function closeSessionMenu() {
  document.getElementById('session-menu')?.classList.add('hidden');
  document.getElementById('session-trigger')?.classList.remove('open');
  document.getElementById('timeline-filter-menu')?.classList.add('hidden');
  document.getElementById('timeline-filter-trigger')?.classList.remove('open');
}

function toggleTimelineFilter(e) {
  e.stopPropagation();
  const menu = document.getElementById('timeline-filter-menu');
  const trigger = document.getElementById('timeline-filter-trigger');
  const isHidden = menu.classList.contains('hidden');
  closeSessionMenu();
  menu.classList.toggle('hidden', !isHidden);
  trigger.classList.toggle('open', isHidden);
}

function shiftTimelineYear(delta) {
  timelinePickerYear += delta;
  renderMirror();
}

function selectTimelineFilter(val) {
  timelineFilter = timelineFilter === val ? null : val;
  timelineLimit = 10;
  closeSessionMenu();
  renderMirror();
}

function loadMoreTimeline() {
  timelineLimit += 15;
  renderMirror();
}

function collapseTimeline() {
  timelineLimit = 10;
  renderMirror();
  document.querySelector('.dual-timeline-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

document.addEventListener('click', closeSessionMenu);

function selectSession(id) {
  activeSessionId = id;
  closeSessionMenu();
  renderChat();
}

function createNewSession() {
  const data = LocalEngine.createSession('新对话');
  appState = data.state;
  activeSessionId = data.id;
  closeSessionMenu();
  renderAll();
  document.getElementById('chat-input')?.focus();
}

function deleteCurrentSession() {
  if (!activeSessionId) return;
  if (!confirm('删除当前对话？（已采纳的个人模型数据不会丢失）')) return;
  const data = LocalEngine.deleteSession(activeSessionId);
  appState = data.state;
  activeSessionId = appState.sessions?.[0]?.id || null;
  closeSessionMenu();
  renderAll();
  toast('已删除对话');
}

// Auto-growing Gemini/GPT-style Chat Input (ignore IME composition Enter)
const chatInputEl = document.getElementById('chat-input');
const chatSendBtnEl = document.getElementById('chat-send-btn');

function syncComposerHeight() {
  if (!chatInputEl) return;
  chatInputEl.style.height = 'auto';
  chatInputEl.style.height = Math.min(chatInputEl.scrollHeight, 132) + 'px';
  chatSendBtnEl?.classList.toggle('ready', chatInputEl.value.trim().length > 0);
}

chatInputEl?.addEventListener('input', syncComposerHeight);
chatInputEl?.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  const isDesktop = window.matchMedia('(hover: hover)').matches;
  if (isDesktop && e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendChatMessage();
  }
});

async function sendChatMessage() {
  const input = document.getElementById('chat-input');
  const btn = document.getElementById('chat-send-btn');
  const chatBox = document.getElementById('chat-messages');
  const content = input.value.trim();
  if (!content) return;
  input.value = '';
  syncComposerHeight();

  const curSessionId = activeSessionId || appState.sessions[0]?.id;
  const existingMsgs = appState.chatMessages.filter(m => m.session_id === curSessionId);
  if (existingMsgs.length === 0) chatBox.innerHTML = '';

  const userRow = document.createElement('div');
  userRow.className = 'msg-row user';
  userRow.innerHTML = `<div class="msg-bubble">${esc(content)}</div>`;
  chatBox.appendChild(userRow);

  const aiRow = document.createElement('div');
  aiRow.className = 'msg-row assistant';
  const aiBubble = document.createElement('div');
  aiBubble.className = 'msg-bubble thinking';
  aiBubble.innerHTML = THINKING_HTML;
  aiRow.appendChild(aiBubble);
  chatBox.appendChild(aiRow);
  chatBox.scrollTop = chatBox.scrollHeight;

  btn.disabled = true;
  btn.classList.add('sending');
  let startedStreaming = false;

  try {
    const result = await LocalEngine.streamChat(content, curSessionId, {
      onThinking: () => {},
      onChunk: text => {
        if (!startedStreaming) {
          startedStreaming = true;
          aiBubble.classList.remove('thinking');
          aiBubble.textContent = '';
        }
        aiBubble.textContent += text;
        chatBox.scrollTop = chatBox.scrollHeight;
      },
      onBackgroundUpdate: latestState => {
        appState = latestState;
        renderAll();
      }
    });
    activeSessionId = result.sessionId;
    appState = result.state;
    renderAll();
    if (result.engine === 'local_fallback' && result.warning) {
      toast(`调用失败：${result.warning}`);
    } else if (result.count > 0) {
      toast(`从对话中提炼了 ${result.count} 条待确认更新`);
    }
  } catch (err) {
    aiBubble.classList.remove('thinking');
    aiBubble.textContent = '发送失败：' + err.message;
  } finally {
    btn.disabled = false;
    btn.classList.remove('sending');
    syncComposerHeight();
    chatBox.scrollTop = chatBox.scrollHeight;
  }
}

async function handleFileImport(event) {
  const fileList = Array.from(event.target.files || []);
  if (!fileList.length) return;
  const files = await Promise.all(
    fileList.map(
      f =>
        new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve({ name: f.name, content: String(reader.result || '') });
          reader.readAsText(f);
        })
    )
  );
  toast('正在解析笔记…');
  const res = await LocalEngine.importFiles(files);
  appState = res.state;
  event.target.value = '';
  renderAll();
  toast(`已导入 ${res.importedFiles} 篇笔记，提炼 ${res.totalProposals} 条更新`);
}

// Renderers
function renderAll() {
  if (!activeSessionId || !appState.sessions.some(s => s.id === activeSessionId)) {
    activeSessionId = appState.sessions[0]?.id || null;
  }
  document.getElementById('nav-proposal-dot')?.classList.toggle('hidden', appState.proposals.length === 0);
  if (document.getElementById('chat-messages')) renderChat();
  renderMirror();
  renderModelList();
  renderSettingsFields();
}

function renderChat() {
  const s = appState;
  const sessions = s.sessions || [];
  const currentSess = sessions.find(sess => sess.id === activeSessionId) || sessions[0];
  document.getElementById('session-current-title').textContent = currentSess ? currentSess.title : '日常对话';

  const chatBox = document.getElementById('chat-messages');
  const msgs = (s.chatMessages || []).filter(m => m.session_id === activeSessionId);

  const optionsHtml = sessions
    .map(
      sess => `
      <button class="session-option ${sess.id === activeSessionId ? 'active' : ''}" onclick="selectSession('${sess.id}')">
        <span class="session-option-title">${esc(sess.title)}</span>
        ${sess.id === activeSessionId ? '<span class="session-check">✓</span>' : ''}
      </button>`
    )
    .join('');

  const actions = [];
  if (msgs.length > 0) actions.push(`<button class="session-action-btn" onclick="createNewSession()">+ 新对话</button>`);
  if (msgs.length > 0 || sessions.length > 1) actions.push(`<button class="session-action-btn danger" onclick="deleteCurrentSession()">删除当前对话</button>`);

  document.getElementById('session-menu').innerHTML =
    optionsHtml + (actions.length ? `<div class="session-menu-divider"></div>${actions.join('')}` : '');

  chatBox.innerHTML = msgs.length
    ? msgs
        .map(
          m => `
      <div class="msg-row ${m.role === 'user' ? 'user' : 'assistant'}">
        <div class="msg-bubble">${esc(m.content)}</div>
      </div>`
        )
        .join('')
    : `<div class="empty-greeting">${esc(getGreetingText())}</div>`;
  chatBox.scrollTop = chatBox.scrollHeight;

  const tray = document.getElementById('proposals-tray');
  const list = document.getElementById('proposals-list');
  document.getElementById('proposal-count').textContent = s.proposals.length ? `${s.proposals.length} 条` : '';

  if (s.proposals.length === 0) {
    tray.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  tray.classList.remove('hidden');
  list.innerHTML = s.proposals
    .map(pr => {
      const p = pr.payload || {};
      let prefix = '';
      let editableText = '';
      if (pr.kind === 'experience') {
        prefix = p.occurredAt ? `${p.occurredAt} · ` : '';
        editableText = p.summary || '';
      } else if (pr.kind === 'thought') {
        editableText = p.text || '';
      } else if (pr.kind === 'routine') {
        prefix = p.timeStr ? `${p.timeStr} · ` : '';
        editableText = p.title || '';
      } else if (pr.kind === 'belief_revision') {
        prefix = `「${p.beliefTopic}」→ `;
        editableText = p.statement || '';
      } else if (pr.kind === 'new_belief') {
        prefix = `「${p.topic}」`;
        editableText = p.statement || '';
      } else if (pr.kind === 'goal_revision') {
        prefix = `「${p.goalTitle}」→ `;
        editableText = p.vision || '';
      } else if (pr.kind === 'new_goal') {
        prefix = `[${p.horizon || '长期'}] ${p.title}：`;
        editableText = p.vision || p.title || '';
      } else if (pr.kind === 'principle') {
        editableText = p.title || '';
      } else if (pr.kind === 'habit') {
        editableText = p.name || '';
      }

      return `
      <div class="tray-item">
        <div class="tray-item-text">
          <span class="muted text-xs" style="margin-right:8px;">${propLabel[pr.kind] || pr.kind}</span>${prefix ? `<span class="muted text-xs">${esc(prefix)}</span>` : ''}<span id="prop-text-${pr.id}" class="tray-editable" contenteditable="true" spellcheck="false">${esc(editableText)}</span>
          ${p.sourceQuote ? `<div class="tray-quote">原文：“${esc(p.sourceQuote)}”</div>` : ''}
        </div>
        <div class="row-gap" style="flex-shrink:0;">
          <button class="link-btn" style="color:var(--accent);" onclick="resolveProposal('${pr.id}','accept')">采纳</button>
          <button class="link-btn" onclick="resolveProposal('${pr.id}','dismiss')">忽略</button>
        </div>
      </div>`;
    })
    .join('');
}

function getItemMonthKey(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym) {
  const [y, m] = ym.split('-');
  return `${y} 年 ${Number(m)} 月`;
}

function getThoughtValence(t) {
  if (t?.valence === 'positive' || t?.valence === 'negative' || t?.valence === 'neutral') {
    return t.valence;
  }
  const text = String(t?.text || '');
  if (/最好是.*而不是|转化为具体|想改变.*心态|不再.*自我攻击|理清|想通/.test(text)) {
    return 'positive';
  }
  if (/焦虑|烦躁|失败|平庸|难受|委屈|迷茫|卡住|沮丧|抑郁|内耗|压力|讨厌|崩溃|疲惫|虚度|不够|不确定|害怕|担心|自责|自我攻击|打压|怀疑/.test(text)) {
    return 'negative';
  }
  if (/喜欢|精彩|开心|高兴|满足|治愈|轻松|舒坦|温柔|灯塔|突破|底气|期待|珍惜|充实|热爱|欣赏/.test(text)) {
    return 'positive';
  }
  return 'neutral';
}

function getExpCategoryKey(cat) {
  const s = String(cat || '');
  if (/工作|学习|职业|项目|创作/.test(s)) return 'work';
  if (/健康|运动|睡眠|身体/.test(s)) return 'health';
  if (/饮食|吃|餐|美食/.test(s)) return 'food';
  if (/关系|社交|朋友|家人|恋/.test(s)) return 'rel';
  return 'life';
}

function getDayBucket(isoStr) {
  if (!isoStr) return '更早';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '更早';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfItem = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((startOfToday - startOfItem) / 86400000);
  if (diffDays <= 0) return '今天';
  if (diffDays === 1) return '昨天';
  return '更早';
}

function formatBucketTime(isoStr, fallbackMeta, bucket) {
  const full = fallbackMeta || formatLocalTime(isoStr);
  if (bucket === '今天' || bucket === '昨天') {
    const m = String(full).match(/(\d{2}:\d{2})$/);
    if (m) return m[1];
  }
  return full;
}

function extractHHMM(isoStr, fallbackMeta) {
  const full = formatLocalTime(isoStr) || fallbackMeta || '';
  const m = String(full).match(/(\d{2}:\d{2})$/);
  return m ? m[1] : full;
}

function formatBucketTimeRange(startedAt, createdAt, fallbackMeta, bucket) {
  const endStr = formatBucketTime(createdAt, fallbackMeta, bucket);
  if (!startedAt) return endStr;
  const startHHMM = extractHHMM(startedAt, '');
  const endHHMM = extractHHMM(createdAt, fallbackMeta);
  if (!startHHMM || !endHHMM || startHHMM === endHHMM) return endStr;
  if (bucket === '今天' || bucket === '昨天') {
    return `${startHHMM} – ${endHHMM}`;
  }
  return `${endStr.replace(/\d{2}:\d{2}$/, '').trim()} ${startHHMM} – ${endHHMM}`.trim();
}

const expandedThreads = new Set();

function toggleThread(id) {
  const panel = document.querySelector(`[data-thread-panel="${id}"]`);
  const icon = document.querySelector(`[data-thread-icon="${id}"]`);
  const willOpen = !expandedThreads.has(id);
  if (willOpen) expandedThreads.add(id);
  else expandedThreads.delete(id);
  if (panel) panel.classList.toggle('open', willOpen);
  if (icon) icon.classList.toggle('open', willOpen);
}

function startDetailEdit(el, collection, parentId, detailId) {
  if (!el || el.isContentEditable) return;
  const wrap = el.closest('.swipe-wrap');
  if (wrap?.classList.contains('swiped')) {
    wrap.classList.remove('swiped');
    return;
  }
  const orig = el.textContent;
  el.contentEditable = 'true';
  el.spellcheck = false;
  el.focus();

  try {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {}

  let done = false;
  const finish = save => {
    if (done) return;
    done = true;
    el.contentEditable = 'false';
    el.removeAttribute('contenteditable');
    el.removeEventListener('blur', onBlur);
    el.removeEventListener('keydown', onKeyDown);
    const next = save ? el.textContent.replace(/\s+/g, ' ').trim() : orig;
    const finalText = next || orig;
    el.textContent = finalText;
    if (save && finalText !== orig) {
      const res = LocalEngine.updateThreadDetail(collection, parentId, detailId, finalText);
      appState = res.state;
      toast('已保存');
    }
  };

  const onBlur = () => finish(true);
  const onKeyDown = e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      el.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  };

  el.addEventListener('blur', onBlur);
  el.addEventListener('keydown', onKeyDown);
}

function deleteDetailItem(collection, parentId, detailId) {
  const res = LocalEngine.deleteThreadDetail(collection, parentId, detailId);
  appState = res.state;
  renderAll();
  toast('已删除');
}

const CHEVRON_SVG = `<svg class="thread-chevron" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5L6 7.5L9 4.5"/></svg>`;

const TRASH_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;

function startInlineEdit(el, collection, id) {
  if (!el || el.isContentEditable) return;
  const wrap = el.closest('.swipe-wrap');
  if (wrap?.classList.contains('swiped')) {
    wrap.classList.remove('swiped');
    return;
  }
  const orig = el.textContent;
  el.contentEditable = 'true';
  el.spellcheck = false;
  el.focus();

  // Place caret at end without shifting layout
  try {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {}

  let done = false;
  const finish = save => {
    if (done) return;
    done = true;
    el.contentEditable = 'false';
    el.removeAttribute('contenteditable');
    el.removeEventListener('blur', onBlur);
    el.removeEventListener('keydown', onKeyDown);
    const next = save ? el.textContent.replace(/\s+/g, ' ').trim() : orig;
    const finalText = next || orig;
    el.textContent = finalText;
    if (save && finalText !== orig) {
      const res = LocalEngine.updateTimelineItem(collection, id, finalText);
      appState = res.state;
      toast('已保存');
    }
  };

  const onBlur = () => finish(true);
  const onKeyDown = e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      el.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  };

  el.addEventListener('blur', onBlur);
  el.addEventListener('keydown', onKeyDown);
}

function toggleTimelineFocus(target) {
  timelineFocus = timelineFocus === target ? 'both' : target;
  timelineLimit = 10;
  renderMirror();
}

function renderMirror() {
  const body = document.getElementById('dual-timeline-body');
  const moreWrap = document.getElementById('timeline-more-wrap');
  const allItems = [
    ...(appState.experiences || []).map(e => ({
      kind: 'experience',
      id: e.id,
      text: e.summary,
      catKey: getExpCategoryKey(e.category),
      meta: e.occurred_at,
      startedAt: e.started_at || '',
      details: Array.isArray(e.details) && e.details.length > 1 ? e.details : null,
      dayBucket: getDayBucket(e.created_at),
      monthKey: getItemMonthKey(e.created_at),
      sortKey: e.created_at || ''
    })),
    ...(appState.thoughts || []).map(t => ({
      kind: 'thought',
      id: t.id,
      text: t.text,
      valence: getThoughtValence(t),
      meta: formatLocalTime(t.created_at),
      startedAt: t.started_at || '',
      details: Array.isArray(t.details) && t.details.length > 1 ? t.details : null,
      dayBucket: getDayBucket(t.created_at),
      monthKey: getItemMonthKey(t.created_at),
      sortKey: t.created_at || ''
    }))
  ].sort((a, b) => b.sortKey.localeCompare(a.sortKey));

  // Build 4x3 Year + Month picker (no extra text/buttons)
  const monthsWithData = new Set(allItems.map(it => it.monthKey).filter(Boolean));
  const triggerEl = document.getElementById('timeline-filter-trigger');
  const menuEl = document.getElementById('timeline-filter-menu');
  if (triggerEl) triggerEl.classList.toggle('filtered', Boolean(timelineFilter));
  if (menuEl) {
    const cells = Array.from({ length: 12 }, (_, i) => {
      const key = `${timelinePickerYear}-${String(i + 1).padStart(2, '0')}`;
      const has = monthsWithData.has(key);
      const active = timelineFilter === key;
      return `<button class="month-cell ${active ? 'active' : ''}" ${has ? `onclick="selectTimelineFilter('${key}')"` : 'disabled'}>${i + 1}月</button>`;
    }).join('');
    menuEl.innerHTML = `
      <div class="month-picker-head">
        <button class="month-picker-nav" onclick="shiftTimelineYear(-1)">‹</button>
        <span class="month-picker-year">${timelinePickerYear}</span>
        <button class="month-picker-nav" onclick="shiftTimelineYear(1)">›</button>
      </div>
      <div class="month-grid">${cells}</div>
    `;
  }

  const expBtn = document.getElementById('timeline-col-exp');
  const thBtn = document.getElementById('timeline-col-thought');
  if (expBtn) {
    expBtn.classList.toggle('dimmed', timelineFocus === 'thought');
    expBtn.classList.toggle('focused', timelineFocus === 'experience');
  }
  if (thBtn) {
    thBtn.classList.toggle('dimmed', timelineFocus === 'experience');
    thBtn.classList.toggle('focused', timelineFocus === 'thought');
  }

  let filtered = timelineFilter ? allItems.filter(it => it.monthKey === timelineFilter) : allItems;
  if (timelineFocus !== 'both') {
    filtered = filtered.filter(it => it.kind === timelineFocus);
  }
  const visible = filtered.slice(0, timelineLimit);
  const remaining = filtered.length - visible.length;

  body.classList.toggle('mode-single', timelineFocus !== 'both');

  let lastBucket = '';
  body.innerHTML = visible.length
    ? visible
        .map(it => {
          const col = it.kind === 'experience' ? 'experiences' : 'thoughts';
          const isThread = Boolean(it.details && it.details.length > 1);
          const isThreadOpen = isThread && expandedThreads.has(it.id);
          const delBtn = `<button class="link-btn dual-entry-del" onclick="event.stopPropagation();deleteItem('${col}','${it.id}')">删除</button>`;
          const swipeAction = `<div class="swipe-actions"><button class="swipe-del-icon" aria-label="删除" onclick="event.stopPropagation();deleteItem('${col}','${it.id}')">${TRASH_SVG}</button></div>`;
          const timeStr = isThread
            ? formatBucketTimeRange(it.startedAt || it.details[0]?.created_at, it.sortKey, it.meta, it.dayBucket)
            : formatBucketTime(it.sortKey, it.meta, it.dayBucket);
          const vClass = it.kind === 'thought' ? ` thought-${it.valence || 'neutral'}` : ` exp-${it.catKey || 'life'}`;
          const dotCls =
            (it.kind === 'experience' ? `exp exp-${it.catKey || 'life'}` : `thought thought-${it.valence || 'neutral'}`) +
            (isThread ? ' is-thread' : '');
          const textHtml = `<div class="dual-entry-text${isThread ? ' is-summary' : ''}" onclick="startInlineEdit(this,'${col}','${it.id}')">${esc(it.text)}</div>`;

          let threadMetaExtra = '';
          let submenuHtml = '';
          if (isThread) {
            const arcDotsHtml =
              it.kind === 'thought'
                ? `<span class="thread-arc-dots" onclick="event.stopPropagation();toggleThread('${it.id}')">${it.details
                    .map(d => `<span class="arc-dot thought-${getThoughtValence(d)}"></span>`)
                    .join('')}</span>`
                : '';
            const toggleBtn = `<button type="button" class="link-btn thread-toggle" aria-label="展开或收起细节" onclick="event.stopPropagation();toggleThread('${it.id}')"><span data-thread-icon="${it.id}" class="thread-chevron-wrap${isThreadOpen ? ' open' : ''}">${CHEVRON_SVG}</span></button>`;
            threadMetaExtra = `${arcDotsHtml}${toggleBtn}`;

            const detailRows = it.details
              .map(d => {
                const dText = it.kind === 'experience' ? d.summary || '' : d.text || '';
                const dDotCls =
                  it.kind === 'experience'
                    ? `exp-${getExpCategoryKey(d.category)}`
                    : `thought-${getThoughtValence(d)}`;
                const dTime = extractHHMM(d.created_at, d.occurred_at);
                const dSwipeAction = `<div class="swipe-actions"><button class="swipe-del-icon" aria-label="删除" onclick="event.stopPropagation();deleteDetailItem('${col}','${it.id}','${d.id}')">${TRASH_SVG}</button></div>`;
                return `<div class="swipe-wrap thread-detail-swipe">${dSwipeAction}<div class="thread-detail-row"><span class="thread-detail-dot ${dDotCls}"></span><div class="thread-detail-body"><div class="thread-detail-text" onclick="event.stopPropagation();startDetailEdit(this,'${col}','${it.id}','${d.id}')">${esc(
                  dText
                )}</div><div class="thread-detail-meta"><span>${esc(
                  dTime
                )}</span><button type="button" class="link-btn thread-detail-del" onclick="event.stopPropagation();deleteDetailItem('${col}','${it.id}','${d.id}')">删除</button></div></div></div></div>`;
              })
              .join('');

            submenuHtml = `<div data-thread-panel="${it.id}" class="thread-submenu-panel${isThreadOpen ? ' open' : ''}"><div class="thread-submenu-inner"><div class="thread-submenu-tree">${detailRows}</div></div></div>`;
          }

          let breakHtml = '';
          if (it.dayBucket !== lastBucket) {
            lastBucket = it.dayBucket;
            breakHtml = `<div class="timeline-day-break"><span>${it.dayBucket}</span></div>`;
          }

          const swipeCard = `<div class="swipe-wrap${vClass}">${swipeAction}<div class="dual-entry">${textHtml}<div class="dual-entry-meta">${
            timelineFocus !== 'both' || it.kind === 'thought'
              ? `<span>${esc(timeStr)}</span>${threadMetaExtra}${delBtn}`
              : `${delBtn}${threadMetaExtra}<span>${esc(timeStr)}</span>`
          }</div>${submenuHtml}</div></div>`;

          let rowHtml = '';
          if (timelineFocus !== 'both') {
            rowHtml = `<div class="dual-row single"><div class="dual-axis-node"><span class="axis-dot ${dotCls}"></span></div><div class="dual-cell single">${swipeCard}</div></div>`;
          } else if (it.kind === 'experience') {
            rowHtml = `<div class="dual-row"><div class="dual-cell left">${swipeCard}</div><div class="dual-axis-node"><span class="axis-dot ${dotCls}"></span></div><div class="dual-cell right empty"></div></div>`;
          } else {
            rowHtml = `<div class="dual-row"><div class="dual-cell left empty"></div><div class="dual-axis-node"><span class="axis-dot ${dotCls}"></span></div><div class="dual-cell right">${swipeCard}</div></div>`;
          }
          return `${breakHtml}${rowHtml}`;
        })
        .join('')
    : '<div class="muted text-xs" style="text-align:center;padding:20px 0;background:var(--bg);position:relative;z-index:1;">暂无记录</div>';

  const collapseFab = document.getElementById('timeline-collapse-fab');
  const isExpanded = timelineLimit > 10;
  if (collapseFab) {
    collapseFab.classList.toggle('hidden', !isExpanded);
  }

  if (moreWrap) {
    if (remaining > 0) {
      moreWrap.classList.remove('hidden');
      moreWrap.innerHTML = `<button class="link-btn" onclick="loadMoreTimeline()">查看更早</button>`;
    } else {
      moreWrap.classList.add('hidden');
      moreWrap.innerHTML = '';
    }
  }

  document.getElementById('dash-routine').innerHTML = appState.routine.length
    ? appState.routine
        .map(
          r => `
      <div class="swipe-wrap">
        <div class="swipe-actions">
          <button class="swipe-del-icon" aria-label="删除" onclick="event.stopPropagation();deleteItem('routine','${r.id}')">${TRASH_SVG}</button>
        </div>
        <div class="routine-item">
          <div class="routine-left">
            <span class="routine-time" onclick="startInlineEdit(this,'routine_time','${r.id}')">${esc(r.time_str)}</span>
            <span class="routine-title" onclick="startInlineEdit(this,'routine','${r.id}')">${esc(r.title)}</span>
          </div>
          <div class="routine-actions">
            <button class="link-btn danger-text" onclick="deleteItem('routine','${r.id}')">删除</button>
          </div>
        </div>
      </div>`
        )
        .join('')
    : '<div class="muted text-xs">随日常对话和经历积累，AI 会自动归纳出你的日常节律。</div>';

  const doneEl = document.getElementById('dash-weekly-done');
  if (doneEl) {
    const dones = appState.weeklyDone || [];
    if (!dones.length) {
      doneEl.innerHTML = '<div class="muted text-xs">本周推进的具体事项会自动沉淀在这里。</div>';
    } else {
      const catColorKey = cat => {
        const s = String(cat || '生活');
        if (/工作/.test(s)) return 'work';
        if (/创作/.test(s)) return 'create';
        if (/认知|思考|学习/.test(s)) return 'mind';
        if (/健康|运动/.test(s)) return 'health';
        if (/关系|社交/.test(s)) return 'rel';
        return 'life';
      };

      const groupMap = new Map();
      for (const d of dones) {
        const label = String(d.category || '生活').trim() || '生活';
        if (!groupMap.has(label)) {
          groupMap.set(label, { label, key: catColorKey(label), items: [] });
        }
        groupMap.get(label).items.push(d);
      }
      const groups = Array.from(groupMap.values()).sort((a, b) => b.items.length - a.items.length);

      const propBar = `<div class="done-prop-bar">${groups
        .map(g => `<div class="done-prop-seg done-bg-${g.key}" style="flex:${g.items.length};"></div>`)
        .join('')}</div>`;

      const groupsHtml = groups
        .map(g => {
          const beads = g.items.map(() => `<span class="done-bead done-bg-${g.key}"></span>`).join('');
          const rows = g.items
            .map(
              d => `
          <div class="swipe-wrap">
            <div class="swipe-actions">
              <button class="swipe-del-icon" aria-label="删除" onclick="event.stopPropagation();deleteItem('weeklyDone','${d.id}')">${TRASH_SVG}</button>
            </div>
            <div class="routine-item done-group-row">
              <span class="routine-title" onclick="startInlineEdit(this,'weeklyDone','${d.id}')">${esc(d.text)}</span>
              <div class="routine-actions">
                <button class="link-btn danger-text" onclick="deleteItem('weeklyDone','${d.id}')">删除</button>
              </div>
            </div>
          </div>`
            )
            .join('');
          return `
        <div class="done-domain-block">
          <div class="done-domain-head">
            <span class="done-domain-label"><span class="done-domain-dot done-bg-${g.key}"></span>${esc(g.label)}</span>
            <span class="done-beads">${beads}</span>
          </div>
          <div class="done-domain-items done-border-${g.key}">${rows}</div>
        </div>`;
        })
        .join('');

      doneEl.innerHTML = `${propBar}<div class="done-domain-groups">${groupsHtml}</div>`;
    }
  }
}

function renderModelList() {
  const el = document.getElementById('dash-model-list');
  if (!el) return;

  if (modelTab === 'beliefs') {
    el.innerHTML = appState.beliefs.length
      ? appState.beliefs
          .map(b => {
            const revs = [...(b.revisions || [])].reverse();
            if (revs.length <= 1) {
              const r = revs[0] || {};
              const body = r.statement && r.statement !== b.topic ? `<div class="evo-step-text">${esc(r.statement)}</div>` : '';
              return `
          <div class="evo-group">
            <div class="evo-group-head">
              <span class="evo-group-title">${esc(b.topic)}</span>
              <button class="link-btn evo-del" onclick="deleteItem('beliefs','${b.id}')">删除</button>
            </div>
            ${body}
            <div class="evo-step-meta">${esc(formatLocalTime(r.created_at || b.updated_at))}</div>
            ${r.source_quote ? `<div class="evo-quote">“${esc(r.source_quote)}”</div>` : ''}
          </div>`;
            }
            return `
          <div class="evo-group">
            <div class="evo-group-head">
              <span class="evo-group-title">${esc(b.topic)}</span>
              <button class="link-btn evo-del" onclick="deleteItem('beliefs','${b.id}')">删除</button>
            </div>
            <div class="evo-trail">
              ${revs
                .map(
                  (r, idx) => `
                <div class="evo-step ${idx === 0 ? 'current' : 'past'}">
                  <span class="evo-step-dot belief"></span>
                  <div class="evo-step-text">${esc(r.statement)}</div>
                  <div class="evo-step-meta">${esc(formatLocalTime(r.created_at))}</div>
                  ${r.source_quote ? `<div class="evo-quote">“${esc(r.source_quote)}”</div>` : ''}
                </div>`
                )
                .join('')}
            </div>
          </div>`;
          })
          .join('')
      : '<div class="muted text-xs">暂无信念</div>';
  } else if (modelTab === 'goals') {
    el.innerHTML = appState.goals.length
      ? appState.goals
          .map(g => {
            const revs = [...(g.revisions || [])].reverse();
            if (revs.length <= 1) {
              const r = revs[0] || {};
              return `
          <div class="evo-group">
            <div class="evo-group-head">
              <span class="evo-group-title">${esc(g.title)}</span>
              <button class="link-btn evo-del" onclick="deleteItem('goals','${g.id}')">删除</button>
            </div>
            <div class="evo-step-meta">${esc(formatLocalTime(r.created_at || g.updated_at))}</div>
            ${r.source_quote ? `<div class="evo-quote">“${esc(r.source_quote)}”</div>` : ''}
          </div>`;
            }
            return `
          <div class="evo-group">
            <div class="evo-group-head">
              <span class="evo-group-title">${esc(g.title)}</span>
              <button class="link-btn evo-del" onclick="deleteItem('goals','${g.id}')">删除</button>
            </div>
            <div class="evo-trail">
              ${revs
                .map(
                  (r, idx) => `
                <div class="evo-step ${idx === 0 ? 'current' : 'past'}">
                  <span class="evo-step-dot goal"></span>
                  <div class="evo-step-text">${esc(r.vision)}</div>
                  <div class="evo-step-meta">${esc(formatLocalTime(r.created_at))}</div>
                  ${r.source_quote ? `<div class="evo-quote">“${esc(r.source_quote)}”</div>` : ''}
                </div>`
                )
                .join('')}
            </div>
          </div>`;
          })
          .join('')
      : '<div class="muted text-xs">暂无目标</div>';
  } else if (modelTab === 'principles') {
    el.innerHTML = appState.principles.length
      ? `<div class="evo-trail">
          ${appState.principles
            .map(
              p => `
            <div class="evo-step current">
              <span class="evo-step-dot principle"></span>
              <div class="row-between">
                <div class="evo-step-text"><strong>${esc(p.title)}</strong>${p.description && p.description !== p.title ? ` — ${esc(p.description)}` : ''}</div>
                <button class="link-btn evo-del" onclick="deleteItem('principles','${p.id}')">删除</button>
              </div>
              <div class="evo-step-meta">${esc(formatLocalTime(p.created_at))}</div>
              ${p.source_quote ? `<div class="evo-quote">“${esc(p.source_quote)}”</div>` : ''}
            </div>`
            )
            .join('')}
        </div>`
      : '<div class="muted text-xs">暂无原则</div>';
  } else {
    el.innerHTML = appState.habits.length
      ? `<div class="evo-trail">
          ${appState.habits
            .map(
              h => `
            <div class="evo-step current">
              <span class="evo-step-dot habit"></span>
              <div class="row-between">
                <div class="evo-step-text"><strong>${esc(h.name)}</strong></div>
                <button class="link-btn evo-del" onclick="deleteItem('habits','${h.id}')">删除</button>
              </div>
              <div class="evo-step-meta">${h.cue ? `${esc(h.cue)} · ` : ''}${esc(formatLocalTime(h.created_at))}</div>
              ${h.source_quote ? `<div class="evo-quote">“${esc(h.source_quote)}”</div>` : ''}
            </div>`
            )
            .join('')}
        </div>`
      : '<div class="muted text-xs">暂无习惯</div>';
  }
}

// Mutations
function resolveProposal(id, action) {
  const edited = action === 'accept' ? document.getElementById(`prop-text-${id}`)?.innerText?.trim() : null;
  const res = LocalEngine.resolveProposal(id, action, edited, latest => {
    appState = latest;
    renderAll();
  });
  appState = res.state;
  renderAll();
  toast(action === 'accept' ? '已写入个人模型' : '已忽略');
}

function deleteItem(collection, id) {
  const res = LocalEngine.deleteItem(collection, id);
  appState = res.state;
  renderAll();
  toast('已删除');
}

function openRoutineEdit(id) {
  const item = appState.routine.find(r => r.id === id);
  if (!item) return;
  document.getElementById('modal-title').textContent = '编辑日常节律';
  const form = document.getElementById('modal-form');
  form.innerHTML = `
    <label class="field"><span>时间点</span><input name="timeStr" type="text" value="${esc(item.time_str)}" required /></label>
    <label class="field"><span>内容</span><input name="title" type="text" value="${esc(item.title)}" required /></label>
    <label class="field"><span>精力（10-100）</span><input name="energy" type="number" min="10" max="100" value="${item.energy}" /></label>
    <button class="btn-accent" type="submit">保存</button>
  `;
  form.onsubmit = e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const res = LocalEngine.updateRoutine(id, data);
    appState = res.state;
    closeModal();
    renderAll();
    toast('已更新');
  };
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
}

// Settings & Backup
function renderSettingsFields() {
  const st = appState.settings;
  const urlEl = document.getElementById('set-api-url');
  const modelEl = document.getElementById('set-api-model');
  const keyEl = document.getElementById('set-api-key');
  if (urlEl) urlEl.value = st.apiBaseUrl || 'https://api.deepseek.com';
  if (modelEl) modelEl.value = st.apiModel || 'deepseek-flash';
  if (keyEl) keyEl.placeholder = st.apiKey ? '已保存（留空则保持不变）' : '输入你的 DeepSeek / OpenAI API Key';
  const gdOut = document.getElementById('gd-signed-out');
  const gdIn = document.getElementById('gd-signed-in');
  const gdEmail = document.getElementById('gd-email-label');
  const gdLabel = document.getElementById('gd-sync-label');
  if (gdOut && gdIn) {
    const hasGd = Boolean(st.googleDriveToken);
    gdOut.classList.toggle('hidden', hasGd);
    gdIn.classList.toggle('hidden', !hasGd);
    if (gdEmail) gdEmail.textContent = st.googleEmail || 'Google Drive 已连接';
    if (gdLabel) {
      gdLabel.textContent = appState.meta?.lastSyncAt
        ? `已连接 Google Drive · 上次同步 ${formatLocalTime(appState.meta.lastSyncAt)}`
        : '已连接 Google Drive';
    }
  }
  const ghInput = document.getElementById('set-github-token');
  if (ghInput) {
    ghInput.placeholder = st.githubToken ? '已连接私有 Gist（留空保持不变）' : '填入仅含 gist 权限的 GitHub Token';
  }
  const syncLabel = document.getElementById('sync-status-label');
  if (syncLabel) {
    if (!st.githubToken) {
      syncLabel.textContent = '未开启 Gist 同步';
    } else if (appState.meta?.lastSyncAt) {
      syncLabel.textContent = `已连接 · 上次同步 ${formatLocalTime(appState.meta.lastSyncAt)}`;
    } else {
      syncLabel.textContent = '已填 Token · 点击立即同步';
    }
  }
}

function startGoogleLogin() {
  const base = LocalEngine.getCloudWorkerBase();
  const redirect = encodeURIComponent(window.location.origin + window.location.pathname);
  window.location.href = `${base}/auth/google/start?redirect=${redirect}`;
}

let confirmResolver = null;

function openConfirmModal({ title, sub = '', okText = '确认', danger = false }) {
  return new Promise(resolve => {
    confirmResolver = resolve;
    document.getElementById('confirm-title').textContent = title;
    const subEl = document.getElementById('confirm-sub');
    subEl.textContent = sub;
    subEl.classList.toggle('hidden', !sub);
    const okBtn = document.getElementById('confirm-ok-btn');
    okBtn.textContent = okText;
    okBtn.classList.toggle('danger', Boolean(danger));
    document.getElementById('confirm-backdrop').classList.remove('hidden');
  });
}

function closeConfirmModal(accepted) {
  document.getElementById('confirm-backdrop').classList.add('hidden');
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(Boolean(accepted));
  }
}

async function disconnectGoogleDrive() {
  const ok = await openConfirmModal({
    title: '断开 Google Drive 连接？',
    sub: '云端数据仍会保留。',
    okText: '断开'
  });
  if (!ok) return;
  const res = LocalEngine.disconnectGoogleDrive();
  appState = res.state;
  renderAll();
  toast('已断开 Google Drive');
}

async function copyMcpUrl() {
  const token = appState.settings?.googleDriveToken;
  if (!token) return;
  const url = `${LocalEngine.getCloudWorkerBase()}/mcp/${token}`;
  try {
    await navigator.clipboard.writeText(url);
    const btn = document.getElementById('btn-copy-mcp');
    if (btn) {
      btn.textContent = '✓ 已复制';
      btn.classList.add('copied');
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(() => {
        btn.textContent = '复制私有 MCP 链接';
        btn.classList.remove('copied');
      }, 1600);
    }
  } catch {
    prompt('复制下方你的私有 MCP 链接：', url);
  }
}

function openSettingsModal() {
  renderSettingsFields();
  document.getElementById('settings-backdrop').classList.remove('hidden');
}

function closeSettingsModal() {
  document.getElementById('settings-backdrop').classList.add('hidden');
}

async function saveSettings() {
  const keyEl = document.getElementById('set-api-key');
  const urlEl = document.getElementById('set-api-url');
  const modelEl = document.getElementById('set-api-model');
  const key = keyEl ? keyEl.value.trim() : '';
  const ghToken = document.getElementById('set-github-token')?.value.trim() || '';
  const res = LocalEngine.saveSettings({
    aiMode: 'llm',
    apiBaseUrl: urlEl ? (urlEl.value.trim() || 'https://api.deepseek.com') : undefined,
    apiModel: modelEl ? (modelEl.value.trim() || 'deepseek-flash') : undefined,
    apiKey: key || '__KEEP__',
    githubToken: ghToken || '__KEEP__'
  });
  appState = res.state;
  if (keyEl) keyEl.value = '';
  if (document.getElementById('set-github-token')) document.getElementById('set-github-token').value = '';
  closeSettingsModal();
  renderAll();
  toast('设置已保存');
  if (ghToken) {
    triggerManualSync();
  }
}

async function triggerManualSync() {
  if (!appState.settings?.googleDriveToken && !appState.settings?.githubToken) {
    toast('请先登录 Google 或填入 GitHub Token');
    return;
  }
  const label = appState.settings?.googleDriveToken
    ? document.getElementById('gd-sync-label')
    : document.getElementById('sync-status-label');
  if (label) label.textContent = '正在同步…';
  try {
    const res = await LocalEngine.syncNow();
    if (res?.state) {
      appState = res.state;
      activeSessionId = appState.sessions?.[0]?.id || null;
      renderAll();
      toast(res.direction === 'pull' ? '已从云端拉取最新数据' : '已同步至云端');
    }
  } catch (err) {
    if (label) label.textContent = `同步失败：${err.message}`;
    toast('同步失败：' + err.message);
  }
}

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function downloadMarkdown() {
  triggerDownload('almanac-self-model.md', LocalEngine.exportMarkdown(), 'text/markdown;charset=utf-8');
}

function downloadJson() {
  triggerDownload('almanac-backup.json', LocalEngine.exportJson(), 'application/json;charset=utf-8');
}

function importJsonBackup(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const res = LocalEngine.importBackupJson(String(reader.result || '{}'));
      appState = res.state;
      activeSessionId = appState.sessions?.[0]?.id || null;
      closeSettingsModal();
      renderAll();
      toast('备份已导入本机');
    } catch (err) {
      toast('导入失败：' + err.message);
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

async function resetDatabase() {
  const ok = await openConfirmModal({
    title: '清空本机全部数据？',
    sub: '云端备份不受影响。',
    okText: '清空',
    danger: true
  });
  if (!ok) return;
  const res = LocalEngine.resetEmpty();
  appState = res.state;
  activeSessionId = appState.sessions?.[0]?.id || null;
  closeSettingsModal();
  renderAll();
  toast('已清空本机数据');
}

Object.assign(window, {
  switchTab,
  setModelTab,
  toggleSessionMenu,
  toggleTimelineFilter,
  toggleTimelineFocus,
  shiftTimelineYear,
  selectTimelineFilter,
  loadMoreTimeline,
  collapseTimeline,
  startInlineEdit,
  toggleThread,
  startDetailEdit,
  deleteDetailItem,
  selectSession,
  createNewSession,
  deleteCurrentSession,
  sendChatMessage,
  handleFileImport,
  resolveProposal,
  deleteItem,
  openRoutineEdit,
  closeModal,
  openSettingsModal,
  closeSettingsModal,
  closeConfirmModal,
  saveSettings,
  startGoogleLogin,
  disconnectGoogleDrive,
  copyMcpUrl,
  triggerManualSync,
  downloadMarkdown,
  downloadJson,
  importJsonBackup,
  resetDatabase
});

// Register Service Worker for offline iOS PWA support
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

LocalEngine.setSyncListener(status => {
  const el = document.getElementById('sync-status-label');
  const gdEl = document.getElementById('gd-sync-label');
  if (el && status) el.textContent = status;
  if (gdEl && status) gdEl.textContent = status;
});

// Handle Google OAuth callback hash (#gd_token=...&gd_email=...)
let handledOAuthCallback = false;
(() => {
  const hash = window.location.hash || '';
  if (!hash.includes('gd_token=') && !hash.includes('gd_error=')) return;
  const params = new URLSearchParams(hash.slice(1));
  const gdToken = params.get('gd_token');
  const gdEmail = params.get('gd_email') || '';
  const gdError = params.get('gd_error');
  history.replaceState(null, '', window.location.pathname + window.location.search);
  if (gdToken) {
    handledOAuthCallback = true;
    const res = LocalEngine.setGoogleDriveSession({ token: gdToken, email: gdEmail });
    appState = res.state;
    renderAll();
    openSettingsModal();
    triggerManualSync();
  } else if (gdError) {
    toast(`Google 登录未完成：${gdError}`);
  }
})();

// Touch swipe-left to reveal minimalist delete icon across Mirror & Cycle tabs
(() => {
  const swipeRoot = document.querySelector('main.container');
  if (!swipeRoot) return;
  let startX = 0;
  let startY = 0;
  let activeWrap = null;

  swipeRoot.addEventListener('touchstart', e => {
    const wrap = e.target.closest('.swipe-wrap');
    if (!wrap || e.touches.length !== 1) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    activeWrap = wrap;
  }, { passive: true });

  swipeRoot.addEventListener('touchend', e => {
    if (!activeWrap || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (dx < 0) {
        swipeRoot.querySelectorAll('.swipe-wrap.swiped').forEach(w => {
          if (w !== activeWrap) w.classList.remove('swiped');
        });
        activeWrap.classList.add('swiped');
      } else {
        activeWrap.classList.remove('swiped');
      }
    }
    activeWrap = null;
  }, { passive: true });

  document.addEventListener('touchstart', e => {
    if (!e.target.closest('.swipe-wrap')) {
      swipeRoot.querySelectorAll('.swipe-wrap.swiped').forEach(w => w.classList.remove('swiped'));
    }
  }, { passive: true });
})();

renderAll();

// Quietly sync from Private Gist on startup & whenever returning to the app
let lastAutoPullAt = 0;

function quietPullOnFocus() {
  if (!appState.settings?.googleDriveToken && !appState.settings?.githubToken) return;
  const now = Date.now();
  if (now - lastAutoPullAt < 15000) return;
  lastAutoPullAt = now;
  LocalEngine.syncNow()
    .then(res => {
      if (res?.synced && res.direction === 'pull' && res.state) {
        appState = res.state;
        activeSessionId = appState.sessions?.[0]?.id || null;
        renderAll();
      }
    })
    .catch(() => {});
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') quietPullOnFocus();
});

if (!handledOAuthCallback) {
  quietPullOnFocus();
}
