let appState = null;
let currentTab = 'chat';
let activeSessionId = null;
let modelTab = 'habits'; // 'habits' | 'principles' | 'goals' | 'beliefs'
let evoFilter = 'all'; // 'all' | 'belief' | 'goal' | 'principle' | 'habit'
let timelineFilter = null;
let timelinePickerYear = new Date().getFullYear();
let timelineLimit = 10;

const changeTypeMap = {
  created: '初次确立',
  refined: '方向深化',
  pivoted: '战略转向',
  achieved: '阶段达成',
  abandoned: '主动放下'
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

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '请求失败');
  if (data.state) {
    appState = data.state;
    renderAll();
  }
  return data;
}

// Theme
const savedTheme = localStorage.getItem('mirror_theme') || 'dark';
document.documentElement.setAttribute('data-theme', savedTheme);
document.getElementById('theme-toggle').addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('mirror_theme', next);
});

// Top Navigation
document.querySelectorAll('.nav-link').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.nav-link').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
  if (tab === 'explore') renderExplore();
}

function setModelTab(tab) {
  modelTab = tab;
  ['beliefs', 'goals', 'principles', 'habits'].forEach(t => {
    document.getElementById(`model-tab-${t}`)?.classList.toggle('active', t === tab);
  });
  renderModelList();
}

function openModelAddModal() {
  const map = { beliefs: 'belief', goals: 'goal', principles: 'principle', habits: 'habit' };
  openModal(map[modelTab] || 'belief');
}

function setEvoFilter(filter) {
  evoFilter = filter;
  document.querySelectorAll('.chronicle-filters .mini-tab').forEach(b => {
    b.classList.toggle('active', b.dataset.efilter === filter);
  });
  renderExplore();
}

// Session Actions & Custom Dropdown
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
  renderDualTimeline();
}

function selectTimelineFilter(val) {
  timelineFilter = timelineFilter === val ? null : val;
  timelineLimit = 10;
  closeSessionMenu();
  renderDualTimeline();
}

function loadMoreTimeline() {
  timelineLimit += 15;
  renderDualTimeline();
}

document.addEventListener('click', closeSessionMenu);

function selectSession(id) {
  activeSessionId = id;
  closeSessionMenu();
  renderChat();
}

async function createNewSession() {
  const data = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title: '新对话' }) });
  activeSessionId = data.id;
  renderChat();
  document.getElementById('chat-input')?.focus();
}

async function deleteCurrentSession() {
  if (!activeSessionId) return;
  if (!confirm('删除当前对话？（已采纳的个人模型数据不会丢失）')) return;
  await api(`/api/sessions/${activeSessionId}`, { method: 'DELETE' });
  activeSessionId = appState?.sessions?.[0]?.id || null;
  renderChat();
  toast('已删除对话');
}

document.getElementById('chat-input').addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendChatMessage();
  }
});

