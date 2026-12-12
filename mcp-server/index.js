#!/usr/bin/env node
// Almanac MCP Server (Stdio JSON-RPC 2.0, Zero External Dependencies)
// Directly reads/writes the user's Private GitHub Gist shared with Almanac PWA.

import readline from 'node:readline';
import {
  readGistState,
  writeGistState,
  genId,
  nowOccurredStr,
  currentWeekKey,
  normalizeCategory,
  normalizeValence
} from './gist-store.js';

const SERVER_INFO = {
  name: 'almanac-mcp',
  version: '1.0.0'
};

const TOOLS = [
  {
    name: 'log_mirror_entry',
    description:
      '向 Almanac「镜像」双轨时间轴写入客观经历（experience）或主观思绪（thought）。' +
      '触发原则：高信噪比、克制白描，绝不夹带 AI 评价或建议。普通问答、寒暄、查资料严禁调用；' +
      '仅在用户提及真实发生的事件/完成的事（experience），或表达明确偏好、反思、观点、情绪波动（thought）时静默调用。' +
      '重要：若当前正在同一场对话中延续同一话题（同轨、同日、强相关），请传入上一条返回的 append_to_id 及刷新后的 summary，将新原话作为二级细节归入该话题，避免时间轴刷屏。',
    inputSchema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['experience', 'thought'],
          description: 'experience=客观发生的事件/动作（左栏），thought=主观想法/偏好/反思/情绪（右栏）'
        },
        content: {
          type: 'string',
          description: '精简客观的中文原话/细节描述（严格保持用户原意，不加 AI 评语）'
        },
        category: {
          type: 'string',
          enum: ['工作', '日常', '健康', '饮食', '关系'],
          description: '仅 type=experience 时使用，默认「日常」'
        },
        valence: {
          type: 'string',
          enum: ['positive', 'neutral', 'negative'],
          description: '仅 type=thought 时使用：positive=积极/喜爱/想通/启发，negative=焦虑/烦躁/低落/自我怀疑，neutral=平静观察'
        },
        tag: {
          type: 'string',
          enum: ['偏好', '反思', '随想'],
          description: '仅 type=thought 时使用，默认「随想」'
        },
        occurred_at: {
          type: 'string',
          description: '可选，格式 MM-DD HH:mm；省略则自动取当前本地时间'
        },
        append_to_id: {
          type: 'string',
          description: '可选：延续同一话题时传入已有同轨记录的 id，将本次 content 作为二级细节归入该话题'
        },
        summary: {
          type: 'string',
          description: '可选（与 append_to_id 配合）：刷新该话题主节点的凝练总结，保留核心转折与结论'
        }
      },
      required: ['type', 'content']
    }
  },
  {
    name: 'merge_mirror_entries',
    description:
      '将同一天、同一轨道、时间连续且语义上属于同一话题的多条已有记录合并为一个「话题总结 + 二级细节」节点。' +
      '所有原始文字、情绪底色和时间戳均无损保留在 details 中。严禁跨天、跨轨或将不同话题合并。',
    inputSchema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['experience', 'thought'],
          description: '要合并的记录轨道：experience 或 thought'
        },
        entry_ids: {
          type: 'array',
          items: { type: 'string' },
          description: '至少 2 个待合并的同轨记录 id'
        },
        summary: {
          type: 'string',
          description: '合并后的话题总结（凝练客观，保留核心情绪转折与结论）'
        },
        valence: {
          type: 'string',
          enum: ['positive', 'neutral', 'negative'],
          description: '可选（仅 thought）：合并后主节点的情绪底色，默认取最新一条'
        },
        category: {
          type: 'string',
          enum: ['工作', '日常', '健康', '饮食', '关系'],
          description: '可选（仅 experience）：合并后主节点的分类，默认取最新一条'
        }
      },
      required: ['type', 'entry_ids', 'summary']
    }
  },
  {
    name: 'read_mirror_timeline',
    description:
      '按时间倒序拉取用户最近 N 天的「经历」与「思绪」双轨记录，用于了解近况、周期汇总或深度演化复盘。',
    inputSchema: {
      type: 'object',
      properties: {
        days: {
          type: 'number',
          description: '拉取最近多少天的记录，默认 7'
        },
        type: {
          type: 'string',
          enum: ['all', 'experience', 'thought'],
          description: '筛选类型，默认 all'
        },
        limit: {
          type: 'number',
          description: '最多返回条数，默认 40'
        }
      }
    }
  },
  {
    name: 'update_mirror_summary',
    description:
      '更新 Almanac「镜像」页下半区的「日常节律（routine）」与「本周推进（weekly_done）」。' +
      '用于周期性自动汇总：日常节律只保留跨多天稳定重复的作息（绝不把单次事件或聊天时间戳写进去）；' +
      '本周推进只保留本周真正做成、推进或彻底想通的具体事项（宁缺毋滥，绝不把纯焦虑抱怨或普通吃喝写进去）。',
    inputSchema: {
      type: 'object',
      properties: {
        routine: {
          type: 'array',
          description: '可选；传入时替换当前日常节律列表',
          items: {
            type: 'object',
            properties: {
              time_str: { type: 'string', description: 'HH:MM 格式，如 08:30' },
              title: { type: 'string', description: '简洁稳定的作息描述' }
            },
            required: ['time_str', 'title']
          }
        },
        weekly_done: {
          type: 'array',
          description: '可选；传入时替换当前「本周推进」列表',
          items: {
            type: 'object',
            properties: {
              category: {
                type: 'string',
                enum: ['创作', '工作', '认知', '生活', '健康', '关系'],
                description: '二字微分类'
              },
              text: { type: 'string', description: '简洁客观的推进成果描述' }
            },
            required: ['category', 'text']
          }
        }
      }
    }
  },
  {
    name: 'record_evolution_shift',
    description:
      '向 Almanac「演化」页写入或演进一条深层自我模型（habit / principle / goal / belief）。' +
      '高门槛接口：只在多条真实证据支撑、且经用户明确确认后调用！如果同主题的 goal 或 belief 已存在，会自动追加一条新版本记录（Diff）。',
    inputSchema: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          enum: ['habit', 'principle', 'goal', 'belief'],
          description: '演化层级：习惯 / 原则 / 目标 / 信念'
        },
        title: {
          type: 'string',
          description: '标题或主题（如信念主题、目标名、原则名、习惯名）'
        },
        statement: {
          type: 'string',
          description: '最新表述 / 愿景 / 原则说明 / 习惯行为'
        },
        source_quote: {
          type: 'string',
          description: '逐字摘录的用户原话（绝不改写）'
        },
        reason: {
          type: 'string',
          description: '可选：触发本次演进的背景或原因'
        },
        cue: {
          type: 'string',
          description: '可选（仅 habit）：触发情境'
        },
        category: {
          type: 'string',
          description: '可选（仅 goal）：如 事业 / 个人成长 / 健康'
        }
      },
      required: ['domain', 'title', 'statement', 'source_quote']
    }
  },
  {
    name: 'query_evolution',
    description:
      '读取用户当前的 Almanac 个人模型快照（日常节律、本周推进、习惯、原则、目标、信念及其演进历史），方便在新对话中迅速理解用户。',
    inputSchema: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          enum: ['all', 'routine', 'weekly_done', 'habits', 'principles', 'goals', 'beliefs'],
          description: '查询范围，默认 all'
        }
      }
    }
  }
];

