const fs = require('node:fs');
const path = require('node:path');
const {searchRawItems} = require('../src/adapters/zhihu/zhihuClient');
const {isExcluded} = require('../src/crossroads_filter');

const variants = {
  kaoyan:['考研失利我又考了一年|辞职二战考研上岸|二战失败找工作|毕业脱产备考第二年|二战考研复盘踩过的坑','考研落榜后我直接上班|放弃二战去春招|没考上研找工作几年了|考研失败先进公司|毕业没二战我去找工作'],
  offer:['两个工作机会我选了工资高的|为了赚钱去了不喜欢的行业|高薪和兴趣我选择了高薪|舍弃心仪岗位去了大厂拿高薪|选钱不选热爱的职场经历','为了喜欢的岗位放弃了高薪offer|两份工作我选了钱少那家|为了热爱我降薪跳槽|选兴趣没选薪水的工作|拒绝大厂高薪去了喜欢的公司'],
  yidi:['异地恋我辞职去了男朋友城市|为了女朋友换工作搬家|为结束异地辞职搬到一起|追随伴侣到陌生城市工作|为了爱情放弃原来工作去了外地','我没有辞职跟男朋友走继续异地|为了工作坚持两地恋|各自留在原城市异地恋|为了事业没有结束异地|为了不换工作和对象继续异地'],
  kaogong:['回县城上岸公务员生活|从一线辞职考回家乡体制内|返乡考公上岸之后|从北上广回老家当公务员|回小城市考公几年了','放弃回家考编我留在上海|没回老家进体制选择留在北京|父母要我回县城考公但我留在深圳|放弃家乡编制留在大城市|小城考编和一线打拼我选了后者'],
  jieqian:['借钱给好朋友要不回的经历|我借给朋友的钱还了吗|朋友急用钱我借了|亲自经历朋友借钱还款|当年借钱给朋友关系变了','拒绝朋友借钱后关系怎么样|朋友借钱我说不借之后|没借钱给好朋友还联系吗|我拒绝借钱给同学|朋友找我借钱被我回绝了'],
  luoci:['裸辞后找工作经历|没找下家我辞了职|没有offer离职后的生活|裸辞空窗期再就业|我冲动离职的代价','拿到offer才提离职的经历|我边上班边面试终于跳槽|找好下家才辞职的好处|骑驴找马跳槽成功复盘|忍住裸辞等到新offer才走'],
  dubo:['放弃工作全职读博士|工作多年辞职读研|大龄辞职重返校园读博|离职攻读博士的经历|工作以后辞职念硕士','博士录取了我放弃去上班|放弃读博选择工作几年了|有博士offer但我留在公司|想脱产读研最后选择工作|我为什么不读博而继续工作'],
  wending:['放弃铁饭碗追求兴趣|体制内辞职做热爱的事|离开稳定工作做自己的事业|我从国企辞职追梦|放弃稳定工作去创业的生活','我放弃创业留在国企|理想和稳定我选了稳定|想辞职追梦最后我留在体制内|为了安稳继续做不喜欢的工作|放弃喜欢的事留在稳定岗位'],
  fenshou:['长跑恋爱感情淡了最终分手|分手结束七年恋爱后的生活|多年恋爱分开我过得好吗|谈了很久最后和平分手|我结束了没有感情的长期恋爱','感情淡了没分后来结婚|谈多年没激情但选择继续|七年之痒没分手的经历|我们差点分开后来走过低谷|平淡期没有分手的婚后生活'],
  zhuanhang:['工作三年我跨行从零开始|三十岁跳出原行业|转行成功后的真实感受|转行失败我后悔了|离开老本行学新职业','想转行最后留在原行业|考虑改行最后没换赛道|我放弃转行深耕本行|坚持留在原行业深耕|干不下去想换行最后留下'],
  zimeiti:['我辞职当全职博主|辞职全职做公众号收入|离职拍短视频创业经历|裸辞全职做自媒体一年|不上班专职做内容的生活','我没辞职下班做自媒体|上班族兼职做公众号收入|白天上班晚上做博主|边上班边拍短视频的经验|兼职运营小红书一年复盘'],
  huiguo:['留学毕业放弃留下回国就业|海归回国工作几年感受|留学生回国找工作的经历|放弃海外工作回国发展|留学结束我回国了','毕业没回国我留下工作|留学生留在美国工作|留学毕业留在英国就业|毕业留在海外职场的生活|留在国外没有回国工作几年'],
};
const data = path.resolve(__dirname,'../data');
const work = path.join(data,'_crossroads_work');
const targeted={
  kaoyan:[[],['考研落榜错过秋招我是怎么找到第一份工作的','决定不二战的第一份工资','考研调剂和春招我选了签三方','春招上岸后我把考研资料卖了']],
  offer:[['签了薪水最高的三方毁约后悔吗','喜欢的岗位给不起工资最后去了另一家公司','选offer放弃喜欢的行业去了银行','为了年薪跳到不喜欢的岗位我又跳槽了'],['毕业签了工资最低的那个offer','降薪跳到梦想中的行业收入变了吗','拒绝大厂offer去小公司做喜欢的产品','拒绝高薪转行游戏策划后的生活','我为了做设计放弃了更高的薪水']],
  yidi:[[],['不想去男朋友老家工作我们现在还是周末夫妻','他调去外地我留在本地带娃的生活','男朋友要我过去我没去后来分了','为了保住自己的编制没有随迁异地婚姻']],
  kaogong:[[],['放弃县城公务员上岸资格去了深圳','我辞掉家乡事业编又回到上海工作','不回县城考编我在杭州的第五年','考上老家公务员最后放弃录用去了公司']],
  jieqian:[[],['同学开口借钱没借后来把我拉黑','借钱被我拒绝以后他再也没理我','我拒绝给发小周转后我们还是朋友','我说手头也紧对方再也没找我']],
  luoci:[[],['拿到书面offer才提离职入职新公司','辞职前找好下家却被放鸽子的经历','一边在职一边面试跳槽涨薪复盘','请年假面试顺利入职新单位经历']],
  dubo:[[],['上班以后拒绝导师邀请回去读博','为了房贷我放弃博士录取继续工作','考上全日制研究生单位不放人我放弃了','放弃脱产留在公司最后读了在职研究生']],
  wending:[[],['放弃辞职创业的念头我在单位又待了几年','为了房贷我还是留在了国企','稳定工作未辞职把梦想变成业余爱好','没辞掉编制我的副业后来如何']],
  fenshou:[['我和谈了六年的初恋分手后的一年','恋爱长跑八年是我主动提的分手','七年恋爱没有走到最后分手后我过得如何','和不再爱的人分开了我现在的生活'],['我提了分手但没有分成我们后来怎样了','相恋八年倦怠期过去了我们结婚了','恋人变亲人之后没有分手的婚后生活','差点退婚后来和同一个人结婚了','经历分手危机以后我们是怎么相处的','恋爱长跑平淡期我们重新找回了热恋的感觉']],
  zhuanhang:[[],['土木劝退我为什么最后没转行','想转码最后还是干机械设计','想转行不敢转我在本行业熬了十年','转行没转成在原行业升职了']],
  zimeiti:[[],['上班族兼职做自媒体收到第一笔广告费','没辞职我在小红书接商单一年','白天上班晚上剪视频收入复盘','身为打工人下班写公众号我的流量主收益']],
  huiguo:[['拿到永居后我回国入职了','海外硕士回国入职两年落差','拒绝海外offer回国找工作的真实经历'],['毕业拿到工签留下工作这几年','拿了OPT留美工作的真实经历','毕业留日就职没有回国在日企的感受','英国留学生毕业找到工签工作之后','拿到德国蓝卡留下工作和生活的经历']],
};
const keyOf = url => url.split(/[?#]/)[0].replace(/\/$/,'');
const clean = value => String(value ?? '').replace(/<[^>]+>/g,'').trim();
const load = (file, fallback) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : fallback;
function save(file,value) {fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value,null,2)+'\n');fs.renameSync(tmp,file);}
const sourceFile = id => path.join(work,id+'.search.json');
function planned(row) {
  return variants[row.id].map((line,road)=>[...new Set([...row.queries[road],...line.split('|').flatMap((term,index)=>[term,term+['后来怎么样了','现在后悔吗','几年后怎么样','现在过得怎样','是什么体验'][index]]),...(targeted[row.id]?.[road]||[])])]);
}
async function collect(row,queries=planned(row)) {
  const file=sourceFile(row.id), state=load(file,{requests:{},items:{}});
  async function search(query) {
    if(state.requests[query]?.ok) return;
    const {items,live}=await searchRawItems(query);
    state.requests[query]={ok:live,returned:items.length};
    for(const raw of items) {
      if(!raw.Url || isExcluded(raw.Url) || !/^https?:\/\/(?:www|zhuanlan)\.zhihu\.com\/(?:question\/\d+\/answer\/\d+|p\/\d+)(?:[/?#]|$)/.test(raw.Url))continue;
      const key=keyOf(raw.Url),body=clean(raw.ContentText);
      if(!body)continue;
      const item=state.items[key];
      const sources=[...new Set([...(item?.queries||[]),query])];
      state.items[key]=item && item.body.length>=body.length?{...item,queries:sources}:{url:raw.Url,body,title:clean(raw.Title),authorName:raw.AuthorName||'',authorKey:raw.AuthorSignature||'',authorBadge:raw.AuthorBadgeText||'',voteUpCount:raw.VoteUpCount??null,queries:sources};
    }
    save(file,state);
  }
  for(const query of new Set(queries.flat()))await search(query);
  for(const item of row.travelers) {
    if(!state.items[keyOf(item.url)]?.body.includes(item.outcome))await search(`${item.title.replace(/\s*-\s*知乎$/,'')} ${item.authorName}`);
  }
  console.log(`${row.id}：${Object.keys(state.requests).length} 词，${Object.keys(state.items).length} 条去重正文`);
  return state;
}
module.exports={data,work,keyOf,load,save,sourceFile,planned,collect};
if(require.main===module){require('./_env');(async()=>{for(const row of load(path.join(data,'crossroads.json'),[]))await collect(row);})().catch(err=>{console.error(err.message);process.exitCode=1;});}
