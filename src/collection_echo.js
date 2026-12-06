const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const filler = /后来怎么样了?|现在过得怎样|现在过得怎么样|几年后怎么样|是什么体验|什么体验|后来如何|后来怎样|后悔了吗|后悔吗|要不要|还是|之后|经历|复盘|怎么办|[，。；、！？,.;!?\s]+/gu;
const generic = new Set('什么 怎么 怎样 如何 一年 几年 三年 几个 一直 现在 后来 工作 找工作 生活 经历 成功 体验 后悔 选择 决定 问题 时间 事情 想法 喜欢 自己 已经 继续 对方 找到 没有 不知道 有没有 终于 的人 当初 觉得 可能 应该 以后 结果 准备 想做 直接 其实 一家 留下 维持现状 先维持现状 先迈出一小步 年轻 年轻人 年轻一代 知识 学习 推荐 建议 经验 分享 成长 人生 职业 职场 上班 公司 大厂 能力 提升 方法 技巧 道理 感受 未来 相见恨晚 继续工作 继续上班'.split(' '));

const titleKeywords = {
  kaoyan: '考研 考研究生 研考 二战考研 再战考研',
  offer: 'offer 录用通知 选公司 选岗位 比较薪资',
  yidi: '异地恋 异地感情 结束异地 两地分居 两地恋',
  kaogong: '考公 公考 考编 公务员考试 省考 国考',
  jieqian: '借钱 借款 借给朋友 朋友借 还钱 催债',
  luoci: '裸辞 骑驴找马 找到下家 找好下家 在职跳槽 在职找工作 拿到offer再辞职',
  dubo: '辞职 读研 读博 考研 在职研究生 在职读 在职考 在职攻读 脱产读 攻读博士 攻读硕士 念硕士 念博士 博士录取',
  wending: '辞职 离职 铁饭碗 稳定岗位 稳定的工作',
  fenshou: '分手 分不分手 结束恋情 结束这段感情 挽回感情',
  zhuanhang: '转行 跨行换岗 换行业 留在本行',
  zimeiti: '自媒体 视频博主 内容博主 全职博主 兼职博主',
  huiguo: '回国 归国 留在国外 留在海外 回国就业 海归',
};
const liveKeywords = [...new Set((Object.values(titleKeywords).join(' ') + ' 创业 出国 留学 休学 复学 转学 转专业 换城市 搬家 结婚 离婚 生育 买房 租房 卖房').split(' '))];

function terms(sources, phraseWeight) {
  const result = new Map();
  function record(term, weight) {
    if (term.length < 2 || generic.has(term) || !/^[\p{L}\p{N}]+$/u.test(term) || /^\d+$/.test(term)) return;
    result.set(term, Math.max(result.get(term) || 0, weight));
  }
  for (const source of sources) {
    for (const part of String(source || '').toLowerCase().split(filler).filter(Boolean)) {
      if (generic.has(part)) continue;
      record(part, phraseWeight);
      const core = part.replace(/^(?:先|我想|我)/u, '');
      if (core !== part) record(core, phraseWeight);
      for (const token of segmenter.segment(part)) if (token.isWordLike) record(token.segment, 1);
    }
  }
  return result;
}

function score(text, keywords, directional = false) {
  let strongest = 0;
  const weak = [];
  for (const [word, weight] of keywords) {
    const pos = text.indexOf(word);
    if (pos < 0) continue;
    if (directional && /(?:没有|没|不|别|不要|放弃|忍住|不敢|不想)(?:先|再)?$/u.test(text.slice(0, pos))) continue;
    strongest = Math.max(strongest, weight);
    if (weight === 1 && !weak.some(other => other.includes(word) || word.includes(other))) weak.push(word);
  }
  return Math.max(strongest, Math.min(weak.length, 3));
}

function buildEcho({ id, title, sentence, roads = [], queries = [] }, footprint) {
  if (!footprint?.collections?.length) return null;
  const labels = roads.map(route => typeof route === 'string' ? route : route.label);
  const routeText = [title, sentence, ...labels].join('\n').toLowerCase();
  const required = Object.hasOwn(titleKeywords, id) ? titleKeywords[id].split(' ') : liveKeywords.filter(word => routeText.includes(word));
  if (!required.length) return null;
  const byRoad = Array.isArray(queries) ? {} : queries;
  const lanes = labels.map((label, index) => {
    const lane = terms(byRoad[index] || [], 3);
    for (const [word, weight] of terms([label], 4)) lane.set(word, Math.max(lane.get(word) || 0, weight));
    return lane;
  });
  const topic = terms([title, sentence, ...(Array.isArray(queries) ? queries : [])], 3);
  const items = [];
  const seen = new Set();
  for (const saved of footprint.collections) {
    if (!saved?.title || !saved.url) continue;
    const savedTitle = saved.title.toLowerCase();
    if (!required.some(word => savedTitle.includes(word))) continue;
    const key = saved.url.split(/[?#]/)[0];
    if (seen.has(key)) continue;
    const text = [saved.title, saved.excerptLong || saved.excerpt || ''].join('\n').toLowerCase();
    if (Math.max(score(text, topic), ...lanes.map(lane => score(text, lane))) < 3) continue;
    const scores = lanes.map(lane => score(text, lane, true));
    const road = scores.findIndex((value, index) => value >= 3 && scores.every((other, rival) => rival === index || value - other >= 2));
    const rawTime = Number(saved.favTime);
    const favTime = Number.isFinite(rawTime) && rawTime > 0 ? Math.floor(rawTime >= 1e12 ? rawTime / 1000 : rawTime) : 0;
    items.push({ title: saved.title, url: saved.url, authorName: saved.authorName || '', favTime, road });
    seen.add(key);
  }
  if (!items.length) return null;
  items.sort((first, second) => first.favTime - second.favTime);
  const count = items.length;
  const leaning = count < 3 ? -1 : lanes.findIndex((_, road) => items.filter(item => item.road === road).length >= count * 0.75);
  return { count, firstFavTime: items.find(item => item.favTime)?.favTime || 0, items: items.slice(0, 4), leaning };
}

module.exports = { buildEcho };