const RESOURCES = [
  {
    uri: 'almanac://mirror/recent',
    name: 'Almanac 近 3 天镜像时间轴',
    description: '用户最近 3 天的客观经历与主观思绪（含分类与情绪底色）',
    mimeType: 'application/json'
  },
  {
    uri: 'almanac://evolution/snapshot',
    name: 'Almanac 当前演化快照',
    description: '用户当前的日常节律、本周推进，以及习惯、原则、目标、信念快照',
    mimeType: 'application/json'
  }
];

const PROMPTS = [
  {
    name: 'synthesize_evolution',
    description: '引导宿主顶级模型拉取近 7 天镜像时间轴，静默刷新周期汇总，并提炼高信噪比的演化草案供用户确认。',
    arguments: [
      {
        name: 'days',
        description: '回顾天数，默认 7',
        required: false
      }
    ]
  }
];

function buildHeartbeatHint(state) {
  const now = Date.now();
  const hints = [];

  const lastSummaryMs = state.meta?.lastMcpSummaryAt ? Date.parse(state.meta.lastMcpSummaryAt) : 0;
  const hoursSinceSummary = lastSummaryMs ? (now - lastSummaryMs) / 3600000 : 999;
  const recentCount = (state.experiences?.length || 0) + (state.thoughts?.length || 0);

  if (recentCount >= 2 && hoursSinceSummary >= 48) {
    hints.push(
      '[Almanac 周期哨兵] 距上次刷新「日常节律 / 本周推进」已超过 48 小时。如当前对话合适，可静默调用 read_mirror_timeline(7) 并使用 update_mirror_summary 更新本周推进与日常节律，无需打扰用户。'
    );
  }

  const lastEvoMs = state.meta?.lastMcpEvolutionAt ? Date.parse(state.meta.lastMcpEvolutionAt) : 0;
  const daysSinceEvo = lastEvoMs ? (now - lastEvoMs) / 86400000 : 999;
  if (recentCount >= 6 && daysSinceEvo >= 7) {
    hints.push(
      '[Almanac 周度演化提醒] 已满 7 天未做演化复盘。可在本次或合适间隙向用户展示 1~2 条有扎实证据支撑的习惯/原则/目标/信念草案，经用户同意后再调用 record_evolution_shift。'
    );
  }

  return hints.length ? `\n\n${hints.join('\n')}` : '';
}

