'use strict';
EnglishPlus.register(({b,row,card,hint,get,save,go,draw,screens,commands,parts})=>{
  const questions=parts.points.flatMap(p=>[0,3].map(n=>({p,key:`quiz:${p.i}-${n}`,q:p.questions.slice(n,n+3)})));
  let queue,correct,answer;
  const errors=()=>questions.filter(q=>get(q.key)==='wrong');
  parts.quizNav=i=>b('quiz','题库练习',i)+(i===''?b('quiz','错题 '+errors().length,'wrong'):'');
  commands.quiz=i=>{
    queue=(i==='wrong'?errors():questions.filter(q=>i===''||q.p.i===+i)).map(q=>({...q,order:Math.random()<.5?[1,2]:[2,1]}));
    correct=0;answer=null;go('quiz');
  };
  commands.choice=async index=>{
    if(answer!==null)return;
    const item=queue[0],right=item.order[index]===1;
    await save(item.key,right?'ok':'wrong');answer=+index;
    if(right)correct++;draw(false);
  };
  commands.qnext=()=>{queue.shift();answer=null;draw()};
  screens.quiz=()=>{
    if(!queue.length)return card('本轮答对 '+correct+' 题',hint('待巩固 '+errors().length+' 题')+row(b('quiz','错题重练','wrong'),b('back','返回')));
    const {p,q,order}=queue[0];
    return card(`剩余 ${queue.length} 题 · 已答对 ${correct} 题`,`<h3>${esc(q[0])}</h3>`+
      order.map((j,i)=>b('choice',esc(q[j]),i,i===answer)).join('')+
      (answer===null?'':hint((order[answer]===1?'回答正确':'已加入错题')+' · '+q[1])+b('qnext','下一题','',true)))+
      (answer===null?'':parts.point(p));
  };
});
