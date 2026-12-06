#!/usr/bin/env node
/**
 * Hand-written "story" for 日本 × 咖啡店 (curated demo content).
 * Every quote must be a verbatim substring of a cached Zhihu article; the script
 * attaches title + url and merges the result into data/locale_showcase.json.
 */
const fs = require('node:fs');
const path = require('node:path');

const DATA = path.resolve(__dirname, '..', 'data');
const WORK = path.join(DATA, '_locale_work');
const SHOW = path.join(DATA, 'locale_showcase.json');

// ---- index every cached article by text ----
const articles = [];
function walk(o, depth = 0) {
  if (!o || depth > 9) return;
  if (Array.isArray(o)) return o.forEach(x => walk(x, depth + 1));
  if (typeof o !== 'object') return;
  const title = o.Title || o.title;
  const url = o.Url || o.url;
  const text = Object.values(o).filter(v => typeof v === 'string' && v.length > 60 && v !== url).join('\n');
  if (title && url && text) articles.push({ title: String(title), url: String(url), text });
  Object.values(o).forEach(v => walk(v, depth + 1));
}
for (const f of fs.readdirSync(WORK)) if (f.endsWith('.json') && !f.startsWith('_')) walk(JSON.parse(fs.readFileSync(path.join(WORK, f), 'utf8')));
const showcase = JSON.parse(fs.readFileSync(SHOW, 'utf8'));
walk(showcase);

function q(text) {
  const hit = articles.find(a => a.text.includes(text));
  if (!hit) throw new Error('quote not found verbatim: ' + text);
  return { text, title: hit.title, url: hit.url.replace(/[?&]utm_[^&]*/g, '').replace(/\?$/, '') };
}

