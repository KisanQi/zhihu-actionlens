/**
 * Showcase presets and sample Zhihu footprints.
 * ----------------------------------------------
 * Presets are run once through the real pipeline (model + live Zhihu search)
 * by `scripts/build_presets.js`; the results ship in `data/preset_cache.json`
 * so the three demo moments open instantly and cost nothing at runtime.
 * Each preset carries two broad, commonly-asked Zhihu queries so its voices come
 * from well-endorsed answers. Only the queries are curated; the answers are
 * whatever Zhihu returns.
 * Sample footprints are clearly labelled as samples in the UI.
 */

const PRESET_SHOWCASES = [
  {
    id: 'preset_collector',
    voiceQueries: ['想太多行动太少怎么办', '一直准备不敢开始'],
    badge: '高频共鸣 #1 · 信息搜集瘫痪',
    title: '开了 4 个 AI 抽了上百个点子，资料存满收藏夹，却迟迟不敢写第一行代码',
    dilemmaText: '想把事情做到最好，开了好几个窗口对比各种方案、搜集了一堆避坑指南，越看越觉得都有漏洞，离死线越来越近却还没真正动手。',
    quickChoices: { q1: 'collect_more', q2: 'solo_stubborn', q3: 'meaning_doubt' },
    behaviorTopics: ['AI 效率工具', '思维模型', '个人成长避坑', '系统方法论'],
  },
  {
    id: 'preset_empath',
    voiceQueries: ['不会拒绝别人怎么办', '太在意别人的看法怎么改'],
    badge: '高频共鸣 #2 · 高敏感读空气内耗',
    title: '别人一开口求助就不好意思拒绝，回条消息在输入框删改五遍，自己的正事全耽误了',
    dilemmaText: '在团队和导师面前总是过度揣摩对方潜台词，怕让人失望、不好意思拒绝额外杂活，每天耗光精力，深夜才开始赶自己的主线。',
    quickChoices: { q1: 'collect_more', q2: 'over_empathy', q3: 'meaning_doubt' },
    behaviorTopics: ['高敏感人群', '人际边界感', '职场沟通潜台词', '讨好型人格自救'],
  },
  {
    id: 'preset_perfectionist',
    voiceQueries: ['完美主义导致拖延怎么办', '先完成再完美'],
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

// Hidden preset: one of the sample partners for the two-person reading.
const PARTNER_PRESETS = [
  {
    id: 'partner_builder',
    voiceQueries: ['三分钟热度怎么坚持', '做事总是半途而废'],
    dilemmaText: '点子一来就通宵猛干开三个新坑，前三天热情拉满，一到修琐碎 Bug 和写文档阶段就瞬间没电想弃坑。',
    quickChoices: {},
    behaviorTopics: ['独立开发', '多线开坑'],
  },
];

function findPreset(id) {
  return PRESET_SHOWCASES.find((p) => p.id === id) || PARTNER_PRESETS.find((p) => p.id === id) || null;
}

module.exports = {
  PRESET_SHOWCASES,
  PARTNER_PRESETS,
  MOCK_ZHIHU_PERSONAS,
  findPreset,
};
