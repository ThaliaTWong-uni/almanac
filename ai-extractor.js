import { getSetting } from './db.js';

function cleanSnippet(text, maxLen = 90) {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > maxLen ? oneLine.slice(0, maxLen) + '…' : oneLine;
}

function detectMood(text, fallback = '觉察') {
  if (/兴奋|开心|激动|太棒|满足|喜悦|期待/.test(text)) return '兴奋';
  if (/焦虑|迷茫|烦躁|压力|累|疲惫|内耗/.test(text)) return '反思';
  if (/顿悟|突然意识到|原来|发现|明白|洞察/.test(text)) return '洞察';
  if (/平静|松弛|释然|轻松|舒服/.test(text)) return '平静';
  return fallback;
}

function detectTag(text) {
  if (/目标|愿景|方向|未来|几年|职业|事业/.test(text)) return '长期目标';
  if (/睡眠|精力|作息|早起|运动|散步|健康|疲惫/.test(text)) return '精力节律';
  if (/原则|底线|决策|边界|自律/.test(text)) return '个人原则';
  if (/习惯|每天|触发|坚持|拖延|手机/.test(text)) return '行为习惯';
  if (/读书|学习|知识|笔记|思考|复盘/.test(text)) return '认知成长';
  return '随想';
}

function inferRoutineTime(text) {
  const explicit = text.match(/(\d{1,2})\s*[:：点时]\s*(\d{1,2})?/);
  if (explicit) {
    const h = String(Math.min(23, Number(explicit[1]))).padStart(2, '0');
    const m = explicit[2] ? String(Math.min(59, Number(explicit[2]))).padStart(2, '0') : '00';
    return `${h}:${m}`;
  }
  if (/早上|早晨|晨间|起床/.test(text)) return '08:00';
  if (/上午/.test(text)) return '10:00';
  if (/中午|午休|午饭/.test(text)) return '12:30';
  if (/下午|午后/.test(text)) return '15:00';
  if (/傍晚|晚饭/.test(text)) return '18:30';
  if (/睡前/.test(text)) return '22:30';
  if (/晚上|今晚|夜里/.test(text)) return '21:30';
  return '21:00';
}

