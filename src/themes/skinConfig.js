/**
 * Isolated theme & mascot skin layer
 * ------------------------------------------------------------------------
 * `APP_THEME=commercial` strips every Liu Kanshan asset and all Zhihu contest
 * branding with no code changes.
 */

const KANSHAN_THEME = {
  id: 'kanshan',
  appTitle: '知势 ActionLens',
  appSubtitle: '说一句卡在哪，还你一句看穿的话、三位同类的知乎过来人、今晚 15 分钟的一步',
  badgeText: '知乎黑客松 S3 · 湾区共创季参赛原型',
  ipComplianceNote: '这是一面镜子，不是心理测量或医疗诊断。走过的人和他们的后来来自知乎开放平台检索到的真实回答，版权归原作者。刘看山形象素材仅限知乎黑客松 S3 赛期演示使用，非商用。',
  enableZhihuOAuth: true,
  shareCircleUrl: 'https://www.zhihu.com/ring/host/2008914378205545746',
  mascotLabel: '刘看山',
  // The accent colour follows what kind of stuck this is.
  moodVisuals: {
    overthinking: { accent: '#2563eb' },
    scattered: { accent: '#f59e0b' },
    exhausted: { accent: '#6366f1' },
    perfectionist: { accent: '#db2777' },
    people_pleasing: { accent: '#ec4899' },
    hesitant: { accent: '#0d9488' },
    rigid: { accent: '#7c3aed' },
    action_ready: { accent: '#16a34a' },
  },
  // Kanshan keeps the user company through the 15 minutes.
  buddy: {
    searching: { image: '/assets/kanshan/wander.gif', caption: '看山正在知乎翻真实回答，挑和你同类的人…' },
    idle: { image: '/assets/kanshan/idle.gif', caption: '看山陪你这 15 分钟。你点开始，他就开工。' },
    working: { image: '/assets/kanshan/coding.gif', caption: '看山也在干活。别看他，看你手上的事。' },
    paused: { image: '/assets/kanshan/sleepy.gif', caption: '先停一下也行。看山打个盹等你。' },
    done: { image: '/assets/kanshan/wave.gif', caption: '不管做成什么样，你动了。' },
  },
};

const COMMERCIAL_THEME = {
  id: 'commercial',
  appTitle: 'VIA ActionLens',
  appSubtitle: '基于 VIA 24 项性格优势的卡点镜头与 15 分钟行动',
  badgeText: 'VIA Character Strengths · Optimal Use',
  ipComplianceNote: '这是一面镜子，不是心理测量或医疗诊断。性格优势的说法参考积极心理学 VIA 24 项优势与 Niemiec 的优势适度使用模型。',
  enableZhihuOAuth: false,
  shareCircleUrl: '',
  mascotLabel: '',
  moodVisuals: {
    overthinking: { accent: '#2563eb' },
    scattered: { accent: '#f59e0b' },
    exhausted: { accent: '#6366f1' },
    perfectionist: { accent: '#db2777' },
    people_pleasing: { accent: '#ec4899' },
    hesitant: { accent: '#0d9488' },
    rigid: { accent: '#7c3aed' },
    action_ready: { accent: '#16a34a' },
  },
  buddy: {
    searching: { image: null, glyph: '✦', caption: '正在检索真实经验…' },
    idle: { image: null, glyph: '◈', caption: '15 分钟，从点下开始算。' },
    working: { image: null, glyph: '❖', caption: '进行中。看你手上的事。' },
    paused: { image: null, glyph: '☾', caption: '已暂停。' },
    done: { image: null, glyph: '⚡', caption: '不管做成什么样，你动了。' },
  },
};

function getActiveTheme() {
  const mode = (process.env.APP_THEME || 'kanshan').toLowerCase().trim();
  return mode === 'commercial' ? COMMERCIAL_THEME : KANSHAN_THEME;
}

module.exports = {
  getActiveTheme,
  KANSHAN_THEME,
  COMMERCIAL_THEME,
};