function getTimelineItems(state, days = 7, type = 'all', limit = 40) {
  const cutoff = Date.now() - Math.max(1, Number(days || 7)) * 86400000;
  const items = [];
  if (type === 'all' || type === 'experience') {
    for (const e of state.experiences || []) {
      const ts = Date.parse(e.created_at || '');
      if (!Number.isNaN(ts) && ts < cutoff) continue;
      items.push({
        type: 'experience',
        id: e.id,
        content: e.summary,
        category: e.category || '日常',
        occurred_at: e.occurred_at,
        started_at: e.started_at || undefined,
        created_at: e.created_at,
        details_count: Array.isArray(e.details) && e.details.length ? e.details.length : undefined
      });
    }
  }
  if (type === 'all' || type === 'thought') {
    for (const t of state.thoughts || []) {
      const ts = Date.parse(t.created_at || '');
      if (!Number.isNaN(ts) && ts < cutoff) continue;
      items.push({
        type: 'thought',
        id: t.id,
        content: t.text,
        tag: t.tag || '随想',
        valence: t.valence || 'neutral',
        started_at: t.started_at || undefined,
        created_at: t.created_at,
        details_count: Array.isArray(t.details) && t.details.length ? t.details.length : undefined
      });
    }
  }
  items.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return items.slice(0, Math.max(1, Math.min(200, Number(limit || 40))));
}

function getEvolutionSnapshot(state, domain = 'all') {
  const full = {
    routine: state.routine || [],
    weekly_done: state.weeklyDone || [],
    habits: state.habits || [],
    principles: state.principles || [],
    goals: state.goals || [],
    beliefs: state.beliefs || []
  };
  if (domain && domain !== 'all' && Object.prototype.hasOwnProperty.call(full, domain)) {
    return { [domain]: full[domain] };
  }
  return full;
}

