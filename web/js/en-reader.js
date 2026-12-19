'use strict';
EnglishPlus.register(({add,b,row,card,hint,get,save,course,sid,state,media,go,draw,handle,screens,commands,parts})=>{
  add('reader','课文本','美式情景对话 · 逐句听读','home-rec-btn',false);
  const catalog=(action,key)=>state().courses.map(c=>{
    const p=get(key+':'+c.id,{});
    return card(c.scene,hint(`${c.level} · ${c.skill} · ${c.lines.length} 句`)+
      row(b(action,p.done?'再练一次':p.line?'继续第 '+(p.line+1)+' 句':'开始',c.id,true),
      b('courseWords','课程词汇',c.id)));
  }).join('');
  parts.catalog=catalog;
  const termList=c=>row(...c.words.map((w,i)=>b('word',esc(w.text),c.id+'-w'+i)));
  screens.reader=()=>card('课文本',hint('日常交流 · 原创美式对话'))+catalog('read','read');
  commands.courseWords=id=>go('chapter',id);
  screens.chapter=id=>card(course(id).scene,termList(course(id))+b('read','课文听读',id,true));
  let mode=3;
  commands.read=id=>{mode=3;go('read',id)};
  commands.lang=n=>{mode=+n;draw(false)};
  commands.track=async v=>{
    const [id,n]=v.split(':');
    const c=course(id);
    await save('read:'+id,{line:+n});
    draw(false);
    media.play(c.lines.slice(+n).map((_,j)=>sid(c,j+(+n))),false,async()=>{
      try{await save('read:'+id,{line:0,done:true});toast('课文已听完')}catch(e){toast(e.message)}
    });
  };
  commands.focus=async v=>{
    const [id,n]=v.split(':');
    await save('read:'+id,{line:+n});
    const s=state();s.course=course(id);s.view='text';s.parent={view:'extra',page:s.page,arg:s.arg,y:scrollY};
    return handle('line',n);
  };
  screens.read=id=>{
    const c=course(id),start=get('read:'+id,{}).line||0;
    return card(c.scene,row(b('track','从头连听',id+':0',true),start?b('track','从第 '+(start+1)+' 句听',id+':'+start):'',b('stop','停止'))+
      row(...['盲听','英文','中文','双语'].map((x,i)=>b('lang',x,i,i===mode))))+
      c.lines.map((l,i)=>card(`${i+1} · ${i%2?'Ben':'Mia'}`,(mode&1?`<h3 lang="en">${esc(l.text)}</h3>`:'')+(mode&2?hint(l.zh):'')+
        row(b('play','▶ 原句',sid(c,i)),b('track','从此连听',id+':'+i),b('focus','精听',id+':'+i)))).join('')+card('重点表达',termList(c));
  };
});
