/**
 * Pure VIA Overuse × Conflict Diagnosis & Dual-Profile Chemistry Engine
 * ---------------------------------------------------------------------
 * Reusable commercial core:
 *   - Accepts Hackathon behavioral signals + micro-dilemma OR standard 213-item `rawScaleScores`
 *   - Runs fast deterministic VIA conflict scoring (<5ms)
 *   - Optionally enriches copy via OpenAI-compatible LLM within a strict 3.5s timeout
 */

const {
  VIA_VIRTUES,
  VIA_STRENGTHS,
  STRENGTH_BY_ID,
  STRENGTH_BY_IPIP,
  QUICK_MICRO_QUESTIONS,
} = require('./taxonomy');

function scoreFromInputs({ dilemmaText = '', quickChoices = {}, behaviorTopics = [], rawScaleScores = null }) {
  const scores = {};
  const suppressVotes = {};
  for (const s of VIA_STRENGTHS) {
    scores[s.id] = 1.0;
    suppressVotes[s.id] = 0;
  }

  // 1. Standard VIA / IPIP-VIA scale scores (1.0 - 5.0 mean score per subscale) — ready for post-hackathon commercial site!
  if (rawScaleScores && typeof rawScaleScores === 'object') {
    for (const [key, val] of Object.entries(rawScaleScores)) {
      const num = Number(val);
      if (!Number.isFinite(num)) continue;
      const matched = STRENGTH_BY_ID[key] || STRENGTH_BY_IPIP[key];
      if (matched) {
        scores[matched.id] += num * 2.5;
      }
    }
  }

  // 2. Quick Situational Micro-Choices
  for (const q of QUICK_MICRO_QUESTIONS) {
    const picked = quickChoices[q.id];
    if (!picked) continue;
    const opt = q.options.find((o) => o.id === picked);
    if (!opt) continue;
    for (const [sid, delta] of Object.entries(opt.boosts || {})) {
      if (scores[sid] !== undefined) scores[sid] += delta;
    }
    if (opt.suppresses && suppressVotes[opt.suppresses] !== undefined) {
      suppressVotes[opt.suppresses] += 2.5;
    }
  }

  // 3. Free-text dilemma + behavioral footprint topics (Zhihu favlists / followees / articles)
  const combinedCorpus = `${dilemmaText} ${(behaviorTopics || []).join(' ')}`.toLowerCase();
  if (combinedCorpus.trim()) {
    for (const s of VIA_STRENGTHS) {
      let hits = 0;
      for (const kw of s.keywords) {
        if (combinedCorpus.includes(kw.toLowerCase())) {
          hits += 1;
        }
      }
      if (hits > 0) {
        // Weight direct dilemma text higher than background topics
        const directHits = s.keywords.filter((kw) => dilemmaText.toLowerCase().includes(kw.toLowerCase())).length;
        scores[s.id] += directHits * 2.2 + (hits - directHits) * 0.9;
        if (s.antidoteId) {
          suppressVotes[s.antidoteId] = (suppressVotes[s.antidoteId] || 0) + directHits * 1.3 + 0.5;
        }
      }
    }
  }

  // Fallback tie-breaker if completely empty input
  if (!dilemmaText.trim() && Object.keys(quickChoices).length === 0 && (!behaviorTopics || behaviorTopics.length === 0) && !rawScaleScores) {
    scores.judgment += 4.5;
    scores.prudence += 3.8;
    suppressVotes.valor += 3.0;
  }

  const ranked = [...VIA_STRENGTHS].sort((a, b) => scores[b.id] - scores[a.id]);
  const overused = ranked[0];
  const coOverused = ranked[1];

  // Determine the locked/starved counterweight strength
  let suppressedId = overused.antidoteId || 'valor';
  let bestSuppressScore = -1;
  for (const [sid, sv] of Object.entries(suppressVotes)) {
    if (sid !== overused.id && sid !== coOverused.id && sv > bestSuppressScore) {
      bestSuppressScore = sv;
      suppressedId = sid;
    }
  }
  const suppressed = STRENGTH_BY_ID[suppressedId] || STRENGTH_BY_ID.valor;

  // Normalize top 5 signature silhouette (0 - 100 scale for radar/bars)
  const maxScore = Math.max(...Object.values(scores), 1);
  const topFive = ranked.slice(0, 5).map((s, idx) => ({
    id: s.id,
    zhName: s.zhName,
    enName: s.enName,
    virtueZh: VIA_VIRTUES[s.virtue].zh,
    color: VIA_VIRTUES[s.virtue].color,
    intensity: Math.min(98, Math.max(58 - idx * 6, Math.round((scores[s.id] / maxScore) * 95))),
    zone: idx === 0 ? 'overuse' : idx === 1 ? 'co_overuse' : 'optimal',
  }));

  return { overused, coOverused, suppressed, topFive };
}

