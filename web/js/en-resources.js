'use strict';
EnglishPlus.register(({add,b,row,card,hint,state,mine,get,save,load,library,go,draw,screens,commands,parts})=>{
  add('resources','生词本资源','共享、关注与复制英语词本','home-nbres-btn',false);
  const find=id=>library().find(x=>x.id===id)?.data;
  parts.share=k=>hint('共享后，其他账号可查看词本名称、目录与词条。后续修改会同步。')+
    b('publish',mine()[k].shared?'取消共享':'共享这本词本',k);
  commands.publish=async k=>{
    await save(k,get(k),!mine()[k].shared);await load();draw(false);
  };
  commands.preview=id=>go('preview',id);
  commands.refresh=async()=>{await load();draw()};
  commands.follow=async id=>{
    const key='follow:'+id;
    await save(key,get(key)?null:true);draw(false);
  };
  commands.copy=id=>{
    const source=find(id);
    return parts.create({...source,name:Array.from(source.name).slice(0,35).join('')+' · 副本'});
  };
  screens.resources=()=>card('英语共享资源',hint('关注同步查看原本，复制后可独立编辑。')+row(b('refresh','刷新'),b('go','管理我的词本','books')))+
    (library().length?library().slice().sort((a,b)=>Number(!!get('follow:'+b.id))-Number(!!get('follow:'+a.id))).map(({id,data})=>
      card(data.name,hint(`${data.dirs.length} 个目录 · ${get('follow:'+id)?'已关注':'共享词本'}`)+b('preview','浏览',id))).join(''):
      card('还没有共享词本',hint('在我的词本里添加单词后即可共享。')));
  screens.preview=id=>{
    const book=find(id);
    if(!book)return card('已取消共享',b('back','返回'));
    return card(book.name,row(b('follow',get('follow:'+id)?'取消关注':'关注',id),b('copy','复制到我的生词本',id,true)))+
      book.dirs.map(d=>card(d.name,row(...d.words.map(k=>b('word',esc(stateWord(k)),k))))).join('');
  };
  function stateWord(k){return state().index[k].text}
});
