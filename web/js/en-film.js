'use strict';
EnglishPlus.register(({add,b,row,card,hint,go,get,save,draw,state,course,sid,handle,parts,screens,hooks,commands})=>{
  add('film','影视本','美式情景短片 · 逐句精听','home-vb-btn');
  let catalog=[],line=0,mode=3,loop=false;
  const pack=parts.pack=id=>catalog.find(p=>p.course===id);
  const loadPack=parts.loadPack=async()=>{
    if(catalog.length)return;
    const r=await fetch('/english/films/index.json');
    if(!r.ok)throw Error('未找到短片目录');
    const data=await r.json();
    if(!data.every(p=>course(p.course)&&p.edges.length===course(p.course).lines.length+1&&
      p.edges.every((v,i)=>Number.isFinite(v)&&(!i||v>p.edges[i-1]))&&/^\/english\/films\/[\w.-]+$/.test(p.src)))throw Error('请检查字幕时间与短片路径');
    catalog=data;
  };
  parts.watch=(id,n)=>b('watch','听影视原句',id+':'+n);
  screens.film=()=>card('影视本',hint('听说原创短片 · 美式配音 · 点击台词定位播放')+(parts.feed?.()||''))+
    state().courses.map(c=>card(c.scene,hint(`${c.lines.length} 句 · ${c.skill}`)+row(b('watch','从头播放',c.id+':0',true),
      get('film:'+c.id)?b('watch','继续第 '+(get('film:'+c.id)+1)+' 句',c.id+':'+get('film:'+c.id)):''))).join('');
  commands.watch=async v=>{
    await loadPack();
    const [id,n]=v.split(':');
    line=+n;loop=false;go('watch',id);
  };
  function subtitles(id){
    const c=course(id),l=c.lines[line],key=sid(c,line);
    const marked=state().state.items.some(x=>x.kind==='favorite'&&x.item===key);
    $('en-sub').innerHTML=hint(`${line+1} / ${c.lines.length} · ${line%2?'Ben':'Mia'}`)+
      (mode&1?`<h3 lang="en">${esc(l.text)}</h3>`:'')+(mode&2?hint(l.zh):'')+
      row(b('star',marked?'已收藏':'收藏台词',key,marked),b('node','句子解析',key),b('focus','跟读精听',id+':'+line))+
      row(...c.words.flatMap((w,i)=>w.line===line?[b('word',esc(w.text),id+'-w'+i)]:[]));
    document.querySelectorAll('[data-en="x-seek"]').forEach((el,i)=>el.classList.toggle('on',i===line));
  }
  commands.star=async key=>{
    $('en-video')?.pause();
    await handle('tag','favorite:'+key);
    if(state().page==='watch')subtitles(state().arg);else draw(false);
  };
  commands.seek=v=>{
    const id=state().arg,video=$('en-video');
    line=+v;
    video.currentTime=pack(id).edges[line];subtitles(id);
    video.play().catch(()=>toast('请点播放器开始'));
    return save('film:'+id,line);
  };
  commands.repeat=()=>{
    loop=!loop;
    $('en-loop').textContent=loop?'取消单句循环':'单句循环';
    if(loop)return commands.seek(line);
  };
  commands.sub=v=>{
    mode=+v;subtitles(state().arg);
    document.querySelectorAll('[data-en="x-sub"]').forEach((el,i)=>el.classList.toggle('on',i===mode));
  };
  screens.watch=id=>card(course(id).scene,
    `<video id="en-video" controls playsinline preload="auto" src="${pack(id).src}"></video>
     <div class="modebar">${['盲听','英文','中文','双语'].map((t,i)=>`<button data-en="x-sub" data-value="${i}" class="${mode===i?'on':''}">${t}</button>`).join('')}</div>
     <button id="en-loop" class="st-goal" data-en="x-repeat">单句循环</button><div id="en-sub"></div>`)+
    card('定位台词',row(...course(id).lines.map((l,i)=>`<button class="st-goal" data-en="x-seek" data-value="${i}">${i+1}</button>`)));
  hooks.watch=id=>{
    const video=$('en-video'),edges=pack(id).edges;
    subtitles(id);
    video.onloadedmetadata=()=>{video.currentTime=edges[line];video.play().catch(()=>{})};
    video.ontimeupdate=()=>{
      if(!video.isConnected)return;
      if(loop&&video.currentTime>=edges[line+1]-.05){video.currentTime=edges[line];return}
      const current=Math.min(edges.length-2,edges.findLastIndex(t=>t<=video.currentTime));
      if(current!==line&&current>=0){line=current;subtitles(id);save('film:'+id,line).catch(e=>toast(e.message))}
    };
    video.onended=()=>{if(loop)commands.seek(line);else save('film:'+id,0).catch(e=>toast(e.message))};
  };
});
