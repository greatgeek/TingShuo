'use strict';
const English = (()=>{
  const root=document.getElementById('en-root'),media=EnglishMedia;
  const s={view:'home',answers:{},line:0,step:0,role:1,turn:0};
  let saving=false,activeAt=0,seconds=0,interval;
  const write=data=>api('/english',{method:'POST',body:JSON.stringify(data)});
  const fetchState=async()=>{
    const {courses,state,reference}=await api('/english');
    s.reference=reference;
    s.state=state;
    if(!s.courses){
      s.courses=courses;
      s.course=courses[0];
      s.index={};
      for(const c of courses){
        c.lines.forEach((l,i)=>s.index[c.id+'-s'+i]=l);
        c.words.forEach((w,i)=>s.index[c.id+'-w'+i]=w);
      }
    }
  };
  function draw(scroll=true){
    media.stop();
    root.innerHTML=EnglishViews.render(s);
    if(scroll)root.scrollIntoView({block:'start'});
  }
  async function flush(){
    if(seconds<1)return;
    const n=Math.min(seconds,30);
    seconds-=n;
    try{await write({action:'tick',seconds:n});}
    catch{seconds=Math.min(30,seconds+n);}
  }
  const stop=()=>{clearInterval(interval);media.stop();};
  async function start(){
    document.title='听说 TingShuo · 美式听力';
    root.textContent='正在打开英语课程…';
    try{
      await fetchState();
      draw(false);
      clearInterval(interval);
      interval=setInterval(()=>{
        if(s.view==='home'||document.hidden||Date.now()-activeAt>120000)return;
        if(++seconds>=15)flush();
      },1000);
    }catch{
      root.innerHTML='<p>暂时无法加载课程，请检查本地服务和数据库迁移。</p><button data-en="retry">重试</button>';
    }
  }
  addEventListener('pagehide',()=>{stop();flush();});
  addEventListener('pageshow',e=>{if(e.persisted&&s.courses)location.reload();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();});
  document.querySelectorAll('[data-lang]').forEach(button=>{
    button.onclick=async()=>{
      if(saving)return;
      button.disabled=true;
      try{
        await flush();
        await api('/me/language',{method:'PUT',body:JSON.stringify({language:button.dataset.lang})});
        location.replace('/');
      }catch(e){toast(e.message);button.disabled=false;}
    };
  });
  async function progress(step,line,action='progress'){
    await write({action,kind:'course',item:s.course.id,step,line});
    s.view='lesson';
    s.step=step;
    s.line=line;
    s.caption=[0,1,3,7].includes(step)?0:step===6?1:3;
    if(step===0)s.answers={};
    draw();
  }
  function normalize(value){
    return value.toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  }
  async function handle(action,value){
    const n=Number(value);
    const c=s.course;
    const [kind,item]=value.split(':');
    switch(action){
      case 'retry':return start();
      case 'play':case 'loop':return media.play([value],action==='loop');
      case 'stop':return media.stopSound();
      case 'reference':return media.reference(value);
      case 'all':
        media.setRate(1);
        return media.play(c.lines.map((_,i)=>c.id+'-s'+i));
      case 'record':return media.record();
      case 'replay':return media.replay();
      case 'ask':{
        const v=s.index[value];
        const word=v.example?v:null;
        const line=word?s.index[value.split('-')[0]+'-s'+v.line]:v;
        media.ask(line,word);
        return;
      }
      case 'tag':{
        const saved=s.state.items.some(x=>x.kind===kind&&x.item===item);
        await write({action:saved?'remove':'add',kind,item});
        await fetchState();
        // Leave the recording, AI answer and current scroll position intact.
        const button=root.querySelector('[data-value="'+value+'"]');
        button.classList.toggle('chosen',!saved);
        button.textContent=(saved?'＋ ':'✓ ')+button.textContent.slice(2);
        toast(saved?'已移除':kind==='word'?'已加入生词本':kind==='favorite'?'已收藏':'已加入听力难点本');
        return;
      }
      case 'review':
        s.show=false;s.turn=0;s.view='review';await fetchState();break;
      case 'show':s.show=true;return draw(false);
      case 'grade':{
        const due=s.state.items.filter(x=>x.due&&x.due<=s.state.today);
        const x=due[s.turn%due.length];
        await write({action:value,kind:x.kind,item:x.item});
        await fetchState();
        s.turn=value==='again'?1:0;
        s.show=false;
        break;
      }
      case 'word':
        s.previous={view:s.view,y:window.scrollY};
        s.view='detail';s.key=value;break;
      case 'return':
        s.view=s.previous.view;
        draw(false);
        window.scrollTo(0,s.previous.y);
        return;
      case 'finish':
        await write({action:'finish',kind:'course',item:c.id,step:8,line:s.line});
        toast('完成本课，难点已保留');
        await flush();await fetchState();s.view='home';break;
      case 'view':
        if(value==='home')await flush();
        await fetchState();s.view=value;break;
      case 'open':case 'text':case 'unit':{
        s.course=s.courses.find(x=>x.id===value);
        s.answers={};s.caption=3;s.role=1;
        if(action==='text'){s.view='text';break;}
        const last=s.state.items.find(x=>x.kind==='course'&&x.item===value&&!x.done);
        return action==='unit'?progress(4,0):progress(last?.step??0,last?.line??0);
      }
      case 'step':return progress(n,0);
      case 'line':return progress(s.view==='text'||[0,7].includes(s.step)?2:s.step,n);
      case 'answer':s.answers[kind]=Number(item);return draw(false);
      case 'role':s.role=n;return draw(false);
      case 'partner':{
        const next=s.line+1;
        media.play([c.id+'-s'+s.line],false,()=>{
          if(next<c.lines.length)progress(6,next).catch(e=>toast(e.message));
        });
        return;
      }
      case 'caption':{
        s.caption=n;
        const status=$('en-status').textContent;
        root.innerHTML=EnglishViews.render(s);
        $('en-status').textContent=status;
        return;
      }
      case 'check':case 'reveal':{
        const v=c.lines[s.line],typed=$('en-write').value;
        const ok=normalize(typed)===normalize(v.text);
        $('en-result').textContent=(action==='reveal'?'原文':ok?'✓ 听写正确':'对照原文，再听一次')+' · '+v.text+'　'+v.zh;
        return;
      }
    }
    draw();
  }
  root.onchange=e=>{if(e.target.id==='en-rate')media.setRate(Number(e.target.value));};
  root.onclick=async e=>{
    const b=e.target.closest('[data-en]');
    if(!b||saving)return;
    activeAt=Date.now();
    saving=true;
    try{await handle(b.dataset.en,b.dataset.value||'');}
    catch(err){toast(err.message||'操作失败，请重试');}
    finally{saving=false;}
  };
  return {start,stop};
})();
