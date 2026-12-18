'use strict';
const $=s=>document.querySelector(s), tabs=['语法本','新学卡','到期复习','隔天再试'];
const lessons=[
['自他动词与助词「を」','本を読みます。','读书。'],
['N で','スマホで外国語を勉強します。','用手机学外语。',2],
['N に〈动作的对象〉','午後、ジョージさんに会います。','下午与乔治见面。'],
['N なら','パソコンなら、こちらがいいですよ。','电脑的话，这款很好啊。'],
['N について','今日の授業について、何か質問はありますか。','关于今天的课程内容，有什么问题吗？'],
['关于提供帮助','手伝いましょうか。','要我帮忙吗？',0],
['接受或婉拒帮助','すみません。お願いします。','不好意思，麻烦你了。',1],
['动作、状况的先后顺序','それから、原稿を書きます。','然后，写稿子。']
];
// * 内的内容是可遮住的部分。教材原句和本课测验分开标示。
const lines=[
['手伝い*ましょうか*。','てつだいましょうか。','要我帮忙吗？'],
['すみません。*お願いします*。','すみません。おねがいします。','不好意思，麻烦你了。'],
['あ、*大丈夫です*。ありがとうございます。','あ、だいじょうぶです。ありがとうございます。','啊，不用了，谢谢你。'],
['スマホ*で*外国語*を*勉強します。','スマホで がいこくごを べんきょうします。','我用手机学外语。'],
['荷物を*持ちましょうか*。','にもつを もちましょうか。','我帮你拿行李吧？'],
['ファイルを*運びましょうか*。','ファイルを はこびましょうか。','我来搬文件好吗？'],
['それ、*持ちましょうか*。','それ、もちましょうか。','那个我帮你拿吧？'],
['私はよく喫茶店*で*小説を読みます。','わたしは よく きっさてんで しょうせつを よみます。','我经常在咖啡馆读小说。'],
['病気*で*学校を休みました。','びょうきで がっこうを やすみました。','我因病没去上学。'],
['インターネット*で*資料を調べます。','インターネットで しりょうを しらべます。','上网查资料。']
];
const learn=[
{title:'主动帮忙',id:0,scene:'同学手里一大摞资料，你想搭把手。',ask:'你会怎么开口？',tip:'把「ます」换成「ましょうか」，问问对方的意愿。',why:'这里用「ましょうか」征求同意，主动提出由自己帮忙。'},
{title:'别人想帮你',id:1,scene:'这回抱着资料的是你，同学伸手想接。',ask:'想接受怎么回？自己拿得动呢？',tip:'接受就拜托对方，婉拒就说自己没问题。',why:'在这里，「大丈夫です」表示自己能行。'},
{title:'用手机学外语',id:3,scene:'你每天拿起手机，学一会儿外语。',ask:'“我用手机学外语”怎么说？',tip:'手机是工具，外语是学习的内容。',why:'「で」前面是用的工具，「を」前面是学的内容。'}
];
const nextDay=[
{title:'换个动作',id:5,scene:'办公室门口还有一摞文件没搬。',ask:'你想帮忙搬文件，怎么开口？',tip:'運びます是“搬运”。试着换掉「ます」。',why:'换了动词，主动帮忙的问法相同。'},
{title:'换个条件',id:2,scene:'老师要帮你整理资料，你自己能行。',ask:'先礼貌地婉拒老师，再道谢。',tip:'说自己没问题，再道谢。',why:'第 7 点情景题 · 婉拒帮助。'},
{title:'听出「で」的意思',id:9,ask:'「で」在这里表示地点、手段还是原因？',tip:'想一想，你是借助什么查资料的？',why:'这里表示手段。收起日文，再看中文说一次。'}
];
const reviews=[
['同学搬资料腾不开手。你想主动帮忙。',['手伝いましょうか。','すみません。お願いします。'],0,'你是主动提供帮助的人。'],
['老师提出帮你整理资料，你正需要帮忙。',['あ、大丈夫です。ありがとうございます。','すみません。お願いします。'],1,'想让对方帮忙，就用「お願いします」。'],
['同学要帮你拿包，你想婉拒。',['あ、大丈夫です。ありがとうございます。','すみません。お願いします。'],0,'这里说自己能行，再谢谢对方。'],
['你用手机学外语。「スマホ」后接哪个助词来提示工具？',['を','で'],1,'工具后面接「で」，学习的内容后面接「を」。']
];
let mode=0,n=0,s,marks,playing,notifyTimer,opener;
const btn=(a,t,c='',attr='')=>'<button data-act="'+a+'" class="'+c+'" '+attr+'>'+t+'</button>';
const jp=i=>lines[i][0].replaceAll('*','');
// 本课教材的读音，去掉送假名。原始句子仍用于音频索引和读屏标签。
const readings={
 本:'ほん',読:'よ',外国語:'がいこくご',勉強:'べんきょう',午後:'ごご',会:'あ',
 今日:'きょう',授業:'じゅぎょう',何:'なに',質問:'しつもん',手伝:'てつだ',願:'ねが',
 原稿:'げんこう',書:'か',大丈夫:'だいじょうぶ',荷物:'にもつ',持:'も',運:'はこ',
 私:'わたし',喫茶店:'きっさてん',小説:'しょうせつ',病気:'びょうき',学校:'がっこう',
 休:'やす',資料:'しりょう',調:'しら',試験:'しけん'
};
const readingPattern=new RegExp(Object.keys(readings).sort((a,b)=>b.length-a.length).join('|'),'gu');
function rubyText(text){
 return text.replace(readingPattern,kanji=>'<ruby lang="ja">'+kanji+'<rt>'+readings[kanji]+'</rt></ruby>');
}
function quotedJapanese(text){
 return text.replace(/「([^」]+)」/g,(_,quote)=>'「'+rubyText(quote)+'」');
}
const blank=i=>rubyText(lines[i][0].replace(/\*([^*]+)\*/g,(_,x)=>x.length===1?'＿':'＿＿＿'));
const live=t=>{clearTimeout(notifyTimer);$('#toast').textContent=t;notifyTimer=setTimeout(()=>$('#toast').textContent='',1850)};
const count=()=>[0,3,4,3][mode];
function build(){
 $('#reset').innerHTML=icon('reset')+'重置';
 $('#tabs').innerHTML=tabs.map((t,i)=>btn('view'+i,'<i>0'+(i+1)+'</i>'+t)).join('');
 $('#lesson').innerHTML='<header>'+icon('book')+'<b>语法本</b>'+icon('right')+'初级上<small>听说</small></header><div class="page"><h1>第15课 <span lang="ja">'+rubyText('試験勉強')+'</span></h1><p class="meta">5 个语法点 · 3 个表达扩展 · 41 条例句</p><div class="today">'+art(-1)+'<div><b>今日语法记忆</b><small id="status"></small></div>'+btn('today','开始练习','primary')+'</div>'+
 lessons.map(([title,j,z,i],k)=>(k===0||k===5?'<div class="group"><b>'+(k?'表达扩展':'语法解释')+'</b><small>'+(k?3:5)+' 个知识点</small></div>':'')+'<article class="point"><div class="line">'+btn('open'+k,'<em>'+(k+1)+'</em><span>'+title+'</span>'+icon('down'),'expand','aria-expanded="false" aria-controls="ex'+k+'"')+detailLink(k+1)+(i==null?'':btn('learn'+i,'<span>练一句</span>','practice','aria-label="'+title+'，练一句"'))+'</div><div class="ex" id="ex'+k+'" hidden>'+spoken(clips.indexOf(j),'<small>教材例句</small><p lang="ja">'+rubyText(j)+'</p>'+z,'book','教材例句 '+j)+'</div></article>').join('')+
 '<p class="note">原型示意 · 先用文字和简图，后续可换两格插图</p></div>';
}
function sync(){
 [...$('#tabs').children].forEach((el,i)=>el.setAttribute('aria-pressed',i===mode));
 const remain=i=>marks[i].filter(v=>!v).length;
 $('#status').textContent='新学 '+remain(1)+' 张 · 到期 '+remain(2)+' 句';
 $('[data-act=today]').textContent=remain(2)?'先复习':remain(1)?'去新学':'再练一轮';
}
function reset(){
 marks=[[],Array(3).fill(''),Array(4).fill(''),Array(3).fill('')];opener=null;build();go(0);$('#lesson').scrollTop=0;
}
function go(m,i=0){
 stopVoice();mode=m;n=i;s={hint:0,show:false,hide:false,extra:0,phase:0,choice:-1,sub:false,heard:false,miss:false};
 if(!m)live(''); $('#shade').hidden=!m;$('#lesson').inert=!!m;sync();
 if(m)render();else {$('#sheet').innerHTML='';if(opener?.isConnected)opener.focus({preventScroll:true})}
}
const speakerSvg='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3v6h3.5L11 19V5Z"/><path d="M15 9a4 4 0 0 1 0 6"/><path d="M17.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
const stopSvg='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/></svg>';
const clips=[...lines.map((_,i)=>jp(i)),...[0,2,3,4,7].map(i=>lessons[i][1]),'運びます。',
 // 详情新增录音，按 audio/16.mp3 起的文件编号排列，同文共用。
 '資料を調べます。', // 16
 'メールはよく送りますが、手紙はあまり書きません。', // 17
 '休みの日は、よく映画を見ます。買い物もします。', // 18
 '伊藤先生のゼミでデータを集めました。', // 19
 '日本では、口頭試験はどんな準備をしますか。', // 20
 '日本人はお箸で料理を食べます。', // 21
 '中村さんは毎日、試験勉強で大変なんですよ。', // 22
 '地震で電車が止まりました。', // 23
 '中村さんにメールで資料を送ります。', // 24
 '友達に簡単なやり方を聞きます。', // 25
 '日本語の小説なら、家には何冊かありますよ。', // 26
 '新しいパソコンがほしいんですが。', // 27
 '一緒に喫茶店に行きましょうか。', // 28
 'コーヒーなら、スタバのがいいですね。', // 29
 '経済のグローバリゼーションについてです。', // 30
 '先週の旅行について作文を書きました。', // 31
 '大丈夫です。ありがとうございます。', // 32
 'メールでは時間がかかりますから、電話をかけましょうか。', // 33
 '明日、本番なんです。もう、準備が間に合いません。', // 34
 'そうですか。協力しますよ。', // 35
 '助かります。ありがとうございます。', // 36
 'まず、自分でテーマを考えます。', // 37
 'そして、辞書で単語の読み方を調べます。', // 38
 '最後に、たくさん練習します。', // 39
];
const player=$('#voice');
function voiceBtn(id,key,label,content='',cls='speaker'){
 if(!clips[id])throw Error('没有对应的句子');
 return btn('play-'+key,speakerSvg+content,cls,'aria-label="播放'+label+'" title="播放'+label+'" data-label="'+label+'" data-clip="'+id+'" aria-pressed="false"');
}
function spoken(i,content,key='sentence',label='日语例句'){
 return '<div class="spoken"><div class="words">'+content+'</div>'+voiceBtn(i,key+i,label)+'</div>';
}
function playButton(key='main',label='听一句'){
 const id=key!=='main'?Number(key):mode===2?n:mode===1?[0,6,3][n]:s.second?1:nextDay[n].id;
 const wave=[6,12,18,9,14,5].map((h,i)=>'<i style="height:'+h+'px;animation-delay:-'+i/9+'s"></i>').join('');
 return voiceBtn(id,key,'日语听力','<span class="wave">'+wave+'</span>'+label,'audio');
}
function stopVoice(){
 if(!playing)return;
 const b=playing;
 playing=null;player.pause();
 b.classList.remove('playing');b.setAttribute('aria-pressed','false');
 b.title='播放'+b.dataset.label;b.setAttribute('aria-label',b.title);
 b.querySelector('svg').outerHTML=speakerSvg;
}
function speak(b){
 const stopped=b===playing;
 stopVoice();
 if(stopped)return;
 playing=b;
 const i=Number(b.dataset.clip);
 b.title='停止朗读';b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed','true');
 b.classList.add('playing');b.querySelector('svg').outerHTML=stopSvg;
 player.src=window.localClips?.[i]||'audio/'+i+'.mp3';
 player.play().catch(()=>{if(playing===b){stopVoice();live('播放失败，请检查本地音频或重新打开单文件版。')}});
}
player.addEventListener('ended',()=>{if(player.ended)stopVoice()});
window.addEventListener('pagehide',stopVoice);
function listen(t){
 return '<div class="listen">'+playButton('main','')+'<b>'+t+'</b><p>点喇叭听原句，再点可停止</p></div>';
}
function reveal(i,label='',dual=false){
 const [a,,z]=lines[i];
 return '<div class="answer '+(dual?'dual':'')+'">'+spoken(i,(label?'<div class="tag">'+label+'</div>':'')+'<p class="jp" lang="ja">'+(s.hide?blank(i):rubyText(a).replace(/\*([^*]+)\*/g,'<mark>$1</mark>').replace('ありがとうございます。','<span style="white-space:nowrap">ありがとうございます。</span>'))+'</p><p class="trans">'+z+'</p>','answer',s.hide?'完整例句':'日语例句 '+jp(i))+'</div>';
}
function mask(){
 return btn('mask',icon('mask')+(s.hide?'显示关键词':'遮关键词'),'link','aria-pressed="'+s.hide+'"')
}
function actions(t){return '<div class="actions">'+t+'</div>'}
function grade(){
 return '<h3 style="margin-top:13px">刚才说出来了吗？</h3><div class="actions rate">'+['说出来了','想了一下','忘了'].map((x,k)=>btn('rate'+k,x,['mint','soft','coral'][k])).join('')+'</div>'
}
function entryHint(i,tip,dual=false){
 const a=s.hint?'<div class="hint" lang="ja">'+(dual?spoken(1,'接受　'+blank(1),'hint','接受的回答')+spoken(2,'婉拒　'+blank(2),'hint','婉拒的回答'):spoken(i,blank(i),'hint','完整例句'))+(s.hint===2?'<small lang="zh-CN">'+(i===5?spoken(15,rubyText(tip),'word','动词 運びます'):tip)+'</small>':'')+'</div>':'';
 return a+actions(btn('hint',icon('bulb')+['提示','再提示','收起提示'][s.hint],'outline','aria-expanded="'+!!s.hint+'"')+btn('reveal','揭晓','primary'))
}
function bar(tag,title,withAudio=true){
 return '<div class="bar"><div><span class="tag">'+tag+'</span><h2>'+title+'</h2></div>'+(withAudio?playButton():'')+'</div>';
}
function learnView(){
 const tomorrow=mode===3,second=tomorrow&&n===1&&s.second;
 const d=second?{title:'现在想接受',id:1,scene:'资料实在太多，你正需要老师帮忙。',ask:'同样的提议，这次你怎么接受？',tip:learn[1].tip,why:'情境改写 · 回答沿用第 7 点教材原句。'}:(tomorrow?nextDay:learn)[n];
 const dual=!tomorrow&&n===1, listening=tomorrow&&n===2;
 let h=bar((tomorrow?'隔天再试':'第 '+[6,7,2][n]+' 点')+' · '+(s.show?'对照答案':listening||dual?'先听一句':'先自己说'),d.title,!listening&&!s.show&&!s.sub&&(dual||!s.hint));
 if(!s.show){
 if(listening&&!s.sub)h+=listen('先听日语猜意思');
 else if(!listening)h+='<div class="scene">'+art(n)+'<p>'+d.scene+'</p></div>';
 if(dual||listening)h+=btn('sub',(s.sub?'收起':'查看')+(dual?'同学的问句':'日语字幕')+icon('down'),'link','aria-expanded="'+s.sub+'"')+(s.sub?'<div class="aside">'+spoken(dual?6:9,'<span lang="ja">'+rubyText(jp(dual?6:9))+'</span>'+(dual?'<br><small>'+lines[6][2]+'</small>':''),'sub')+'</div>':'');
 return h+'<p class="prompt">'+d.ask+'</p>'+entryHint(d.id,d.tip,dual);
 }
 if(dual)h+=reveal(1,'接受 · 递过去',true)+reveal(2,'婉拒 · 自己拿稳',true);
 else h+=reveal(d.id,tomorrow&&n===0?'第 6 点测验答案':'教材原句');
 h+='<div class="small">'+quotedJapanese(d.why)+'</div><div class="aux">'+mask();
 if(!tomorrow&&n!==1)h+=btn('extra',icon('swap')+(s.extra?'收起':n===0?'换个动作':'对比听辨'),'link','aria-expanded="'+!!s.extra+'"');
 h+='</div>';
 if(s.extra)h='<div class="bar"><h3>'+(n===0?'换个动作':'对比听辨 · 两种「で」')+'</h3>'+btn('extra',icon('left')+'回原句','link','aria-expanded="true"')+'</div>';
 if(s.extra&&n===0)h+='<div class="scene">'+art(3)+'</div><p class="prompt">同学还拎着行李。怎么提出帮他拿？</p>'+(s.alt?reveal(4,'换动作'):'<div class="hint">'+spoken(4,blank(4),'move')+'</div>')+btn('alt',s.alt?'再试一次':'看答案','link');
 if(s.extra&&n===2)h+=[7,8].map((i,k)=>'<div class="aside compare"><div class="row">'+(s['cmp'+k]?'<b>第 '+(k+1)+' 句</b>':playButton(i,'第 '+(k+1)+' 句'))+btn('cmp'+k,s['cmp'+k]?'收起':'听完看答案','link','aria-expanded="'+!!s['cmp'+k]+'"')+'</div>'+(s['cmp'+k]?reveal(i,k?'为什么 · 原因':'在哪儿 · 场所',true):'')+'</div>').join('');
 if(tomorrow&&n===1&&!second)return h+actions(btn('second','换条件，改成接受'+icon('right'),'primary'));
 if(listening&&!s.last)return h+actions(btn('last','只看中文说整句','primary'));
 return h+grade()
}
function say(i){
 return bar('先自己说','只看中文说整句',false)+'<div class="listen"><h2>'+lines[i][2]+'</h2><p>先完整说一遍，再核对日语。</p></div>'+(s.show?reveal(i)+'<div class="aux">'+mask()+'</div>'+grade():actions(btn('reveal','我说好了，揭晓','primary')))
}
function reviewView(){
 const [question,choices,correct,why]=reviews[n];
 if(s.phase===0)return bar('第 1 步 · 听辨','先听日语猜意思',false)+(s.show?'':listen('这句话是什么意思？'))+(s.show?reveal(n)+actions(btn('phase','换个情境选说法'+icon('right'),'primary')):actions(btn('reveal','揭晓字幕和意思','primary')));
 if(s.phase===1)return bar('第 2 步 · 选择','换个情境选说法',false)+'<div class="prompt">'+question+'</div>'+choices.map((item,i)=>{const answer=btn('choose'+i,(i?'B':'A')+'<span lang="ja">'+rubyText(item)+'</span>','choice '+(s.choice===i&&correct!==i?'wrong':''),'aria-pressed="'+(s.choice===i)+'"');return n===3?answer:spoken(clips.indexOf(item),answer,'option'+i+'-','选项 '+(i?'B':'A'))}).join('')+(s.choice<0?'':'<div class="response '+(s.choice===correct?'':'bad')+'">'+(s.choice===correct?'选对了。':'再想一下。')+quotedJapanese(why)+'</div>')+(s.choice===correct?actions(btn('phase','只看中文说整句'+icon('right'),'primary')):'');
 return say(n)
}
function summary(){
 const a=marks[mode],done=a.filter(Boolean).length, retry=a.filter(x=>x==='retry').length;
 return '<div class="outcome">'+art(-1)+'<h2>'+tabs[mode]+' · 已练 '+done+' / '+count()+'</h2><p style="margin-top:9px">'+(retry?retry+' 项明天再试，其余按间隔复习。':'这一轮已完成。')+'</p></div>'+actions(btn('closeEnd','回语法本','outline')+btn('again','再练一轮','primary'))
}
// 详情覆盖当前视图，不重绘下层卡片。退出时沿用原来的 DOM、滚动位置和进度。
const detail=$('#detail');
let detailOpener=null;
function detailLink(point,fromCard=false){
 const name='查看第'+point+'点详情';
 return btn((fromCard?'rule':'detail')+point,'<span>详情</span>','detail-link',
  'aria-label="'+name+'" aria-haspopup="dialog" aria-controls="detail" aria-expanded="false"');
}
function escapeText(value){
 return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}
