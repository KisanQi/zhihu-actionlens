/**
 * VIA strengths rules engine + dual-profile matcher
 * -------------------------------------------------
 * - Rules fallback: keyword / micro-choice / 213-item scale scoring, used when
 *   the model is unavailable or over budget.
 * - `forced` ids: when the reading engine (insightEngine.js) has already named
 *   the hot / co / cold strengths, this module only assembles the profile.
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

const ONE_CHAR_FORKS = {
  借: ['借出去', '婉拒不借'],
  分: ['分手', '继续在一起'],
  辞: ['辞职离开', '先留在原岗'],
  走: ['离开这里', '先留下来'],
  留: ['留下来', '离开这里'],
  去: ['过去试试', '先不去'],
  买: ['买下来', '先不买'],
  接: ['接下这活', '温和推掉'],
  生: ['要孩子', '先不要'],
  考: ['去备考', '先不考'],
  读: ['去读书', '先工作'],
  谈: ['开口谈清', '先不谈'],
  说: ['直接说破', '先不说'],
  报: ['报名去试', '先不报'],
};

function cleanRoadLabel(raw) {
  let s = String(raw || '')
    .replace(/[「」『』【】“”"'()（）]/g, '')
    .replace(/^(我|自己|现在|目前|眼下|到底|究竟|不知|不知道|一直在|很纠结|纠结于|纠结|犹豫|在想|考虑|是不是该|是不是要|是不是|应该|是该|是在|选择|选)+/, '')
    .replace(/(呢|吗|吧|啊|呀|呐|好呢|才好|比较好|更好)+$/, '')
    .trim();
  if (s.length > 10) s = s.slice(0, 10);
  return s;
}

/**
 * Extract two concrete road labels from the user's own sentence.
 * When `fallback` is false, returns `null` unless the sentence explicitly names a fork.
 * When `fallback` is true (default), always returns a 2-element string array.
 */