const story = {
  headline: '日本的咖啡店：早餐有消费基础，重点是“咖啡加吐司”套餐的毛利',
  lead: '咖啡在日本是每天的习惯，到处都买得到；想活下来，要靠早晨的套餐和一个让人安静坐下的地方，而不是单卖一杯咖啡。',
  center: '开一家咖啡店',
  themes: [
    {
      name: '咖啡消费',
      items: [
        { kw: '天天喝', w: 3, rel: '利好', fact: '据日本咖啡协会的数据，日本人均每周要喝约 11.5 杯咖啡。', meaning: '喝咖啡是日常习惯，不用从零培养需求；代价是人人都有现成的选择。', quotes: [q('日本人均每周要喝11.53杯咖啡')] },
        { kw: '随处可买', w: 3, rel: '留意', fact: '日本是一个到处都能买到咖啡的国家，连锁和独立小店并存。', meaning: '单靠一杯咖啡很难让人专程来，要有杯子之外的理由。', quotes: [q('就是在这样一个到处都能买到咖啡的国家')] },
        { kw: '国民连锁', w: 2, rel: '留意', fact: 'Doutor 从 1980 年原宿一家 9 平方米、不设座位的站立小店起家，到 2023 年 11 月末已有 1275 家店。', meaning: '平价、快取这条路，已经有成熟的大对手。', quotes: [q('截至2023年11月末，拥有1275家店铺'), q('店面面积9平方米，不设座位，顾客喝咖啡只能站着')] },
        { kw: '深烘偏好', w: 1, rel: '背景', fact: '日本人偏爱深烘的咖啡豆，老式店的又苦又浓的手冲是标配。', meaning: '选豆和口味向深烘靠，更容易被熟客接受。', quotes: [q('日本人偏爱深烘的咖啡豆')] },
        { kw: '行业洗牌', w: 1, rel: '留意', fact: '日本咖啡馆数量从 1981 年的 15 万多家，降到 1991 年的 10 万家左右。', meaning: '这个行业淘汰很快，活下来靠清楚的定位。', quotes: [q('1981年，日本有15万多家咖啡馆，到了1991年，降至10万家左右')] },
      ],
    },
    {
      name: '时间节奏',
      items: [
        { kw: '早餐套餐', w: 3, rel: '利好', fact: '名古屋一带的喫茶店，供应丰盛的早餐套餐。', meaning: '早晨是“咖啡加食物”一起卖的时段，客单价由此抬高。', quotes: [q('除了提供丰盛的早餐套餐之外')] },
        { kw: '夜间加班', w: 2, rel: '背景', fact: '不少行业里加班是默契，上班族晚上十点还在加班。', meaning: '晚上的客流不稳定，早晨的通勤时段更可靠；早餐要上得快。', quotes: [q('上班族每晚10点还在加班')] },
        { kw: '便利店', w: 1, rel: '留意', fact: '商场晚间陆续打烊，深夜买东西主要靠 24 小时便利店。', meaning: '夜间和顺路的咖啡需求，大部分被便利店分走。', quotes: [q('便利店确实24小时营业')] },
        { kw: '约饭要提前', w: 1, rel: '背景', fact: '朋友之间约饭要提前排时间，有人请朋友喝酒要提前三周。', meaning: '临时三五成群来坐坐的客人少，一个人来的客人更可能是主力。', quotes: [q('你想请朋友喝杯酒，他会提前三周排时间')] },
      ],
    },
    {
      name: '空间与独处',
      items: [
        { kw: '静坐发呆', w: 3, rel: '利好', fact: '喫茶店的精髓，是与陌生人共享的惬意空间、可以发呆或看书。', meaning: '客人买的是“一个能放松的位子”，这给了你在座位和气氛上收费的理由。', quotes: [q('可以怡然自得地发呆或看书')] },
        { kw: '恰当的距离', w: 2, rel: '利好', fact: '店主与客人保持恰到好处的距离，不必非要聊天。', meaning: '招呼要轻，不强行搭话，更容易留住常客。', quotes: [q('店主恰到好处的距离')] },
        { kw: '同事不深交', w: 2, rel: '利好', fact: '同事之间不聊天、不交朋友、不交换联系方式。', meaning: '独自喝一杯咖啡、不被打扰，对上班族是刚需。', quotes: [q('同事之间不聊天，不交朋友，不交换联系方式')] },
        { kw: '不问来历', w: 1, rel: '留意', fact: '初次见面就打听“你是哪里人”，有人会感到不自在。', meaning: '接待上少盘问、少寒暄，先问“堂食还是外带”即可。', quotes: [q('还打听我们是哪的人')] },
      ],
    },
    {
      name: '讲究细节',
      items: [
        { kw: '选杯', w: 2, rel: '利好', fact: '老牌咖啡店的咖啡师，会为每位客人准备不同的杯子。', meaning: '同样一杯咖啡，杯子和摆盘让人觉得“被认真对待”。', quotes: [q('咖啡师会为每位顾客准备不同的咖啡杯')] },
        { kw: '喫茶还是咖啡馆', w: 2, rel: '背景', fact: '有店主说：饮品销售额占一半以上的是喫茶店，食品占一半以上的是咖啡馆。', meaning: '你的店被客人归到哪一类，决定了他们期待你卖什么。', quotes: [q('店内饮品销售额占50%以上的是喫茶店，食品销售额占50%以上的是咖啡馆')] },
        { kw: '自助结账', w: 1, rel: '留意', fact: '部分便利店的收银，需要顾客自己在屏幕上点击操作。', meaning: '外带的结账流程要简单、提示要清楚，别让客人在柜台前犹豫。', quotes: [q('很多都是要顾客自己点击操作的')] },
      ],
    },
  ],
  reasoning: {
    saw: [
      '知乎上写日本喫茶店的文章里，名古屋的店把“丰盛的早餐套餐”当作招牌。',
      '日本人均每周喝约 11.5 杯咖啡，但咖啡随处可买，Doutor 这样的连锁已有 1275 家。',
      '喫茶店的卖点，是能安静坐下发呆看书，店主不打扰。',
    ],
    infer: [
      '一杯咖啡很难拉开差距，所以单价和客单要靠“咖啡加吐司”这样的套餐来抬。',
      '吐司和咖啡的食材成本都不高，套餐的毛利很可能比单卖咖啡好；这一点知乎文章里没有数字，需要你用自己的成本核实。',
      '上班族晚上加班、夜里有便利店，早晨的通勤时段比晚上更可靠。',
    ],
    conclude: '所以判断：早餐有消费基础，生意的重点是套餐毛利，再配一个能安静坐下的座位。',
  },
  formats: [
    { name: '喫茶店式', what: '早餐套餐加安静座位，常客为主', fit: '适合', why: '早餐套餐、静坐发呆、店主保持距离，三条特点都对得上；收入看套餐的毛利。', kws: ['早餐套餐', '静坐发呆', '恰当的距离'] },
    { name: '平价快取连锁式', what: '学 Doutor：便宜、快、站着喝', fit: '难做', why: '对手已经有 1275 家，靠规模和老品牌，个人店在价格和速度上都很难赢。', kws: ['国民连锁', '随处可买'] },
    { name: '精品手冲独立店', what: '单品豆、手冲、讲产地', fit: '需调整', why: '日本偏爱深烘，新潮手冲更像小众的“二次革新”；要靠选杯等细节和鲜明个性，客群会窄一些。', kws: ['深烘偏好', '选杯'] },
    { name: '故事型小店', what: '学砂場咖啡：靠话题和大杯起步', fit: '需调整', why: '它从一个鸟取的话题起步，12 年后有 14 家店、预计年营业额 4 亿日元；但依赖一个能传开的故事，难复制。', kws: ['行业洗牌'], quotes: [q('现在这家砂場咖啡已经发展到14家门店，包含加盟店，预计2026年12月期营业额达到4亿日元')] },
  ],
  verify: [
    '到想开店的街区，数一数早上 7 点到 10 点有多少上班族路过，愿不愿意坐下来吃一份套餐。',
    '算一份“咖啡加吐司”的毛利，并和附近连锁同价位的套餐对比。',
    '看周边已有的喫茶店和连锁，是否都有早餐套餐，各卖多少钱。',
  ],
};

const entry = showcase['日本'] && showcase['日本']['咖啡店'];
if (!entry) throw new Error('showcase 日本/咖啡店 missing');
entry.story = story;
fs.writeFileSync(SHOW, JSON.stringify(showcase, null, 2) + '\n', 'utf8');
const n = story.themes.reduce((a, t) => a + t.items.length, 0);
console.log('story merged:', n, 'keywords,', story.formats.length, 'formats; all quotes verified verbatim');
