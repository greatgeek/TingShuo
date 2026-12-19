'use strict';
EnglishPlus.register(({add,b,row,card,hint,get,save,course,sid,state,media,go,draw,handle,screens,commands,parts})=>{
  add('grammar','语法本','讲解 · 记忆卡 · 题库','home-gra-btn',false);
  // Each point binds an original listening line to a contrast and a second practice item.
  const points=parts.points=[
    ['weak',0,0,'礼貌请求','Grammar 37 · Vocabulary 17','Can / Could you + 动词原形。先辨认请求，再抓要做的动作。','Can you ___ a few things?','grab','grabbing','想请人帮忙买面包，哪个更自然？','Could you pick up some bread?','Could you to pick up some bread?'],
    ['weak',2,1,'表达用完','Collocations 1 · Vocabulary 12','be out of + 名词表示某物用完。不要把 of 听成独立的重音。','We’re out ___ cheese.','of','from','店里没有牛奶了，选哪句？','They’re out of milk.','They’re out milk.'],
    ['weak',4,3,'可分的短语动词','Phrasal Verbs 1–3','pick up 后接名词可以分开，代词 it 必须放在中间。','Could you ___ on your way home?','pick it up','pick up it','换成复数代词怎么说？','pick them up','pick up them'],
    ['weak',7,1,'真实条件','Grammar 38','主句用 will，if 从句表达未来可能发生的情况，通常用一般现在时。','I’ll call if they ___ out of milk.','are','will be','哪句是自然的条件表达？','If I get there early, I’ll call.','If I will get there early, I’ll call.'],
    ['link',0,0,'下车与交通工具','Phrasal Verbs 7、15','火车、公交等常用 get off，小汽车一般说 get out of。got 是 get 的过去式。','I just ___ the train.','got off','got out from','下出租车用哪个？','get out of the cab','get off of the cab'],
    ['link',1,1,'位置关系','Vocabulary 15','across from 表示在对面。听到 across 先等后面的参照物。','It’s across ___ the bank.','from','on','哪句能表示我在车站对面？','I’m across from the station.','I’m through the station.'],
    ['link',5,3,'指路时的搭配','Collocations 1','祈使句用原形。take a left 和 turn left 都表示左转。','Go upstairs and ___ a left.','take','do','换个说法怎么说？','Turn left.','Turn a left side.'],
    ['plans',1,2,'把安排推迟','Phrasal Verbs 20','push ... back 表示延后。a day 说的是延后多久。','Can we push ___ back a day?','it','back it','把约会推迟一小时怎么说？','push it back an hour','push it up an hour'],
    ['plans',2,3,'提出建议','Vocabulary 17','How about 后面接名词或动名词。语调上扬，多半是在征求意见。','How about ___ at eight?','meeting','meet','哪句在提议看电影？','How about a movie?','What time is the movie?'],
    ['plans',3,4,'已有的安排','Grammar 19、36','I’d love to 表示愿意。现在进行时也能描述已经安排好的未来活动，注意 but 后的限制。','I’d ___ to, but I’m working.','love','loving','I’m working till seven. 在邀约中说明什么？','七点之前有工作安排','七点开始工作'],
    ['plans',5,4,'简单吃点东西','Collocations 1 · Vocabulary 12','grab a bite 是快速吃点东西。Wanna 是口语里的 want to。','Wanna grab ___ before the movie?','a bite','a drink of food','哪句适合提议随便吃点？','Let’s grab a bite.','Let’s grab a cook.'],
    ['plans',6,5,'约定碰面','Vocabulary 15、17','Let’s 后接动词原形，具体时刻用 at。别混淆见面时间和开场时间。','Let’s ___ at eight.','meet','meeting','八点碰面用哪个介词？','at eight','on eight']
  ].map(([id,line,word,title,source,note,...questions],i)=>({id,line,word,title,source,note,questions,i}));
  const detail=parts.point=(p)=>{
    const c=course(p.id),l=c.lines[p.line];
    return card(p.title,hint(p.source)+`<h3>${esc(l.text)}</h3>`+hint(l.zh)+`<div class="usage en-note">${esc(p.note)}</div>`+
      row(b('play','听例句',sid(c,p.line),true),b('word',esc(c.words[p.word].text),p.id+'-w'+p.word),b('focus','回课文',p.id+':'+p.line)));
  };
  screens.grammar=()=>card('英语语法本',hint('剑桥中级系列知识点 · 听说原创讲解和例句')+(parts.studyNav?.()||''))+
    state().courses.map(c=>card(c.scene,points.filter(p=>p.id===c.id).map(p=>b('grammar',esc(p.title),p.i)).join(''))).join('');
  commands.grammar=i=>go('point',i);
  screens.point=i=>detail(points[i])+(parts.studyNav?.(+i)||'');
});