function extractRoads(dilemmaText = '', { fallback = true } = {}) {
  const raw = String(dilemmaText || '').trim().replace(/\s+/g, '');
  if (raw) {
    const clauses = raw.split(/[，。；！？,.;!?、…\n]+/).filter(Boolean);
    // 1. Explicit "X还是不X" (including 1-char verbs like "借还是不借", "分还是不分")
    for (const c of clauses) {
      const m1 = c.match(/([一-龥]{1,6})还是不\1/);
      if (m1) {
        const v = m1[1];
        if (v.length === 1 && ONE_CHAR_FORKS[v]) return ONE_CHAR_FORKS[v];
        const r0 = cleanRoadLabel(v.length === 1 ? `去${v}` : v);
        const r1 = cleanRoadLabel(`不${v}`);
        if (r0.length >= 2 && r1.length >= 2 && r0 !== r1) return [r0, r1];
      }
    }
    // 2. Explicit "A还是B" / "A或者B" / "A或是B"
    for (const c of clauses) {
      const m2 = c.match(/^(.{2,16}?)(?:还是|或者|或是)(.{2,16})$/);
      if (m2) {
        const a = cleanRoadLabel(m2[1]);
        const b = cleanRoadLabel(m2[2]);
        if (a.length >= 2 && b.length >= 2 && a !== b) return [a, b];
      }
    }
    // 3. Explicit "一家A一家B" / "一边A一边B" / "一个A一个B"
    const m3 = raw.match(/一([家个份条种边])([^，。,.!！?？；;、]{1,10}?)[，,、]?一\1([^，。,.!！?？；;、]{1,10})/);
    if (m3) {
      const unit = m3[1];
      const a = cleanRoadLabel(unit === '家' ? `${m3[2]}的那家` : unit === '边' ? m3[2] : `选${m3[2]}`);
      const b = cleanRoadLabel(unit === '家' ? `${m3[3]}的那家` : unit === '边' ? m3[3] : `选${m3[3]}`);
      if (a.length >= 2 && b.length >= 2 && a !== b) return [a, b];
    }
    // 4. Explicit "要不要X" / "该不该X" / "是否要X" / "想不想X" / "能不能X"
    const m4 = raw.match(/(?:要不要|该不该|是否要|是否该|想不想|能不能)([^，。,.!！?？；;、]{2,12})/);
    if (m4) {
      let a = cleanRoadLabel(m4[1]);
      if (a.length === 2) a = `去${a}`;
      const b = /裸辞/.test(a) && /下家/.test(raw) ? '找好下家再走' : '先维持现状';
      if (a.length >= 2 && a !== b) return [a, b];
    }
    // 5. Explicit "不想X又/但/却..."
    const m5 = raw.match(/不想([^，。,.!！?？；;、]{1,10}?)[，,]?(?:又|但|可|却|只是)/);
    if (m5) {
      const x = m5[1];
      if (x.length === 1 && ONE_CHAR_FORKS[x]) return [ONE_CHAR_FORKS[x][1], ONE_CHAR_FORKS[x][0]];
      const act = cleanRoadLabel(`直接推掉${x}`);
      const stay = cleanRoadLabel(`勉强${x}`);
      if (act.length >= 2 && stay.length >= 2 && act !== stay) return [act, stay];
    }
    // 6. Explicit "想X又/但/却..." or trailing "想辞职/转行/跳槽..."
    const m6 = raw.match(/(?<!不)想([^，。,.!！?？；;、]{2,12}?)[，,]?(?:又|但|可|却)/)
      || raw.match(/(?<!不)想((?:辞职|裸辞|跳槽|转行|读博|考研|考公|分手|创业|换城市|回国)[^，。,.!！?？；;、]{0,8})$/);
    if (m6) {
      let a = cleanRoadLabel(m6[1]);
      if (a.length === 2) a = `去${a}`;
      const b = '先维持现状';
      if (a.length >= 2 && a !== b) return [a, b];
    }
  }

  if (!fallback) return null;

  // Heuristic fallback roads for implicit stuckness when the LLM is off
  if (/(不好意思拒绝|不会拒绝|下意识答应|临时加活)/.test(raw)) return ['直接温和拒绝', '硬着头皮答应'];
  if (/(怎么开口|不好意思说|不敢开口|不敢问|什么都没说)/.test(raw)) return ['直接开口挑明', '继续忍着不说'];
  if (/(对比.*方案|不敢写|不够完美|一直在改|改了.*遍|改几十遍|反复重做|拿不出手|准备阶段)/.test(raw)) {
    return ['先交粗糙第一版', '继续打磨准备'];
  }
  if (/(没写|刷手机|没看完|没想好|想弃坑|拖延)/.test(raw)) return ['现在动手做一点', '继续拖着不动'];
  return ['先迈出一小步', '先维持现状'];
}

function pickVerbatimPhrase(dilemmaText = '') {
  const raw = String(dilemmaText || '').trim();
  if (raw.length < 4) return '';
  const clauses = raw.split(/[，。；！？,.;!?、…\n]+/).map((c) => c.trim()).filter((c) => c.length >= 4);
  const fit = clauses.find((c) => c.length >= 4 && c.length <= 14);
  if (fit && raw.includes(fit)) return fit;
  const src = clauses[0] || raw;
  const trimmed = src.replace(/^(我|最近|现在|其实|总是|觉得|不知道)+/, '');
  const cand = (trimmed.length >= 4 ? trimmed : src).slice(0, 12);
  return cand.length >= 2 && raw.includes(cand) ? cand : '';
}

