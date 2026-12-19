'use strict';
EnglishPlus.register(({add,b,row,card,hint,go,get,save,draw,state,course,sid,parts,screens,hooks,commands})=>{
  add('feed','刷视频','上下滑动 · 每次专听一句','home-vb-btn');
  let pos=0,list=[],bilingual=true;
  parts.feed=()=>b('go','逐句刷视频','feed');
  parts.openFeed=async()=>{
    await parts.loadPack();
    list=state().courses.flatMap(c=>c.lines.map((l,i)=>({c,i,l})));
    pos=get('feed:daily',0)%list.length;
  };
  commands.slide=async d=>{
    pos=(pos+(+d)+list.length)%list.length;
    await save('feed:daily',pos);draw();
  };
  commands.toggleSubs=()=>{bilingual=!bilingual;draw(false)};
  screens.feed=()=>{
    const {c,i,l}=list[pos],key=sid(c,i),marked=state().state.items.some(x=>x.kind==='favorite'&&x.item===key);
    return card(c.scene,hint(`第 ${pos+1} / ${list.length} 条 · 在画面上下滑动换句`)+
      `<video id="en-video" playsinline controls src="${parts.pack(c.id).src}"></video>`+
      row(b('slide','上一句',-1),b('toggleSubs',bilingual?'隐藏字幕':'显示字幕'),b('slide','下一句',1,true))+
      (bilingual?`<h3>${esc(l.text)}</h3>`+hint(l.zh):'')+
      row(b('star',marked?'取消收藏':'收藏',key),b('node','台词解析',key),parts.watch(c.id,i)));
  };
  hooks.feed=()=>{
    const {c,i}=list[pos],video=$('en-video'),edges=parts.pack(c.id).edges;
    video.onloadedmetadata=()=>{video.currentTime=edges[i];video.play().catch(()=>{})};
    video.ontimeupdate=()=>{if(video.currentTime<edges[i]-.02||video.currentTime>=edges[i+1]-.06)video.currentTime=edges[i]};
    video.onended=()=>{if(video.isConnected){video.currentTime=edges[i];video.play().catch(()=>{})}};
    let y;
    video.style.touchAction='pan-x';
    video.ontouchstart=e=>y=e.touches[0].clientY;
    video.ontouchend=e=>{const dy=y-e.changedTouches[0].clientY;if(Math.abs(dy)>54)commands.slide(Math.sign(dy)).catch(e=>toast(e.message))};
  };
});
