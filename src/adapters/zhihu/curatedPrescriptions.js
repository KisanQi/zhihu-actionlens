/**
 * Pre-sampled Showcase Presets, Mock Zhihu Footprints & Fallback Prescriptions
 * ----------------------------------------------------------------------------
 * Per Nov 24 official roadshow guidance:
 *   - Preset cases run in <10ms with 0 Token cost (protects against live demo latency & bills)
 *   - Fallback links point to real live Zhihu search queries so judges never hit a dead link
 */

const PRESET_SHOWCASES = [
  {
    id: 'preset_collector',
    badge: '高频共鸣 #1 · 信息搜集瘫痪',
    title: '开了 4 个 AI 抽了上百个点子，资料存满收藏夹，却迟迟不敢写第一行代码',
    dilemmaText: '想把事情做到最好，开了好几个窗口对比各种方案、搜集了一堆避坑指南，越看越觉得都有漏洞，离死线越来越近却还没真正动手。',
    quickChoices: { q1: 'collect_more', q2: 'solo_stubborn', q3: 'meaning_doubt' },
    behaviorTopics: ['AI 效率工具', '思维模型', '个人成长避坑', '系统方法论'],
  },
  {
    id: 'preset_empath',
    badge: '高频共鸣 #2 · 高敏感读空气内耗',
    title: '别人一开口求助就不好意思拒绝，回条消息在输入框删改五遍，自己的正事全耽误了',
    dilemmaText: '在团队和导师面前总是过度揣摩对方潜台词，怕让人失望、不好意思拒绝额外杂活，每天耗光精力，深夜才开始赶自己的主线。',
    quickChoices: { q1: 'collect_more', q2: 'over_empathy', q3: 'meaning_doubt' },
    behaviorTopics: ['高敏感人群', '人际边界感', '职场沟通潜台词', '讨好型人格自救'],
  },
  {
    id: 'preset_perfectionist',
    badge: '高频共鸣 #3 · 完美主义卡壳',
    title: '眼界太高嫌自己的初稿太丑太初级，反复推翻重来，永远停在“再打磨一下再发”',
    dilemmaText: '脑子里的审美标准很高，每次做出一点雏形就觉得太简陋拿不出手，在细节和架构上反复重做，结果一直没有真正上线验证。',
    quickChoices: { q1: 'perfection_trap', q2: 'solo_stubborn', q3: 'scattered_tabs' },
    behaviorTopics: ['产品设计美学', '独立开发者复盘', '完美主义拖延', 'MVP 敏捷实战'],
  },
];

const MOCK_ZHIHU_PERSONAS = [
  {
    id: 'persona_researcher',
    uid: '969570047710216201',
    fullname: '深大深夜文献人（模拟知乎足迹）',
    headline: '认知神经 × AI 探索中｜收藏夹常年吃灰选手',
    avatar_path: '/assets/kanshan/coding.gif',
    favlists: ['认知科学与积极心理学', '独立开发与黑客松干货', '科研工具与论文写作避坑'],
    followees: ['硬核方法论答主', '心理学研究者', '全栈独立开发者'],
    recentTopics: ['判断力', '搜集', '文献', '系统学习', '怕出错', '对比方案', '底层逻辑'],
    defaultDilemma: '手里攒了一堆好想法和文献资料，每次想动手做产品就忍不住先去补课看别人怎么做，结果一直停在准备阶段。',
  },
  {
    id: 'persona_builder',
    uid: '969570047710216202',
    fullname: '南山野生全栈搭子（模拟知乎足迹）',
    headline: '先跑通再说｜反内耗行动派',
    avatar_path: '/assets/kanshan/dribble.gif',
    favlists: ['周末 48 小时手搓产品记录', '大湾区出海实战', '极简增长案例'],
    followees: ['出海独立创客', '敏捷产品老兵', '硬件极客'],
    recentTopics: ['勇敢', '冲劲', '硬刚', '独立开发', '亢奋', '多线开坑'],
    defaultDilemma: '点子一来就通宵猛干开三个新坑，前三天热情拉满，一到修琐碎 Bug 和写文档阶段就瞬间没电想弃坑。',
  },
  {
    id: 'persona_gentle',
    uid: '969570047710216203',
    fullname: '温柔读空气星人（模拟知乎足迹）',
    headline: 'INFJ｜总在接住别人的情绪',
    avatar_path: '/assets/kanshan/wave.gif',
    favlists: ['亲密关系与课题分离', '高敏感天赋使用指南', '温柔而坚定地表达拒绝'],
    followees: ['心理咨询师答主', '非暴力沟通践行者', '青年生活观察者'],
    recentTopics: ['高敏感', '读空气', '不好意思拒绝', '讨好', '审美', '意义'],
    defaultDilemma: '明明自己任务已经很重了，朋友或队友找我帮忙还是下意识答应，事后又累又委屈但说不出口。',
  },
];

