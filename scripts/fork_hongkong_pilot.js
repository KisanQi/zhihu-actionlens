require('./_env');
const path=require('node:path');
const assert=require('node:assert/strict');
const {collect,save,work}=require('./crossroads_search');
const {classify}=require('./crossroads_expand');
const {createLLM}=require('../src/adapters/llm/llmClient');
const queries=[['从深圳辞职去了香港工作 后来','在深圳工作后去香港读研 我的经历','放弃深圳工作去了香港读研 毕业后','深圳和香港两个offer 我去了香港工作'],['放弃香港工作offer 留在深圳 后来','我放弃了香港读研 选择在深圳工作','香港和深圳两个offer 我最后留在深圳','拒绝香港的offer 继续在深圳上班 现在']];
async function main(){
  const state=await collect({id:'hongkong-pilot',travelers:[]},queries);
  if(!queries.flat().every(term=>state.requests[term]?.ok))throw Error('有检索未成功，不能作为零结果结案');
  const stats={calls:0,failed:0},row={id:'hongkong-pilot',travelers:[],roads:[{label:'去香港读研或工作'},{label:'留在深圳'}],sentence:'本人面临去香港读研或工作和留在深圳的具体选择。不可把深圳租房或从香港毕业后回深圳当作选择。摘要需有选择后发生的事。'};
  const hits=await classify(row,state,createLLM({clientIp:'offline-hongkong',cache:{},rateLimits:{},bypassBudget:true}),stats);
  if(stats.failed)throw Error(`有 ${stats.failed} 条未完成初筛`);
  for(const hit of hits)console.log(hit.authorName,hit.road,hit.decision,hit.outcome);
  const reviewed=[['https://zhuanlan.zhihu.com/p/401043164','继续工作还是辞职读研，我也经历了一番纠结，最终还是决定去香港读研。','目前，完成了港科的课程学习，坐等11月的毕业证。'],['https://www.zhihu.com/question/27831298/answer/277713722','后来还是把它拒了，破釜沉舟地找香港的工作。','香港某高校硕士毕业后留港，现供职于香港某外资银行，在Retail Banking做风控。']];
  const sources=reviewed.map(([url,decision,outcome])=>{const item=state.items[url];assert(item?.body.includes(decision)&&item.body.includes(outcome)&&Number.isFinite(item.voteUpCount));return `- [${item.authorName}](${url})：决定「${decision}」；后来「${outcome}」`;});
  assert.equal(new Set(reviewed.map(([url])=>state.items[url].authorName)).size,sources.length);
  const lines=[`去香港读研或工作：${sources.length} 人；留在深圳：0 人。两边都不足 5 人，停止试搜，不上架，不抽条件。这里的 0 只指本轮没有核实到。`,'',`知乎接口成功检索 ${queries.flat().length} 词，各词合计返回 ${Object.values(state.requests).reduce((sum,item)=>sum+item.returned,0)} 条，按作品 URL 去重后 ${Object.keys(state.items).length} 条。沿用原库亲历与后续结果初筛，再逐项复核两地是否真是本人面对的选择。`,'',...queries.map((terms,road)=>`- ${row.roads[road].label}方向：${terms.join('；')}`),'',...sources,'','排除边界：微光明确有香港和深圳的 offer，但只写了选香港的理由，没有入职后的经历。Sue姐聊移民仍在犹豫，不能算作留深；红豆团子已经在港读书，投过深圳实习，没有写到当时能留深工作或读书。只在深圳租房通勤、转述朋友和介绍升学服务也不算本人作过这个取舍。'];
  save(path.join(work,'hongkong-pilot-report.json'),{lines});
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