async function sendChatMessage(presetText = null) {
  const input = document.getElementById('chat-input');
  const btn = document.getElementById('chat-send-btn');
  const chatBox = document.getElementById('chat-messages');
  const content = (presetText ?? input.value).trim();
  if (!content) return;
  if (presetText === null) input.value = '';

  const curSessionId = activeSessionId || appState?.sessions?.[0]?.id;
  const existingMsgs = (appState?.chatMessages || []).filter(m => m.session_id === curSessionId);
  if (existingMsgs.length === 0) {
    chatBox.innerHTML = '';
  }

  // 1. Optimistically render user message + live assistant thinking bubble immediately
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
  btn.textContent = '…';
  let startedStreaming = false;

  try {
    const res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, sessionId: curSessionId })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const parts = sseBuf.split('\n\n');
      sseBuf = parts.pop() || '';

      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data:')) continue;
        const evt = JSON.parse(line.slice(5).trim());
        if (evt.type === 'thinking' && !startedStreaming) {
          // Keep existing animated THINKING_HTML intact so CSS spin never resets
        } else if (evt.type === 'chunk') {
          if (!startedStreaming) {
            startedStreaming = true;
            aiBubble.classList.remove('thinking');
            aiBubble.textContent = '';
          }
          aiBubble.textContent += evt.text;
          chatBox.scrollTop = chatBox.scrollHeight;
        } else if (evt.type === 'done') {
          if (evt.sessionId) activeSessionId = evt.sessionId;
          if (evt.state) {
            appState = evt.state;
            renderAll();
          }
          if (evt.engine === 'local_fallback') {
            toast(`外部模型调用失败（${evt.warning || '网络或配置错误'}），已临时回退到本地模式`);
          } else if (evt.count > 0) {
            toast(`从对话中提炼了 ${evt.count} 条待确认更新`);
          }
        }
      }
    }
  } catch (err) {
    aiBubble.classList.remove('thinking');
    aiBubble.textContent = '发送失败：' + err.message;
    toast('发送失败：' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '发送';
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
  const data = await api('/api/import', { method: 'POST', body: JSON.stringify({ files }) });
  event.target.value = '';
  toast(`已导入 ${data.importedFiles} 篇笔记，生成 ${data.totalProposals} 条待确认更新`);
}

// Render All
function renderAll() {
  if (!appState) return;
  if (!activeSessionId || !appState.sessions?.some(s => s.id === activeSessionId)) {
    activeSessionId = appState.sessions?.[0]?.id || null;
  }

  document.getElementById('nav-proposal-dot').classList.toggle('hidden', appState.proposals.length === 0);
  renderChat();
  renderToday();
  renderExplore();
  renderSettingsFields();
}

function renderToday() {
  const s = appState;

  renderModelList();

  // Routine Portrait (no checkboxes, pure typical-day observation)
  document.getElementById('dash-routine').innerHTML = s.routine.length
    ? s.routine
        .map(
          r => `
      <div class="routine-item">
        <div class="routine-left">
          <span class="routine-time">${esc(r.time_str)}</span>
          <span class="routine-title">${esc(r.title)}</span>
        </div>
        <div class="routine-actions">
          <button class="link-btn" onclick="openModal('routine_edit', '${r.id}')">编辑</button>
          <button class="link-btn danger-text" onclick="deleteRoutine('${r.id}')">删除</button>
        </div>
      </div>`
        )
        .join('')
    : '<div class="muted text-xs">随日常对话和经历积累，AI 会自动归纳出你的日常节律。</div>';

  renderDualTimeline();
}

function renderModelList() {
  if (!appState) return;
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
              <button class="link-btn evo-del" onclick="deleteModelItem('beliefs','${b.id}')">删除</button>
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
              <button class="link-btn evo-del" onclick="deleteModelItem('beliefs','${b.id}')">删除</button>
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
              <button class="link-btn evo-del" onclick="deleteModelItem('goals','${g.id}')">删除</button>
            </div>
            <div class="evo-step-meta">${esc(formatLocalTime(r.created_at || g.updated_at))}</div>
            ${r.source_quote ? `<div class="evo-quote">“${esc(r.source_quote)}”</div>` : ''}
          </div>`;
            }
            return `
          <div class="evo-group">
            <div class="evo-group-head">
              <span class="evo-group-title">${esc(g.title)}</span>
              <button class="link-btn evo-del" onclick="deleteModelItem('goals','${g.id}')">删除</button>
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
                <button class="link-btn evo-del" onclick="deleteModelItem('principles','${p.id}')">删除</button>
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
                <button class="link-btn evo-del" onclick="deleteModelItem('habits','${h.id}')">删除</button>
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

function getItemMonthKey(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym) {
  const [y, m] = ym.split('-');
  return `${y} 年 ${Number(m)} 月`;
}

function renderDualTimeline() {
  if (!appState) return;
  const body = document.getElementById('dual-timeline-body');
  const moreWrap = document.getElementById('timeline-more-wrap');
  const allItems = [
    ...(appState.experiences || []).map(e => ({
      kind: 'experience',
      id: e.id,
      text: e.summary,
      meta: e.occurred_at,
      monthKey: getItemMonthKey(e.created_at),
      sortKey: e.created_at || ''
    })),
    ...(appState.thoughts || []).map(t => ({
      kind: 'thought',
      id: t.id,
      text: t.text,
      meta: formatLocalTime(t.created_at),
      monthKey: getItemMonthKey(t.created_at),
      sortKey: t.created_at || ''
    }))
  ].sort((a, b) => b.sortKey.localeCompare(a.sortKey));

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

  const filtered = timelineFilter ? allItems.filter(it => it.monthKey === timelineFilter) : allItems;
  const visible = filtered.slice(0, timelineLimit);
  const remaining = filtered.length - visible.length;

  if (!visible.length) {
    body.innerHTML = '<div class="muted text-xs" style="text-align:center;padding:20px 0;background:var(--bg);position:relative;z-index:1;">暂无记录</div>';
    if (moreWrap) moreWrap.classList.add('hidden');
    return;
  }

  body.innerHTML = visible
    .map(it => {
      const delBtn = `<button class="link-btn dual-entry-del" onclick="${it.kind === 'experience' ? `deleteExperience('${it.id}')` : `deleteThought('${it.id}')`}">删除</button>`;
      const metaHtml = it.kind === 'experience'
        ? `${delBtn}<span>${esc(it.meta)}</span>`
        : `<span>${esc(it.meta)}</span>${delBtn}`;
      const card = `
        <div class="dual-entry">
          <div class="dual-entry-text">${esc(it.text)}</div>
          <div class="dual-entry-meta">${metaHtml}</div>
        </div>`;

      if (it.kind === 'experience') {
        return `
          <div class="dual-row">
            <div class="dual-cell left">${card}</div>
            <div class="dual-axis-node"><span class="axis-dot exp"></span></div>
            <div class="dual-cell right empty"></div>
          </div>`;
      }
      return `
        <div class="dual-row">
          <div class="dual-cell left empty"></div>
          <div class="dual-axis-node"><span class="axis-dot thought"></span></div>
          <div class="dual-cell right">${card}</div>
        </div>`;
    })
    .join('');

  if (moreWrap) {
    if (remaining > 0) {
      moreWrap.classList.remove('hidden');
      moreWrap.innerHTML = `<button class="link-btn" onclick="loadMoreTimeline()">查看更早（还有 ${remaining} 条）</button>`;
    } else {
      moreWrap.classList.add('hidden');
      moreWrap.innerHTML = '';
    }
  }
}

// Explore renders the unified Evolution Model
function renderExplore() {
  renderModelList();
}

// Capture & Proposals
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

function renderChat() {
  const s = appState;
  const sessions = s.sessions || [];
  const currentSess = sessions.find(sess => sess.id === activeSessionId) || sessions[0];
  document.getElementById('session-current-title').textContent = currentSess ? currentSess.title : '日常对话';

  const chatBox = document.getElementById('chat-messages');
  const msgs = (s.chatMessages || []).filter(m => m.session_id === activeSessionId);

  const sessionOptionsHtml = sessions
    .map(
      sess => `
      <button class="session-option ${sess.id === activeSessionId ? 'active' : ''}" onclick="selectSession('${sess.id}')">
        <span class="session-option-title">${esc(sess.title)}</span>
        ${sess.id === activeSessionId ? '<span class="session-check">✓</span>' : ''}
      </button>`
    )
    .join('');

  const menuActions = [];
  if (msgs.length > 0) {
    menuActions.push(`<button class="session-action-btn" onclick="createNewSession()">+ 新对话</button>`);
  }
  if (msgs.length > 0 || sessions.length > 1) {
    menuActions.push(`<button class="session-action-btn danger" onclick="deleteCurrentSession()">删除当前对话</button>`);
  }

  document.getElementById('session-menu').innerHTML =
    sessionOptionsHtml + (menuActions.length ? `<div class="session-menu-divider"></div>${menuActions.join('')}` : '');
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
      const p = pr.payload;
      let editableText = '';
      let prefix = '';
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
          <span class="muted text-xs" style="margin-right:8px;">${propLabel[pr.kind] || pr.kind}</span>${prefix ? `<span class="muted text-xs">${esc(prefix)}</span>` : ''}<span id="prop-text-${pr.id}" class="tray-editable" contenteditable="true" spellcheck="false" title="点击可直接修改文字">${esc(editableText)}</span>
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

function jumpToGoalEvolution() {
  switchTab('explore');
  setEvoFilter('goal');
}

function jumpToBeliefEvolution() {
  switchTab('explore');
  setEvoFilter('belief');
}

// Mutations
async function deleteThought(id) { await api(`/api/thoughts/${id}`, { method: 'DELETE' }); }
async function deleteExperience(id) { await api(`/api/experiences/${id}`, { method: 'DELETE' }); toast('已删除该经历'); }
async function deleteRoutine(id) { await api(`/api/routine/${id}`, { method: 'DELETE' }); toast('已删除该节律'); }

let pendingSynthesizedRoutine = [];

async function synthesizeRoutine() {
  const btn = document.getElementById('btn-synth-routine');
  btn.disabled = true;
  btn.textContent = '归纳中…';
  try {
    const data = await api('/api/routine/synthesize', { method: 'POST' });
    const items = data.items || [];
    if (!items.length) {
      toast('目前的经历和对话还不足以归纳日常节律，先多聊几天吧');
      return;
    }
    pendingSynthesizedRoutine = items;
    document.getElementById('modal-title').textContent = 'AI 归纳的日常节律画像';
    const form = document.getElementById('modal-form');
    form.innerHTML = `
      <div class="muted text-xs">基于你真实的经历与对话归纳出的典型一天（确认后将更新日常节律）：</div>
      <div class="clean-list">
        ${items
          .map(
            it => `
          <div class="routine-item">
            <div class="routine-left">
              <span class="routine-time">${esc(it.timeStr)}</span>
              <span class="routine-title">${esc(it.title)}</span>
            </div>
            <span class="muted text-xs">精力 ${it.energy}%</span>
          </div>`
          )
          .join('')}
      </div>
      <div class="row-between" style="margin-top:8px;">
        <button type="button" class="btn-subtle" onclick="closeModal()">取消</button>
        <button type="submit" class="btn-accent">采用这份画像</button>
      </div>
    `;
    form.onsubmit = async e => {
      e.preventDefault();
      await api('/api/routine/replace', { method: 'POST', body: JSON.stringify({ items: pendingSynthesizedRoutine }) });
      closeModal();
      toast('日常节律画像已更新');
    };
    document.getElementById('modal-backdrop').classList.remove('hidden');
  } catch (err) {
    toast('归纳失败：' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'AI 归纳';
  }
}
async function updateGoalProgress(id, progress) { await api(`/api/goals/${id}`, { method: 'PATCH', body: JSON.stringify({ progress: Number(progress) }) }); }
async function checkInHabit(id) { await api(`/api/habits/${id}`, { method: 'PATCH', body: JSON.stringify({ incrementStreak: true }) }); toast('打卡 +1 天'); }
async function deleteModelItem(kind, id) {
  await api(`/api/${kind}/${id}`, { method: 'DELETE' });
  toast('已删除');
}

async function resolveProposal(id, action) {
  let body = {};
  if (action === 'accept') {
    const edited = document.getElementById(`prop-text-${id}`)?.innerText?.trim();
    if (edited) body = { text: edited };
  }
  await api(`/api/proposals/${id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
  toast(action === 'accept' ? '已写入个人模型' : '已忽略');
}

// Settings Modal
function renderSettingsFields() {
  const st = appState.settings;
  document.getElementById('set-ai-mode').value = st.aiMode;
  document.getElementById('set-api-url').value = st.apiBaseUrl;
  document.getElementById('set-api-model').value = st.apiModel;
  toggleLlmFields();
}

function openSettingsModal() { document.getElementById('settings-backdrop').classList.remove('hidden'); }
function closeSettingsModal() { document.getElementById('settings-backdrop').classList.add('hidden'); }
function toggleLlmFields() {
  document.getElementById('llm-fields').classList.toggle('hidden', document.getElementById('set-ai-mode').value !== 'llm');
}

async function saveSettings() {
  const key = document.getElementById('set-api-key').value.trim();
  await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({
      aiMode: document.getElementById('set-ai-mode').value,
      apiBaseUrl: document.getElementById('set-api-url').value.trim(),
      apiModel: document.getElementById('set-api-model').value.trim(),
      apiKey: key || '__KEEP__'
    })
  });
  closeSettingsModal();
  toast('设置已保存');
}

async function resetDatabase(mode) {
  const msg = mode === 'empty' ? '确定清空所有数据，开始记录真实的自己？' : '确定恢复内置示例数据？';
  if (!confirm(msg)) return;
  await api('/api/reset', { method: 'POST', body: JSON.stringify({ mode }) });
  selectedNodeId = selectedBeliefId = selectedGoalId = null;
  closeSettingsModal();
  toast(mode === 'empty' ? '已清空数据' : '已恢复示例数据');
}

// Generic Modal
function openModal(type, targetId = null) {
  const forms = {
    timeline_entry: {
      title: '记录到时间轴',
      html: `
        <label class="field"><textarea name="content" rows="4" required placeholder="写下发生了什么，或此刻的想法…"></textarea></label>
        <button id="timeline-submit-btn" class="btn-accent" type="submit">保存</button>`
    },
    experience: {
      title: '记录一条经历',
      html: `
        <label class="field"><span>发生了什么 / 做过什么</span><textarea name="summary" rows="3" required placeholder="例如：晚饭6点吃了菜煎饼，凌晨12点感到饥饿"></textarea></label>
        <label class="field"><span>领域</span><input name="category" type="text" value="日常" /></label>
        <label class="field"><span>发生时间</span><input name="occurredAt" type="text" placeholder="留空默认当前时间，如 12-05 00:15" /></label>
        <button class="btn-accent" type="submit">保存</button>`
    },
    thought: {
      title: '记录一条思绪',
      html: `
        <label class="field"><span>想法内容</span><textarea name="text" rows="3" required></textarea></label>
        <label class="field"><span>主题</span><input name="tag" type="text" value="随想" /></label>
        <button class="btn-accent" type="submit">保存</button>`
    },
    belief: {
      title: '新增信念',
      html: `
        <label class="field"><span>主题</span><input name="topic" type="text" required /></label>
        <label class="field"><span>当前信念</span><textarea name="statement" rows="3" required></textarea></label>
        <label class="field"><span>触发来源</span><input name="triggerEvent" type="text" /></label>
        <button class="btn-accent" type="submit">保存</button>`
    },
    belief_revision: {
      title: '记录信念演化',
      html: `
        <label class="field"><span>演变后的新信念</span><textarea name="statement" rows="3" required></textarea></label>
        <label class="field"><span>触发原因</span><textarea name="triggerEvent" rows="2" required></textarea></label>
        <button class="btn-accent" type="submit">写入新版本</button>`
    },
    goal: {
      title: '设定长期目标',
      html: `
        <label class="field"><span>目标名称</span><input name="title" type="text" required /></label>
        <label class="field"><span>时间跨度</span><select name="horizon"><option>1年</option><option selected>3年</option><option>5年</option><option>长期</option></select></label>
        <label class="field"><span>具体愿景</span><textarea name="vision" rows="3" required></textarea></label>
        <label class="field"><span>设定初衷</span><input name="reason" type="text" /></label>
        <button class="btn-accent" type="submit">创建</button>`
    },
    goal_revision: {
      title: '记录长期目标演变',
      html: `
        <label class="field"><span>演变类型</span><select name="changeType"><option value="refined">方向深化</option><option value="pivoted">战略转向</option><option value="achieved">阶段达成</option><option value="abandoned">主动放下</option></select></label>
        <label class="field"><span>演变后的愿景</span><textarea name="vision" rows="3" required></textarea></label>
        <label class="field"><span>变化原因</span><textarea name="reason" rows="2" required></textarea></label>
        <button class="btn-accent" type="submit">记录演变</button>`
    },
    principle: {
      title: '新增原则',
      html: `
        <label class="field"><span>原则标题</span><input name="title" type="text" required /></label>
        <label class="field"><span>说明</span><textarea name="description" rows="3" required></textarea></label>
        <button class="btn-accent" type="submit">保存</button>`
    },
    habit: {
      title: '新增习惯',
      html: `
        <label class="field"><span>习惯名称</span><input name="name" type="text" required /></label>
        <label class="field"><span>触发条件</span><input name="cue" type="text" required /></label>
        <label class="field"><span>性质</span><select name="positive"><option value="true">想养成</option><option value="false">想改善</option></select></label>
        <button class="btn-accent" type="submit">保存</button>`
    },
    routine: {
      title: '添加日常节律',
      html: `
        <label class="field"><span>时间点</span><input name="timeStr" type="text" value="08:30" required /></label>
        <label class="field"><span>内容</span><input name="title" type="text" required /></label>
        <label class="field"><span>精力预估（10-100）</span><input name="energy" type="number" min="10" max="100" value="80" /></label>
        <button class="btn-accent" type="submit">添加</button>`
    },
    routine_edit: (() => {
      const item = appState?.routine?.find(r => r.id === targetId) || { time_str: '08:30', title: '', energy: 70 };
      return {
        title: '编辑日常节律',
        method: 'PATCH',
        html: `
          <label class="field"><span>时间点</span><input name="timeStr" type="text" value="${esc(item.time_str)}" required /></label>
          <label class="field"><span>内容</span><input name="title" type="text" value="${esc(item.title)}" required /></label>
          <label class="field"><span>精力预估（10-100）</span><input name="energy" type="number" min="10" max="100" value="${item.energy}" /></label>
          <button class="btn-accent" type="submit">保存修改</button>`
      };
    })()
  };

  const cfg = forms[type];
  document.getElementById('modal-title').textContent = cfg.title;
  const form = document.getElementById('modal-form');
  form.innerHTML = cfg.html;
  form.onsubmit = async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    if (type === 'timeline_entry') {
      const submitBtn = document.getElementById('timeline-submit-btn');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '归类中…';
      }
      const res = await api('/api/timeline/auto', { method: 'POST', body: JSON.stringify({ content: data.content }) });
      closeModal();
      toast(res.kind === 'thought' ? '已自动归入「思绪」' : '已自动归入「经历」');
      return;
    }
    if (type === 'habit') data.positive = data.positive === 'true';
    const map = {
      experience: '/api/experiences',
      thought: '/api/thoughts',
      belief: '/api/beliefs',
      belief_revision: `/api/beliefs/${targetId}/revisions`,
      goal: '/api/goals',
      goal_revision: `/api/goals/${targetId}/revisions`,
      principle: '/api/principles',
      habit: '/api/habits',
      routine: '/api/routine',
      routine_edit: `/api/routine/${targetId}`
    };
    await api(map[type], { method: cfg.method || 'POST', body: JSON.stringify(data) });
    closeModal();
    toast('已保存');
  };
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() { document.getElementById('modal-backdrop').classList.add('hidden'); }

Object.assign(window, {
  switchTab,
  setModelTab,
  openModelAddModal,
  setEvoFilter,
  toggleSessionMenu,
  toggleTimelineFilter,
  shiftTimelineYear,
  selectTimelineFilter,
  loadMoreTimeline,
  selectSession,
  createNewSession,
  deleteCurrentSession,
  sendChatMessage,
  handleFileImport,
  deleteThought,
  deleteExperience,
  deleteRoutine,
  deleteModelItem,
  synthesizeRoutine,
  updateGoalProgress,
  checkInHabit,
  resolveProposal,
  openSettingsModal,
  closeSettingsModal,
  toggleLlmFields,
  saveSettings,
  resetDatabase,
  openModal,
  closeModal,
  jumpToGoalEvolution,
  jumpToBeliefEvolution
});

async function submitAccessPassword(e) {
  e.preventDefault();
  const input = document.getElementById('lock-password-input');
  const errEl = document.getElementById('lock-error');
  errEl.classList.add('hidden');
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: input.value })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '密码不正确');
    input.value = '';
    document.getElementById('lock-screen').classList.add('hidden');
    await loadInitialState();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
}

async function loadInitialState() {
  const res = await fetch('/api/state');
  if (res.status === 401) {
    document.getElementById('lock-screen').classList.remove('hidden');
    document.getElementById('lock-password-input')?.focus();
    return;
  }
  const data = await res.json();
  appState = data.state || data;
  renderAll();
}

window.submitAccessPassword = submitAccessPassword;
loadInitialState().catch(err => toast('加载失败：' + err.message));