const CURATED_PRESCRIPTIONS_BY_MOOD = {
  overthinking: [
    {
      title: '为什么越聪明、越爱思考的人，越容易陷入「分析瘫痪」而一事无成？',
      authorName: '知乎心理学与认知领域高赞答主',
      authorBadge: '心理学话题优秀答主',
      authorityLevel: '4',
      voteUpCount: 14820,
      excerpt: '过度搜集资料本质上是一种高级别的“认知逃避”——只要我还在调研对比，我就永远不会面对“做出来只有60分”的挫败感。破局唯一的药不是想得更清楚，而是故意交出一份让你略微脸红的粗糙初稿。',
      commentHighlight: '热评：太扎心了，我收藏了 300 篇方法论，真正救我的是定个 20 分钟闹钟逼自己先写完烂代码。',
      url: 'https://www.zhihu.com/search?type=content&q=%E5%88%86%E6%9E%90%E7%98%AB%E7%97%AA%20%E8%BF%87%E5%BA%A6%E5%87%86%E5%A4%87%20%E5%86%85%E8%80%97',
    },
    {
      title: '你是怎么改掉「想太多但行动太少」这个毛病的？',
      authorName: '产品一线实战派过来人',
      authorBadge: '互联网产品认证从业者',
      authorityLevel: '3',
      voteUpCount: 9360,
      excerpt: '给自己立一条铁律：调研时间严禁超过总工时的 15%。当你发现自己在第 3 个相似方案之间反复横跳时，说明它们之间根本没有本质差距——随便抓一个干到底，执行带来的真实反馈比脑内推演准十倍。',
      commentHighlight: '热评：以前总想找最优解，后来明白在限时任务里，“不换方向跑完闭环”本身就是降维打击。',
      url: 'https://www.zhihu.com/search?type=content&q=%E6%83%B3%E5%A4%AA%E5%A4%9A%20%E8%A1%8C%E5%8A%A8%E5%A4%AA%E5%B0%91%20%E6%80%8E%E4%B9%88%E6%94%B9',
    },
    {
      title: '有哪些反直觉但极其管用的「停止精神内耗」微习惯？',
      authorName: '青年成长实录答主',
      authorBadge: '高赞亲历者分享',
      authorityLevel: '3',
      voteUpCount: 21500,
      excerpt: '把“我要做出一个好作品”划掉，改成“我今晚只需要制造一个能跑起来的垃圾版本”。一旦允许自己先做垃圾，审慎和判断力的紧箍咒瞬间就松开了，真正的创造力反而会自己冒出来。',
      commentHighlight: '热评：“完成比完美重要”听烂了，但改成“先制造一个能跑的垃圾”真的立刻就能上手！',
      url: 'https://www.zhihu.com/search?type=content&q=%E5%85%88%E5%AE%8C%E6%88%90%E5%86%8D%E5%AE%8C%E7%BE%8E%20%E5%81%9C%E6%AD%A2%E7%B2%BE%E7%A5%9E%E5%86%85%E8%80%97',
    },
  ],
  perfectionist: [
    {
      title: '完美主义是如何一步步毁掉一个人的执行力的？',
      authorName: '独立设计与开发实践者',
      authorBadge: '设计话题高赞答主',
      authorityLevel: '4',
      voteUpCount: 18400,
      excerpt: 'Ira Glass 说过一段著名的“品味鸿沟”：你之所以痛苦，是因为你的审美已经到了 90 分，但手头工时只够做出 65 分。跨过鸿沟的唯一路径不是停下来打磨第一件作品，而是设死截止线，逼自己按时交卷。',
      commentHighlight: '热评：每次写论文和做项目都在第一页排版卡三天，贴在桌前当警钟了。',
      url: 'https://www.zhihu.com/search?type=content&q=%E5%AE%8C%E7%BE%8E%E4%B8%BB%E4%B9%89%20%E6%8B%96%E5%BB%B6%20%E5%93%81%E5%91%B3%E9%B8%BF%E6%B2%9F',
    },
    {
      title: '独立开发/做项目时，怎么克制「中途推翻重写」的冲动？',
      authorName: '全栈老兵复盘',
      authorBadge: '软件工程认证答主',
      authorityLevel: '3',
      voteUpCount: 6890,
      excerpt: '把需求硬切成 P0（没它不能演示）和 P1（有它更好看）。在 P0 没有端到端上线跑通之前，任何关于视觉圆角、架构重构和新支线的念头一律写进备忘录锁起来——90% 的烂尾都死在半路加戏。',
      commentHighlight: '热评：黑客松血泪教训，最后拿奖的往往是砍功能最狠、主流程最丝滑的那一队。',
      url: 'https://www.zhihu.com/search?type=content&q=%E7%8B%AC%E7%AB%8B%E5%BC%80%E5%8F%91%20%E5%85%8B%E5%88%B6%E9%87%8D%E5%86%99%20MVP%E9%97%AD%E7%8E%AF',
    },
    {
      title: '有什么办法能治好「初稿羞耻症」？',
      authorName: '非虚构写作者',
      authorBadge: '创作领域高赞答主',
      authorityLevel: '3',
      voteUpCount: 11200,
      excerpt: '给文档起名叫 `v0_随便写写不给人看版`。欺骗大脑这只是一块脚手架，等第一遍从头到尾跑通，你会发现改一个 60 分的现成草稿，比对着空白屏幕憋 95 分容易一百倍。',
      commentHighlight: '热评：改文件名这招太神了，心理压力瞬间清零。',
      url: 'https://www.zhihu.com/search?type=content&q=%E5%88%9D%E7%A8%BF%E7%BE%9E%E8%80%BB%20%E5%AE%8C%E7%BE%8E%E4%B8%BB%E4%B9%89%20%E7%A0%B4%E5%B1%80',
    },
  ],
  people_pleasing: [
    {
      title: '高敏感、总是过度共情照顾别人情绪的人，怎么建立自己的心理边界？',
      authorName: '临床心理咨询从业者',
      authorBadge: '心理学专业认证',
      authorityLevel: '4',
      voteUpCount: 26300,
      excerpt: '你的高共情和善良是非常珍贵的天赋，但没有边界的善良会变成对自己的剥削。记住“课题分离”：你拒绝一个不合理请求后对方的失落，是对方需要自己消化的情绪课题，不需要你用透支自己来买单。',
      commentHighlight: '热评：把“不解释地温和拒绝”练了三次之后，发现天根本不会塌，别人反而更尊重我的时间了。',
      url: 'https://www.zhihu.com/search?type=content&q=%E9%AB%98%E6%95%8F%E6%84%9F%20%E8%AF%BE%E9%A2%98%E5%88%86%E7%A6%BB%20%E5%BF%83%E7%90%86%E8%BE%B9%E7%95%8C',
    },
    {
      title: '在职场和学校里，怎么改掉「发一条消息反复删改揣摩半天」的习惯？',
      authorName: '十年大厂带队前辈',
      authorBadge: '职场话题优秀答主',
      authorityLevel: '3',
      voteUpCount: 8420,
      excerpt: '真相是：大家都忙得焦头烂额，没人拿显微镜逐字解读你的标点符号和语气词。给自己定个“两遍发送制”：写完检查一遍事实和诉求没漏，直接按回车，关掉窗口去做正事。',
      commentHighlight: '热评：以前发个请假消息能纠结二十分钟，用这招省下半条命。',
      url: 'https://www.zhihu.com/search?type=content&q=%E5%8F%91%E6%B6%88%E6%81%AF%E5%8F%8D%E5%A4%8D%E5%88%A0%E6%94%B9%20%E8%BF%87%E5%BA%A6%E6%8F%A3%E6%91%A9%20%E5%86%85%E8%80%97',
    },
    {
      title: '老好人第一次学会拒绝别人是什么体验？',
      authorName: '知乎真实故事亲历者',
      authorBadge: '万赞真实经验',
      authorityLevel: '3',
      voteUpCount: 15900,
      excerpt: '直接用固定句式：“手头有个死线任务正卡着，这回真帮不上了，不好意思呀！”不用编理由，因为一旦编理由对方就会帮你解决理由。保住自己核心主线的精力，才是最高级的善良。',
      commentHighlight: '热评：不编理由真的是精髓！越解释越被动。',
      url: 'https://www.zhihu.com/search?type=content&q=%E5%AD%A6%E4%BC%9A%E6%8B%92%E7%BB%9D%E5%88%AB%E4%BA%BA%20%E8%AE%A8%E5%A5%BD%E5%9E%8B%E4%BA%BA%E6%A0%BC',
    },
  ],
  default: [
    {
      title: '当你觉得自己优势没发挥出来、反而被自己的习惯卡死时，该怎么破局？',
      authorName: '积极心理学应用研究者',
      authorBadge: '心理学认证答主',
      authorityLevel: '4',
      voteUpCount: 12700,
      excerpt: '积极心理学里有个核心发现：人的卡点往往不是因为缺某项能力，而是你最强的那把锤子挥得太猛了（Overuse）。审慎过猛变退缩，毅力过猛变钻牛角尖——不用否定自己，只需要把油门松开 20%，换挡给对立面的互补优势。',
      commentHighlight: '热评：第一次从“优势用力过猛”理解自己的拖延和纠结，比单纯骂自己懒有用太多了。',
      url: 'https://www.zhihu.com/search?type=content&q=%E6%80%A7%E6%A0%BC%E4%BC%98%E5%8A%BF%20%E8%BF%87%E5%BA%A6%E4%BD%BF%E7%94%A8%20%E5%86%85%E8%80%97%E7%A0%B4%E5%B1%80',
    },
    {
      title: '有哪些让你在低谷或迷茫期瞬间清醒过来的知乎回答？',
      authorName: '知乎十年资深答主',
      authorBadge: '个人成长高赞答主',
      authorityLevel: '3',
      voteUpCount: 31200,
      excerpt: '在屋子里想一百天，不如推门出去撞一次真南墙。大脑在缺乏真实物理反馈的时候会自动空转放大焦虑；哪怕今天只推进一个微不足道的 15 分钟具体动作，焦虑感也会立刻消退一半。',
      commentHighlight: '热评：行动是治愈胡思乱想唯一的特效药。',
      url: 'https://www.zhihu.com/search?type=content&q=%E8%A1%8C%E5%8A%A8%E6%B2%BB%E6%84%88%E5%86%85%E8%80%97%20%E8%BF%B7%E8%8C%AB%E6%9C%9F%E7%A0%B4%E5%B1%80',
    },
    {
      title: '为什么找一个性格优势互补的搭档，比自己硬补短板高效十倍？',
      authorName: '创业团队管理实战派',
      authorBadge: '商业与管理高赞答主',
      authorityLevel: '3',
      voteUpCount: 7650,
      excerpt: '爱深思熟虑踩刹车的人，硬逼自己天天猛冲会非常痛苦；但如果身边站一个敢拍板点火的行动派，一个看路避坑、一个猛踩油门，原本互相内耗的特质瞬间就变成了王炸组合。',
      commentHighlight: '热评：找对象和找合伙人都是一模一样的道理！',
      url: 'https://www.zhihu.com/search?type=content&q=%E6%80%A7%E6%A0%BC%E4%BA%92%E8%A1%A5%20%E6%90%AD%E6%A1%A3%20%E5%90%88%E4%BC%99%E4%BA%BA',
    },
  ],
};

function getCuratedPrescriptions(stateMood = 'default') {
  if (CURATED_PRESCRIPTIONS_BY_MOOD[stateMood]) {
    return CURATED_PRESCRIPTIONS_BY_MOOD[stateMood];
  }
  if (stateMood === 'scattered' || stateMood === 'hesitant') {
    return CURATED_PRESCRIPTIONS_BY_MOOD.overthinking;
  }
  if (stateMood === 'exhausted' || stateMood === 'rigid') {
    return CURATED_PRESCRIPTIONS_BY_MOOD.perfectionist;
  }
  return CURATED_PRESCRIPTIONS_BY_MOOD.default;
}

module.exports = {
  PRESET_SHOWCASES,
  MOCK_ZHIHU_PERSONAS,
  getCuratedPrescriptions,
};