function extractLocal(text, state, moodOverride) {
  const proposals = [];
  const trimmed = text.trim();
  if (!trimmed) return proposals;

  const mood = moodOverride || detectMood(trimmed);
  const tag = detectTag(trimmed);

  // 0. Check for Daily Routine activity (e.g., skincare, meals, sleep, workout)
  const isRoutine = /护肤|洗漱|洗澡|刷牙|起床|睡觉|午休|早饭|午饭|晚饭|散步|健身|跑步|运动|冥想|泡脚|喝水/.test(trimmed);
  if (isRoutine) {
    proposals.push({
      kind: 'routine',
      payload: {
        timeStr: inferRoutineTime(trimmed),
        title: cleanSnippet(trimmed, 36),
        energy: /晚上|睡前|洗澡|护肤/.test(trimmed) ? 55 : /早上|上午/.test(trimmed) ? 80 : 65
      }
    });
  }

  // 1. Propose a Thought capture if it's not purely a short routine log
  if (!isRoutine || trimmed.length > 35) {
    proposals.push({
      kind: 'thought',
      payload: {
        text: cleanSnippet(trimmed, 120),
        tag,
        mood
      }
    });
  }

  // 2. Check for Long-Term Goal or Goal Evolution
  if (/目标|愿景|未来|长期|想成为|方向|规划|调整.*目标|放弃.*目标/.test(trimmed)) {
    const matchedGoal = state.goals.find(g =>
      trimmed.includes(g.category) ||
      g.title.split(/[与和的及]/).some(part => part.length >= 2 && trimmed.includes(part.slice(0, 3)))
    );

    if (matchedGoal) {
      const changeType = /放弃|放下|不再/.test(trimmed)
        ? 'abandoned'
        : /转向|改变|调整|换成|不再只/.test(trimmed)
          ? 'pivoted'
          : 'refined';
      proposals.push({
        kind: 'goal_revision',
        payload: {
          goalId: matchedGoal.id,
          goalTitle: matchedGoal.title,
          vision: cleanSnippet(trimmed, 100),
          changeType,
          reason: '从最新记录中检测到长期目标方向的深化或调整'
        }
      });
    } else {
      proposals.push({
        kind: 'new_goal',
        payload: {
          title: cleanSnippet(trimmed.replace(/^[#*\-\s]+/, ''), 26),
          horizon: /5年|五年/.test(trimmed) ? '5年' : /1年|今年|一年/.test(trimmed) ? '1年' : '3年',
          category: tag === '随想' ? '个人成长' : tag,
          vision: cleanSnippet(trimmed, 110),
          reason: '从笔记中提炼出的新长期目标方向'
        }
      });
    }
  }

  // 3. Check for Belief Shift / Evolution
  if (/以前|曾经|原来|意识到|发现|其实|转变|不再觉得|比.*更重要/.test(trimmed)) {
    const matchedBelief = state.beliefs.find(b => {
      const keywords = (b.topic + ' ' + b.current_statement).match(/[\u4e00-\u9fa5]{2,4}/g) || [];
      return keywords.some(kw => trimmed.includes(kw));
    });

    if (matchedBelief) {
      proposals.push({
        kind: 'belief_revision',
        payload: {
          beliefId: matchedBelief.id,
          beliefTopic: matchedBelief.topic,
          statement: cleanSnippet(trimmed, 95),
          triggerEvent: '基于新录入的个人反思，对该信念进行了更新或强化'
        }
      });
    } else {
      proposals.push({
        kind: 'new_belief',
        payload: {
          topic: `${tag}观念`,
          statement: cleanSnippet(trimmed, 95),
          triggerEvent: '从个人记录中首次沉淀出的核心认知',
          confidence: 80
        }
      });
    }
  }

  // 4. Check for Principle
  if (/原则|以后|应该|不要再|底线|先.*再|优先|拒绝/.test(trimmed)) {
    proposals.push({
      kind: 'principle',
      payload: {
        title: cleanSnippet(trimmed.split(/[，。！？\n]/)[0], 24),
        description: cleanSnippet(trimmed, 95),
        context: tag
      }
    });
  }

  // 5. Check for Habit
  if (/每天|习惯|睡前|早上|午后|散步|运动|手机|写作|复盘/.test(trimmed)) {
    const isNegative = /熬夜|刷手机|刷信息流|拖延|内耗|暴食/.test(trimmed);
    proposals.push({
      kind: 'habit',
      payload: {
        name: cleanSnippet(trimmed.split(/[，。！？\n]/)[0], 22),
        cue: /睡前/.test(trimmed) ? '晚上准备入睡前' : /早上|晨/.test(trimmed) ? '早晨起床后' : '特定情境触发时',
        action: cleanSnippet(trimmed, 80),
        positive: !isNegative
      }
    });
  }

  return proposals;
}

async function extractWithLLM(text, state, moodOverride) {
  const apiBaseUrl = getSetting('apiBaseUrl', 'https://api.openai.com/v1').replace(/\/+$/, '');
  const apiKey = getSetting('apiKey', '');
  const apiModel = getSetting('apiModel', 'gpt-4o-mini');

  const contextSummary = {
    existingBeliefs: state.beliefs.map(b => ({ id: b.id, topic: b.topic, current: b.current_statement })),
    existingGoals: state.goals.map(g => ({ id: g.id, title: g.title, current: g.current_vision }))
  };

  const systemPrompt = `你是 MirrorOS 个人认知建模引擎。请根据用户新输入的随手记或历史笔记，结合其已有信念和长期目标，提炼出结构化更新提案。
只返回合法 JSON 对象，格式为：
{
  "proposals": [
    { "kind": "thought", "payload": { "text": "...", "tag": "2-4字主题", "mood": "兴奋|平静|觉察|洞察|反思" } },
    { "kind": "belief_revision", "payload": { "beliefId": "已有belief的id", "beliefTopic": "...", "statement": "更新后的信念表述", "triggerEvent": "触发原因" } },
    { "kind": "new_belief", "payload": { "topic": "...", "statement": "...", "triggerEvent": "...", "confidence": 80 } },
    { "kind": "goal_revision", "payload": { "goalId": "已有goal的id", "goalTitle": "...", "vision": "演变后的长期目标表述", "changeType": "refined|pivoted|achieved|abandoned", "reason": "变化原因" } },
    { "kind": "new_goal", "payload": { "title": "...", "horizon": "1年|3年|5年|长期", "category": "...", "vision": "...", "reason": "..." } },
    { "kind": "principle", "payload": { "title": "...", "description": "...", "context": "..." } },
    { "kind": "habit", "payload": { "name": "...", "cue": "触发条件", "action": "具体行为", "positive": true } }
  ]
}
规则：只提炼文本中真正有依据的项，不要胡编。至少提取 1 条 thought；如果与已有信念或目标相关，优先生成 belief_revision / goal_revision。`;

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const res = await fetch(`${apiBaseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: apiModel,
      temperature: 0.3,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: `已有模型上下文：\n${JSON.stringify(contextSummary)}\n\n用户新记录（心情：${moodOverride || '未指定'}）：\n${text}`
        }
      ]
    })
  });

  if (!res.ok) {
    throw new Error(`LLM API returned ${res.status}`);
  }

  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content || '';
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('LLM output did not contain JSON');
  const parsed = JSON.parse(jsonMatch[0]);
  if (!Array.isArray(parsed.proposals)) throw new Error('Invalid proposals array');
  return parsed.proposals;
}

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

function normalizeProposals(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    let kind = item.kind || item.type || item.category;
    let payload = item.payload || item.data;

    // Handle keyed object like { routine: { timeStr: "...", title: "..." } }
    if (!kind) {
      const matchedKey = Object.keys(item).find(k => VALID_KINDS.has(k));
      if (matchedKey) {
        kind = matchedKey;
        payload = item[matchedKey];
      }
    }

    // Handle flat object like { type: "routine", timeStr: "21:30", title: "..." }
    if (kind && (!payload || typeof payload !== 'object')) {
      const { kind: _k, type: _t, category: _c, payload: _p, data: _d, ...rest } = item;
      payload = rest;
    }

    if (typeof kind === 'string' && VALID_KINDS.has(kind) && payload && typeof payload === 'object') {
      out.push({ kind, payload });
    }
  }
  return out;
}

export async function extractProposals(text, state, moodOverride) {
  const aiMode = getSetting('aiMode', 'local');
  if (aiMode === 'llm') {
    try {
      const llmProposals = await extractWithLLM(text, state, moodOverride);
      return { engine: 'llm', proposals: llmProposals };
    } catch (err) {
      const fallback = extractLocal(text, state, moodOverride);
      return { engine: 'local_fallback', warning: err.message, proposals: fallback };
    }
  }
  return { engine: 'local', proposals: extractLocal(text, state, moodOverride) };
}

function buildLocalReply(userText, proposals, state) {
  const parts = [];
  const routineProp = proposals.find(p => p.kind === 'routine');
  const goalProp = proposals.find(p => p.kind === 'goal_revision' || p.kind === 'new_goal');
  const beliefProp = proposals.find(p => p.kind === 'belief_revision' || p.kind === 'new_belief');
  const principleProp = proposals.find(p => p.kind === 'principle');
  const habitProp = proposals.find(p => p.kind === 'habit');

  if (routineProp && !goalProp && !beliefProp) {
    parts.push(`记下这条日常节律了（${routineProp.payload.timeStr} · ${routineProp.payload.title}）。这是你最近每天固定会做的流程，还是今天临时调整的？`);
  } else if (goalProp) {
    if (goalProp.kind === 'goal_revision') {
      parts.push(`我注意到你刚刚谈到了长期目标「${goalProp.payload.goalTitle}」的变化。目标随着认知更新而调整是很自然的事，是什么具体触发了你这次重新思考它的方向？`);
    } else {
      parts.push(`听起来你在酝酿一个新的长期方向：「${goalProp.payload.title}」。如果往后看 1–3 年，你最希望这件事给你带来什么样的状态？`);
    }
  } else if (beliefProp) {
    if (beliefProp.kind === 'belief_revision') {
      parts.push(`你对「${beliefProp.payload.beliefTopic}」的看法似乎又深了一层。对比你之前的想法，这次转变最关键的契机是什么？`);
    } else {
      parts.push(`这是一个很清晰的自我觉察。你觉得这个新认知会怎么影响你接下来做决定？`);
    }
  } else if (principleProp || habitProp) {
    parts.push(`很落地！把觉察转化为具体的原则或日常习惯，最容易真正改变行为。你在实际执行时，觉得最容易卡住的触发点会是什么？`);
  } else {
    const activeGoal = state.goals[0]?.title;
    parts.push(
      activeGoal
        ? `我记下了你此刻的这个想法。顺着聊一句：这件事和你目前的长期目标「${activeGoal}」有联系吗，还是纯粹当下的情绪与灵感？`
        : `我记下了你此刻的想法。能多说一点吗——是什么让你现在突然想到这件事的？`
    );
  }

  if (proposals.length > 0) {
    parts.push(`（我已从这段对话中提炼了 ${proposals.length} 条可沉淀的更新放到右侧，你可以按需采纳。）`);
  }
  return parts.join('\n\n');
}

export async function chatAndExtract(userText, chatHistory, state) {
  const aiMode = getSetting('aiMode', 'local');

  if (aiMode === 'llm') {
    try {
      const apiBaseUrl = getSetting('apiBaseUrl', 'https://api.openai.com/v1').replace(/\/+$/, '');
      const apiKey = getSetting('apiKey', '');
      const apiModel = getSetting('apiModel', 'gpt-4o-mini');

      const modelSnapshot = {
        beliefs: state.beliefs.map(b => ({ id: b.id, topic: b.topic, current: b.current_statement })),
        goals: state.goals.map(g => ({ id: g.id, title: g.title, horizon: g.horizon, current: g.current_vision })),
        principles: state.principles.map(p => p.title),
        habits: state.habits.map(h => ({ name: h.name, cue: h.cue }))
      };

      const systemPrompt = `你是 Meridian 的个人认知镜像伙伴。你了解用户的个人模型（信念、长期目标、原则、习惯）。
请同时完成两件事，并以严格 JSON 返回：
1. "reply": 用温和、真诚、简洁的中文回应用户（2-4 句话），可结合用户已有的信念或长期目标给出有洞察力的反馈或追问。
2. "proposals": 如果用户的发言中包含值得沉淀到个人模型的新思绪、信念演化、长期目标变化、行动原则、习惯或日常节律，提炼为数组（如果没有可沉淀项则返回空数组 []）。
proposals 每个元素必须包含 "kind" 和 "payload" 两个字段，例如：
- {"kind": "routine", "payload": {"timeStr": "21:30", "title": "晚间护肤（使用a）", "energy": 55}}
- {"kind": "thought", "payload": {"text": "...", "tag": "主题", "mood": "觉察"}}
- {"kind": "belief_revision", "payload": {"beliefId": "...", "beliefTopic": "...", "statement": "...", "triggerEvent": "..."}}
- {"kind": "new_belief", "payload": {"topic": "...", "statement": "...", "triggerEvent": "...", "confidence": 80}}
- {"kind": "goal_revision", "payload": {"goalId": "...", "goalTitle": "...", "vision": "...", "changeType": "refined", "reason": "..."}}
- {"kind": "new_goal", "payload": {"title": "...", "horizon": "3年", "category": "...", "vision": "...", "reason": "..."}}
- {"kind": "principle", "payload": {"title": "...", "description": "...", "context": "..."}}
- {"kind": "habit", "payload": {"name": "...", "cue": "...", "action": "...", "positive": true}}
注意：像护肤、洗漱、作息、运动、饮食等日常具体行为，应归类为 routine（日常节律）或 habit，不要误归为 thought（思绪）。
只返回合法 JSON：{ "reply": "...", "proposals": [...] }。`;

      const recentMsgs = chatHistory.slice(-8).map(m => ({ role: m.role, content: m.content }));
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const res = await fetch(`${apiBaseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: apiModel,
          temperature: 0.5,
          messages: [
            { role: 'system', content: `${systemPrompt}\n\n用户当前个人模型：\n${JSON.stringify(modelSnapshot)}` },
            ...recentMsgs,
            { role: 'user', content: userText }
          ]
        })
      });

      if (!res.ok) throw new Error(`LLM API returned ${res.status}`);
      const data = await res.json();
      const raw = data?.choices?.[0]?.message?.content || '';
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('Invalid JSON from LLM');
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        engine: 'llm',
        reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : '收到，我记下了你的想法。',
        proposals: normalizeProposals(parsed.proposals)
      };
    } catch (err) {
      const proposals = extractLocal(userText, state);
      return {
        engine: 'local_fallback',
        warning: err.message,
        reply: buildLocalReply(userText, proposals, state),
        proposals
      };
    }
  }

  const proposals = extractLocal(userText, state);
  return {
    engine: 'local',
    reply: buildLocalReply(userText, proposals, state),
    proposals
  };
}