function buildDeterministicCopy({ overused, coOverused, suppressed, dilemmaText, behaviorEvidence }) {
  const snippet = dilemmaText && dilemmaText.trim()
    ? `面对「${dilemmaText.trim().slice(0, 32)}${dilemmaText.trim().length > 32 ? '…' : ''}」，`
    : '';

  const headline = `${snippet}你卡住真不是因为懒或能力差，而是【${overused.zhName} + ${coOverused.zhName}】用力过猛，把【${suppressed.zhName}】锁死了。`;

  const evidenceLine = behaviorEvidence && behaviorEvidence.length > 0
    ? `从你的行为切片（高频关注「${behaviorEvidence.slice(0, 3).join(' / ')}」）能清晰看到：`
    : '从你的处境反映出的行为惯性能清晰看到：';

  const mechanism = `${evidenceLine}你原本最大的天赋是「${overused.optimalTag}」，但在高压或不确定性下退化成了「${overused.overuseTitle}」——${overused.overuseSymptom} 越想靠【${coOverused.zhName}】求一个万全解，真正能破局的【${suppressed.zhName}】就越发被按在地上动弹不得。`;

  const counterIntuitiveRx = overused.microAction;

  // Personal Operating Manual (个人使用说明书 — face-saving, shareable social card!)
  const manualCard = {
    archetypeTitle: `${overused.zhName}满格 · ${coOverused.zhName}驱动型`,
    factoryAdvantage: `${overused.optimalTag} × ${coOverused.optimalTag}`,
    overheatWarning: `当陷入「${overused.overuseTitle}」时，会表现为沉默死磕或疯狂搜集信息，请勿催促讲大道理。`,
    rebootButton: `帮我把目标砍到最小一步，用【${suppressed.zhName}】推我先交一个 60 分草稿。`,
    bestPartnerHint: `最适合搭配高【${suppressed.zhName}】或【${STRENGTH_BY_ID[coOverused.antidoteId]?.zhName || '热情'}】的行动派拍档互补。`,
  };

  // Targeted Zhihu search queries using concrete behavioral overuse symptoms (avoids matching "lack of X")
  const symptomKeywords = {
    curiosity: '兴趣太多 三分钟热度 收藏夹吃灰 怎么专注主线',
    love_of_learning: '总觉得没准备好 一直看教程不敢动手 怎么破局',
    judgment: '想太多 反复纠结 权衡利弊 停止精神内耗 行动',
    originality: '总想憋大招 眼高手低 怎么先做出MVP',
    perspective: '想得太深 眼高手低 精神内耗 怎么落地行动',
    valor: '冲动硬刚 情绪上头 怎么稳住节奏',
    perseverance: '沉没成本 死磕到底 怎么学会及时止损',
    integrity: '冒牌货综合征 配得感 完美人设 内耗',
    zest: '三分钟热度 精力透支 倦怠期 怎么恢复能量',
    love: '亲密关系 患得患失 过度依赖 怎么建立边界',
    kindness: '讨好型人格 不好意思拒绝别人 怎么立边界',
    social_intelligence: '高敏感 过度揣摩别人 读空气 精神内耗 自救',
    teamwork: '小组合作 低效拉扯 怎么推进拍板',
    fairness: '职场不公平 心理不平衡 怎么停止内耗专注自己',
    leadership: '事必躬亲 不放心别人 控制欲 心累 怎么放权',
    forgiveness: '对过去耿耿于怀 后悔自责 怎么翻篇向前看',
    humility: '配得感低 不自信 不敢争取机会 怎么突破',
    prudence: '前怕狼后怕虎 害怕犯错 不敢开始 怎么行动',
    self_regulation: '计划表太满 报复性熬夜 拖延自责 怎么破局',
    appreciation_of_beauty: '完美主义 拖延 初稿羞耻 先完成再完美',
    gratitude: '不好意思谈回报 人情包袱 怎么大方争取利益',
    hope: '盲目乐观 低估时间 截止日前突击 怎么改',
    humor: '用自嘲逃避问题 假装摆烂 怎么认真面对目标',
    spirituality: '追问意义 虚无感 迷茫期 怎么靠具体小事破局',
  };

  const zhihuSearchQueries = [
    symptomKeywords[overused.id] || `${overused.overuseTitle} 精神内耗 破局 经验`,
    `${coOverused.keywords[0] || coOverused.zhName} 停止内耗 真实经历`,
  ];

  return {
    headline,
    mechanism,
    counterIntuitiveRx,
    manualCard,
    zhihuSearchQueries,
  };
}

