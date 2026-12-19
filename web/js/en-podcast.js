'use strict';
EnglishPlus.register(({add,b,row,card,hint,go,get,save,state,course,screens,hooks,commands})=>{
  add('pod','英语播客','盲听 · 词句跟读 · 原速复听','home-train-btn');
  let shows;
  const stamp=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
  const labels=['对话盲听','词句跟读','原速复听'];
  function transcript(key){
    const item=state().index[key.replace('-x','-w')];
    return key.includes('-x')?[item.example,item.translation]:[item.text,item.zh];
  }
  screens.pod=()=>card('英语播客',hint('原创美式配音 · 跟读段留有停顿，可以跟着说。'))+
    state().courses.map(c=>card(c.scene,hint(c.skill)+row(b('episode',get('pod:'+c.id)?'继续听 · '+stamp(get('pod:'+c.id)):'开始收听',c.id,true)))).join('');
  commands.episode=async id=>{
    if(!shows){
      const r=await fetch('/english/podcasts/index.json');
      if(!r.ok)throw Error('未找到播客目录');
      shows=await r.json();
    }
    const p=shows[id];
    if(!p||!/^\/english\/podcasts\/[\w.-]+$/.test(p.src)||!p.tracks.length)throw Error('本集暂不可用');
    go('episode',id);
  };
  screens.episode=id=>card(course(id).scene,`<audio id="en-pod" controls preload="auto" src="${shows[id].src}"></audio>`+
    row(...labels.map((name,i)=>b('chapter',name,i)))+row(...[.75,1,1.25,1.5].map(n=>b('speed',n+'×',n)))+
    '<div id="en-now" aria-live="off"></div>')+
    card('逐句定位',shows[id].tracks.map(({key,start},i)=>`<p>${b('cue',stamp(start)+'　'+esc(transcript(key)[0]),i)}</p>`).join(''));
  function jump(t){
    const a=$('en-pod');
    a.currentTime=t;
    a.play().catch(()=>toast('请点击播放器继续'));
  }
  commands.chapter=v=>jump(shows[state().arg].sections[+v]);
  commands.cue=v=>{jump(shows[state().arg].tracks[+v].start);scrollTo(0,0)};
  commands.speed=v=>{$('en-pod').playbackRate=+v;toast('当前倍速 '+v+'×')};
  hooks.episode=id=>{
    const a=$('en-pod'),slot='pod:'+id,{tracks,sections}=shows[id];
    let last=get(slot,0),index=-1;
    const persist=()=>{
      const pos=a.ended?0:Math.floor(a.currentTime);
      if(last===pos||!a.readyState)return;
      last=pos;
      save(slot,pos).catch(e=>toast(e.message));
    };
    a.onloadedmetadata=()=>{
      if(last<a.duration)a.currentTime=last;
      a.play().catch(()=>{});
    };
    a.onpause=a.onended=persist;
    a.ontimeupdate=()=>{
      if(!a.isConnected)return;
      if(Math.abs(last-a.currentTime)>=10)persist();
      const i=tracks.findLastIndex(t=>t.start<=a.currentTime);
      if(i<0||i===index)return;
      index=i;
      const [text,zh]=transcript(tracks[i].key);
      const chapter=sections.findLastIndex(t=>t<=a.currentTime);
      $('en-now').innerHTML=hint(labels[chapter])+(chapter===0?hint('先听一遍，试着抓住关键信息。'):`<h3 lang="en">${esc(text)}</h3>`+hint(zh));
    };
  };
});
