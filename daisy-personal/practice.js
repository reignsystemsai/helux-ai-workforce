'use strict';

const {createConversation,REACTION_WAIT_MS,CONTINUATION_WAIT_MS}=require('./conversation');
const {createGoodbyePlayback}=require('../goodbye-playback');
const {repeatBack}=require('../repeat-back');

const cases=[
  ['Relay pause before any reaction',[3999,'quiet','Okay','No'],['closing','goodbye','hangup']],
  ['Four seconds of silence opens closing',[3999,'quiet',1,'No'],['closing','goodbye','hangup']],
  ['“Okay” at closing gets no repeated question',[4000,'Okay','No'],['closing','goodbye','hangup']],
  ['Short reaction followed by a real message',['Okay','Tell him I like Oreo cookies.'],['closing','confirmation','goodbye','hangup'],'Tell him I like Oreo cookies.'],
  ['“How about” held before completion',[4000,'How about',2000,'meeting at two at the café?'],['closing','confirmation','goodbye','hangup'],'How about meeting at two at the café?'],
  ['“Well” held before a refusal',[4000,'Well',2000,'no, that covers it'],['closing','goodbye','hangup']],
  ['“Um, tell him” held before the message',[4000,'Um, tell him',2000,'I sent the deposit this morning.'],['closing','confirmation','goodbye','hangup'],'Um, tell him I sent the deposit this morning.'],
  ['Unfinished reaction gets three seconds',[3500,'How about',2999,'quiet',1,'No'],['closing','goodbye','hangup']],
  ['Unfinished closing reply expires quietly',[4000,'How about',3000,'No'],['closing','goodbye','hangup']],
  ['Speech during the reaction pause',[3999,'start',2000,'quiet','No thanks'],['closing']],
  ['Polite refusal at closing',[4000,'No thanks, that covers it'],['closing','goodbye','hangup']],
  ['Clear goodbye after relay',['Thanks, goodbye'],['goodbye','hangup']],
  ['Spanish reaction and decline',['Entendido, gracias','No, nada más'],['closing','goodbye','hangup']],
  ['Spanish note at closing',[4000,'Dile a Doug que nos vemos a las dos en el café'],['closing','confirmation','goodbye','hangup'],'Dile a Doug que nos vemos a las dos en el café'],
  ['Yes followed by a note',[4000,'Yes','Tell Doug the paperwork is ready.'],['closing','tell','confirmation','goodbye','hangup'],'Tell Doug the paperwork is ready.'],
  ['Note volunteered during reaction',['Tell Doug the papers arrived.'],['confirmation','goodbye','hangup'],'Tell Doug the papers arrived.'],
  ['Connection check at closing',[4000,'Hello?','No'],['closing','clarify','goodbye','hangup']],
  ['Stray name ignored',[4000,'Brett','No'],['closing','goodbye','hangup']],
  ['Clarify once, then end',[4000,'I’m not sure','I still can’t tell'],['closing','clarify','goodbye','hangup']],
  ['Playback mark before hang-up',[4000,'No'],['closing','goodbye','hangup']],
];

async function runPractice(interpret){
  async function run([name,inputs,expected,expectedNote]){
    const actions=[],notes=[];
    const timers=new Map();
    let clock=0,nextTimer=0,mark,played,valid=true;
    const setTimer=(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,at:clock+ms});return id;};
    const clearTimer=id=>timers.delete(id);
    function advance(ms){
      const end=clock+ms;
      for(;;){
        const next=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at)[0];
        if(!next||next[1].at>end)break;
        timers.delete(next[0]);clock=next[1].at;next[1].fn();
      }
      clock=end;
    }
    const playback=createGoodbyePlayback({
      sendMark:value=>{mark=value;},
      onPlayed:()=>{played=true;actions.push('hangup');},
      setTimer,clearTimer,now:()=>clock,
    });
    const call=createConversation({
      interpret,say:lines=>actions.push(...lines),
      note:line=>notes.push(line),
      confirmMessage:async(_text,decision)=>{
        const line=repeatBack(decision.short_message);
        if(name==='Short reaction followed by a real message')valid=valid&&line==='Got it, you like Oreo cookies.';
        return {line:'confirmation'};
      },
      finish:(_reason,_source,confirmation)=>{
        if(confirmation)actions.push('confirmation');
        actions.push('goodbye');
        playback.begin(1);playback.audio();playback.complete('completed');
        valid=valid&&!!mark&&!played&&!playback.acknowledge('irrelevant')&&playback.acknowledge(mark);
        advance(999);valid=valid&&!played;advance(1);
      },
      setTimer,clearTimer,now:()=>clock,
    });
    try{
      call.relayPlayed();
      valid=REACTION_WAIT_MS===4000&&CONTINUATION_WAIT_MS===3000&&actions.length===0;
      for(const input of inputs){
        if(typeof input==='number')advance(input);
        else if(input==='quiet')valid=valid&&actions.length===0;
        else if(input==='start')call.speechStarted();
        else{
          call.speechStarted();call.speechStopped();
          await call.heard(input,{at:clock});
        }
      }
      const pass=valid&&JSON.stringify(notes)===JSON.stringify(expectedNote?[expectedNote]:[])&&
        JSON.stringify(actions)===JSON.stringify(expected);
      return {name,pass,actions,...(!pass?{expected,notes,valid}:{} )};
    }catch(error){return {name,pass:false,error:error.message};}
    finally{call.dispose();}
  }
  const rows=[];
  for(let offset=0;offset<cases.length;offset+=4)rows.push(...await Promise.all(cases.slice(offset,offset+4).map(run)));
  return rows;
}
module.exports={runPractice};
