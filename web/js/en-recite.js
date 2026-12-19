'use strict';
EnglishPlus.register(({add,b,row,card,hint,get,save,course,sid,state,media,go,draw,handle,screens,commands,parts})=>{
  add('recite','听力背诵','盲听 · 提示 · 跟读 · 遮文背诵','home-train-btn');
  screens.recite=()=>parts.catalog('rec','recite');
  let n=0,phase=0;
  const names=['盲听','关键词','跟读','看中文背诵','核对'];
  commands.rec=id=>{phase=0;n=get('recite:'+id,{}).line||0;go('repeat',id)};
  commands.phase=v=>{phase=+v;draw(false)};
  commands.rnext=async result=>{
    const id=state().arg,c=course(id),key=sid(c,n);
    if(result==='fail'){
      if(!state().state.items.some(x=>x.kind==='speak'&&x.item===key))await handle('tag','speak:'+key);
    }
    await save('mark:'+key,result);
    const end=n===c.lines.length-1;
    await save('recite:'+id,{line:end?0:n+1,done:end});
    phase=0;n=end?0:n+1;
    if(end){toast('背诵完成');go('recite','',true)}else draw();
  };
  screens.repeat=id=>{
    const c=course(id),l=c.lines[n],key=sid(c,n);
    const clue=l.text.split(' ').map(w=>w.length<4?'…':w[0]+'___').join(' ');
    return card(`${c.scene} · ${n+1}/${c.lines.length}`,row(...names.map((a,i)=>b('phase',a,i,i===phase)))+
      `<h3>${['听两遍，试着复述',clue,esc(l.text),esc(l.zh),esc(l.text)][phase]}</h3>`+
      (phase===4?hint(l.zh)+hint(l.note):'')+row(b('play','▶ 听原声',key),b('stop','停止'))+
      ([2,3].includes(phase)?EnglishViews.record():'')+
      (phase<4?b('phase','下一步 · '+names[phase+1],phase+1,true):row(b('rnext','说不出 · 加入难点','fail'),b('rnext','已掌握','pass',true))))+
      hint(`掌握 ${c.lines.filter((_,i)=>get('mark:'+sid(c,i))==='pass').length} / ${c.lines.length} 句`);
  };
});
