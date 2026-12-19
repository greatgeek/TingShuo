'use strict';
EnglishPlus.register(({add,b,row,card,hint,field,state,course,sid,go,draw,screens,commands,parts})=>{
  add('links','知识关联','查词组、原句、语法与相关场景','home-kn-btn');
  let query='';
  commands.search=()=>{query=$('en-find').value.toLowerCase().trim();draw(false)};
  commands.node=k=>go('node',k);
  parts.related=k=>row(b('node','查看知识关联',k));
  screens.links=()=>{
    const result=Object.entries(state().index).filter(([k,v])=>[v.text,v.zh,v.pair,v.example].join(' ').toLowerCase().includes(query));
    const grammar=parts.points.filter(p=>(p.title+p.note).toLowerCase().includes(query));
    return card('知识关联',field('en-find','输入英文或中文，如 pick、邀约')+row(b('search','查找','',true))+hint(`${query||'全部'} · ${result.length} 条词句 · ${grammar.length} 个语法点`))+
      card('语法',row(...grammar.map(p=>b('grammar',esc(p.title),p.i))))+
      card('词组与台词',row(...result.map(([k,v])=>b('node',esc(v.text),k))));
  };
  screens.node=key=>{
    const [id,part]=key.split('-'),c=course(id),v=state().index[key];
    const line=v.line??+part.slice(1),l=c.lines[line];
    const related=parts.points.filter(p=>p.id===id&&(p.line===line||id+'-w'+p.word===key));
    return card(v.text,hint(v.zh)+hint(v.pair||v.note)+row(b('play','▶ 播放',key),b('word','详情与问词',key)))+
      card(c.scene,`<h3>${esc(l.text)}</h3>`+hint(l.zh)+row(b('focus','定位课文',id+':'+line),parts.watch?.(id,line)||''))+
      card('同场景词组',row(...c.words.map((w,i)=>b('node',esc(w.text),id+'-w'+i))))+
      card(related.length?'关联语法':'本课语法',row(...(related.length?related:parts.points.filter(p=>p.id===id)).map(p=>b('grammar',esc(p.title),p.i))));
  };
});
