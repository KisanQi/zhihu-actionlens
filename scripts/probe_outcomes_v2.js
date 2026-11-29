const fs = require('node:fs');
const path = require('node:path');
const { searchZhihuCandidates } = require('../src/adapters/zhihu/zhihuClient');
const { createLLM } = require('../src/adapters/llm/llmClient');

const planning = `用户站在一个要做选择的路口。读他的原话，做两件事。
一，认出他面前的 2 到 3 条路。每条路用 10 个字以内的动宾短语写，用他自己的词，不要写成「选项 A」。如果他只说了一种想法，另一条路就是「维持现状」的具体说法。
二，为每条路写 2 条知乎检索词，目的是找到亲身走过这条路、并且写了后来怎样的人。检索词要像知乎上的问题标题：10 到 22 个字，去掉他的个人细节（几年、多少钱、谁催），留下处境的核心，带上「后来怎么样了」「后悔吗」「是什么体验」「现在过得怎么样」这类回望的说法。两条不要只差一两个字。
返回：{roads:[{label:…,queries:[…,…]}]}。只返回 JSON。`;
const host = 'https://developer.zhihu.com';
const clean = value => String(value ?? '').replace(/<[^>]+>/g, '').trim();
const chars = value => [...value].length;
const keyOf = url => url.split(/[?#]/)[0].replace(/\/$/, '');
const seconds = ms => Math.round(ms / 10) / 100;
function stats(lengths) {
  if (!lengths.length) return { count: 0, min: null, median: null, max: null };
  const sorted = [...lengths].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  return { count: sorted.length, min: sorted[0], median: (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2, max: sorted.at(-1) };
}

async function rawSearch(query) {
  const originalFetch = global.fetch;
  let payload;
  let http;
  global.fetch = async (url, options) => {
    const response = await originalFetch(url, options);
    const address = new URL(url);
    if (address.origin === host && address.pathname === '/api/v1/content/zhihu_search' && address.searchParams.get('Query') === query) {
      http = response.status;
      payload = await response.clone().json();
    }
    return response;
  };
  try {
    await searchZhihuCandidates([query], {});
  } finally {
    global.fetch = originalFetch;
  }
  const ok = payload?.Code === 0 && Array.isArray(payload.Data?.Items);
  return { http, ok, code: payload?.Code, message: payload?.Message || (ok ? '' : '未取得有效响应'), items: ok ? payload.Data.Items : [] };
}

async function answers(questionUrl) {
  const start = Date.now();
  const url = new URL('/api/v1/content/question_answers', host);
  url.search = new URLSearchParams({ QuestionUrl: questionUrl, Limit: '20' });
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${process.env.ZHIHU_ACCESS_SECRET.trim()}`,
      'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)) }, signal: AbortSignal.timeout(15000) });
    const raw = await response.text();
    let payload;
    try { payload = JSON.parse(raw); } catch { payload = { Message: raw.slice(0, 150) }; }
    const ok = response.ok && payload.Code === 0 && Array.isArray(payload.Data?.Items);
    return { ok, http: response.status, code: payload.Code, message: payload.Message, seconds: seconds(Date.now() - start), items: ok ? payload.Data.Items : [] };
  } catch (error) {
    return { ok: false, message: error.name, seconds: seconds(Date.now() - start), items: [] };
  }
}

function material(raw, title) {
  const body = clean(raw.ContentText ?? raw.Summary);
  const fullLength = chars(body);
  return { title: clean(raw.Title || title), authorName: raw.AuthorName || raw.Author?.Fullname || null,
    voteUpCount: raw.VoteUpCount ?? null, url: raw.Url, contentType: raw.ContentType,
    fullLength, body: [...body].slice(0, 600).join('') };
}

async function collect(row, facts) {
  const start = Date.now();
  const pool = new Map();
  const selected = new Set();
  row.retrieval = [];
  function add(raw, title, origin, order) {
    if (!raw.Url) return;
    const key = keyOf(raw.Url);
    const item = material(raw, title);
    if (!item.body) return;
    if (!pool.has(key)) pool.set(key, { ...item, origins: [] });
    const stored = pool.get(key);
    if (origin.source === 'search') {
      stored.authorName ??= item.authorName;
      stored.voteUpCount ??= item.voteUpCount;
    }
    stored.origins.push(origin);
    order.add(key);
  }
  for (const [road, { queries }] of row.roads.entries()) {
    const order = new Set();
    let question;
    for (const query of queries) {
      const { items, ...response } = await rawSearch(query);
      const lengths = items.map(raw => chars(clean(raw.ContentText)));
      facts.searchLengths.push(...lengths);
      row.retrieval.push({ road, source: 'search', query, ...response, lengths });
      for (const [rank, raw] of items.entries()) {
        const questionUrl = raw.Url?.match(/^https?:\/\/(?:www\.)?zhihu\.com\/question\/\d+/)?.[0];
        if (!question && questionUrl) question = { questionUrl, title: clean(raw.Title), query };
        add(raw, '', { road, source: 'search', query, rank: rank + 1 }, order);
      }
    }
    if (facts.questionAnswers.ok && question) {
      const { items, ...response } = await answers(question.questionUrl);
      row.retrieval.push({ road, source: 'expand', ...question, ...response, count: items.length });
      for (const [rank, raw] of items.entries()) add(raw, question.title, { road, source: 'expand', ...question, rank: rank + 1 }, order);
    }
    const keys = [...order].slice(0, 10);
    row.roads[road].selected = keys;
    for (const key of keys) selected.add(key);
  }
  row.candidates = [...selected].map((key, index) => {
    const item = pool.get(key);
    const selectedBy = row.roads.flatMap((route, road) => route.selected.includes(key) ? [road] : []);
    return { i: index + 1, ...item, selectedBy, expansionOnly: !item.origins.some(origin => selectedBy.includes(origin.road) && origin.source === 'search') };
  });
  row.seconds.search = seconds(Date.now() - start);
  if (row.retrieval.some(request => !request.ok)) row.status = '检索不完整';
}

async function timed(row, field, llm, system, user, maxTokens) {
  const start = Date.now();
  const result = await llm([{ role: 'system', content: system }, { role: 'user', content: user }], { temperature: 0, maxTokens });
  row.seconds[field] = seconds(Date.now() - start);
  if (!result) row.status = `${field === 'plan' ? '认路' : '标注'}${row.seconds[field] >= 119.95 ? '超时' : '失败'}`;
  return result;
}

async function batch(rows, step) {
  for (let start = 0; start < rows.length; start += 2) await Promise.all(rows.slice(start, start + 2).map(step));
}
const hitsOf = row => row.candidates.filter(item => item.firsthand === '亲历' && item.outcome && item.road >= 0);
function markdown(facts, rows) {
  const format = numbers => `${numbers.min ?? '—'} / ${numbers.median ?? '—'} / ${numbers.max ?? '—'}`;
  const qa = facts.questionAnswers;
  const lines = ['# 知乎「后来」检索实测 v2', '', '## 先量两个事实', '',
    `1. zhihu_search：测量探针及正式检索的 ${facts.search.count} 条原始返回（按出现次数，未去重），正文去 HTML、去首尾空白后，最短 / 中位 / 最长为 **${format(facts.search)} 字**。${facts.search.max > 260 ? '接口实际返回过超过 260 字的摘要；260 是 v1 本地截断，不是接口上限。' : 'v1 的 260 字限制来自本地截断。'}`,
    `2. question_answers：对 [实测问题](${qa.questionUrl}) 请求 Limit=20，耗时 ${qa.seconds} 秒，HTTP ${qa.http ?? '—'}，Code ${qa.code ?? '—'}（${qa.message || '—'}）。${qa.ok ? `返回 ${qa.lengths.count} 条，摘要最短 / 中位 / 最长 ${format(qa.lengths)} 字。含赞同数 ${qa.withVotes} 条、作者名 ${qa.withAuthor} 条、回答链接 ${qa.withUrl} 条。` : '未调通，本轮跳过所有问题展开。'}`, '',
    '## 按路计数', '', '每路先取检索、后取展开，去重后最多 10 条；合并各路后，同一回答每句只标一次。按作者实际选择归路，不按检索来源归路。正文最多给模型 600 字；没有元数据记「未返回」，不当作 0。展开数指仅靠展开进入前十的命中；有三条路时，「都覆盖」指三条均有结果。', '',
    '| 原话 | 路的标签 | 各路亲历且有结果 | 合计 | 都覆盖 | 仅展开补入 | 认路秒 | 检索秒 | 标注秒 | 状态 |', '|---|---|---|---:|---|---:|---:|---:|---:|---|'];
  const details = [];
  let covered = 0, nonempty = 0, total = 0, expanded = 0;
  for (const row of rows) {
    const hits = hitsOf(row);
    const known = ['完成', '检索不完整'].includes(row.status);
    const byRoad = row.roads.map((route, road) => hits.filter(item => item.road === road));
    const all = byRoad.length > 0 && byRoad.every(items => items.length);
    const extra = hits.filter(item => item.expansionOnly).length;
    if (row.status === '完成') { covered += Number(all); nonempty += Number(hits.length > 0); total += hits.length; expanded += extra; }
    const counts = row.roads.map((route, road) => `${route.label} ${byRoad[road].length}`).join(' / ');
    lines.push(`| ${row.text} | ${row.roads.map(route => route.label).join(' / ') || '—'} | ${known ? counts : '—'} | ${known ? hits.length : '—'} | ${known ? (all ? '是' : '否') : '—'} | ${known ? extra : '—'} | ${row.seconds.plan ?? '—'} | ${row.seconds.search ?? '—'} | ${row.seconds.label ?? '—'} | ${row.status} |`);
    details.push('', `### ${row.text}`, '');
    if (!known) details.push(`${row.status}，缺测不计为零。`, '');
    for (const [road, route] of row.roads.entries()) {
      details.push(`**${route.label}**　检索词：${route.queries.join('；')}`, '');
      for (const item of byRoad[road]) details.push(`- ${item.voteUpCount ?? '未返回'} 赞同 · ${item.authorName || '作者未返回'} · ${item.choice}：「${item.outcome}」 [原文](${item.url})${item.expansionOnly ? '（由展开补入）' : ''}`);
      if (known && !byRoad[road].length) details.push('未检出有结果原文的亲历条目。');
      details.push('');
    }
  }
  return [...lines, ...details, '## 观察', '', `完整测得 ${rows.filter(row => row.status === '完成').length}/${rows.length} 句，其中 ${nonempty} 句至少有一条路找到亲历结果，${covered} 句每条路都找到至少一条。按句去重共 ${total} 条亲历结果，其中 ${expanded} 条仅由问题展开补入。`, ''].join('\n');
}

module.exports = async function run(sentences, instructions, checkedLabels) {
  process.env.LLM_TIMEOUT_MS = '120000';
  const llm = createLLM({ clientIp: 'probe-v2', rateLimits: {}, cache: {}, bypassBudget: true });
  if (!llm || !process.env.ZHIHU_ACCESS_SECRET?.trim()) throw new Error('缺少知乎或 LLM 配置');
  const probeQuery = '辞职去异地恋人的城市后来怎么样了';
  const initial = await rawSearch(probeQuery);
  const searchLengths = initial.items.map(raw => chars(clean(raw.ContentText)));
  const questionUrl = initial.items.map(item => item.Url?.match(/^https?:\/\/(?:www\.)?zhihu\.com\/question\/\d+/)?.[0]).find(Boolean) || 'https://www.zhihu.com/question/600243387';
  const { items, ...response } = await answers(questionUrl);
  const facts = { probeQuery, probeLengths: [...searchLengths], searchLengths, questionAnswers: { questionUrl, ...response,
    lengths: stats(items.map(raw => chars(clean(raw.Summary)))), fields: [...new Set(items.flatMap(Object.keys))],
    withVotes: items.filter(raw => raw.VoteUpCount != null).length, withAuthor: items.filter(raw => raw.AuthorName || raw.Author?.Fullname).length,
    withUrl: items.filter(raw => raw.Url?.includes('/answer/')).length } };
  const rows = sentences.map(text => ({ text, status: '完成', seconds: {}, roads: [], candidates: [] }));
  await batch(rows, async row => {
    const plan = await timed(row, 'plan', llm, planning, row.text, 2200);
    if (!plan) return;
    if (!Array.isArray(plan.roads) || plan.roads.length < 2 || plan.roads.length > 3 || !plan.roads.every(route =>
      typeof route?.label === 'string' && route.label && chars(route.label) <= 10 && Array.isArray(route.queries) && route.queries.length === 2 &&
      new Set(route.queries).size === 2 && route.queries.every(query => typeof query === 'string' && query.trim()))) { row.status = '认路格式错误'; return; }
    row.roads = plan.roads;
  });
  console.log('认路完成，开始顺序检索');
  for (const row of rows.filter(row => row.roads.length)) await collect(row, facts);
  facts.search = stats(facts.searchLengths);
  delete facts.searchLengths;
  console.log('检索完成，开始逐句标注');
  await batch(rows.filter(row => row.candidates.length), async row => {
    const result = await timed(row, 'label', llm, instructions + '\n每条另加整数 road：作者本人实际走的路的编号（从0起），非亲历或不属于列出的任何路填 -1。检索来源不是作者选择的证据。回答摘要可能只列目录、复述提问或推销方法，不能仅凭标题、开头表态或相似行业断定做过这个具体选择。', JSON.stringify({ text: row.text,
      roads: row.roads.map((route, road) => ({ road, label: route.label })), candidates: row.candidates.map(item => ({ i: item.i, title: item.title, body: item.body, foundBy: [...new Set(item.origins.map(origin => origin.road))] })) }), 8000);
    if (!result) return;
    const checked = checkedLabels(result.labels, row.candidates);
    if (!checked || !result.labels.every(tag => Number.isInteger(tag.road) && tag.road >= -1 && tag.road < row.roads.length)) { row.status = '标注格式错误'; return; }
    const actual = new Map(result.labels.map(tag => [tag.i, tag.road]));
    row.candidates = checked.map(item => ({ ...item, road: item.firsthand === '亲历' ? actual.get(item.i) : -1 }));
    console.log(`标注完成：${row.text} (${row.seconds.label}s)`);
  });
  fs.writeFileSync(path.resolve(__dirname, '../data/probe_outcomes_v2.json'), JSON.stringify({ facts, results: rows }, null, 2) + '\n');
  fs.writeFileSync(path.resolve(__dirname, '../../tasks/probe_后来_结果_v2.md'), markdown(facts, rows));
};
