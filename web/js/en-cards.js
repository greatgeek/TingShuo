'use strict';
EnglishPlus.register(({b,row,card,hint,get,save,go,draw,screens,commands,parts,state})=>{
  let queue=[],show=false;
  const due=()=>parts.points.filter(p=>get('card:'+p.i,{due:''}).due<=state().state.today);
  parts.studyNav=(i='')=>row(b('cards',i===''?'今日记忆卡 '+due().length:'记忆卡',i,true),b('cards','全部卡片','all'),parts.quizNav?.(i)||'');
  commands.cards=i=>{
    queue=i==='all'?parts.points.slice():i===''?due():[parts.points[+i]];
    show=false;go('cards');
  };
  commands.flip=()=>{show=!show;draw(false)};
  commands.recall=async grade=>{
    const p=queue[0],key='card:'+p.i;
    const level=grade==='pass'?Math.min(5,(get(key)?.level||0)+1):0;
    const d=new Date(state().state.today+'T00:00:00Z');
    d.setUTCDate(d.getUTCDate()+[0,1,3,7,14,30][level]);
    await save(key,{level,due:d.toISOString().slice(0,10)});
    queue.shift();if(!level)queue.push(p);
    show=false;draw();
  };
  screens.cards=()=>{
    if(!queue.length)return card('本轮记忆完成',hint('已掌握的卡片按 1、3、7、14、30 天复习。')+b('back','返回'));
    const p=queue[0],id=p.id+'-s'+p.line;
    return card('听音记忆 · 剩余 '+queue.length+' 张',hint(p.title)+`<h3>${esc(p.questions[0])}</h3>`+
      row(b('play','听原句',id),b('flip',show?'收起提示':'翻面看解析','',true)))+
      (show?parts.point(p)+row(b('recall','再练一次','again'),b('recall','记住了','pass',true)):'');
  };
});