const FALLBACK_LENS = {
  curiosity: {
    tension: '怕漏掉更好的方向，哪条支线都舍不得先关上',
    whyStuck: '继续到处看新参考总觉得还能找到更巧的做法，现在收口定一个方向又怕选窄了。摊子越铺越大，真正要交的主线反而一直没落笔。',
    step: '把浏览器里的参考页先收进一个临时文件夹，定 15 分钟倒计时，只凭脑子里现有的想法在空白文档里列出三行主干；觉得不够随时再把网页打开。',
  },
  love_of_learning: {
    tension: '总觉得底子还没打牢，怕一上手就露怯出错',
    whyStuck: '继续补课看资料让人心里踏实，直接动手做又怕遇到没学过的坑。准备清单越列越长，真正上场的时刻就被一直往后推。',
    step: '合上教程和参考资料 15 分钟，不查新内容，只拿手头已经会的那一点写出最小的一段草稿；卡住的地方先画个问号跳过，到点随时能回去查。',
  },
  judgment: {
    tension: '想把每条路的利弊都算透，怕选错一步后面吃亏',
    whyStuck: '每一条路顺着往下推都能算出风险，想找到一个两全其美的稳妥解再拍板，结果两边来回比对，精力全耗在推演里。',
    step: '拿一张纸只写两条路各自最坏但你能承受的一件事，限时 15 分钟停笔，挑今晚就能低成本试探的那一边先问一个具体问题，不急着做最终决定。',
  },
  originality: {
    tension: '不甘心走常规套路，怕做出来的东西太普通',
    whyStuck: '用现成办法觉得没新意，想彻底重搭一套又迟迟收不住工期。想法一直在脑子里翻新，落到纸面上的成品却还没有骨架。',
    step: '先借用最朴素的现成结构，花 15 分钟把最基础的骨架跑通存成底稿；不满意随时可以推翻，今晚先让它有第一个能看的版本。',
  },
  perspective: {
    tension: '看得见长远的问题，却很难甘心从眼下琐碎的一小步做起',
    whyStuck: '站高了看哪条路都有局限，具体到眼前的小事又觉得不够解渴。大方向反复想了很多遍，手头能交出去的第一件小事还悬在半空。',
    step: '先把半年后的长远账收起来，挑眼前最具体、15 分钟内能做完的一件小事（哪怕只是写完三五句话或理出一张小表）先落地，做完再看下一步。',
  },
  valor: {
    tension: '心里憋着一股劲想直接摊牌，又怕冲太猛没有转圜余地',
    whyStuck: '直接硬顶过去痛快但容易把退路堵死，完全咽下去又憋屈得睡不着。两边都在拉扯，很难拿捏那个既不委屈自己也不伤筋动骨的分寸。',
    step: '先把想直接发出去的话写进备忘录，放慢 15 分钟，把里面带火气的词换成“我实际想拿到的一个具体结果”，改完再决定发不发。',
  },
  perseverance: {
    tension: '前面已经投进去太多时间和心血，现在松手总觉得不甘心',
    whyStuck: '继续硬扛下去身体和精力都在亮红灯，现在停下来换路又舍不得前面熬过的成本。因为怕前面的付出白费，连喘口气的空当都不敢给自己留。',
    step: '花 15 分钟在纸上回答一个问题：“如果今天是我第一天接手这件事，哪一块负担我不会再背？”只标出最拖后腿的那一小块今晚先暂停，不用立刻全盘放弃。',
  },
  integrity: {
    tension: '不想违心应付或过度包装，又怕实话实说吃眼前亏',
    whyStuck: '顺着场面话走心里别扭，完全按自己的尺子直说又怕撞上现实阻力。夹在坦诚和妥协中间，连怎么开口都变得沉重。',
    step: '用 15 分钟写一版只摆客观事实、不夸大也不自贬的平实表述，先读给自己听一遍，觉得太硬随时可以再留半句缓冲。',
  },
  zest: {
    tension: '一上来想把所有事一口气推完，电量掉下来又什么都不想碰',
    whyStuck: '精力足的时候摊子铺得太满，一旦疲惫袭来看着满屏待办只想躲开。要么全速冲刺要么彻底停摆，中间缺少一个不费力也能往前挪的档位。',
    step: '把今天待办里除了最要紧的一项之外全部划到明天，只定 15 分钟做这一项的开头，哪怕还有劲也准时停下留给明天。',
  },
  love: {
    tension: '太在乎这段关系里的回应，怕走错一步就伤了感情',
    whyStuck: '往前靠一步怕自己太被动、患得患失，往后退一步又舍不得这么久的联结。注意力全系在对方的态度变化上，自己的节奏反而乱了。',
    step: '先把聊天窗口关掉静音 15 分钟，拿张纸写下“抛开对方怎么想，我自己眼下最需要安顿好的一件小事”，今晚只先照顾好这一件。',
  },
  kindness: {
    tension: '怕拒绝了让人失望，可接过来又是自己在深夜硬扛',
    whyStuck: '开口推掉怕显得冷淡伤和气，顺口应下来又得挤掉自己的正事去填坑。每次都在顾全别人和保全自己之间来回拉扯。',
    step: '挑手头最让你为难的那件请求，在备忘录写一句简短温和、不编长借口的回复草稿（如“这阵子手头排满了实在顾不上”），先放 15 分钟再决定发不发。',
  },
  social_intelligence: {
    tension: '太能察觉话里话外的气氛变化，怕一句话没说对就留疙瘩',
    whyStuck: '直接把想法端上桌怕对方多想，憋着不说自己又在心里反复演练潜台词。还没真正交手，光是在脑子里替对方做反应就已经耗空了力气。',
    step: '把输入框里删改了半天的话缩成“一件事实 + 一个具体问题”，定 15 分钟只核对事实有没有说清，先存草稿，不再往下猜对方看完的表情。',
  },
  teamwork: {
    tension: '想顾全大家的步调和场面和气，又怕一直等下去把正事拖黄',
    whyStuck: '自己先拍板推进怕显得独断伤感情，等所有人商量出共识又一直原地打转。卡在配合与推进中间，时间一点点漏掉。',
    step: '不召集空泛讨论，先自己花 15 分钟搭出一个最简草图或两个具体选项（A 或 B），发出去让大家做选择题而不是做问答题。',
  },
  fairness: {
    tension: '咽不下规则失衡的那口委屈气，又不想拿自己的前途赌气',
    whyStuck: '当面计较怕撕破脸吃暗亏，装作没事继续干又心里堵得慌。注意力一直被“凭什么这样”拽着走，没法腾出手来攒自己的筹码。',
    step: '拿一张纸左右分两栏，左边用 3 分钟写完让你不平的事然后折起来，右边用剩下 12 分钟只写一件能长在自己身上、别人拿不走的筹码并先动第一笔。',
  },
  leadership: {
    tension: '放手怕别人做不到位出岔子，全抓在自己手里又快撑不住',
    whyStuck: '交出去不放心还得返工，自己事无巨细全扛着又成了所有进度的卡点。弦越绷越紧，反而腾不出精力看最要紧的那一步。',
    step: '花 15 分钟把手头的事分成“必须亲自把关”和“够用就行”两堆，挑一件够用就行的事写三句清楚的交接标准，试着放手一次。',
  },
  forgiveness: {
    tension: '心里还在反复咀嚼之前的失误或消耗，很难干脆利落地翻篇',
    whyStuck: '继续留着怕在同一块石头上再绊一回，彻底切断或放下又总忍不住回头想当初。目光留在后视镜里，脚下就迈不开步。',
    step: '用 15 分钟把这次经历浓缩成一条以后能直接照着看的避坑提醒写在备忘录里，写完合上页面，今晚不再回头复盘同一件事。',
  },
  humility: {
    tension: '总盯着自己还没准备好的那两成短板，怕伸手去试会碰壁',
    whyStuck: '去争取怕自己资历不够被比下去，原地不动看着机会溜走又实在不甘心。把门槛在心里越抬越高，结果还没投出去就先替对方把自己刷掉了。',
    step: '花 15 分钟只写下你过去实打实做成过的三件具体小事，把它们填进简历或申请草稿里先保存好，不用今晚就逼自己点提交。',
  },
  prudence: {
    tension: '把每条路可能踩的坑都提前想了一遍，没看到稳妥把握前不敢松手',
    whyStuck: '往外迈一步怕新环境不如预期、承担不起试错代价，留在原地又清楚眼下的问题不会自己消失。因为两边都没法提前打保票，所以一直停在观望里。',
    step: '用 15 分钟写下你眼下唯一不能破的一条安全底线（比如最少留多少备用金或截止日），只要不碰这条线，挑一个随时能撤回的最小试探动作今晚先做。',
  },
  self_regulation: {
    tension: '一边想把节奏彻底管起来，一边又在紧绷之后忍不住松垮刷屏',
    whyStuck: '把计划订得太满一旦破功就想干脆摆烂，完全不管又在熬夜后更焦虑。在极度紧绷和彻底放弃之间来回摇摆，反而找不到平稳起步的节奏。',
    step: '把原来的长计划先搁一边，今晚只定一个 15 分钟的极低保底动作——哪怕只推进两三行也算交差，到点就可以心安理得去休息。',
  },
  appreciation_of_beauty: {
    tension: '眼里的标准太高，实在不情愿拿一个还显粗糙的半成品出去见人',
    whyStuck: '现在拿出去怕别人只看到不完美的细节，关起门继续打磨又迟迟走不到真实检验那一步。好品味跑在了进度前面，把整个事情卡在了半路。',
    step: '定一个 15 分钟倒计时，规定这 15 分钟内不改任何排版、配色和措辞润色，只用占位文字把还没写完的主干跑通存成草稿；之后随时能回来精修。',
  },
  gratitude: {
    tension: '心里记着别人给过的情分，一到谈条件或划边界时就张不开嘴',
    whyStuck: '去争取合理待遇或离开怕显得不念旧情，一直委屈自己往下忍又越来越吃力。人情账和现实账混在一块算，哪头都觉得亏欠。',
    step: '花 15 分钟在纸上把“我感谢对方的事”和“我凭本事应得的条件”分开写成两列，先看清两笔账互不抵消，再拟一句平实的沟通草稿。',
  },
  hope: {
    tension: '既想相信船到桥头自然直，又隐约慌着眼下还没有落地的把握',
    whyStuck: '把预期想得太乐观容易低估眼前的硬骨头，一旦遇到现实落差又容易一下子灰心觉得干脆没戏。心态在两头晃，脚下缺一块实打实的落脚板。',
    step: '把截止时间在心里往前挪两天，花 15 分钟倒推出今晚必须先摸清或先跑通的那一个最小环节，先动手试出第一点反馈。',
  },
  humor: {
    tension: '习惯先拿玩笑把沉重的事轻轻带过，可安静下来时问题还在原处',
    whyStuck: '认真摊开来谈怕气氛太僵或显得自己太较真，继续打哈哈绕过去又清楚心结一点没解开。表面越松弛，里头那件正事越被推到角落。',
    step: '给自己留 15 分钟不打哈哈的独处时间，把那件你一直绕开的真问题用一句大白话写在纸上，再写出明天能去核实的一个具体事实。',
  },
  spirituality: {
    tension: '想先想通这件事长远到底值不值得，没想透之前连手都抬不起来',
    whyStuck: '顺着惯性忙活觉得空洞没劲，停下来追问长远意义又很难凭空想出标准答案。越想在出发前就把未来五年的账算明白，眼下这一天就越难开始。',
    step: '先暂停追问五年后的意义，只花 15 分钟做一件能让今晚睡觉前踏实一点点的具体小事（比如理清一页桌面或写下三行进展），做完再看感受。',
  },
};

