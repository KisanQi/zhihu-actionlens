// 把首页三个“试试”示例的内定结果写进 chuhai.html，演示时不请求接口。数据改了重跑：node scripts/embed_eg.js
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..');
const cul=JSON.parse(fs.readFileSync(path.join(root,'data/locale_culture.json'),'utf8'));
const sc=JSON.parse(fs.readFileSync(path.join(root,'data/locale_showcase.json'),'utf8'));
const eg={};
for(const p in sc)for(const e of sc[p]){if(e.product==='咖啡店')continue;eg[p+'|'+e.product.replace(/\s+/g,'')]={place:e.place,product:e.product,articles:e.articles,trace:e.trace,analysis:e.analysis};}
const data={axes:cul.axes,places:cul.places,eg};
const f=path.join(root,'public/chuhai.html');let s=fs.readFileSync(f,'utf8');
const tag=`<script id="egData" type="application/json">${JSON.stringify(data).replace(/</g,'\u003c')}</script>`;
const re=/<script id="egData" type="application\/json">[\s\S]*?<\/script>/;
s=re.test(s)?s.replace(re,()=>tag):s.replace('</body>',()=>tag+'\n</body>');
fs.writeFileSync(f,s);console.log('embedded',Object.keys(eg));
