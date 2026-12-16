'use strict';

const {createConversation,REACTION_WAIT_MS,CONTINUATION_WAIT_MS}=require('./conversation');
const {createGoodbyePlayback}=require('../goodbye-playback');
const {personalRepeatBack}=require('./repeat-back');

const cases=[
  ['Reaction pause',[3999,'quiet','Okay','No'],['closing','goodbye','hangup']],
  ['Unfinished “How about…”',[4000,'How about',2000,'meeting at two at the café?'],['closing','confirmation','goodbye','hangup'],'How about meeting at two at the café?', /tell Doug .*(?:meet|meeting).*(?:two|2).*caf[eé]/iu],
  ['“Okay” at closing',[4000,'Okay','No'],['closing','goodbye','hangup']],
  ['Short reaction, then a message',['Okay','Tell him I like Oreo cookies.'],['closing','confirmation','goodbye','hangup'],'Tell him I like Oreo cookies.', "Got it, I'll tell Doug you like Oreo cookies."],
  ['Message for Doug with “him/he”',[4000,'Tell him I love him.'],['closing','confirmation','goodbye','hangup'],'Tell him I love him.', "Got it, I'll tell Doug you love him."],
  ['Spanish message',[4000,'Dile a Doug que lo quiero mucho.'],['closing','confirmation','goodbye','hangup'],'Dile a Doug que lo quiero mucho.', 'Entendido, le diré a Doug que lo quieres mucho.', 'Spanish'],
  ['Polite no',[4000,'No thanks, that covers it'],['closing','goodbye','hangup']],
  ['Clear goodbye',['Thanks, goodbye'],['goodbye','hangup']],
  ['Four seconds of silence',[3999,'quiet',1,'No'],['closing','goodbye','hangup']],
  ['Stray word',[4000,'Brett','No'],['closing','goodbye','hangup']],
];
const PRACTICE_COUNT=cases.length;

async function runPractice(interpret){
  async function run([name,inputs,expected,expectedNote,expectedLine,language]){
    const actions=[],notes=[];
    const timers=new Map();
    let clock=0,nextTimer=0,mark,played,repeatBackLine=null,valid=true;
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
        const line=personalRepeatBack(decision.short_message,language);
        return line?{line}:null;
      },
      finish:(_reason,_source,confirmation)=>{
        if(confirmation){actions.push('confirmation');repeatBackLine=confirmation.line;}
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
      const lineMatches=expectedLine instanceof RegExp?expectedLine.test(repeatBackLine||''):repeatBackLine===(expectedLine||null);
      const pass=valid&&lineMatches&&JSON.stringify(notes)===JSON.stringify(expectedNote?[expectedNote]:[])&&
        JSON.stringify(actions)===JSON.stringify(expected);
      return {name,pass,repeat_back_line:repeatBackLine,actions,...(!pass?{expected,notes,valid}:{} )};
    }catch(error){return {name,pass:false,error:error.message};}
    finally{call.dispose();}
  }
  const rows=[];
  for(let offset=0;offset<cases.length;offset+=2)rows.push(...await Promise.all(cases.slice(offset,offset+2).map(run)));
  return rows;
}
module.exports={runPractice,PRACTICE_COUNT};