function buildDeterministicCopy({ overused, coOverused, suppressed, dilemmaText }) {
  const lens = FALLBACK_LENS[overused.id] || FALLBACK_LENS.judgment;
  const roads = extractRoads(dilemmaText, { fallback: true });
  const explicitRoads = extractRoads(dilemmaText, { fallback: false });
  const phrase = pickVerbatimPhrase(dilemmaText);

  const headline = phrase
    ? `提到「${phrase}」，你真正放不下的是${lens.tension}`
    : `站在这个路口，你真正在掂量的是${lens.tension}`;

  const mechanism = explicitRoads
    ? `一边是「${roads[0]}」，另一边是「${roads[1]}」。${lens.whyStuck}`
    : lens.whyStuck;

  const counterIntuitiveRx = lens.step;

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
    curiosity: '三分钟热度 收藏夹吃灰 专注',
    love_of_learning: '一直准备不敢开始 完美准备 行动',
    judgment: '想太多 纠结 停止精神内耗',
    originality: '眼高手低 先完成再完美 MVP',
    perspective: '想太多 眼高手低 落地行动',
    valor: '冲动行事 情绪管理 稳住节奏',
    perseverance: '沉没成本 及时止损 执念',
    integrity: '冒牌货综合征 配得感 内耗',
    zest: '精力透支 职业倦怠 恢复能量',
    love: '亲密关系 患得患失 边界感',
    kindness: '讨好型人格 学会拒绝 边界感',
    social_intelligence: '高敏感 过度揣摩 课题分离',
    teamwork: '团队协作 低效沟通 推进执行',
    fairness: '心理不平衡 停止内耗 提升自己',
    leadership: '事必躬亲 控制欲 学会放权',
    forgiveness: '自我原谅 放下过去 停止反刍',
    humility: '配得感低 不自信 勇敢争取',
    prudence: '害怕犯错 不敢行动 克服犹豫',
    self_regulation: '报复性熬夜 拖延症 微习惯',
    appreciation_of_beauty: '完美主义 拖延症 完成比完美重要',
    gratitude: '人情包袱 不好意思谈钱 职场边界',
    hope: '拖延 截止日期 时间管理',
    humor: '自嘲 逃避心理 直面问题',
    spirituality: '人生意义 虚无感 迷茫期自救',
  };

  const zhihuSearchQueries = [
    symptomKeywords[overused.id] || `${overused.overuseTitle} 精神内耗 破局 经验`,
    `${coOverused.keywords[0] || coOverused.zhName} 停止内耗 真实经历`,
  ];

  return {
    headline,
    mechanism,
    counterIntuitiveRx,
    crossroad: { roads },
    manualCard,
    zhihuSearchQueries,
  };
}

