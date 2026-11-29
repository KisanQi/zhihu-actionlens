/**
 * Acceptance run: push real, off-script sentences through the whole chain and
 * print what a user would see.
 *   node scripts/eval_sentences.js        # all sentences
 *   node scripts/eval_sentences.js 6      # first 6 only
 * Full results go to data/eval_last.json (untracked).
 */
require('./_env');
const fs = require('fs');
const path = require('path');
const { createLLM } = require('../src/adapters/llm/llmClient');
const { runReading, runVoices, finishVoices } = require('../src/pipeline');

const SENTENCES = [
  '我和男朋友异地三年，不知道要不要辞职去他的城市',
  '考研二战还是直接工作，爸妈天天催我',
  '最近什么都不想干，刷手机到凌晨三点',
  '离截止只剩一周，我还在对比四五个方案，迟迟不敢写第一版',
  '室友每天半夜打游戏很吵，我不知道怎么开口',
  '导师让我改了八遍开题报告，我现在一打开文档就想吐',
  '同事把我的方案当成他的汇报了，我气得发抖但什么都没说',
  '想做自媒体想了半年，账号名字都没想好',
  '工作三年工资没涨，想跳槽又怕下一家更差',
  '我妈每次打电话都问我什么时候结婚，我现在看到她来电就不想接',
  '报了三个网课一个都没看完，又想报第四个',
  '组里就我一个人在干活，其他人都在划水，但我不好意思说',
  '毕业论文还有两万字没写，我每天都在打扫房间',
  '朋友找我借两万块，我不想借又怕伤感情',
  '刚转行做产品，开会完全听不懂，不敢问怕显得很蠢',
  '我总觉得自己写的东西很垃圾，发出去之前要改几十遍',
  '面试过了两家，一家钱多一家喜欢，纠结了两周还没回复',
  '健身卡办了一年只去了四次',
  '领导临时加活我从来不会拒绝，现在手上压了七八件事',
  '觉得自己什么都会一点，但没有一样拿得出手',
];

const WIDTH = Number(process.env.EVAL_WIDTH) || 2; // sentences in flight at once

async function main() {
  const limit = Number(process.argv[2]) || SENTENCES.length;
  const cacheFile = path.join(__dirname, '..', 'data', 'eval_cache.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (_e) { /* fresh */ }
  const llm = createLLM({ clientIp: 'eval', rateLimits: {}, cache, bypassBudget: true });
  if (!llm) { console.error('LLM is not configured'); process.exit(1); }

  async function one(text) {
    const t0 = Date.now();
    let tRead = 0;
    let tVoices = 0;
    const [read, rawVoices] = await Promise.all([
      runReading({ dilemmaText: text }, llm).then((r) => { tRead = Date.now() - t0; return r; }),
      runVoices({ dilemmaText: text }, llm, cache).then((v) => { tVoices = Date.now() - t0; return v; }).catch(() => null),
    ]);
    if (read.safety) return { text, safety: true };
    const voices = finishVoices(rawVoices, read.diagnosis);
    read.diagnosis.sameKind = voices.sameKind || '';
    return { text, ms: { read: tRead, voices: tVoices }, diagnosis: read.diagnosis, ...voices };
  }

  // Results are saved after every batch, so an interrupted run resumes where it stopped.
  // Start over with: node scripts/eval_sentences.js 20 fresh
  const resultFile = path.join(__dirname, '..', 'data', 'eval_last.json');
  let out = [];
  if (process.argv[3] !== 'fresh') {
    try { out = JSON.parse(fs.readFileSync(resultFile, 'utf8')); } catch (_e) { /* none yet */ }
  }
  const done = new Set(out.map((o) => o.text));
  const todo = SENTENCES.slice(0, limit).filter((t) => !done.has(t));
  if (done.size) console.log(`(resuming: ${done.size} already done, ${todo.length} to go)`);
  for (let i = 0; i < todo.length; i += WIDTH) {
    const batch = await Promise.all(todo.slice(i, i + WIDTH).map(one));
    setImmediate(() => {
      fs.writeFileSync(cacheFile, JSON.stringify(cache));
      fs.writeFileSync(resultFile, JSON.stringify(out, null, 2));
    });
    for (const o of batch) {
      console.log('');
      console.log(`>> ${o.text}`);
      if (o.safety) { console.log('   [safety block]'); continue; }
      const d = o.diagnosis;
      console.log(`   ${d.engineSource} | 读 ${o.ms.read}ms | 过来人 ${o.ms.voices}ms | ${o.prescriptionSource}`);
      console.log(`   看穿：${d.headline}`);
      console.log(`   镜头：${d.overused.zhName} + ${d.coOverused.zhName} → ${d.suppressed.zhName} ｜ 同类：${d.sameKind || '(无)'} ｜ 引用：${d.quote || '(无)'}`);
      console.log(`   机制：${d.mechanism}`);
      o.prescriptions.forEach((p, k) => {
        console.log(`   过来人${k + 1}：▲${p.voteUpCount}《${p.title.slice(0, 34)}》@${p.authorName}`);
        console.log(`      TA 的一步：${p.move} ｜ 为什么是你：${p.why}`);
      });
      console.log(`   这一步：${o.step.text}`);
      console.log(`   第一分钟：${o.step.firstMinute} ｜ 来自：${o.step.sourceAuthor || '(无署名)'}`);
      out.push(o);
    }
  }
  fs.writeFileSync(cacheFile, JSON.stringify(cache));
  fs.writeFileSync(resultFile, JSON.stringify(out, null, 2));

  const count = (fn) => out.filter(fn).length;
  const votes = out.flatMap((o) => o.prescriptions.map((p) => p.voteUpCount));
  const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
  console.log('');
  console.log(`== ${out.length} 句 | 模型读懂 ${count((o) => o.diagnosis.engineSource === 'model_reading')} | 引用原话 ${count((o) => o.diagnosis.quote)} | 有模型挑的过来人 ${count((o) => o.prescriptions.some((p) => p.move))} | 一步有署名 ${count((o) => o.step.sourceAuthor)}`);
  console.log(`== 过来人赞同：≥100 的 ${votes.filter((v) => v >= 100).length}/${votes.length}，≥10 的 ${votes.filter((v) => v >= 10).length}/${votes.length}`);
  console.log(`== 平均耗时：读 ${avg(out.map((o) => o.ms.read))}ms，过来人 ${avg(out.map((o) => o.ms.voices))}ms`);
}

main().catch((e) => { console.error(e); process.exit(1); });