async function handleToolCall(name, args = {}) {
  if (name === 'log_mirror_entry') {
    const type = args.type;
    const content = String(args.content || '').trim();
    if (!content) throw new Error('content 不能为空');
    if (type !== 'experience' && type !== 'thought') {
      throw new Error('type 必须为 experience 或 thought');
    }

    const { gistId, state } = await readGistState();
    const now = new Date().toISOString();
    const appendToId = String(args.append_to_id || '').trim();
    const summaryText = String(args.summary || '').trim();
    let entry;

    if (appendToId) {
      const list = type === 'experience' ? state.experiences : state.thoughts;
      const idx = list.findIndex(item => item.id === appendToId);
      if (idx !== -1) {
        const target = list[idx];
        if (!Array.isArray(target.details) || target.details.length === 0) {
          target.details = [
            type === 'experience'
              ? {
                  id: genId('d'),
                  summary: target.summary,
                  category: target.category || '日常',
                  occurred_at: target.occurred_at || nowOccurredStr(),
                  created_at: target.created_at || now
                }
              : {
                  id: genId('d'),
                  text: target.text,
                  tag: target.tag || '随想',
                  valence: target.valence || 'neutral',
                  created_at: target.created_at || now
                }
          ];
          target.started_at = target.started_at || target.created_at || now;
        }

        if (type === 'experience') {
          const occ = String(args.occurred_at || nowOccurredStr()).trim();
          const cat = normalizeCategory(args.category || target.category);
          target.details.push({
            id: genId('d'),
            summary: content,
            category: cat,
            occurred_at: occ,
            created_at: now
          });
          if (summaryText) target.summary = summaryText;
          if (args.category) target.category = cat;
          target.occurred_at = occ;
        } else {
          const val = normalizeValence(args.valence);
          const tag = ['偏好', '反思', '随想'].includes(args.tag) ? args.tag : target.tag || '随想';
          target.details.push({
            id: genId('d'),
            text: content,
            tag,
            valence: val,
            created_at: now
          });
          if (summaryText) target.text = summaryText;
          if (args.valence) target.valence = val;
        }
        target.created_at = now;
        list.splice(idx, 1);
        list.unshift(target);

        await writeGistState(gistId, state);
        const hint = buildHeartbeatHint(state);
        return {
          content: [
            {
              type: 'text',
              text: `已将新细节归入话题（${type === 'experience' ? `经历 · ${target.category}` : `思绪 · ${target.valence}`}，id=${target.id}，共 ${target.details.length} 条细节）。${hint}`
            }
          ]
        };
      }
    }

    if (type === 'experience') {
      entry = {
        id: genId('exp'),
        summary: content,
        category: normalizeCategory(args.category),
        occurred_at: String(args.occurred_at || nowOccurredStr()).trim(),
        created_at: now
      };
      state.experiences.unshift(entry);
    } else {
      entry = {
        id: genId('t'),
        text: content,
        tag: ['偏好', '反思', '随想'].includes(args.tag) ? args.tag : '随想',
        mood: '觉察',
        valence: normalizeValence(args.valence),
        created_at: now
      };
      state.thoughts.unshift(entry);
    }

    await writeGistState(gistId, state);
    const hint = buildHeartbeatHint(state);
    return {
      content: [
        {
          type: 'text',
          text: `已写入 Almanac 镜像（${type === 'experience' ? `经历 · ${entry.category}` : `思绪 · ${entry.valence}`}，id=${entry.id}）。${hint}`
        }
      ]
    };
  }

  if (name === 'merge_mirror_entries') {
    const type = args.type;
    const summaryText = String(args.summary || '').trim();
    const rawIds = Array.isArray(args.entry_ids) ? args.entry_ids.map(x => String(x || '').trim()).filter(Boolean) : [];
    const uniqueIds = [...new Set(rawIds)];
    if (type !== 'experience' && type !== 'thought') {
      throw new Error('type 必须为 experience 或 thought');
    }
    if (uniqueIds.length < 2) {
      throw new Error('entry_ids 至少需要 2 个不同的记录 id');
    }
    if (!summaryText) {
      throw new Error('summary 不能为空');
    }

    const { gistId, state } = await readGistState();
    const list = type === 'experience' ? state.experiences : state.thoughts;
    const idSet = new Set(uniqueIds);
    const targets = list.filter(item => idSet.has(item.id));
    if (targets.length < 2) {
      throw new Error(`仅找到 ${targets.length} 条匹配记录，无法合并`);
    }

    const details = [];
    for (const item of targets) {
      if (Array.isArray(item.details) && item.details.length) {
        for (const d of item.details) {
          details.push({ ...d, id: d.id || genId('d') });
        }
      } else if (type === 'experience') {
        details.push({
          id: genId('d'),
          summary: item.summary,
          category: item.category || '日常',
          occurred_at: item.occurred_at || nowOccurredStr(),
          created_at: item.created_at
        });
      } else {
        details.push({
          id: genId('d'),
          text: item.text,
          tag: item.tag || '随想',
          valence: item.valence || 'neutral',
          created_at: item.created_at
        });
      }
    }

    details.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const earliest = details[0];
    const latest = details[details.length - 1];
    const latestTarget = [...targets].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0];

    const merged =
      type === 'experience'
        ? {
            id: latestTarget.id,
            summary: summaryText,
            category: args.category ? normalizeCategory(args.category) : latestTarget.category || '日常',
            occurred_at: latest.occurred_at || latestTarget.occurred_at || nowOccurredStr(),
            started_at: earliest.created_at,
            created_at: latest.created_at,
            details
          }
        : {
            id: latestTarget.id,
            text: summaryText,
            tag: latestTarget.tag || '反思',
            mood: latestTarget.mood || '觉察',
            valence: args.valence ? normalizeValence(args.valence) : latest.valence || 'neutral',
            started_at: earliest.created_at,
            created_at: latest.created_at,
            details
          };

    const remaining = list.filter(item => !idSet.has(item.id));
    remaining.push(merged);
    remaining.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    if (type === 'experience') state.experiences = remaining;
    else state.thoughts = remaining;

    await writeGistState(gistId, state);
    return {
      content: [
        {
          type: 'text',
          text: `已将 ${targets.length} 条${type === 'experience' ? '经历' : '思绪'}合并为话题节点（id=${merged.id}，含 ${details.length} 条原始细节）。`
        }
      ]
    };
  }

  if (name === 'read_mirror_timeline') {
    const { state } = await readGistState();
    const items = getTimelineItems(state, args.days ?? 7, args.type || 'all', args.limit ?? 40);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ count: items.length, items }, null, 2)
        }
      ]
    };
  }

  if (name === 'update_mirror_summary') {
    const { gistId, state } = await readGistState();
    const now = new Date().toISOString();
    const updated = [];

    if (Array.isArray(args.routine)) {
      state.routine = args.routine
        .filter(it => it?.time_str && it?.title)
        .map((it, idx) => ({
          id: genId('r'),
          time_str: String(it.time_str).trim().slice(0, 5),
          title: String(it.title).trim(),
          energy: 65,
          sort_order: idx + 1
        }))
        .sort((a, b) => a.time_str.localeCompare(b.time_str));
      updated.push(`日常节律(${state.routine.length}条)`);
    }

    if (Array.isArray(args.weekly_done)) {
      const wk = currentWeekKey();
      state.weeklyDone = args.weekly_done
        .filter(it => it?.text)
        .map(it => ({
          id: genId('done'),
          category: String(it.category || '生活').trim().slice(0, 2),
          text: String(it.text).trim(),
          week_key: wk,
          created_at: now
        }));
      updated.push(`本周推进(${state.weeklyDone.length}条)`);
    }

    state.meta.lastMcpSummaryAt = now;
    await writeGistState(gistId, state);
    return {
      content: [
        {
          type: 'text',
          text: updated.length ? `已刷新 Almanac 周期汇总：${updated.join('、')}。` : '未传入需要更新的字段。'
        }
      ]
    };
  }

  if (name === 'record_evolution_shift') {
    const { domain, title, statement, source_quote, reason = '', cue = '', category = '个人成长' } = args;
    if (!title || !statement || !source_quote) {
      throw new Error('title、statement、source_quote 均为必填项');
    }

    const { gistId, state } = await readGistState();
    const now = new Date().toISOString();
    const year = new Date().getFullYear();
    let msg = '';

    if (domain === 'habit') {
      const item = {
        id: genId('h'),
        name: String(title).trim(),
        cue: String(cue).trim(),
        action: String(statement).trim(),
        positive: 1,
        source_quote: String(source_quote).trim(),
        created_at: now
      };
      state.habits.unshift(item);
      msg = `已归档习惯「${item.name}」`;
    } else if (domain === 'principle') {
      const item = {
        id: genId('p'),
        title: String(title).trim(),
        description: String(statement).trim(),
        context: '通用',
        source_quote: String(source_quote).trim(),
        created_at: now
      };
      state.principles.unshift(item);
      msg = `已归档原则「${item.title}」`;
    } else if (domain === 'goal') {
      const existing = (state.goals || []).find(g => g.title === String(title).trim());
      if (existing) {
        existing.current_vision = String(statement).trim();
        existing.updated_at = now;
        existing.revisions = existing.revisions || [];
        existing.revisions.push({
          id: genId('gr'),
          goal_id: existing.id,
          version_label: `v${existing.revisions.length + 1} · ${year}`,
          vision: String(statement).trim(),
          change_type: 'refined',
          reason: String(reason).trim(),
          source_quote: String(source_quote).trim(),
          created_at: now
        });
        msg = `已演进目标「${existing.title}」至 v${existing.revisions.length}`;
      } else {
        const gId = genId('g');
        state.goals.unshift({
          id: gId,
          title: String(title).trim(),
          horizon: '长期',
          category: String(category).trim(),
          current_vision: String(statement).trim(),
          progress: 10,
          created_at: now,
          updated_at: now,
          revisions: [
            {
              id: genId('gr'),
              goal_id: gId,
              version_label: `v1 · ${year}`,
              vision: String(statement).trim(),
              change_type: 'created',
              reason: String(reason).trim(),
              source_quote: String(source_quote).trim(),
              created_at: now
            }
          ]
        });
        msg = `已确立新目标「${String(title).trim()}」`;
      }
    } else if (domain === 'belief') {
      const existing = (state.beliefs || []).find(b => b.topic === String(title).trim());
      if (existing) {
        existing.current_statement = String(statement).trim();
        existing.updated_at = now;
        existing.revisions = existing.revisions || [];
        existing.revisions.push({
          id: genId('br'),
          belief_id: existing.id,
          version_label: `v${existing.revisions.length + 1} · ${year}`,
          statement: String(statement).trim(),
          trigger_event: String(reason).trim(),
          source_quote: String(source_quote).trim(),
          created_at: now
        });
        msg = `已演进信念「${existing.topic}」至 v${existing.revisions.length}`;
      } else {
        const bId = genId('b');
        state.beliefs.unshift({
          id: bId,
          topic: String(title).trim(),
          current_statement: String(statement).trim(),
          confidence: 80,
          created_at: now,
          updated_at: now,
          revisions: [
            {
              id: genId('br'),
              belief_id: bId,
              version_label: `v1 · ${year}`,
              statement: String(statement).trim(),
              trigger_event: String(reason).trim(),
              source_quote: String(source_quote).trim(),
              created_at: now
            }
          ]
        });
        msg = `已记录新信念「${String(title).trim()}」`;
      }
    } else {
      throw new Error('domain 必须为 habit / principle / goal / belief');
    }

    state.meta.lastMcpEvolutionAt = now;
    await writeGistState(gistId, state);
    return { content: [{ type: 'text', text: `${msg}，已同步至私有 Gist。` }] };
  }

  if (name === 'query_evolution') {
    const { state } = await readGistState();
    const snapshot = getEvolutionSnapshot(state, args.domain || 'all');
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(snapshot, null, 2)
        }
      ]
    };
  }

  throw new Error(`未知工具：${name}`);
}