async function maybeEnrichWithLLM(baseDiagnosis, dilemmaText, behaviorEvidence, llmCall) {
  if (typeof llmCall !== 'function' || !dilemmaText || !dilemmaText.trim()) {
    return { ...baseDiagnosis, engineSource: 'deterministic_via_v1' };
  }
  try {
    const prompt = [
      '你是积极心理学 VIA 优势过载（Overuse）临床与产品专家。请针对用户的真实纠结，输出一针见血、克制学术黑话的大白话 JSON（严禁空洞鸡汤）：',
      `用户当下卡点：${dilemmaText.trim().slice(0, 180)}`,
      behaviorEvidence?.length ? `用户知乎行为足迹词：${behaviorEvidence.slice(0, 5).join('、')}` : '',
      `底层已锁定病灶：主过载优势【${baseDiagnosis.overused.zhName}（${baseDiagnosis.overused.overuseTitle}）】+ 副过载【${baseDiagnosis.coOverused.zhName}】，被锁死的破局优势【${baseDiagnosis.suppressed.zhName}】。`,
      '请严格只返回合法 JSON 对象，包含 3 个字段：',
      '{"headline":"一句话反直觉病灶定性（不超过48字，格式：你卡住不是因为…，而是【…】过载把【…】锁死了）","mechanism":"两句话拆穿两项优势如何打架导致内耗（不超过110字）","counterIntuitiveRx":"一个今晚15分钟内能立刻执行的反直觉微动作（不超过65字）"}',
    ].filter(Boolean).join('\n');

    const raw = await llmCall(prompt);
    if (raw) {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.headline && parsed.mechanism && parsed.counterIntuitiveRx) {
          return {
            ...baseDiagnosis,
            headline: String(parsed.headline).slice(0, 90),
            mechanism: String(parsed.mechanism).slice(0, 220),
            counterIntuitiveRx: String(parsed.counterIntuitiveRx).slice(0, 130),
            engineSource: 'via_hybrid_llm',
          };
        }
      }
    }
  } catch (_err) {
    // Graceful silent fallback within 3.5s budget
  }
  return { ...baseDiagnosis, engineSource: 'deterministic_via_v1' };
}

async function diagnoseViaSlice(input = {}, options = {}) {
  const { overused, coOverused, suppressed, topFive } = scoreFromInputs(input);
  const behaviorEvidence = (input.behaviorTopics || []).slice(0, 5);
  const copy = buildDeterministicCopy({
    overused,
    coOverused,
    suppressed,
    dilemmaText: input.dilemmaText || '',
    behaviorEvidence,
  });

  const baseResult = {
    overused: {
      id: overused.id,
      ipipKey: overused.ipipKey,
      zhName: overused.zhName,
      enName: overused.enName,
      virtueZh: VIA_VIRTUES[overused.virtue].zh,
      optimalTag: overused.optimalTag,
      overuseTitle: overused.overuseTitle,
      overuseSymptom: overused.overuseSymptom,
      stateMood: overused.stateMood,
    },
    coOverused: {
      id: coOverused.id,
      zhName: coOverused.zhName,
      enName: coOverused.enName,
      overuseTitle: coOverused.overuseTitle,
    },
    suppressed: {
      id: suppressed.id,
      zhName: suppressed.zhName,
      enName: suppressed.enName,
      virtueZh: VIA_VIRTUES[suppressed.virtue].zh,
      optimalTag: suppressed.optimalTag,
      underuseTitle: suppressed.underuseTitle,
    },
    topFive,
    ...copy,
  };

  return maybeEnrichWithLLM(baseResult, input.dilemmaText, behaviorEvidence, options.llmCall);
}