function detailRuby([word,kana]){
 if(!kana)return escapeText(word);
 // 保留本课同字异读。拆开「買い物」「間に合いません」「読み方」中的假名。
 const split={'買い物':[['買','か'],['い'],['物','もの']],
  '間に合いません':[['間','ま'],['に'],['合','あ'],['いません']],
  '読み方':[['読','よ'],['み'],['方','かた']]};
 if(split[word])return split[word].map(detailRuby).join('');
 let start=0,end=word.length;
 while(start<end&&word[start]===kana[start])start++;
 while(end>start&&word[end-1]===kana[kana.length-word.length+end-1])end--;
 if(start===end)return escapeText(word);
 const base=word.slice(start,end), rt=kana.slice(start,kana.length-word.length+end);
 return escapeText(word.slice(0,start))+'<ruby>'+escapeText(base)+'<rt>'+escapeText(rt)+'</rt></ruby>'+escapeText(word.slice(end));
}
function detailProse(text){
 const jpWords={英語:'えいご',僕:'ぼく',協力:'きょうりょく',助:'たす',願:'ねが',後:'あと',最後:'さいご'};
 const insert=jp=>jp.replace(/英語|僕|協力|助|願|最後|後/g,w=>'<ruby lang="ja">'+w+'<rt>'+jpWords[w]+'</rt></ruby>');
 return escapeText(text).replace(/僕も協力しますよ。|英語なら|協力します|助かります|お願いします|その後|最後に/g,insert);
}
function detailExample(e){
 const id=clips.indexOf(e.text);
 const speaker=e.speaker?'<span class="speaker-name">'+escapeText(e.speaker)+'</span>':'';
 const audio=voiceBtn(id,'detail'+e.seq+'-','教材例句 '+escapeText(e.text));
 return '<div class="detail-example" data-seq="'+e.seq+'">'+speaker+'<div class="detail-copy">'+
  '<p class="detail-ja" lang="ja">'+e.ruby.map(detailRuby).join('')+'</p>'+
  '<p class="detail-zh">'+escapeText(e.translation)+'</p></div>'+audio+'</div>';
}
function openDetail(opener,point){
 const p=lessonPoints.find(row=>row.seq===point);
 const content=p.body.map(b=>{
  if(b.type==='ex')return detailExample(p.examples.find(e=>e.seq===b.seq));
  const heading=/^（[１２３]）/.test(b.text);
  return heading?'<h3 class="detail-text">'+detailProse(b.text)+'</h3>':'<p class="detail-text">'+detailProse(b.text)+'</p>';
 }).join('');
 detailOpener=opener;
 opener.setAttribute('aria-expanded','true');
 live('');
 detail.innerHTML='<div class="detail-top"><b id="detail-context">'+icon('book')+'原语法本 · 第15课 · 第'+point+'点</b>'+
  btn('dismiss',icon('close'),'','aria-label="收起语法详情"')+'</div>'+
  '<div class="detail-body" tabindex="0" role="region" aria-label="教材正文与例句">'+
  '<div class="detail-type">'+(p.section==='grammar'?'语法解释':'表达扩展')+'</div>'+
  '<h2 id="detail-title">'+escapeText(p.pattern)+'</h2>'+
  '<p class="detail-count">'+p.examples.length+' 条例句 · 全部可听</p>'+
  '<div class="detail-paper">'+(p.formation?'<p class="formation">接续　'+escapeText(p.formation)+'</p>':'')+content+'</div></div>'+
  '<div class="detail-foot">'+btn('returnDetail',icon('left')+(mode?'返回记忆卡':'返回语法本'),mode?'primary':'mint')+'</div>';
 detail.hidden=false;
 detail.querySelector('[data-act=dismiss]').focus({preventScroll:true});
 for(const el of [$('nav'),$('#shade'),$('#lesson')])el.inert=true;
}
function closeDetail(){
 stopVoice();
 detail.hidden=true;
 detail.replaceChildren();
 $('nav').inert=$('#shade').inert=false;
 $('#lesson').inert=!!mode;
 detailOpener.setAttribute('aria-expanded','false');
 detailOpener.focus({preventScroll:true});
 detailOpener=null;
}
function render(keep=false){
 stopVoice();
 const total=count(),end=n===total,old=$('.scroll')?.scrollTop||0;
 const html=end?summary():mode===2?reviewView():s.last?say(9):learnView();
 $('#sheet').innerHTML='<div class="top"><div><b>'+icon('card')+['','语法新学','今天复习','隔天再试'][mode]+'</b><small>第 '+Math.min(n+1,total)+' / '+total+(mode===2?' 句':' 张')+'</small></div>'+(end?'':detailLink((mode===2?[6,7,7,2]:[6,7,2])[n],true))+btn('close',icon('close'),'','aria-label="关闭记忆卡"')+'</div><div class="meter">'+Array.from({length:total},(_,k)=>'<i class="'+(k<=n?'on':'')+'"></i>').join('')+'</div><div class="scroll" tabindex="-1" aria-live="polite">'+html+'</div>'+(end?'':'<div class="controls">'+btn('prev',icon('left')+'上一'+(mode===2?'句':'张'))+'<small>日语朗读 · 离线</small>'+btn('next','下一'+(mode===2?'句':'张')+icon('right'))+'</div>');
 if(keep)$('.scroll').scrollTop=old;
}
function act(b){
 const a=b.dataset.act,k=Number(a.slice(-1));
 if(a.startsWith('play-'))return speak(b);
 stopVoice();
 if(a==='dismiss'||a==='returnDetail')return closeDetail();
 if(a.startsWith('detail')||a.startsWith('rule'))return openDetail(b,k);
 if(a==='reset'){reset();live('已重置原型');return}
 if(a.startsWith('open')){
 const el=$('#ex'+k);el.hidden=!el.hidden;b.setAttribute('aria-expanded',!el.hidden);
 if(!el.hidden)el.closest('article').scrollIntoView({block:'nearest'});return
 }
 if(a.startsWith('view')||a.startsWith('learn')||a==='today'){
 opener=b;
 if(a==='today'){const m=marks[2].includes('')?2:marks[1].includes('')?1:2;if(!marks[m].includes(''))marks[m].fill('');go(m,marks[m].indexOf(''))}
 else if(a.startsWith('learn'))go(1,k);else go(k);return;
 }
 if(a==='again'){marks[mode].fill('');go(mode);return}
 if(a==='close'||a==='closeEnd')return go(0);
 if(a==='prev'||a==='next')return go(mode,(n+(a==='prev'?-1:1)+count())%count());
 if(a.startsWith('rate')){
 const retry=k!==0||s.miss;marks[mode][n]=retry?'retry':'ok';
 let next=marks[mode].findIndex((v,i)=>i>n&&!v);if(next<0)next=marks[mode].indexOf('');
 go(mode,next<0?count():next);live(retry?'已记下，明天再试':mode===1?'记住了，明天复习':'说出来了，间隔复习');return;
 }
 if(a==='hint'){s.hint=(s.hint+1)%3;s.miss=true}
 if(a==='sub')s.sub=!s.sub;
 if(a==='mask')s.hide=!s.hide;
 if(a==='reveal')s.show=true;
 if(a==='extra'){s.extra=!s.extra;s.alt=s.hide=s.cmp0=s.cmp1=false}
 if(a==='alt'||a.startsWith('cmp'))s[a]=!s[a];
 if(a==='second'||a==='last'){s[a]=true;s.show=s.hide=s.sub=false;s.hint=0}
 if(a==='phase'){s.phase++;s.show=false}
 if(a.startsWith('choose')){s.choice=k;if(k!==reviews[n][2])s.miss=true}
 render(!['phase','second','last','reveal'].includes(a));
 if(a==='hint')$('.scroll').scrollTop=$('.scroll').scrollHeight;
 if(a==='extra')$('.scroll').scrollTop=0;
}
document.addEventListener('click',e=>{
 if(e.target===$('#shade')){go(0);return}
 const b=e.target.closest('button');if(!b)return;
 const key=b.dataset.act;act(b);
 if(mode&&!['dismiss','returnDetail'].includes(key)&&e.detail===0&&!b.isConnected)($('[data-act="'+key+'"]')||$('.scroll')).focus({preventScroll:true});
});
document.addEventListener('keydown',e=>{
 if(detail.hidden){if(e.key==='Escape'&&mode)go(0);return}
 if(e.key==='Escape'){e.preventDefault();closeDetail()}
 if(e.key==='Tab'){
  const first=detail.querySelector('[data-act=dismiss]'),last=detail.querySelector('[data-act=returnDetail]');
  if((e.shiftKey&&document.activeElement===first)||(!e.shiftKey&&document.activeElement===last)){
   e.preventDefault();(e.shiftKey?last:first).focus();
  }
 }
});
reset();