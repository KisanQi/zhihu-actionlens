const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { buildEcho } = require('./collection_echo');
const { loadCrossroads, librarySlice } = require('./crossroads');

const library = loadCrossroads(path.join(__dirname, '../data/crossroads.json'));
const row = library.byId.get('luoci');
const collections = [
  ['裸辞半年后的第一份工作', 1700000003],
  ['裸辞离开工位的那一天', 1700000001, '我选择先裸辞，再慢慢找新工作。交完门禁卡的那天，我终于有了重新安排生活的时间。'],
  ['我是怎么先裸辞再找工作的', 1700000002],
  ['一锅罗勒青酱怎么做', 1690000000],
  ['旅行之后我后悔了吗', 1680000000, '工作和生活的平衡是什么体验？'],
].map(([title, favTime, excerptLong], index) => ({ title, favTime, excerptLong, authorName:'测试作者', url:'https://example.test/' + index }));

test('leaning counts all unique matches, not just displayed items', () => {
  const more = ['裸辞还是骑驴找马', '骑驴找马成功跳槽'].map((title, index) => ({ title, favTime:1700000010 + index, url:'https://example.test/more/' + index }));
  const echo = buildEcho(row, { collections:[...collections, ...more, { ...collections[0], url:collections[0].url + '?ref=dup' }] });
  assert.equal(echo.count, 5);
  assert.equal(echo.items.length, 4);
  assert.equal(echo.items[3].road, -1);
  assert.equal(echo.leaning, -1);
  assert.equal(buildEcho(row, { collections:[...collections, more[1]] }).leaning, 0);
  assert.equal(buildEcho(row, { collections:[more[1]] }).items[0].road, 1);
  assert.equal(buildEcho(row, { collections:[{ ...collections[0], title:'我不想裸辞' }] }).items[0].road, -1);
  assert.equal(buildEcho(row, { collections:collections.slice(3) }), null);
});

test('dubo requires a concrete title keyword even when the excerpt matches a road', () => {
  const dubo = library.byId.get('dubo');
  const saved = { title:'你有什么相见恨晚的知识想推荐给年轻人？', url:'https://example.test/advice' };
  const relevant = { title:'辞职读博后来怎么样了', url:'https://example.test/phd' };
  for (const route of [dubo, { sentence:dubo.sentence, roads:dubo.roads, queries:[dubo.sentence] }]) {
    for (const excerptLong of ['年轻人应该如何选择继续工作、学习知识？', '我在大厂干了四年，最后辞职去读博。']) {
      const unrelated = { ...saved, excerptLong };
      assert.equal(buildEcho(route, { collections:[unrelated] }), null);
      assert.equal(buildEcho(route, { collections:[{ ...unrelated, title:'转行之后的生活' }] }), null);
    }
  }
  const echo = buildEcho(dubo, { collections:[{ ...saved, excerptLong:'辞职读博后来怎么样了' }, relevant] });
  assert.deepEqual(echo.items.map(item => item.title), [relevant.title]);
});

test('unreliable candidate totals are omitted', async () => {
  const slice = await librarySlice({ ...row, buildStats:{ candidates:123, expansion:{} } }, { dilemmaText:row.sentence });
  assert.ok(!Object.hasOwn(slice, 'libraryStats'));
});

test('diagnose and voices keep library and live echoes separate from prescriptions', async () => {
  const storeFile = path.join(os.tmpdir(), 'collection-echo-' + randomUUID() + '.json');
  process.env.RUNTIME_STORE_FILE = storeFile;
  process.env.LLM_API_KEY = '';
  process.env.ZHIHU_ACCESS_SECRET = '';
  process.env.ZHIHU_DEV_SELF_FOOTPRINT = '1';
  const zhihu = require('./adapters/zhihu/zhihuClient');
  zhihu.fetchAuthorizedBehaviorFootprint = async () => ({ collections, favlists:[], followees:[], recentTopics:[] });
  const publicAnswer = { title:'亲历者的回答', url:'https://example.test/public', voteUpCount:12 };
  zhihu.searchZhihuCandidates = async () => ({ items:[publicAnswer] });
  let seenCandidates;
  require('./core/via/insightEngine').pickVoices = async ({ candidates }) => {
    seenCandidates = candidates;
    return { roads:['找到下家再走', '先裸辞'], picks:[{ i:0, road:0, outcome:'找到了下家' }], step:{ from:0, text:'记录面试时间' } };
  };
  const { server } = require('./server');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function post(route, body, cookie = '') {
    const response = await fetch(base + route, { method:'POST', headers:{ 'Content-Type':'application/json', cookie }, body:JSON.stringify(body) });
    assert.equal(response.status, 200);
    return (await response.json()).slice;
  }
  try {
    const login = await fetch(base + '/api/auth/dev-self', { method:'POST' });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const slice = await post('/api/diagnose', { crossroadId:'luoci', nickname:'测试署名' }, cookie);
    assert.equal(slice.ownerName, '测试署名');
    assert.deepEqual(slice.echo, { count:3, firstFavTime:1700000001, leaning:0, items:[1, 2, 0].map(index => {
      const { title, url, authorName, favTime } = collections[index];
      return { title, url, authorName, favTime, road:0 };
    }) });
    assert.equal(slice.footprintUsed, true);
    assert.deepEqual(slice.prescriptions.map(({ tags, values, ...person }) => person), row.travelers);
    assert.deepEqual(slice.libraryStats, { read:row.buildStats.candidates + (row.buildStats.expansion?.candidates || 0), kept:row.travelers.length });
    const ref = { sliceId:slice.sliceId };
    assert.deepEqual((await post('/api/voices', ref, cookie)).echo, slice.echo);
    assert.equal((await post('/api/voices', ref)).echo, null);
    assert.equal((await post('/api/receipt', ref)).echo, null);
    const invite = await (await fetch(base + '/api/slice/' + slice.sliceId)).text();
    assert.ok(!invite.includes(collections[0].url));
    for (const anonymous of [await post('/api/diagnose', { crossroadId:'luoci' }), await post('/api/diagnose', { crossroadId:'luoci', ignoreSession:true }, cookie)]) {
      assert.equal(anonymous.echo, null);
      assert.equal(anonymous.footprintUsed, false);
    }
    const live = await post('/api/diagnose', { dilemmaText:'先裸辞还是找到下家再走' }, cookie);
    assert.equal(live.echo.count, 3);
    const ready = await post('/api/voices', { sliceId:live.sliceId }, cookie);
    assert.deepEqual(seenCandidates, [publicAnswer]);
    assert.equal(ready.echo.count, 3);
    assert.equal(ready.echo.leaning, 1);
    assert.deepEqual(ready.prescriptions.map(item => item.url), [publicAnswer.url]);
    assert.ok(ready.prescriptions.every(item => !collections.some(saved => saved.url === item.url)));
    assert.ok(!Object.hasOwn(ready, 'libraryStats'));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => setTimeout(resolve, 850));
    if (fs.existsSync(storeFile)) {
      try { assert.ok(!fs.readFileSync(storeFile, 'utf8').includes(collections[0].url)); }
      finally { fs.unlinkSync(storeFile); }
    }
  }
});