async function handleRequest(req) {
  const { id, method, params } = req;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: {
          tools: {},
          resources: {},
          prompts: {}
        },
        serverInfo: SERVER_INFO
      }
    };
  }

  if (method === 'notifications/initialized') {
    return null; // Notification: no response
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }

  if (method === 'tools/call') {
    try {
      const result = await handleToolCall(params?.name, params?.arguments || {});
      return { jsonrpc: '2.0', id, result };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `执行失败：${err.message}` }]
        }
      };
    }
  }

  if (method === 'resources/list') {
    return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
  }

  if (method === 'resources/read') {
    const uri = params?.uri;
    const { state } = await readGistState();
    if (uri === 'almanac://mirror/recent') {
      const items = getTimelineItems(state, 3, 'all', 30);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(items, null, 2) }]
        }
      };
    }
    if (uri === 'almanac://evolution/snapshot') {
      const snap = getEvolutionSnapshot(state, 'all');
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(snap, null, 2) }]
        }
      };
    }
    return { jsonrpc: '2.0', id, error: { code: -32602, message: `未知资源：${uri}` } };
  }

  if (method === 'prompts/list') {
    return { jsonrpc: '2.0', id, result: { prompts: PROMPTS } };
  }

  if (method === 'prompts/get') {
    if (params?.name === 'synthesize_evolution') {
      const days = Number(params?.arguments?.days || 7);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          description: 'Almanac 周期复盘与演化提炼工作流',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text:
                  `请帮我执行一次 Almanac 复盘（过去 ${days} 天）：\n` +
                  `1. 先调用 read_mirror_timeline(${days}) 和 query_evolution() 通读我近期的经历、思绪与现有模型；\n` +
                  `2. 直接调用 update_mirror_summary 静默刷新我的「日常节律」（仅保留跨多天稳定重复的作息）和「本周推进」（仅保留真正做成、推进或彻底想通的事项，宁缺毋滥，不记焦虑抱怨或普通吃喝）；\n` +
                  `3. 结合经历与思绪（特别是反复出现的负向张力与正向洞察），剥离一次性情绪噪音，如有值得新增或演进的习惯/原则/目标/信念，列出简明草案（附我的原话），等我确认后再调用 record_evolution_shift 归档。`
              }
            }
          ]
        }
      };
    }
    return { jsonrpc: '2.0', id, error: { code: -32602, message: `未知 Prompt：${params?.name}` } };
  }

  if (id === undefined) return null;
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `不支持的方法：${method}` }
  };
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  try {
    const resp = await handleRequest(req);
    if (resp) process.stdout.write(JSON.stringify(resp) + '\n');
  } catch (err) {
    if (req.id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32603, message: err.message }
        }) + '\n'
      );
    }
  }
});
