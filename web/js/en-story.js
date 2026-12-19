'use strict';
EnglishPlus.register(({add,b,row,card,hint,go,get,save,state,course,sid,media,screens,hooks,commands,parts})=>{
  add('story','点读绘本','看图点读 · 整本连听','home-pb-btn');
  let catalog,translated=true,auto=false;
  parts.openStory=async()=>{
    if(catalog)return;
    const r=await fetch('/english/stories/index.json');
    if(!r.ok)throw Error('未找到绘本目录');
    const data=await r.json();
    for(const [id,book] of Object.entries(data)){
      if(course(id)?.lines.length!==book.pages.length||book.pages.some(p=>p.image&&!/^\/english\/stories\/[\w.-]+\.(png|jpg|webp)$/.test(p.image)))throw Error('请检查绘本页数或插图路径');
    }
    catalog=data;
  };
  screens.story=()=>card('点读绘本',hint('原创情景绘本 · 点击画面听整句，也可以逐词点读。'))+
    Object.entries(catalog).map(([id,{title,pages}])=>card(title,hint(course(id).scene+' · '+pages.length+' 页')+
      row(b('page','翻开绘本',id+':0',true),get('story:'+id)?b('page','继续第 '+(get('story:'+id)+1)+' 页',id+':'+get('story:'+id)):'',b('listenBook','从头连听',id)))).join('');
  function info(v=state().arg){
    const [id,num]=v.split(':'),n=+num,c=course(id),l=c.lines[n];
    return {c,id,n,l,book:catalog[id],key:sid(c,n)};
  }
  function page(v,replace,play){
    auto=play;
    const {id,n}=info(v);
    go('page',v,replace);
    return save('story:'+id,n);
  }
  commands.page=v=>page(v,false,false);
  commands.listenBook=id=>page(id+':0',false,true);
  commands.turnPage=v=>page(v,true,false);
  commands.explainPage=()=>{
    translated=!translated;
    $('en-zh').hidden=!translated;
    $('en-trans-btn').textContent=translated?'隐藏中文':'显示中文';
  };
  commands.readPage=()=>{
    auto=false;
    media.play([info().key]);
  };
  commands.sayToken=v=>{
    auto=false;
    const text=info().l.text.match(/[A-Za-z’']+/g)[+v];
    const match=Object.entries(state().index).find(([k,w])=>k.includes('-w')&&w.text.toLowerCase()===text.toLowerCase());
    if(match)return media.play([match[0]]);
    media.stopSound();
    const fallback=()=>{
      if(!$('en-page'))return;
      commands.readPage();
      toast('设备暂无英语语音，已改为整句点读');
    };
    if(!window.speechSynthesis)return fallback();
    const u=new SpeechSynthesisUtterance(text);
    u.lang='en-US';
    u.onerror=e=>{if(!['interrupted','canceled'].includes(e.error))fallback()};
    speechSynthesis.speak(u);
  };
  commands.continueBook=()=>{
    auto=true;
    const {key,id,c,n}=info();
    media.play([key],false,()=>{
      if(n===c.lines.length-1){auto=false;toast('这本绘本读完了');return}
      page(id+':'+(n+1),true,true).catch(e=>toast(e.message));
    });
  };
  screens.page=v=>{
    const {c,id,n,l,book}=info(v),p=book.pages[n];
    let token=0;
    const sentence=esc(l.text).replace(/[A-Za-z’']+/g,t=>`<button class="en-token" data-en="x-sayToken" data-value="${token++}">${t}</button>`);
    return card(book.title+' · '+(n+1)+' / '+c.lines.length,
      `<button id="en-page" data-en="x-readPage" aria-label="点击画面听这句话">${p.image?`<img class="en-picture" alt="第 ${n+1} 页" src="${p.image}">`:'<canvas id="en-art" width="640" height="360"></canvas>'}</button>
       <h3 lang="en">${sentence}</h3><p id="en-zh" class="hint" ${translated?'':'hidden'}>${esc(l.zh)}</p>`+
      row(n?b('turnPage','上一页',id+':'+(n-1)):'',b('readPage','▶ 听整句','',true),n<c.lines.length-1?b('turnPage','下一页',id+':'+(n+1)):b('turnPage','回到开头',id+':0'))+
      row(b('continueBook','连续播放'),b('stop','停止'),`<button class="btn ghost" id="en-trans-btn" data-en="x-explainPage">${translated?'隐藏中文':'显示中文'}</button>`)+
      row(...c.words.flatMap((w,i)=>w.line===n?[b('word',esc(w.text)+' · '+esc(w.zh),id+'-w'+i)]:[]),b('node','读懂这句话',sid(c,n))));
  };
  hooks.page=v=>{
    const {id,n,book}=info(v),canvas=$('en-art');
    if(canvas){
      drawScene(canvas,id,n*.83+.3,n%2,n);
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff9e8';ctx.beginPath();ctx.arc(320,175,61,0,Math.PI*2);ctx.fill();
      ctx.beginPath();ctx.moveTo(320,204);ctx.lineTo(n%2?411:229,219);ctx.lineTo(320,154);ctx.fill();
      ctx.font='62px "Segoe UI Emoji",sans-serif';ctx.textAlign='center';ctx.fillText(book.pages[n].symbol,320,196);
    }
    if(auto)commands.continueBook();
    auto=false;
  };
});
