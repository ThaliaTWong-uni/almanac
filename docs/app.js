import { LocalEngine } from './local-engine.js';

let appState = LocalEngine.getState();
let modelTab = 'habits';
let timelineFilter = null; // null = recent, or 'YYYY-MM'
let timelinePickerYear = new Date().getFullYear();
let timelineLimit = 10;
let timelineFocus = 'both'; // 'both' | 'experience' | 'thought'

const expandedThreads = new Set();

const CHEVRON_SVG = `<svg class="thread-chevron" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5L6 7.5L9 4.5"/></svg>`;
const TRASH_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;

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

function cleanDisplayText(str) {
  const s = String(str ?? '').trim();
  if (/\.\.$|……$/.test(s)) return s;
  return s.replace(/[。．.]+$/, '');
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

// Timeline Month Picker & Controls
function closeTimelineFilter() {
  document.getElementById('timeline-filter-menu')?.classList.add('hidden');
  document.getElementById('timeline-filter-trigger')?.classList.remove('open');
}

function toggleTimelineFilter(e) {
  e.stopPropagation();
  const menu = document.getElementById('timeline-filter-menu');
  const trigger = document.getElementById('timeline-filter-trigger');
  const isHidden = menu.classList.contains('hidden');
  closeTimelineFilter();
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
  closeTimelineFilter();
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

document.addEventListener('click', closeTimelineFilter);

// Renderers
function renderAll() {
  renderMirror();
  renderModelList();
  renderSettingsFields();
}

function getItemMonthKey(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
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

const EXP_CATEGORY_META = {
  work: { label: '工作', color: 'var(--exp-work)' },
  life: { label: '日常', color: 'var(--exp-life)' },
  health: { label: '健康', color: 'var(--exp-health)' },
  food: { label: '饮食', color: 'var(--exp-food)' },
  rel: { label: '关系', color: 'var(--exp-rel)' }
};

const THOUGHT_VALENCE_META = {
  positive: { label: '积极', color: 'var(--thought-pos)' },
  neutral: { label: '平静', color: 'var(--thought-neu)' },
  negative: { label: '低落', color: 'var(--thought-neg)' }
};

const DONE_COLOR_VARS = {
  work: 'var(--exp-work)',
  create: 'var(--thought-pos)',
  mind: 'var(--exp-food)',
  health: 'var(--exp-health)',
  life: 'var(--exp-life)',
  rel: 'var(--exp-rel)'
};

function getExpCategoryKey(cat) {
  const s = String(cat || '');
  if (/工作|学习|职业|项目|创作/.test(s)) return 'work';
  if (/健康|运动|睡眠|身体/.test(s)) return 'health';
  if (/饮食|吃|餐|美食/.test(s)) return 'food';
  if (/关系|社交|朋友|家人|恋/.test(s)) return 'rel';
  return 'life';
}

function getExpCategoryInfo(cat) {
  const key = getExpCategoryKey(cat);
  const meta = EXP_CATEGORY_META[key] || EXP_CATEGORY_META.life;
  const raw = String(cat || '').trim();
  return { key, label: raw || meta.label, color: meta.color };
}

function getThoughtValenceInfo(t) {
  const valence = getThoughtValence(t);
  const meta = THOUGHT_VALENCE_META[valence] || THOUGHT_VALENCE_META.neutral;
  return { valence, label: meta.label, color: meta.color };
}

function colorTipAttrs(label, colorVar, isBar = false) {
  return `data-color-tip="${esc(label)}" data-color-var="${esc(colorVar)}"${isBar ? ' data-color-bar="1"' : ''}`;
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

function toggleThread(id) {
  const panel = document.querySelector(`[data-thread-panel="${id}"]`);
  const icon = document.querySelector(`[data-thread-icon="${id}"]`);
  const willOpen = !expandedThreads.has(id);
  if (willOpen) expandedThreads.add(id);
  else expandedThreads.delete(id);
  if (panel) panel.classList.toggle('open', willOpen);
  if (icon) icon.classList.toggle('open', willOpen);
}

function attachInlineEditor(el, onSave) {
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
      onSave(finalText);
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

function startDetailEdit(el, collection, parentId, detailId) {
  attachInlineEditor(el, finalText => {
    const res = LocalEngine.updateThreadDetail(collection, parentId, detailId, finalText);
    appState = res.state;
    toast('已保存');
  });
}

function deleteDetailItem(collection, parentId, detailId) {
  const res = LocalEngine.deleteThreadDetail(collection, parentId, detailId);
  appState = res.state;
  renderAll();
  toast('已删除');
}

function startInlineEdit(el, collection, id) {
  attachInlineEditor(el, finalText => {
    const res = LocalEngine.updateTimelineItem(collection, id, finalText);
    appState = res.state;
    toast('已保存');
  });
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
      category: e.category || '',
      catKey: getExpCategoryKey(e.category),
      meta: e.occurred_at,
      startedAt: e.started_at || '',
      details: Array.isArray(e.details) && e.details.length > 0 ? e.details : null,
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
      details: Array.isArray(t.details) && t.details.length > 0 ? t.details : null,
      dayBucket: getDayBucket(t.created_at),
      monthKey: getItemMonthKey(t.created_at),
      sortKey: t.created_at || ''
    }))
  ].sort((a, b) => b.sortKey.localeCompare(a.sortKey));

  // Build 4x3 Year + Month picker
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
          const isThread = Boolean(it.details && it.details.length > 0);
          const isThreadOpen = isThread && expandedThreads.has(it.id);
          const delBtn = `<button class="link-btn dual-entry-del" onclick="event.stopPropagation();deleteItem('${col}','${it.id}')">删除</button>`;
          const swipeAction = `<div class="swipe-actions"><button class="swipe-del-icon" aria-label="删除" onclick="event.stopPropagation();deleteItem('${col}','${it.id}')">${TRASH_SVG}</button></div>`;
          const timeStr = isThread
            ? formatBucketTimeRange(it.startedAt || it.details[0]?.created_at, it.sortKey, it.meta, it.dayBucket)
            : formatBucketTime(it.sortKey, it.meta, it.dayBucket);
          const vClass = it.kind === 'thought' ? ` thought-${it.valence || 'neutral'}` : ` exp-${it.catKey || 'life'}`;
          const itemColorInfo =
            it.kind === 'experience'
              ? getExpCategoryInfo(it.category || it.catKey)
              : THOUGHT_VALENCE_META[it.valence || 'neutral'] || THOUGHT_VALENCE_META.neutral;
          const dotTip = colorTipAttrs(itemColorInfo.label, itemColorInfo.color);
          const barTip = colorTipAttrs(itemColorInfo.label, itemColorInfo.color, true);
          const dotCls =
            (it.kind === 'experience' ? `exp exp-${it.catKey || 'life'}` : `thought thought-${it.valence || 'neutral'}`) +
            (isThread ? ' is-thread' : '');
          const textHtml = `<div class="dual-entry-text${isThread ? ' is-summary' : ''}" onclick="startInlineEdit(this,'${col}','${it.id}')">${esc(cleanDisplayText(it.text))}</div>`;

          let threadMetaExtra = '';
          let submenuHtml = '';
          if (isThread) {
            const arcDotsHtml =
              it.kind === 'thought' && it.details.length > 1
                ? `<span class="thread-arc-dots" onclick="event.stopPropagation();toggleThread('${it.id}')">${it.details
                    .map(d => {
                      const dInfo = getThoughtValenceInfo(d);
                      return `<span class="arc-dot thought-${dInfo.valence}" ${colorTipAttrs(dInfo.label, dInfo.color)}></span>`;
                    })
                    .join('')}</span>`
                : '';
            const toggleBtn = `<button type="button" class="link-btn thread-toggle" aria-label="展开或收起细节" onclick="event.stopPropagation();toggleThread('${it.id}')"><span data-thread-icon="${it.id}" class="thread-chevron-wrap${isThreadOpen ? ' open' : ''}">${CHEVRON_SVG}</span></button>`;
            threadMetaExtra = `${arcDotsHtml}${toggleBtn}`;

            const detailRows = it.details
              .map(d => {
                const dText = it.kind === 'experience' ? d.summary || '' : d.text || '';
                const dInfo =
                  it.kind === 'experience'
                    ? getExpCategoryInfo(d.category || it.category)
                    : getThoughtValenceInfo(d);
                const dDotCls =
                  it.kind === 'experience'
                    ? `exp-${dInfo.key}`
                    : `thought-${dInfo.valence}`;
                const dTime = extractHHMM(d.created_at, d.occurred_at);
                const dSwipeAction = `<div class="swipe-actions"><button class="swipe-del-icon" aria-label="删除" onclick="event.stopPropagation();deleteDetailItem('${col}','${it.id}','${d.id}')">${TRASH_SVG}</button></div>`;
                return `<div class="swipe-wrap thread-detail-swipe">${dSwipeAction}<div class="thread-detail-row"><span class="thread-detail-dot ${dDotCls}" ${colorTipAttrs(dInfo.label, dInfo.color)}></span><div class="thread-detail-body"><div class="thread-detail-text" onclick="event.stopPropagation();startDetailEdit(this,'${col}','${it.id}','${d.id}')">${esc(
                  cleanDisplayText(dText)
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

          const colorBarHtml = `<span class="entry-color-bar" ${barTip}></span>`;
          const swipeCard = `<div class="swipe-wrap${vClass}">${colorBarHtml}${swipeAction}<div class="dual-entry">${textHtml}<div class="dual-entry-meta">${
            timelineFocus !== 'both' || it.kind === 'thought'
              ? `<span>${esc(timeStr)}</span>${threadMetaExtra}${delBtn}`
              : `${delBtn}${threadMetaExtra}<span>${esc(timeStr)}</span>`
          }</div>${submenuHtml}</div></div>`;

          let rowHtml = '';
          if (timelineFocus !== 'both') {
            rowHtml = `<div class="dual-row single"><div class="dual-axis-node"><span class="axis-dot ${dotCls}" ${dotTip}></span></div><div class="dual-cell single">${swipeCard}</div></div>`;
          } else if (it.kind === 'experience') {
            rowHtml = `<div class="dual-row"><div class="dual-cell left">${swipeCard}</div><div class="dual-axis-node"><span class="axis-dot ${dotCls}" ${dotTip}></span></div><div class="dual-cell right empty"></div></div>`;
          } else {
            rowHtml = `<div class="dual-row"><div class="dual-cell left empty"></div><div class="dual-axis-node"><span class="axis-dot ${dotCls}" ${dotTip}></span></div><div class="dual-cell right">${swipeCard}</div></div>`;
          }
          return `${breakHtml}${rowHtml}`;
        })
        .join('')
    : '<div class="muted text-xs" style="text-align:center;padding:20px 0;background:var(--bg);position:relative;z-index:1;">暂无记录</div>';

  const collapseFab = document.getElementById('timeline-collapse-fab');
  if (collapseFab) {
    collapseFab.classList.toggle('hidden', timelineLimit <= 10);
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
            <span class="routine-title" onclick="startInlineEdit(this,'routine','${r.id}')">${esc(cleanDisplayText(r.title))}</span>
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
        .map(g => {
          const cVar = DONE_COLOR_VARS[g.key] || DONE_COLOR_VARS.life;
          return `<div class="done-prop-seg done-bg-${g.key}" style="flex:${g.items.length};" ${colorTipAttrs(`${g.label} · ${g.items.length} 项`, cVar)}></div>`;
        })
        .join('')}</div>`;

      const groupsHtml = groups
        .map(g => {
          const cVar = DONE_COLOR_VARS[g.key] || DONE_COLOR_VARS.life;
          const gDotTip = colorTipAttrs(g.label, cVar);
          const gBarTip = colorTipAttrs(g.label, cVar, true);
          const beads = g.items.map(() => `<span class="done-bead done-bg-${g.key}" ${gDotTip}></span>`).join('');
          const rows = g.items
            .map(
              d => `
          <div class="swipe-wrap">
            <div class="swipe-actions">
              <button class="swipe-del-icon" aria-label="删除" onclick="event.stopPropagation();deleteItem('weeklyDone','${d.id}')">${TRASH_SVG}</button>
            </div>
            <div class="routine-item done-group-row">
              <span class="routine-title" onclick="startInlineEdit(this,'weeklyDone','${d.id}')">${esc(cleanDisplayText(d.text))}</span>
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
            <span class="done-domain-label"><span class="done-domain-dot done-bg-${g.key}" ${gDotTip}></span>${esc(g.label)}</span>
            <span class="done-beads">${beads}</span>
          </div>
          <div class="done-domain-items done-border-${g.key}"><span class="done-color-bar" ${gBarTip}></span>${rows}</div>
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
                  <span class="evo-step-dot belief" ${colorTipAttrs(idx === 0 ? '当前信念' : '历史信念', idx === 0 ? 'var(--belief)' : 'var(--muted)')}></span>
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
                  <span class="evo-step-dot goal" ${colorTipAttrs(idx === 0 ? '当前目标' : '历史目标', idx === 0 ? 'var(--goal)' : 'var(--muted)')}></span>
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
              <span class="evo-step-dot principle" ${colorTipAttrs('原则', 'var(--principle)')}></span>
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
              <span class="evo-step-dot habit" ${colorTipAttrs('习惯', 'var(--habit)')}></span>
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
function deleteItem(collection, id) {
  const res = LocalEngine.deleteItem(collection, id);
  appState = res.state;
  renderAll();
  toast('已删除');
}

// Settings & Backup
function renderSettingsFields() {
  const st = appState.settings || {};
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

async function triggerManualSync() {
  if (!appState.settings?.googleDriveToken) {
    toast('请先登录 Google');
    return;
  }
  const label = document.getElementById('gd-sync-label');
  if (label) label.textContent = '正在同步…';
  try {
    const res = await LocalEngine.syncNow();
    if (res?.state) {
      appState = res.state;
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
  closeSettingsModal();
  renderAll();
  toast('已清空本机数据');
}

Object.assign(window, {
  switchTab,
  setModelTab,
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
  deleteItem,
  openSettingsModal,
  closeSettingsModal,
  closeConfirmModal,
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
  const gdEl = document.getElementById('gd-sync-label');
  if (gdEl && status) gdEl.textContent = status;
});

LocalEngine.setStateListener(nextState => {
  if (!nextState) return;
  appState = nextState;
  renderAll();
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

// Floating category tooltip on hover (desktop) & tap (mobile) for colored dots and vertical bars
(() => {
  const tip = document.createElement('div');
  tip.id = 'color-tooltip';
  tip.className = 'color-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.innerHTML = '<span class="color-tip-dot"></span><span class="color-tip-text"></span>';
  document.body.appendChild(tip);

  const tipDot = tip.querySelector('.color-tip-dot');
  const tipText = tip.querySelector('.color-tip-text');
  let activeEl = null;
  let hideTimer = null;

  function positionTip(el, clientY, isTouch = false) {
    const rect = el.getBoundingClientRect();
    const isBar = el.dataset.colorBar === '1' && rect.height > 22;
    const offset = isTouch ? 18 : 10;
    let x = rect.left + rect.width / 2;
    let y = isBar && typeof clientY === 'number' ? clientY - offset : rect.top - offset;
    let below = false;

    if (y < 42) {
      below = true;
      y = isBar && typeof clientY === 'number' ? clientY + offset + 6 : rect.bottom + offset;
    }

    const pad = 12;
    const halfW = (tip.offsetWidth || 64) / 2;
    x = Math.max(pad + halfW, Math.min(window.innerWidth - pad - halfW, x));

    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.classList.toggle('below', below);
  }

  function showTip(el, e, isTouch = false) {
    const label = el.dataset.colorTip;
    if (!label) return;
    clearTimeout(hideTimer);
    activeEl = el;
    tipText.textContent = label;
    tipDot.style.background = el.dataset.colorVar || 'var(--muted)';
    tip.classList.add('visible');
    positionTip(el, e?.clientY, isTouch);
    if (isTouch) {
      hideTimer = setTimeout(hideTip, 1600);
    }
  }

  function hideTip() {
    clearTimeout(hideTimer);
    hideTimer = null;
    activeEl = null;
    tip.classList.remove('visible');
  }

  document.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse') return;
    const target = e.target.closest?.('[data-color-tip]');
    if (target) {
      showTip(target, e, false);
    } else if (activeEl) {
      hideTip();
    }
  });

  document.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !activeEl) return;
    if (!activeEl.isConnected) {
      hideTip();
      return;
    }
    if (activeEl.dataset.colorBar === '1') {
      positionTip(activeEl, e.clientY, false);
    }
  });

  document.addEventListener('pointerout', e => {
    if (e.pointerType !== 'mouse' || !activeEl) return;
    const to = e.relatedTarget?.closest?.('[data-color-tip]');
    if (!to) hideTip();
  });

  document.addEventListener('click', e => {
    const target = e.target.closest?.('[data-color-tip]');
    if (!target) return;
    if (window.matchMedia && !window.matchMedia('(hover: none)').matches) return;
    if (!target.classList.contains('arc-dot')) {
      e.stopPropagation();
    }
    if (activeEl === target && tip.classList.contains('visible')) {
      hideTip();
    } else {
      showTip(target, e, true);
    }
  });

  window.addEventListener('scroll', hideTip, { passive: true });
  document.addEventListener('pointerdown', e => {
    if (!activeEl) return;
    if (!e.target.closest?.('[data-color-tip]')) hideTip();
  }, { passive: true });
})();

// Quietly sync from Google Drive on startup & whenever returning to the app
let lastAutoPullAt = 0;

function quietPullOnFocus() {
  if (!appState.settings?.googleDriveToken) return;
  const now = Date.now();
  if (now - lastAutoPullAt < 15000) return;
  lastAutoPullAt = now;
  LocalEngine.syncNow()
    .then(res => {
      if (res?.synced && res.direction === 'pull' && res.state) {
        appState = res.state;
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