const PROPOSALS_DELIM = '<<<PROPOSALS>>>';

export async function chatAndExtractStream(userText, chatHistory, state, callbacks = {}) {
  const { onThinking = () => {}, onChunk = () => {} } = callbacks;
  const aiMode = getSetting('aiMode', 'local');

  const emitLocalStream = async (engine, warning) => {
    const proposals = extractLocal(userText, state);
    const reply = buildLocalReply(userText, proposals, state);
    onThinking();
    await new Promise(r => setTimeout(r, 220));
    for (let i = 0; i < reply.length; i += 2) {
      onChunk(reply.slice(i, i + 2));
      await new Promise(r => setTimeout(r, 18));
    }
    return { engine, warning, reply, proposals };
  };

  if (aiMode !== 'llm') {
    return emitLocalStream('local');
  }

  try {
    const apiBaseUrl = getSetting('apiBaseUrl', 'https://api.openai.com/v1').replace(/\/+$/, '');
    const apiKey = getSetting('apiKey', '');
    const apiModel = getSetting('apiModel', 'gpt-4o-mini');

    const modelSnapshot = {
      beliefs: state.beliefs.map(b => ({ id: b.id, topic: b.topic, current: b.current_statement })),
      goals: state.goals.map(g => ({ id: g.id, title: g.title, horizon: g.horizon, current: g.current_vision })),
      principles: state.principles.map(p => p.title),
      habits: state.habits.map(h => ({ name: h.name, cue: h.cue })),
      routine: state.routine.map(r => `${r.time_str} ${r.title}`),
      recentExperiences: (state.experiences || []).slice(0, 15).map(e => `${e.occurred_at} [${e.category}] ${e.summary}`)
    };

    const systemPrompt = `你是 Meridian 的个人认知镜像伙伴，了解用户的个人模型（经历、思绪、日常节律、习惯、原则、长期目标、信念）。
请按以下严格格式输出（不要使用 Markdown 代码块包裹整个输出）：
第一部分：直接用温和、真诚、简洁的中文自然回复用户（2-4 句话），可结合其已有模型和近期经历给出洞察或回应。
第二部分：在回复结束后，另起一行输出分隔符 ${PROPOSALS_DELIM}，紧接着输出一个合法 JSON 数组，包含从用户这句话中**确实值得沉淀**到个人模型的更新项。

【严守个人建模铁律——务必严格遵守】：
1. **纯客观白描，严禁夹带任何 AI 评语、推断或建议**：
   - 严禁把你在第一部分给用户的建议、方案、猜测提炼进 proposals！
   - 严禁给用户的事实擅自加上主观评价或形容词（例如用户说“今天喝了将近两大缸水”，summary 只能写“今天喝了将近两大缸水”，**绝对不能**擅自补充“饮水量明显偏多”“不太健康”“有点焦虑”这类 AI 的 comment！）。
2. **精准克制（纯应答返回 []，有个人特征必须提炼）**：
   - 仅当用户只是纯应答/寒暄/无信息感叹（如“ok”“好的”“嗯”“你好”、单纯一句“好饿”）时，返回 []。
   - 只要用户透露了**个人偏好/喜恶/审美**（如“很喜欢橘绿之泉的味道”“喜欢清淡饮食”）、**真实发生过的事件/行为**、**有内容的想法/感受/反思**，就**应该**提炼出来！
3. **严格区分类型**：
   - experience（经历）：只用中性、白描的语言记录用户身上**已经实际发生过的客观事件或已完成的行为**（不评价、不引申）。像“好饿啊”“想吃某样东西”这类未发生的主观愿望或生理感叹，不属于经历。
   - thought（思绪）：记录用户表达的**个人偏好/审美喜恶（tag 可填"偏好"）**、反思、观点、困惑或自我觉察（严格保持用户原意，不夹带 AI 评语）。
   - habit（习惯）：绝不从单次行为里硬拔高；仅当结合 recentExperiences 观察到同类经历已经多次稳定重复出现，或用户明确描述自己长期重复的模式时才归纳。
   - routine（日常节律）：仅当用户明确说明某件事是每天固定作息时间块，或从多条经历中观察到固定时间规律时才提炼。
   - belief_revision / new_belief / goal_revision / new_goal / principle：仅当从用户表达或近期变迁中能清晰归纳出个人观念、长期目标或决策原则（及其变化）时才提炼。

数组元素必须包含 "kind" 和 "payload"，例如：
[{"kind":"experience","payload":{"summary":"今天喝了将近两大缸水","category":"饮食","occurredAt":"12-05 00:29"}}]
支持的 kind：
- experience: {"summary":"客观事实/单次行为描述","category":"饮食|健康|工作|关系|日常","occurredAt":"MM-DD HH:mm"}
- routine: {"timeStr":"HH:MM","title":"...","energy":60}
- thought: {"text":"...","tag":"主题","mood":"觉察"}
- belief_revision: {"beliefId":"...","beliefTopic":"...","statement":"...","triggerEvent":"...","sourceQuote":"逐字摘录用户原话"}
- new_belief: {"topic":"...","statement":"...","triggerEvent":"...","confidence":80,"sourceQuote":"逐字摘录用户原话"}
- goal_revision: {"goalId":"...","goalTitle":"...","vision":"...","changeType":"refined","reason":"...","sourceQuote":"逐字摘录用户原话"}
- new_goal: {"title":"...","horizon":"3年","category":"...","vision":"...","reason":"...","sourceQuote":"逐字摘录用户原话"}
- principle: {"title":"...","description":"...","context":"...","sourceQuote":"逐字摘录用户原话"}
- habit: {"name":"...","cue":"...","action":"...","positive":true,"sourceQuote":"逐字摘录用户原话"}
注意：凡是提炼 habit / principle / belief / goal，都必须在 sourceQuote 中逐字节选用户原话里最关键的一句（不要改写）。`;

    const nowStr = new Date().toLocaleString('zh-CN', { hour12: false, weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const recentMsgs = chatHistory.slice(-8).map(m => ({ role: m.role, content: m.content }));
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const res = await fetch(`${apiBaseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: apiModel,
        temperature: 0.5,
        stream: true,
        messages: [
          { role: 'system', content: `${systemPrompt}\n\n当前本地时间：${nowStr}\n用户当前个人模型：\n${JSON.stringify(modelSnapshot)}` },
          ...recentMsgs,
          { role: 'user', content: userText }
        ]
      })
    });

    if (!res.ok) throw new Error(`LLM API returned ${res.status}`);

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
          if (delta.reasoning_content) {
            onThinking();
          }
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
          // ignore partial SSE JSON lines
        }
      }
    }

    let reply = fullText;
    let proposals = [];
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
      if (fullText.length > emittedLen) {
        onChunk(fullText.slice(emittedLen));
      }
      reply = fullText.trim();
    }

    return {
      engine: 'llm',
      reply: reply || '收到，我记下了你的想法。',
      proposals
    };
  } catch (err) {
    return emitLocalStream('local_fallback', err.message);
  }
}

export async function synthesizeRoutineFromData(state) {
  const experiences = (state.experiences || []).slice(0, 40);
  const recentUserMsgs = (state.chatMessages || [])
    .filter(m => m.role === 'user')
    .slice(-20)
    .map(m => `${new Date(m.created_at).toLocaleString('zh-CN', { hour12: false })} ${m.content}`);

  const aiMode = getSetting('aiMode', 'local');
  if (aiMode !== 'llm') {
    const inferred = experiences
      .slice(0, 6)
      .map(e => ({
        timeStr: inferRoutineTime(e.occurred_at + ' ' + e.summary),
        title: cleanSnippet(e.summary, 28),
        energy: /晚|睡|护肤/.test(e.summary) ? 55 : /早|上午/.test(e.summary) ? 80 : 65
      }));
    return { engine: 'local', items: inferred };
  }

  const apiBaseUrl = getSetting('apiBaseUrl', 'https://api.openai.com/v1').replace(/\/+$/, '');
  const apiKey = getSetting('apiKey', '');
  const apiModel = getSetting('apiModel', 'deepseek-flash');

  const prompt = `你是 Meridian 个人节律观察员。请仅基于以下用户真实记录的「经历」和「对话事实」，归纳出用户「典型一天」的日常节律画像（按时间先后排序，最多 8 条）。
严格要求：
1. 只归纳用户真实发生过或明确提及的作息/日常行为，绝不要编造用户没提过的事情，绝不要塞入 AI 建议！
2. 用中性、简洁的白描（如“晚餐”“晚间护肤”“深夜仍未入睡”），不加主观评语。
3. 如果数据还很少，有多少真实依据就归纳多少条（不要硬凑）。
只返回合法 JSON 对象：
{ "items": [ { "timeStr": "HH:MM", "title": "简短客观描述", "energy": 65 } ] }`;

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const res = await fetch(`${apiBaseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: apiModel,
      temperature: 0.2,
      messages: [
        { role: 'system', content: prompt },
        {
          role: 'user',
          content: `用户历史经历：\n${JSON.stringify(experiences.map(e => `${e.occurred_at} [${e.category}] ${e.summary}`))}\n\n用户近期发言：\n${JSON.stringify(recentUserMsgs)}`
        }
      ]
    })
  });

  if (!res.ok) throw new Error(`LLM API returned ${res.status}`);
  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content || '';
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('模型未返回有效 JSON');
  const parsed = JSON.parse(match[0]);
  const items = Array.isArray(parsed.items)
    ? parsed.items
        .filter(it => it && it.timeStr && it.title)
        .map(it => ({
          timeStr: String(it.timeStr).slice(0, 5),
          title: String(it.title).trim(),
          energy: Math.max(10, Math.min(100, Number(it.energy || 65)))
        }))
    : [];
  return { engine: 'llm', items };
}

export async function classifyTimelineEntry(text) {
  const trimmed = text.trim();
  const aiMode = getSetting('aiMode', 'local');

  const localClassify = () => {
    const looksLikeThought = /觉得|感觉|意识到|发现|其实|好像|思考|困惑|应该|不想|希望|也许|大概|意义|价值/.test(trimmed);
    return {
      kind: looksLikeThought ? 'thought' : 'experience',
      tag: detectTag(trimmed),
      mood: detectMood(trimmed),
      category: /吃|喝|饭|水/.test(trimmed) ? '饮食' : /睡|护肤|运动|散步/.test(trimmed) ? '健康' : '日常'
    };
  };

  if (aiMode !== 'llm') return localClassify();

  try {
    const apiBaseUrl = getSetting('apiBaseUrl', 'https://api.openai.com/v1').replace(/\/+$/, '');
    const apiKey = getSetting('apiKey', '');
    const apiModel = getSetting('apiModel', 'deepseek-flash');
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const res = await fetch(`${apiBaseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: apiModel,
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content:
              '判断用户输入更属于「experience（已经实际发生过的客观事件或已完成的行为）」还是「thought（主观想法、感受、愿望、想吃/想做某事、反思、观点）」。像“好饿啊”“想吃火锅”属于 thought 而不是 experience。只返回合法 JSON：{"kind":"experience"|"thought","category":"饮食|健康|工作|关系|日常","tag":"2-4字主题","mood":"平静|觉察|洞察|反思|兴奋"}。'
          },
          { role: 'user', content: trimmed }
        ]
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content || '';
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('No JSON');
    const parsed = JSON.parse(match[0]);
    return {
      kind: parsed.kind === 'thought' ? 'thought' : 'experience',
      category: parsed.category || '日常',
      tag: parsed.tag || '随想',
      mood: parsed.mood || '觉察'
    };
  } catch {
    return localClassify();
  }
}

export async function synthesizeDeepPatterns(state) {
  const aiMode = getSetting('aiMode', 'local');
  if (aiMode !== 'llm') return [];

  const experiences = (state.experiences || []).slice(0, 40);
  const thoughts = (state.thoughts || []).slice(0, 40);
  if (experiences.length + thoughts.length < 6) return [];

  const apiBaseUrl = getSetting('apiBaseUrl', 'https://api.openai.com/v1').replace(/\/+$/, '');
  const apiKey = getSetting('apiKey', '');
  const apiModel = getSetting('apiModel', 'deepseek-flash');
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const existing = {
    beliefs: (state.beliefs || []).map(b => ({ id: b.id, topic: b.topic, current: b.current_statement })),
    goals: (state.goals || []).map(g => ({ id: g.id, title: g.title, current: g.current_vision })),
    principles: (state.principles || []).map(p => p.title),
    habits: (state.habits || []).map(h => h.name)
  };

  const prompt = `你是 Meridian 的跨时间深度观察引擎。请通读用户积累的「历史经历」与「历史思绪」，结合其「已有模型」，只在存在**多条真实证据支撑**的情况下，归纳出用户尚未入库的新规律或演化变迁。
严格铁律：
1. 只基于多条客观证据归纳，绝不从单次事件硬凑，绝不编造，绝不输出 AI 建议，不重复已有条目。
2. 如果没有足够明确的新规律或观念变迁，直接返回 {"proposals":[]}。
3. 最多返回 2 条最有价值的发现。
支持 kind：habit / principle / belief_revision / new_belief / goal_revision / new_goal（每项必须含 kind 和 payload，且 payload 内必须附带 "sourceQuote" 字段，逐字节选支撑该结论的用户历史原话或摘要）。
只返回合法 JSON：{"proposals":[...]}`;

  const res = await fetch(`${apiBaseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: apiModel,
      temperature: 0.2,
      messages: [
        { role: 'system', content: prompt },
        {
          role: 'user',
          content: `已有模型：\n${JSON.stringify(existing)}\n\n历史经历：\n${JSON.stringify(experiences.map(e => `${e.occurred_at} ${e.summary}`))}\n\n历史思绪：\n${JSON.stringify(thoughts.map(t => `${t.created_at.slice(0, 10)} ${t.text}`))}`
        }
      ]
    })
  });

  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content || '';
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return [];
  const parsed = JSON.parse(match[0]);
  return normalizeProposals(parsed.proposals);
}
