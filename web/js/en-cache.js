'use strict';
const EnglishCache=(()=>{
  const name='tingshuo-en-audio-v1';
  async function read(id){
    const path='/english/audio/'+id+'.mp3';
    if(!window.caches)return path;
    try{
      const cache=await caches.open(name);
      let response=await cache.match(path);
      if(!response){
        response=await fetch(path);
        if(response.status!==200||!response.headers.get('Content-Type')?.startsWith('audio/'))return path;
        await cache.put(path,response.clone());
      }
      return URL.createObjectURL(await response.blob());
    }catch{return path}
  }
  return {name,read};
})();
'use strict';
EnglishPlus.register(({add,b,row,card,hint,state,screens,commands,hooks,draw})=>{
  add('cache','本地音频缓存','按课预存与清理英语音频','cache-clear-btn');
  const ids=c=>c.lines.map((_,i)=>c.id+'-s'+i).concat(c.words.flatMap((_,i)=>[c.id+'-w'+i,c.id+'-x'+i]));
  screens.cache=()=>card('本地音频缓存',hint('仅保存在当前浏览器。播放时自动缓存，清理不影响日语、学习记录和服务器音频。')+
    '<div class="usage" id="en-size">读取中…</div>'+row(b('clear','清理英语缓存')))+
    state().courses.map(c=>card(c.scene,b('download','预存 '+ids(c).length+' 段',c.id))).join('');
  hooks.cache=async()=>{
    const label=$('en-size');
    try{
      const cache=await caches.open(EnglishCache.name);
      const files=await cache.matchAll();
      let size=0;
      for(const file of files)size+=(await file.blob()).size;
      label.textContent=`${files.length} / ${state().courses.flatMap(ids).length} 段 · ${(size/1048576).toFixed(2)} MB`;
    }catch{label.textContent='浏览器未开放缓存，请使用本机或 HTTPS。'}
  };
  commands.clear=async()=>{await caches.delete(EnglishCache.name);draw(false)};
  commands.download=async id=>{
    const list=ids(state().courses.find(c=>c.id===id));
    let n=0;
    for(const key of list){
      const result=await EnglishCache.read(key);
      if(result.startsWith('blob:')){URL.revokeObjectURL(result);n++}
      $('en-size').textContent=`已预存 ${n} / ${list.length}`;
    }
    draw(false);toast(`已预存 ${n} 段`);
  };
});