async function diagnoseViaSlice(input = {}, options = {}) {
  const ruled = scoreFromInputs(input);
  const forced = options.forced || {};
  const overused = STRENGTH_BY_ID[forced.hot] || ruled.overused;
  let suppressed = STRENGTH_BY_ID[forced.cold] || ruled.suppressed;
  if (suppressed.id === overused.id) suppressed = STRENGTH_BY_ID[overused.antidoteId] || STRENGTH_BY_ID.valor;
  let coOverused = STRENGTH_BY_ID[forced.co] || ruled.coOverused;
  if (coOverused.id === overused.id || coOverused.id === suppressed.id) {
    coOverused = VIA_STRENGTHS.find((s) => s.id !== overused.id && s.id !== suppressed.id && s.virtue === overused.virtue)
      || VIA_STRENGTHS.find((s) => s.id !== overused.id && s.id !== suppressed.id);
  }
  // Keep a five-strength silhouette for the dual matcher, led by the named pair.
  const lead = [overused.id, coOverused.id];
  const rest = ruled.topFive.filter((t) => !lead.includes(t.id) && t.id !== suppressed.id);
  const asBeam = (s, idx) => ({
    id: s.id, zhName: s.zhName, enName: s.enName,
    virtueZh: VIA_VIRTUES[s.virtue].zh, color: VIA_VIRTUES[s.virtue].color,
    intensity: 96 - idx * 9, zone: idx === 0 ? 'overuse' : 'co_overuse',
  });
  const topFive = [asBeam(overused, 0), asBeam(coOverused, 1), ...rest].slice(0, 5);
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
      microAction: suppressed.microAction,
    },
    topFive,
    ...copy,
  };

  return { ...baseResult, engineSource: forced.hot ? 'model_reading' : 'rules_fallback' };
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
  scoreFromInputs,
  matchDualViaProfiles,
  extractRoads,
  QUICK_MICRO_QUESTIONS,
};
