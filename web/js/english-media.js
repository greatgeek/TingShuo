'use strict';
const EnglishMedia = (()=>{
  const audio = new Audio();
  let cachedURL;
  let epoch=0, recorder, timer, replay, referenceURL, request, rate=1;
  const status = msg => { if ($('en-status')) $('en-status').textContent=msg; };
  function stopSound(){
    window.speechSynthesis?.cancel();
    ++epoch;
    audio.onended=audio.onerror=null;
    audio.pause();
    if(cachedURL)URL.revokeObjectURL(cachedURL);
    cachedURL=null;
    if(recorder){
      if(recorder.state!=='inactive')recorder.stop();
      recorder.stream.getTracks().forEach(t=>t.stop());
      recorder=null;
    }
    clearTimeout(timer);
    if($('en-record')) $('en-record').textContent='开始录音';
    status('');
  }
  function stop(){
    stopSound();
    request?.abort();
    if(replay) URL.revokeObjectURL(replay);
    replay=null;
    if(referenceURL)URL.revokeObjectURL(referenceURL);
    referenceURL=null;
  }
  function play(ids,loop=false,done){
    stopSound();
    const ticket=epoch;
    let index=0;
    async function next(){
      if(ticket!==epoch)return;
      if(index===ids.length){
        if(!loop){status('播放结束');done?.();return;}
        index=0;
      }
      const id=ids[index++];
      status((loop?'循环中':'播放中')+(ids.length>1?` · ${index} / ${ids.length}`:''));
      if(cachedURL)URL.revokeObjectURL(cachedURL);
      cachedURL=null;
      const path=id.startsWith('blob:')?id:await EnglishCache.read(id);
      const cached=path!==id&&path.startsWith('blob:');
      if(ticket!==epoch){if(cached)URL.revokeObjectURL(path);return;}
      if(cached)cachedURL=path;
      audio.src=path;
      audio.playbackRate=rate;
      audio.onended=next;
      audio.onerror=()=>status('音频加载失败，请检查本地课程音频');
      audio.play().catch(()=>{if(ticket===epoch)status('播放失败，请重试');});
    }
    next();
  }
  async function record(){
    if(recorder){
      if(recorder.state==='recording')recorder.stop();
      return;
    }
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
      status('录音需要 HTTPS 或本机浏览器支持');return;
    }
    stop();
    const ticket=epoch;
    const btn=$('en-record'),out=$('en-transcript');
    $('en-replay').disabled=true;
    out.textContent='';
    let stream;
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(ticket!==epoch){stream.getTracks().forEach(t=>t.stop());return;}
      const rec=recorder=new MediaRecorder(stream),chunks=[];
      rec.ondataavailable=e=>chunks.push(e.data);
      rec.onstop=async()=>{
        stream.getTracks().forEach(t=>t.stop());
        if(ticket!==epoch)return;
        clearTimeout(timer);
        recorder=null;
        btn.textContent='重新录音';
        const blob=new Blob(chunks,{type:rec.mimeType});
        replay=URL.createObjectURL(blob);
        $('en-replay').disabled=false;
        status('');
        out.textContent='正在识别美式英语…';
        const controller=request=new AbortController();
        try{
          const body=await oralWav(blob);
          const r=await fetchAuth('/api/v1/speech/recognize?language=en-US',{method:'POST',headers:{'Content-Type':'audio/wav'},body,signal:controller.signal});
          if(!r.ok)throw Error();
          out.textContent='识别结果 · '+((await r.json()).text||'没听清，再试一次');
        }catch{out.textContent='暂时无法识别，仍可回放对比。';}
      };
      rec.start();
      status('录音中 · 最长 15 秒');
      btn.textContent='结束录音';
      timer=setTimeout(()=>{if(rec.state==='recording')rec.stop();},15000);
    }catch{
      stream?.getTracks().forEach(t=>t.stop());
      recorder=null;
      status('未能录音，请检查麦克风权限。');
    }
  }
  async function ask(line,word){
    const input=$('en-question'), answer=$('en-answer');
    if(!input.value.trim()){input.focus();return;}
    request?.abort();
    request=new AbortController();
    answer.textContent='正在分析…';
    try{
      const r=await fetchAuth('/api/v1/ai/ask',{method:'POST',headers:{'Content-Type':'application/json'},
        signal:request.signal,body:JSON.stringify({kind:'english',text:line.text,translation:line.zh,
          word:{surface:word?.text||''},question:input.value.trim()})});
      if(!r.ok)throw Error();
      const reader=r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer='',reply='';
      while(true){
        const chunk=await reader.read();
        if(chunk.done)break;
        const events=(buffer+chunk.value).split('\n\n');
        buffer=events.pop();
        for(const event of events){
          if(event.startsWith('event: error'))throw Error();
          if(!event.startsWith('event: text'))continue;
          reply+=JSON.parse(event.split('\ndata: ')[1]);
          answer.textContent=reply;
        }
      }
      if(!reply)throw Error();
    }catch(e){if(e.name!=='AbortError')answer.textContent='AI 暂时不可用，请稍后重试。';}
  }
  async function reference(track){
    stop();
    const token=epoch;
    const r=await fetchAuth('/api/v1/english/reference?track='+track);
    if(!r.ok)throw Error('请检查本地教材音频');
    const blob=await r.blob();
    if(token!==epoch)return;
    referenceURL=URL.createObjectURL(blob);
    play([referenceURL]);
  }
  return {stop,stopSound,play,record,ask,reference,replay:()=>replay&&play([replay]),
    setRate(x){rate=x;audio.playbackRate=x;},get rate(){return rate;}};
})();
