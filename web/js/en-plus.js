'use strict';
const EnglishPlus = (()=>{
  const commands={},screens={},hooks={},links=[],parts={};
  const b=(act,label,v='',primary=false)=>`<button type="button" class="btn ${primary?'accent':'ghost'}" data-en="x-${act}" data-value="${v}">${label}</button>`;
  const row=(...a)=>'<div class="en-row">'+a.join('')+'</div>';
  const card=(title,body)=>`<section class="card en-card"><h2>${esc(title)}</h2>${body}</section>`;
  const hint=t=>`<p class="hint">${esc(t)}</p>`;
  const field=(id,label)=>`<input id="${id}" placeholder="${label}" aria-label="${label}" maxlength="40">`;
  const add=(name,title,desc,icon,wide=true)=>links.push({name,title,desc,icon,wide});
  const order=['books','reader','grammar','resources','film','story','recite','game','links','cache','feed','pod','stage'];
  const grid=()=>'<div class="home-grid">'+links.slice().sort((a,b)=>order.indexOf(a.name)-order.indexOf(b.name)).map(({name,title,desc,icon,wide})=>{
    const svg=$(icon).closest('.lib-tile').querySelector('.lib-ic').outerHTML;
    return `<div class="card lib-tile${wide?' wide':''}">${svg}<div class="lib-main"><h2>${title}</h2><p class="hint">${desc}</p></div>
    <button class="btn ghost compact-btn" data-en="x-go" data-value="${name}" aria-label="打开${title}">进入 <span class="lib-go">→</span></button></div>`;
  }).join('')+'</div>';
  let s,draw,handle,history=[],mine={},library=[];
  const media=EnglishMedia;
  const get=(key,fallback)=>mine[key]?.data??fallback;
  const pending=new Map();
  async function load(includeLibrary=true){
    await Promise.allSettled(pending.values());
    ({mine,library}=await api('/english/workspace'+(includeLibrary?'?library=1':'')));
  }
  // A late video event must not overwrite a more recent seek or page turn.
  async function save(slot,value,publish=false){
    const prior=pending.get(slot);
    const task=(prior||Promise.resolve()).catch(()=>{}).then(()=>write(slot,value,publish));
    pending.set(slot,task);
    try{await task}finally{if(pending.get(slot)===task)pending.delete(slot)}
  }
  async function write(slot,value,publish){
    await api('/english/workspace',{method:'PUT',body:JSON.stringify({slot,value,publish,remove:value===null})});
    if(value===null)delete mine[slot];
    else mine[slot]={data:value,shared:publish};
  }
  function go(page,arg='',replace=false){
    if(!screens[page])throw Error('页面不存在');
    if(!replace)history.push({view:s.view,page:s.page,arg:s.arg,y:scrollY,course:s.course,caption:s.caption,key:s.key,previous:s.previous,parent:s.parent,line:s.line,step:s.step});
    Object.assign(s,{view:'extra',page,arg});
    draw();
  }
  function back(){
    const prev=history.pop();
    if(!prev)return handle('view','home');
    Object.assign(s,prev);draw(false);window.scrollTo(0,prev.y);
  }
  const course=id=>s.courses.find(c=>c.id===id);
  const sid=(c,i)=>c.id+'-s'+i;
  const apiKit={b,row,card,hint,field,add,get,load,save,go,back,course,sid,media,commands,screens,hooks,parts,
    mine:()=>mine,library:()=>library,state:()=>s,draw:(scroll=true)=>draw(scroll),handle:(...args)=>handle(...args)};
  commands.go=async v=>{if(v==='resources')await load();if(v==='feed')await parts.openFeed();if(v==='story')await parts.openStory();go(v)};
  commands.word=v=>handle('word',v);
  commands.play=v=>media.play([v]);
  commands.stop=()=>media.stopSound();
  commands.back=back;
  return {
    register:fn=>fn(apiKit),grid,load,
    init(state,paint,action){s=state;draw=paint;handle=action;},
    render:()=>screens[s.page](s.arg),
    painted(){if(s.view==='extra')hooks[s.page]?.(s.arg);},
    reset(){history=[];},
    handle:(action,v)=>commands[action.slice(2)](v),
    form:key=>parts.form(key),
    books:()=>parts.books?.()||'',
    related:id=>parts.related?.(id)||''
  };
})();
