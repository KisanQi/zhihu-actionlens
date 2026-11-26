/**
 * Isolated Theme & Mascot Skin Layer
 * ------------------------------------------------------------------------
 * Switch `APP_THEME=commercial` in `.env` after the hackathon to strip 100%
 * of Liu Kanshan IP assets & Zhihu contest branding with zero code changes.
 */

const KANSHAN_THEME = {
  id: 'kanshan',
  appTitle: '知势 · 内耗病灶切片仪',
  appSubtitle: 'VIA 性格优势过载引擎 × 知乎真实人类破局处方',
  badgeText: '知乎黑客松 S3 · 湾区共创季参赛原型',
  ipComplianceNote: '本页刘看山官方形象素材仅限知乎黑客松 S3 赛期演示使用，非商用；底层 VIA（Values in Action）诊断引擎基于 IPIP-VIA 公共领域框架独立构建。',
  enableZhihuOAuth: true,
  mascotLabel: '看山优势状态镜像',
  moodVisuals: {
    overthinking: {
      image: '/assets/kanshan/coding.gif',
      caption: '看山镜像：大脑 CPU 干烧中（搜集与推演过载）',
      accent: '#2563eb',
    },
    scattered: {
      image: '/assets/kanshan/wander.gif',
      caption: '看山镜像：好奇心到处乱晃，主线还在原地等',
      accent: '#f59e0b',
    },
    exhausted: {
      image: '/assets/kanshan/sleepy.gif',
      caption: '看山镜像：死磕过度电量见底，急需战略性停机',
      accent: '#6366f1',
    },
    perfectionist: {
      image: '/assets/kanshan/coding.gif',
      caption: '看山镜像：像素级打磨上头，掉进完美主义陷阱',
      accent: '#db2777',
    },
    people_pleasing: {
      image: '/assets/kanshan/wave.gif',
      caption: '看山镜像：情绪雷达全开照顾全场，唯独忘了自己',
      accent: '#ec4899',
    },
    hesitant: {
      image: '/assets/kanshan/idle.gif',
      caption: '看山镜像：站在起跑线反复探头，等阵风推一把',
      accent: '#0d9488',
    },
    rigid: {
      image: '/assets/kanshan/idle.gif',
      caption: '看山镜像：规则弦绷得太紧，需要松半格呼吸',
      accent: '#7c3aed',
    },
    action_ready: {
      image: '/assets/kanshan/dribble.gif',
      caption: '看山镜像：破局动能已就位，拍球直接上场！',
      accent: '#16a34a',
    },
  },
};

const COMMERCIAL_THEME = {
  id: 'commercial',
  appTitle: 'VIA ActionLens · 优势过载切片台',
  appSubtitle: '基于积极心理学 VIA 24 项性格优势的实时冲突诊断与协作说明书',
  badgeText: 'VIA Character Strengths · Optimal-Use Engine',
  ipComplianceNote: '基于 IPIP-VIA 公共领域量表框架与积极心理学优势适度模型（Optimal-Use）构建。',
  enableZhihuOAuth: false,
  mascotLabel: '当下优势能量态',
  moodVisuals: {
    overthinking: { image: null, glyph: '◈', caption: '能量态：高频推演过载', accent: '#2563eb' },
    scattered: { image: null, glyph: '✦', caption: '能量态：多维发散未收敛', accent: '#f59e0b' },
    exhausted: { image: null, glyph: '☾', caption: '能量态：韧性透支待恢复', accent: '#6366f1' },
    perfectionist: { image: null, glyph: '❖', caption: '能量态：高标准阻滞产出', accent: '#db2777' },
    people_pleasing: { image: null, glyph: '♡', caption: '能量态：共情外溢失边界', accent: '#ec4899' },
    hesitant: { image: null, glyph: '△', caption: '能量态：风险防御锁死行动', accent: '#0d9488' },
    rigid: { image: null, glyph: '▣', caption: '能量态：秩序紧绷缺弹性', accent: '#7c3aed' },
    action_ready: { image: null, glyph: '⚡', caption: '能量态：行动势能充沛', accent: '#16a34a' },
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
