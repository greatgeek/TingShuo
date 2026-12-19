'use strict';
EnglishPlus.register(({add,b,row,card,hint,go,get,save,state,course,sid,media,screens,hooks,commands})=>{
  add('stage','单词小剧场','看动画 · 听例句 · 说出搭配','home-game-btn');
  const keys=()=>state().courses.flatMap(c=>c.words.map((_,i)=>c.id+'-w'+i));
  const word=key=>state().index[key];
  screens.stage=()=>card('单词小剧场',hint('美式配音 · 从单词到例句，再听一次剧情里的原句。')+row(b('act','从头看',keys()[0],true),b('againAct','只看待巩固')))+
    state().courses.map(c=>card(c.scene,row(...keys().filter(k=>k.startsWith(c.id+'-')).map(k=>b('act',({pass:'✓ ',again:'↺ '}[get('stage:'+k)]||'')+esc(word(k).text),k))))).join('');
  let section=-1,autoplay=false,pending=false;
  const list=()=>keys().filter(key=>!pending||get('stage:'+key)==='again');
  commands.act=k=>{pending=false;autoplay=true;go('theatre',k)};
  commands.againAct=()=>{
    pending=true;
    if(!list().length)return toast('暂无待巩固的词');
    autoplay=true;go('theatre',list()[0]);
  };
  function advance(step,items=list()){
    const n=items.indexOf(state().arg)+step;
    if(n<0||n>=items.length)return go('stage','',true);
    autoplay=true;go('theatre',items[n],true);
  }
  commands.moveAct=v=>advance(+v);
  commands.gradeAct=async v=>{
    const items=list();
    await save('stage:'+state().arg,v);
    advance(1,items);
  };
  commands.silence=()=>{media.stopSound();section=-1};
  commands.perform=v=>{
    const key=state().arg,w=word(key),c=course(key.split('-')[0]),line=c.lines[w.line];
    const clips=[[key,w.text,w.zh],[key.replace('-w','-x'),w.example,w.translation],[sid(c,w.line),line.text,line.zh]];
    function play(i){
      section=i;
      if(i===3){
        $('en-script').innerHTML=hint('轮到你了，试着用这个搭配说一句话。')+`<h3>${esc(w.pair)}</h3>`;
        return;
      }
      const [clip,text,zh]=clips[i];
      $('en-script').innerHTML=hint(['听发音','听例句','回到对话'][i])+`<h3 lang="en">${esc(text)}</h3>`+hint(zh);
      media.play([clip],false,()=>play(i+1));
    }
    play(+v);
  };
  screens.theatre=k=>card(course(k.split('-')[0]).scene+' · '+word(k).text,
    '<canvas id="en-actor" width="640" height="360" aria-label="美式日常情景动画"></canvas><div id="en-script"></div>'+
    row(b('perform','▶ 从头看',0,true),b('silence','停止'),b('word','看词义',k))+
    row(b('perform','例句',1),b('perform','对白',2),b('moveAct','上一词',-1),b('moveAct','下一词',1)))+
    card('我会说了吗',row(b('gradeAct','待巩固','again'),b('gradeAct','会说了','pass',true)));
  hooks.theatre=k=>{
    const canvas=$('en-actor'),id=k.split('-')[0],w=word(k);
    section=-1;
    $('en-script').innerHTML=hint(w.ipa);
    const start=performance.now();
    let last=-100;
    function tick(time){
      if(!canvas.isConnected)return;
      if(time-last>60){
        last=time;
        const active=section>=0&&section<3;
        drawScene(canvas,id,(time-start)/1000,active?(section===2?w.line%2:section):-1,w.line);
        const ctx=canvas.getContext('2d');
        ctx.font='bold 22px Arial';ctx.textAlign='center';
        const width=ctx.measureText(w.text).width+40;
        ctx.fillStyle='#fff3cf';ctx.beginPath();ctx.roundRect(320-width/2,310,width,40,18);ctx.fill();
        ctx.fillStyle='#212b40';ctx.fillText(w.text,320,337);
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
    if(autoplay)commands.perform(0);
    autoplay=false;
  };
});
