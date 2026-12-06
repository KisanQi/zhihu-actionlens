const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeLeaning, summarizeLeaning, leaningForSession } = require('./leaning');

const saved = Array.from({ length: 8 }, (_, i) => ({
  title: `收藏标题 ${i}`,
  url: `https://www.zhihu.com/question/1/answer/${i}`,
  authorName: `作者${i}`,
  excerpt: `第 ${i} 条摘要：存款撑不过半年就别急着走。`,
}));
const entry = (i, dimension, quote = '存款撑不过半年') => ({ i, dimension, quote });

test('a dimension needs three quoted items from at least two authors', () => {
  const result = summarizeLeaning(saved, { items: [entry(0, '生活保障'), entry(1, '生活保障'), entry(2, '生活保障'), entry(3, '成长机会'), entry(4, '成长机会')] });
  assert.deepEqual(result.focus.map(f => [f.dimension, f.count]), [['生活保障', 3]]);
  assert.equal(result.sorted, 5);
  assert.equal(result.focus[0].items[0].quote, '存款撑不过半年');

  const oneAuthor = saved.map(item => ({ ...item, authorName: '同一个人' }));
  assert.deepEqual(summarizeLeaning(oneAuthor, { items: [0, 1, 2].map(i => entry(i, '生活保障')) }).focus, []);
});

test('invented quotes, unknown dimensions and repeats are dropped', () => {
  const result = summarizeLeaning(saved, { items: [entry(0, '生活保障', '原文里没有这句话'), entry(1, '性格内向'), entry(2, '生活保障'), entry(2, '生活保障'), entry(99, '生活保障')] });
  assert.equal(result.sorted, 1);
  assert.deepEqual(result.focus, []);
});

test('too few saved items never reach the model; a failed call is retried', async () => {
  let calls = 0;
  const few = await analyzeLeaning(saved.slice(0, 2), async () => { calls += 1; });
  assert.deepEqual([few.focus, calls], [[], 0]);
  const sess = { footprint: { collections: saved } };
  assert.equal(await leaningForSession(sess, async () => null), null);
  const ok = await leaningForSession(sess, async () => ({ items: [0, 1, 2].map(i => entry(i, '生活保障')) }));
  assert.equal(ok.focus[0].dimension, '生活保障');
});
