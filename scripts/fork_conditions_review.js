const assert=require('node:assert/strict');
const reviewed={
  offer_2:{statement:'比这两份工作时，我已经做过一份正式工作，不是头一次求职。',dimensions:['成长机会'],question:'比较这两个岗位时，你有上一份正式工作的经验作参照吗？',options:['有，做过正式工作','没有，这是第一份','还没想好'],yes:{'忆拾叁愿':'五年前，我拿到了一个offer，薪资是当时工作的2.5倍。','周工电路板维修':'于是，我也尝试跳槽，甚至短暂转行，希望能快速提高收入。','来年秋风起':'相反我之前的工作确实很开心，每天都超开心，工资低，但是我人舒服','Mr.Children':'为了拓宽自己的设计边界，学习新的设计，回到杭州开始实战学习平面设计','leeaofei':'我是为了工作轻松一点，从高收入跳槽到低收入的','向阳':'先后做过两份工作，第一份是高薪但让我每天上班如上坟的金融分析岗，第二份是降薪40%但至今热爱的新媒体写作。','橙子':'终究还是选择裸辞了，因为精力耗尽，每天像个机器人在干活，脑力枯竭。'},no:{'易于叶':'事实证明我这毕业时候在个选择是对的，我第一份工作是在设计院，当电气设计师'}},
  huiguo_1:{statement:'考虑回国还是留下时，国外已经有一份确定的工作机会。',dimensions:['成长机会','生活保障'],question:'如果留在国外，你手里已经有确定的工作机会吗？',options:['已经有了','还没有，要继续找','还没想好'],yes:{'kim li':'毕业前夕收到昆泰的海外offer，药物警戒组','时日无多':'毕业后婉拒了教授的读博邀请和工作机会，一心只想回家','青火':'当时拿了国内某大厂offer，按总包比日本高不少，纠结了半天最终因为wlb问题放弃了选择了另一家日企的IT大厂'},no:{'泥小天':'读书时在回国和留美之间曾经纠结过很久，后来在美国没有offer，在国内有一个不错的offer，就回来了','YJ亦JY':'毕业后用PSW先留下找工作，后面入职','小熊猫':'身边的同学都已找到了一份稳定的工作，而我连一份工作的offer都没有收到'}},
};
const unsupported={kaoyan_3:['落叶留花','筑梦设计'],jieqian_3:['董家二少爷','北京金融何尔','宋橘子'],huiguo_2:['erwaji','不背单词的艾米'],zhuanhang_2:['暖笔刀']};
module.exports=(row,people)=>{
  for(const [index,condition] of row.conditions.entries()){
    const final=reviewed[condition.id];
    if(final){const {yes,no,...definition}=final;Object.assign(condition,definition);assert(Object.keys({...yes,...no}).every(author=>row.travelers.some(person=>person.author===author)));}
    for(const [personId,person] of row.travelers.entries()){
      const tag=person.tags[index];
      if(final){const yes=final.yes[person.author],no=final.no[person.author];tag.quote=yes||no||null;tag.status=yes?'符合':no?'不符合':'文中没提';if(tag.quote)assert(people[personId].body.some(body=>body.includes(tag.quote)),`${person.author}: ${tag.quote}`);}
      if(unsupported[condition.id]?.includes(person.author)){tag.status='文中没提';tag.quote=null;}
    }
  }
};
