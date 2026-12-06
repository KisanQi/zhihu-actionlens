const assert=require('node:assert/strict');
const {keyOf}=require('./crossroads_search');
const library=require('../data/crossroads.json');
const cache=require('../data/_crossroads_fulltext.json');
const output=require('../data/crossroads_conditions.json');
const states=['符合','不符合','文中没提'];
assert.deepEqual(output.crossroads.map(row=>row.id),library.map(row=>row.id));
let quotes=0,labels=0,travelers=0;
for(const [index,row] of output.crossroads.entries()){
  const source=library[index];
  assert.deepEqual(row.roads,source.roads.map(road=>road.label));
  assert.deepEqual(row.travelers.map(person=>[person.url,person.author,person.road]),source.travelers.map(person=>[person.url,person.authorName,person.road]));
  assert.equal(new Set(row.travelers.map(person=>person.author.trim())).size,row.travelers.length);
  assert([2,3].includes(row.conditions.length));
  const conditionIds=row.conditions.map(condition=>condition.id);
  assert.equal(new Set(conditionIds).size,conditionIds.length);
  for(const person of row.travelers){
    travelers++;
    const bodies=(cache[keyOf(person.url)]?.sources||[]).filter(item=>item.scope==='search_summary'&&item.body?.trim()).map(item=>item.body);
    assert.equal(person.summaryAvailable,Boolean(bodies.length));
    assert.deepEqual(person.tags.map(tag=>tag.conditionId),conditionIds);
    assert(person.values.length<=2);
    const check=quote=>{assert(quote?.trim()&&bodies.some(body=>body.includes(quote)),person.url);quotes++;};
    for(const tag of person.tags){labels++;assert(states.includes(tag.status));if(tag.status===states[2])assert.equal(tag.quote,null);else check(tag.quote);}
    for(const value of person.values){assert([...output.dimensions,'其他'].includes(value.dimension));check(value.quote);}
  }
  for(const [position,condition] of row.conditions.entries()){
    assert(condition.dimensions.length>=1&&condition.dimensions.length<=2&&condition.dimensions.every(dim=>output.dimensions.includes(dim)));
    assert(condition.question&&condition.options.length>=3&&condition.options.length<=5&&condition.options.at(-1)==='还没想好');
    for(const state of states)assert.equal(condition.counts[state],row.travelers.filter(person=>person.tags[position].status===state).length);
    const support=row.travelers.filter(person=>person.tags[position].quote);
    assert.deepEqual(condition.supportByRoad,row.roads.map((_,road)=>support.filter(person=>person.road===road).length));
    assert.equal(new Set(condition.evidence.map(item=>item.author)).size,condition.evidence.length);
    assert(condition.evidence.length>=Math.min(3,support.length));
    for(const person of support)assert(condition.evidence.some(item=>item.road===person.road));
    for(const item of condition.evidence){const person=support.find(person=>person.url===item.url);assert(person&&item.author===person.author&&item.road===person.road&&item.status===person.tags[position].status&&item.quote===person.tags[position].quote);if(item.outcome)assert(cache[keyOf(item.url)].sources.some(source=>source.scope==='search_summary'&&source.body.includes(item.outcome)));}
  }
}
console.log(`${output.crossroads.length} 个路口、${travelers} 条路口内作者记录、${labels} 个标签、${quotes} 处标签或价值原话：校验通过。`);
