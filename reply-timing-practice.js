'use strict';

const {EventEmitter}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');

const cases={
  personal:[
    ['Thanks.','No thanks.'],
    ['Okay.','Tell Doug I love him.'],
    ['Thanks.','Tell Doug I like Oreo cookies.'],
    ['Okay.','Tell Doug I will call him tomorrow.'],
    ['Thanks.','No, that covers it.'],
    ['Okay.','Tell Doug the paperwork is ready.'],
    ['Thanks.','Nothing else.'],
    ['Okay.','Tell Doug I sent the deposit today.'],
    ['Thanks.','Tell Doug I can meet at two.'],
    ['Okay.','No thanks.'],
  ],
  email:[
    ['Yes.','I got it.','No thanks.'],
    ['Yes.','It came.','Tell Doug I love him.'],
    ['Yes.','It arrived.','No thanks.'],
    ['Yes.','I got it.','Tell Doug I like Oreo cookies.'],
    ['Yes.','I do not see it yet.','No thanks.'],
    ['Yes.','It came.','Nothing else.'],
    ['Yes.','It arrived.','Tell Doug the paperwork is ready.'],
    ['Yes.','I got it.','No, that covers it.'],
    ['Yes.','I do not see it yet.','Nothing else.'],
    ['Yes.','It came.','Tell Doug I can meet at two.'],
  ],
  text:[
    ['Yes.','I got it.','No thanks.'],
    ['Yes.','It came.','Tell Doug I love him.'],
    ['Yes.','It arrived.','No thanks.'],
    ['Yes.','I got it.','Tell Doug I like Oreo cookies.'],
    ['Yes.','I do not see it yet.','No thanks.'],
    ['Yes.','It came.','Nothing else.'],
    ['Yes.','It arrived.','Tell Doug the paperwork is ready.'],
    ['Yes.','I got it.','No, that covers it.'],
    ['Yes.','I do not see it yet.','Nothing else.'],
    ['Yes.','It came.','Tell Doug I can meet at two.'],
  ],
};

function voicedEnd(data){
  for(let i=data.length-1;i>=0;i--){
    const byte=(~data[i])&127;
    const amplitude=((132+((byte&15)<<3))<<((byte>>4)&7))-132;
    if(amplitude>350)return data.subarray(0,i+1);
  }
  throw Error('Practice caller audio was silent');
}

function capturePlayback(turns,output){
  const events=new EventEmitter();
  events.readyState=1;
  let firstFrame, ended=false;
  const inject=value=>events.emit('message',JSON.stringify(value));
  events.send=body=>{
    const value=JSON.parse(body);
    if(value.event==='media'){
      if(firstFrame===undefined)firstFrame=performance.now();
    }else if(value.event==='mark'){
      if(value.mark.name===output.markPrefix||value.mark.name.startsWith(output.markPrefix)){
        const first=firstFrame;
        firstFrame=undefined;
        output.markCount++;
        if(output.turnStart!==undefined&&first!==undefined){
          turns.push(Math.round(first-output.turnStart));
          output.turnStart=undefined;
        }
      }
      setImmediate(()=>{if(!ended)inject({event:'mark',mark:value.mark});});
    }
  };
  events.close=()=>{if(!ended){ended=true;events.readyState=3;events.emit('close');}};
  return {socket:events,inject,close:events.close};
}

async function waitUntil(predicate,label){
  for(let i=0;i<400;i++){
    if(predicate())return;
    await delay(20);
  }
  throw Error('Practice timed out waiting for '+label);
}

async function runReplyTiming({section,fixture,attach,synthesize}){
  const scenarios=cases[section], callerAudio=new Map();
  const sources=[...new Set(scenarios.flat())];
  for(let offset=0;offset<sources.length;offset+=3){
    await Promise.all(sources.slice(offset,offset+3).map(async line=>{
      callerAudio.set(line,voicedEnd(Buffer.from(await synthesize(line),'base64')));
    }));
  }
  async function run(lines,index){
    const turns=[];
    let ended=false;
    const state={markCount:0,markPrefix:section+'-playback-'};
    const {socket,inject,close}=capturePlayback(turns,state);
    const sendMedia=chunk=>inject({event:'media',media:{payload:chunk.toString('base64')}});
    const simulation={fixture,ready:false,transcript:[],hangup:()=>{ended=true;close();}};
    attach(socket,simulation);
    try{
      inject({event:'start',start:{streamSid:'synthetic-reply-timing',customParameters:{}}});
      await waitUntil(()=>state.markCount>=(section==='personal'?2:1)&&simulation.ready,'initial audio and transcription');
      for(let turn=0;turn<lines.length;turn++){
        const line=lines[turn], audio=callerAudio.get(line);
        const prior=state.markCount;
        for(let i=0;i<audio.length;i+=160){
          sendMedia(audio.subarray(i,i+160));
          if(i+160<audio.length)await delay(20);
        }
        state.turnStart=performance.now();
        const silence=Buffer.alloc(160,255);
        for(let frame=0;frame<48&&state.turnStart!==undefined;frame++){
          sendMedia(silence);await delay(20);
        }
        await waitUntil(()=>state.turnStart===undefined,'first reply after '+line);
        if(turn===0&&section!=='personal')await waitUntil(()=>state.markCount>=prior+2,'mock send confirmation');
      }
      await waitUntil(()=>ended,'goodbye playback');
      return {run:index+1,turns_ms:turns,expected:lines.length,pass:turns.length===lines.length};
    }catch(error){
      return {run:index+1,turns_ms:turns,expected:lines.length,pass:false,error:error.message,transcript:simulation.transcript};
    }finally{close();}
  }
  const rows=[];
  for(let offset=0;offset<scenarios.length;offset+=2){
    rows.push(...await Promise.all(scenarios.slice(offset,offset+2).map((scenario,i)=>run(scenario,offset+i))));
  }
  return rows;
}
module.exports={runReplyTiming};
