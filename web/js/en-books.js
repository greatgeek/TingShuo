'use strict';
EnglishPlus.register(({add,b,row,card,hint,field,get,save,mine,state,media,go,draw,screens,commands,parts,handle})=>{
  add('books','生词本','多本分类 · 搭配与例句连听','home-nb-btn',false);
  const forms={weak:['grabbed · grabbing','was / were out of','corner stores','picked up · picking up','loaves'],link:['got off · getting off','介词短语','hung on · hanging on','exits','pulled up · pulling up'],plans:['was / were on for','came up · come up','pushed back','shows','grabbed a bite','on my / our way']};
  let dir=0;
  const keys=()=>Object.keys(mine()).filter(k=>k.startsWith('book:'));
  const select=()=>get(state().arg);
  parts.create=async book=>{
    const id='book:'+crypto.randomUUID();
    await save(id,book);dir=0;go('book',id);
  };
  parts.books=()=>row(b('go','管理词本与目录','books'));
  screens.books=()=>card('英语生词本',row(b('default','我的生词与课程词汇'),b('defaultPlay','▶ 全部连听'),b('stop','停止'))+
    field('en-name','新词本名称')+b('make','新建词本','',true))+
    keys().map(k=>card(get(k).name,hint(`${get(k).dirs.length} 个目录 · ${mine()[k].shared?'已共享':'仅自己可见'}`)+b('book','打开',k))).join('');
  commands.default=()=>handle('view','words');
  commands.defaultPlay=()=>chain(state().state.items.filter(x=>x.kind==='word').map(x=>x.item));
  commands.make=()=>{const name=$('en-name').value.trim();if(name)return parts.create({name,dirs:[{name:'默认目录',words:[]}]});toast('请输入名称')};
  commands.book=k=>{dir=0;go('book',k)};
  commands.dir=n=>{dir=+n;draw(false)};
  async function edit(fn){
    const k=state().arg,copy=structuredClone(select());
    fn(copy);
    await save(k,copy,mine()[k].shared&&copy.dirs.some(d=>d.words.length));
    draw(false);
  }
  commands.folder=async()=>{
    const name=$('en-dir').value.trim();
    if(!name)return toast('请输入目录名称');
    await edit(book=>book.dirs.push({name,words:[]}));
    dir=select().dirs.length-1;draw(false);
  };
  commands.put=key=>edit(book=>{
    const words=book.dirs[dir].words,i=words.indexOf(key);
    if(i<0)words.push(key);else words.splice(i,1);
  });
  function chain(ids){
    if(!ids.length)return toast('请先添加生词');
    media.play(ids.flatMap(id=>[id,id.replace('-w','-x')]));
  }
  commands.chain=()=>chain(select().dirs[dir].words);
  parts.form=key=>{const [id,i]=key.split('-w');return hint('词形与用法 · '+(forms[id]?.[i]||'见原句'))};
  screens.book=k=>{
    const book=get(k),d=book.dirs[dir];
    return card(book.name,row(...book.dirs.map((v,i)=>b('dir',esc(v.name),i,i===dir)))+
      row(field('en-dir','新目录名称'),b('folder','添加目录'))+
      row(b('chain','单词与例句连听','',true),b('stop','停止'))+(parts.share?.(k)||''))+
      card('选择词汇',hint('点选添加，再点移出当前目录。')+row(...Object.entries(state().index).filter(([k,w])=>w.example).map(([k,w])=>b('put',esc(w.text),k,d.words.includes(k)))))+
      d.words.map(key=>{
        const w=state().index[key];
        return card(w.text,hint(`${w.ipa} · ${w.zh}`)+parts.form(key)+`<h3>${esc(w.pair)}</h3>`+hint(w.example)+hint(w.translation)+row(b('word','查看与问词',key),b('play','▶ 例句',key.replace('-w','-x'))));
      }).join('');
  };
});
