'use strict';
EnglishPlus.register(({add,b,row,card,hint,get,save,state,media,go,draw,screens,commands,hooks})=>{
  add('game','训练场','听词 · 拼写 · 听句 · 限时口语','home-game-btn');
  const modes={listen:'听词选义',spell:'听音拼写',meaning:'听句选意',talk:'限时口语'};
  let type,items,options,i,score,feedback,start;
  function mix(a){
    for(let j=a.length-1;j>0;j--){const k=Math.floor(Math.random()*(j+1));[a[j],a[k]]=[a[k],a[j]]}
    return a;
  }
  screens.game=()=>Object.entries(modes).map(([k,v])=>card(v,hint('每轮 5 题 · 最佳 '+get('game:'+k,0)+' / 5')+b('game','开始',k,true))).join('');
  function prepare(){
    feedback=null;
    options=i<5?mix([items[i],...mix(items.filter((_,j)=>j!==i)).slice(0,2)]):[];
    start=performance.now();
  }
  commands.game=k=>{
    type=k;i=0;score=0;
    items=mix(Object.keys(state().index).filter(id=>id.includes(['talk','meaning'].includes(k)?'-s':'-w')));
    prepare();go('round');
  };
  hooks.round=()=>{if(!feedback&&i<5&&type!=='talk')media.play([items[i]])};
  commands.guess=v=>{
    if(feedback!==null)return;
    if(type==='talk')feedback='用时 '+((performance.now()-start)/1000).toFixed(1)+' 秒 · 请对照原声自评';
    else{
      const ok=type==='spell'?$('en-spell').value.trim().toLowerCase()===state().index[items[i]].text.toLowerCase():options[v]===items[i];
      if(ok)score++;feedback=ok?'答对了':'再听一次，留意答案';
    }
    draw(false);
  };
  async function advance(){
    if(i===4)await save('game:'+type,Math.max(score,get('game:'+type,0)));
    i++;prepare();draw();
  }
  commands.self=v=>{if(v==='pass')score++;return advance()};
  commands.gnext=advance;
  screens.round=()=>{
    if(i>=5)return card(`${modes[type]} · ${score}/5`,hint('最高分 '+get('game:'+type))+b('back','返回训练场'));
    const id=items[i],q=state().index[id];
    let body=type!=='talk'||feedback?b('play','▶ 听原声',id):'';
    if(feedback){
      body+=hint(feedback)+`<h3>${esc(q.text)}</h3>`+hint(q.zh)+
        (type==='talk'?row(b('self','再练','again'),b('self','说出来了','pass',true)):b('gnext','下一题','',true));
    }else if(type==='talk'){
      body+=`<h3>${esc(q.zh)}</h3>`+hint('目标 8 秒内说出 · 揭晓后看用时')+EnglishViews.record()+b('guess','揭晓',0,true);
    }else if(type==='spell'){
      body+='<input id="en-spell" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="输入完整表达">'+b('guess','核对',0,true);
    }else body+=options.map((key,n)=>b('guess',esc(state().index[key].zh),n)).join('');
    return card(`${modes[type]} · ${i+1}/5`,body);
  };
});
