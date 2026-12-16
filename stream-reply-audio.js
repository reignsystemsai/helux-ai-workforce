'use strict';

function speechClip(line, options){
  return {line, stream: signal=>streamSpeech(line,{...options,signal})};
}

async function* streamSpeech(line,{key,voice,language,signal,fetcher=fetch}){
  const deadline=AbortSignal.timeout(10000);
  const response=await fetcher('https://api.openai.com/v1/audio/speech',{
    method:'POST',
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({
      model:'gpt-4o-mini-tts',voice,input:line,response_format:'pcm',
      instructions:'Read the input exactly, with warm, upbeat energy and natural vocal inflection. Speak '+language+'.',
    }),
    signal:signal?AbortSignal.any([signal,deadline]):deadline,
  });
  if(!response.ok||!response.body)throw Error('Reply audio generation failed');
  let remainder=Buffer.alloc(0), started=false;
  for await(const chunk of response.body){
    const pcm=Buffer.concat([remainder,Buffer.from(chunk)]);
    const length=pcm.length-pcm.length%6;
    remainder=pcm.subarray(length);
    const audio=Buffer.alloc(length/6);
    let written=0;
    for(let offset=0;offset<length;offset+=6){
      const value=Math.round((pcm.readInt16LE(offset)+pcm.readInt16LE(offset+2)+pcm.readInt16LE(offset+4))/3);
      if(!started&&Math.abs(value)<240)continue;
      started=true;
      const biased=Math.min(Math.abs(value),32635)+132;
      let exponent=7;
      for(let mask=0x4000;exponent>0&&!(biased&mask);mask>>=1)exponent--;
      audio[written++]=(~((value<0?128:0)|(exponent<<4)|((biased>>(exponent+3))&15)))&255;
    }
    if(written)yield audio.subarray(0,written).toString('base64');
  }
  if(!started)throw Error('Reply audio was silent');
}

function runBackground(tasks,operation){
  const task=Promise.resolve().then(operation);
  tasks.add(task);
  void task.finally(()=>tasks.delete(task)).catch(()=>{});
}
async function sendClip(clip,{send,signal,onFirst=()=>{}}){
  let started=false;
  function emit(payload){
    if(signal?.aborted)return;
    if(!started){onFirst();started=true;}
    send(payload);
  }
  if(clip.stream){
    for await(const payload of clip.stream(signal)){
      if(signal?.aborted)return false;
      emit(payload);
    }
  }else if(clip.audio)emit(clip.audio);
  return started;
}

module.exports={speechClip,runBackground,sendClip};