/**
 * Lightweight B Module: Dual-Profile VIA Complementarity & Friction Matcher
 * Reuses the exact same single-person slice JSONs — zero extra Zhihu endpoints needed!
 */
function matchDualViaProfiles(sliceA, sliceB, nameA = '发起方', nameB = '受邀搭档') {
  const aOver = sliceA.overused;
  const bOver = sliceB.overused;
  const aSup = sliceA.suppressed;
  const bSup = sliceB.suppressed;

  const aUnlocksB = sliceA.topFive.some((s) => s.id === bSup.id);
  const bUnlocksA = sliceB.topFive.some((s) => s.id === aSup.id);
  const sameOveruse = aOver.id === bOver.id;

  let chemistryTitle = '错位互补 · 稳态推进同盟';
  let synergyScore = 84;
  let complementarity = '';
  let frictionPoint = '';
  let collaborationRule = '';

  if (aUnlocksB && bUnlocksA) {
    chemistryTitle = '天选互锁齿轮 · 双向解印拍档';
    synergyScore = 95;
    complementarity = `${nameA}自带的高能优势恰好能唤醒${nameB}被锁死的【${bSup.zhName}】，而${nameB}的长板又能反向托住${nameA}缺失的【${aSup.zhName}】——你俩组队属于天然的“油门配方向盘”。`;
  } else if (sameOveruse) {
    chemistryTitle = `双倍【${aOver.zhName}】共鸣体 · 极易同频也极易共振内耗`;
    synergyScore = 81;
    complementarity = `你俩太懂彼此为什么卡住了！聊起深度话题能一秒接住梗，完全不需要费劲解释底层逻辑。`;
  } else if (aUnlocksB || bUnlocksA) {
    chemistryTitle = '精准点火 · 单向破壁搭子';
    synergyScore = 90;
    complementarity = bUnlocksA
      ? `${nameA}容易困在「${aOver.overuseTitle}」里打转，而${nameB}身上的优势刚好能替${nameA}按下【${aSup.zhName}】启动键。`
      : `${nameB}陷入「${bOver.overuseTitle}」时，${nameA}的视角正好能提供稀缺的【${bSup.zhName}】破局点。`;
  } else {
    complementarity = `${nameA}擅长用【${aOver.zhName}】把关深度，${nameB}习惯靠【${bOver.zhName}】切入问题，只要划清主次分工就能形成稳固死角覆盖。`;
  }

  if (sameOveruse) {
    frictionPoint = `最大雷区是「双人共振卡死」：两个人一起陷入「${aOver.overuseTitle}」，把讨论会开成无限发散或无限焦虑放大器，谁都不拍板。`;
    collaborationRule = `约法三章：每次讨论必须设 20 分钟闹钟，响铃时强制抽签定一个人当“独裁拍板官”，立刻推进【${aSup.zhName}】最小动作。`;
  } else {
    frictionPoint = `潜在摩擦点：当压力上来时，${nameA}容易滑向「${aOver.overuseTitle}」，而${nameB}容易滑向「${bOver.overuseTitle}」——一个嫌对方太慢太纠结，另一个嫌对方太急或抓错重点。`;
    collaborationRule = `防吵架口令：一旦卡壳，别评价人，直接喊暗号“我的【${aOver.zhName}】又过载了”，让对方用【${aSup.zhName} / ${bSup.zhName}】接管下一步。`;
  }

  return {
    chemistryTitle,
    synergyScore,
    nameA,
    nameB,
    complementarity,
    frictionPoint,
    collaborationRule,
    pairSummary: {
      personA: { name: nameA, overused: aOver.zhName, overuseTitle: aOver.overuseTitle, suppressed: aSup.zhName },
      personB: { name: nameB, overused: bOver.zhName, overuseTitle: bOver.overuseTitle, suppressed: bSup.zhName },
    },
    sharedTopicQuery: `${aOver.zhName} ${bOver.zhName} 性格互补 合作 相处 经验`,
  };
}

module.exports = {
  diagnoseViaSlice,
  matchDualViaProfiles,
  QUICK_MICRO_QUESTIONS,
};
