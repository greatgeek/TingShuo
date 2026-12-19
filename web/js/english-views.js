'use strict';
const EnglishViews = (()=>{
  const steps=['原速盲听','理解测试','逐句精听','听写核对','拆解发音','跟读对比','角色扮演','原速复听','难点收藏'];
  const labels={unknown:'不认识的词',missed:'认识但听不出',meaning:'词都认识，句意不懂',speak:'听得懂，说不出'};
  const btn=(action,label,arg='',active=false,extra='')=>`<button type="button" data-en="${action}" data-value="${arg}" class="${active?'chosen':''}" ${extra}>${label}</button>`;
  const group=(...parts)=>`<div class="en-row">${parts.join('')}</div>`;
  const card=body=>`<div class="en-card">${body}</div>`;
  const ai=key=>`<details><summary>问 AI · 美式用法与解析</summary>
    <input id="en-question" maxlength="500" aria-label="问 AI" value="${key.includes('-w')?'这个表达在日常交流中怎么用？':'帮我拆解这句话的意思和自然语速下的发音。'}">
    ${btn('ask','提问',key)}<p id="en-answer" aria-live="polite"></p></details>`;
  const pace=()=>`<label>语速 <select id="en-rate">${[0.7,0.85,1,1.15,1.3].map(r=>`<option value="${r}" ${r===EnglishMedia.rate?'selected':''}>${r}×</option>`).join('')}</select></label>`;
  const record=()=>`<div class="en-note">录音只在本页回放，切换后清除。录音将发送至语音服务识别。</div>`+
    group(btn('record','开始录音','',true,'id="en-record"'),btn('replay','听我的录音','',false,'id="en-replay" disabled'))+
    '<p id="en-transcript" aria-live="polite"></p>';
  function render(s){
    const {courses,state,course:c,step,line,view,index}=s;
    const sid=c.id+'-s'+line, sentence=c.lines[line];
    const has=(kind,id)=>state.items.some(x=>x.kind===kind&&x.item===id);
    const due=state.items.filter(x=>x.due&&x.due<=state.today);
    const tags=(id,word=false)=>group(...[...(word?['word']:[]),'favorite',...(word?['unknown','missed']:['meaning','speak'])].map(kind=>{
      const saved=has(kind,id);
      return btn('tag',(saved?'✓ ':'＋ ')+({favorite:'收藏',word:'生词本'}[kind]||labels[kind]),kind+':'+id,saved);
    }));
    const stop=btn('stop','停止');
    const player=id=>group(btn('play','▶ 听原声',id,true),btn('loop','循环',id),stop,pace());
    const text=(v,sub)=>`<h3 lang="en">${esc(v.text)}</h3><p>${esc(v.zh)}</p>${sub?`<div class="en-note">${esc(v.note)}</div>`:''}`;
    const caption=()=>`<div class="en-tabs">${['隐藏','英文','中文','双语'].map((t,i)=>btn('caption',t,i,s.caption===i)).join('')}</div>`;
    const sub=v=>`${s.caption&1?`<h3 lang="en">${esc(v.text)}</h3>`:''}${s.caption&2?`<p>${esc(v.zh)}</p>`:''}`;
    const wordList=book=>book.words.map((w,i)=>btn('word',esc(w.text),book.id+'-w'+i)).join('');
    function home(){
      const last=state.items.find(x=>x.kind==='course'&&!x.done);
      const next=courses.find(b=>b.id===last?.item)||courses.find(b=>!has('course',b.id))||courses[0];
      const clock=sec=>Math.floor(sec/60)+'分'+sec%60+'秒';
      return `<div class="en-hero"><small>DAILY ENGLISH　 /　 美式听说</small>
        <h2>${esc(next.scene)}</h2><p>${esc(next.title)} · ${esc(next.skill)}</p>
        ${btn('open',last?'继续 · '+steps[last.step]:'开始听力训练',next.id,true)}
        <p>今日 ${clock(state.seconds)}　累计 ${clock(state.total)}　已完成 ${state.items.filter(x=>x.done).length} / ${courses.length} 课</p></div>`+
        group(btn('view',`生词本 ${state.items.filter(x=>x.kind==='word').length}`,'words'),btn('view','我的收藏','favorites'),
          btn('view','听力难点本','problems'),btn('review','今日复习 '+due.length,'',true))+
        `<h2>教材书架</h2>`+card(`<small>01　/　原创美式对话</small><h3>日常交流 · A2 至 B1</h3>`+
          courses.map((b,i)=>{
            const p=state.items.find(x=>x.kind==='course'&&x.item===b.id);
            return `<div class="en-unit"><div><strong>0${i+1}　${esc(b.title)}</strong><p>${b.level} · ${b.skill} · ${b.lines.length} 句 ${p?.done?' · 已完成':''}</p></div>`+
              group(btn('open',p&&!p.done?'继续':'练习',b.id),btn('text','课文与词汇',b.id))+'</div>';
          }).join(''))+
        card(`<small>02　/　剑桥发音中级 · 同步专项</small><h3>English Pronunciation in Use</h3>
          <p>对照 2003 年版知识点，使用听说原创对话与美式配音。</p>`+
          courses.map(b=>`<div class="en-unit"><strong>Unit ${b.unit} · ${b.skill}</strong><p>${esc(b.tip)}</p>${btn('unit','进入专项',b.id)}</div>`).join(''));
    }
    function lesson(){
      const move=group(btn('line','上一句',line-1,false,line===0?'disabled':''),`<strong>${line+1} / ${c.lines.length}　${line%2?'Ben':'Mia'}</strong>`,btn('line','下一句',line+1,false,line+1===c.lines.length?'disabled':''));
      const list=c.lines.map((v,i)=>`<div class="en-unit">${group(btn('play','▶ '+(i%2?'Ben':'Mia'),c.id+'-s'+i),btn('line','精听',i))}${sub(v)}</div>`).join('');
      let body='';
      if(step===0||step===7){
        body=`<h3>${step?'再听一遍，核对关键信息':'先听完整段对话'}</h3><p>留意说话人想要什么、时间和地点。暂时听不清也可以继续。</p>`+
        group(btn('all','▶ 原速播放','',true),stop)+caption()+(s.caption?list:'');
      }else if(step===1){
        body=c.quiz.map((q,i)=>`<div class="en-unit"><strong>${i+1}. ${esc(q.ask)}</strong>`+
          group(...q.options.map((o,k)=>btn('answer',esc(o),i+':'+k,s.answers[i]===k)))+
          (s.answers[i]===undefined?'':group(s.answers[i]===q.answer?'✓ 正确':'再听听这句',btn('play','听线索',c.id+'-s'+q.line),stop))+'</div>').join('')+
          group(btn('all','重听全文'),stop);
      }else if(step===8){
        body='<p>点选难点加入复习，已选项目再次点击可取消。</p>'+
        c.lines.map((v,i)=>`<div class="en-unit">${text(v)}${group(btn('play','▶ 听原句',c.id+'-s'+i),stop)}${tags(c.id+'-s'+i)}</div>`).join('')+
        `<h3>本课词组</h3>`+group(wordList(c));
      }else {
        body=move+player(sid);
        if(step===3){
          body+=`<textarea id="en-write" aria-label="听写" placeholder="输入听到的英语…" lang="en" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>`+
          group(btn('check','核对','',true),btn('reveal','查看答案'))+'<div id="en-result" aria-live="polite"></div>';
        }else if(step===4){
          body+=`<small>UNIT ${c.unit}　/　${c.skill}</small>`+text(sentence,true)+`<p>${esc(c.tip)}</p>`;
          if(c.id==='weak'&&s.reference){
            body+=`<details><summary>剑桥原声对照 · 英式示范</summary>
              <p>中级第 74 页 · 先听 B59，留意两次重音之间的小词。再听 B60，数一数节拍，再听本句的美式读法。</p>
              ${group(btn('reference','▶ B59','B59'),btn('reference','▶ B60','B60'),stop)}</details>`;
          }
        }else if(step===6){
          const mine=line%2===s.role;
          body+=group('我的角色',btn('role','Mia',0,s.role===0),btn('role','Ben',1,s.role===1))+
          (mine?`<strong>轮到你了 · 看中文接话</strong><p>${esc(sentence.zh)}</p><details><summary>查看台词</summary>${esc(sentence.text)}</details>`+record():
            `<h3>听对方说</h3>`+sub(sentence)+btn('partner','▶ 听完接话','',true));
        }else{
          body+=caption()+sub(sentence)+(step===5?record():'');
        }
        if(step!==3)body+=tags(sid)+ai(sid);
        if(step!==3&&s.caption!==0)body+=group(...c.words.map((w,i)=>w.line===line?btn('word',esc(w.text),c.id+'-w'+i):''));
      }
      return `<small>${esc(c.scene)}　/　${c.level}　/　${step+1} OF 9</small>
        <div class="en-steps">${steps.map((label,i)=>btn('step',label,i,i===step)).join('')}</div>`+
        card(body)+`<div class="en-next">${btn('step','上一步',step-1,false,step===0?'disabled':'')}`+
        btn(step===8?'finish':'step',step===8?'完成本课':'下一步 · '+steps[step+1],step+1,true)+'</div>';
    }
    function detail(id){
      const v=index[id],w=v.example;
      return card(`<small>${w?'重点表达':'句子'} · 美式英语</small>`+text(v,!w)+
      (w?`<p lang="en">${esc(v.ipa)}　${esc(v.pair)}</p><p>ˈ 后是重读音节，单音节词整体重读。</p>`:'')+
      player(id)+tags(id,!!w)+(w?`<h3>情景例句</h3><p lang="en">${esc(w)}</p><p>${esc(v.translation)}</p>`+
        group(btn('play','▶ 例句',id.replace('-w','-x')),btn('play','▶ 课文原句',id.split('-')[0]+'-s'+v.line)):'')+ai(id));
    }
    function library(){
      const itemRow=x=>`<div class="en-unit">${group(btn('play','▶',x.item),btn('word',esc(index[x.item].text),x.item))}
        ${esc(index[x.item].zh)} ${x.due?' · '+(x.due<=state.today?'今日复习':x.due):''}</div>`;
      const list=k=>state.items.filter(x=>x.kind===k&&index[x.item]).map(itemRow).join('')||'<p>暂无记录</p>';
      if(view==='words')return card('<h3>我的生词</h3>'+list('word'))+courses.map(b=>card(`<strong>${esc(b.scene)}</strong>`+group(wordList(b)))).join('');
      if(view==='favorites')return card('<h3>我的收藏</h3>'+list('favorite'));
      return group(btn('review','开始复习 · '+due.length,'',true))+Object.entries(labels).map(([k,label])=>card(`<h3>${label}</h3>`+list(k))).join('');
    }
    function review(){
      const x=due[s.turn%due.length];
      if(!x)return card('<h3>今天没有待复习的难点</h3><p>把卡住的词句加入难点本，下次来这里练习。</p>'+btn('view','查看难点本','problems'));
      const v=index[x.item];
      return card(`<small>还剩 ${due.length} 项　/　${labels[x.kind]}</small><h3>${({unknown:'这个词是什么意思？',missed:'先听，再说出听到的词',meaning:'听完整句，用中文复述',speak:'看中文，试着用英语说出来'})[x.kind]}</h3>`+
        (x.kind==='speak'?esc(v.zh)+record():x.kind==='unknown'?esc(v.text):'')+player(x.item)+
        (s.show?text(v,true)+`<p>${esc(v.ipa||'')} ${esc(v.pair||'')}</p>`+group(btn('grade','再练一次','again'),btn('grade','掌握了','pass',true)):btn('show','核对答案','',true)));
    }
    function transcript(){
      return card(`<h2>${esc(c.scene)}</h2>`+group(btn('all','▶ 连听'),stop)+caption()+
        c.lines.map((v,i)=>`<div class="en-unit">${sub(v)}${group(btn('play','▶ '+(i%2?'Ben':'Mia'),c.id+'-s'+i),btn('line','精听',i))}</div>`).join('')+
        '<h3>重点表达</h3>'+group(wordList(c)));
    }
    return (view==='home'?'':group(btn('view','‹ 英语首页','home'),view==='detail'?btn('return','返回上一页'):'',btn('view','生词本','words'),btn('view','难点本','problems')))+
      `<div id="en-status" role="status"></div>`+
      (view==='home'?home():view==='lesson'?lesson():view==='detail'?detail(s.key):view==='text'?transcript():view==='review'?review():library());
  }
  return {render};
})();
