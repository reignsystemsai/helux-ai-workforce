'use strict';

const {silenceCheck,SILENCE_MS}=require('../daisy-email/conversation');
const {spanish}=require('../program-policy');

const REACTION_WAIT_MS=4000;
const CONTINUATION_WAIT_MS=3000;

function messageLanguage(message){
  return spanish(message)||/\b(?:te extraño|muchos besos|quiero verte|eres muy bonita|invitarte|encantaría)\b/iu.test(message)?'Spanish':'English';
}

function createConversation({interpret,say,finish,note,confirmMessage,listen=()=>true,setTimer=setTimeout,clearTimer=clearTimeout,now=Date.now}){
  let stage='opening', clarified=false, speaking=false, generation=0;
  let reactionTimer, continuationTimer, partial='';
  const prompt=()=>stage==='message'?'tell':'clarify';

  function clearReaction(){clearTimer(reactionTimer);reactionTimer=undefined;}
  function clearContinuation(){clearTimer(continuationTimer);continuationTimer=undefined;}
  function closeQuestion(source){
    if(stage!=='reaction'||speaking||!listen())return;
    clearReaction();
    stage='closing';
    say(['closing'],source);
  }
  function armReaction(){
    clearReaction();
    if(stage==='reaction'&&!speaking&&!partial&&listen())reactionTimer=setTimer(()=>closeQuestion(null),REACTION_WAIT_MS);
  }
  function relayPlayed(){
    if(stage!=='opening')return;
    stage='reaction';
    armReaction();
  }
  function speechStarted(){
    speaking=true;
    generation++;
    clearReaction();
    clearContinuation();
  }
  function speechStopped(){speaking=false;}
  function end(reason,source,confirmation){
    stage='done';
    clearReaction();
    clearContinuation();
    finish(reason,source,confirmation);
  }
  function unclear(source){
    if(!clarified){
      clarified=true;
      say([prompt()],source);
      return;
    }
    end('Unable to clarify',source);
  }
  function hold(text,source){
    partial=text;
    clearContinuation();
    if(speaking)return;
    const spent=source?.at===undefined?0:now()-source.at;
    continuationTimer=setTimer(()=>{
      partial='';
      if(stage==='reaction')closeQuestion(null);
    },Math.max(0,CONTINUATION_WAIT_MS-spent));
  }
  function noTranscript(source){
    if(partial)hold(partial,source);
    else if(stage==='opening'&&!speaking&&listen())say(['message'],null);
    else armReaction();
  }
  function turnShape(text){
    return text.toLowerCase().replace(/[\s,.!?…]+/gu,' ').trim();
  }
  async function heard(raw,source){
    const part=String(raw||'').trim();
    if(!part||stage==='done'||!listen())return {ignored:true};
    clearReaction();
    clearContinuation();
    const text=[partial,part].filter(Boolean).join(' ');
    partial='';
    const current=source?.generation??generation;
    const shape=turnShape(text);
    if(speaking||generation!==current||
      /^(?:(?:um+|uh+|well) )?(?:how about|tell him|tell doug|i was going to|i wanted to)$/.test(shape)||
      /^(?:um+|uh+|well)$/.test(shape)){
      hold(text,source);
      return {ignored:true};
    }
    if(/^o+k(?:ay)?$/.test(shape)){
      if(stage==='reaction')closeQuestion(source);
      else if(stage==='opening')say(['message'],source);
      return {ignored:true};
    }
    let decision;
    try{decision=await interpret({stage:stage==='opening'?'reaction':stage,text});}
    catch{
      if(!listen())return {ignored:true};
      if(speaking||generation!==current){hold(text,source);return {ignored:true};}
      if(stage==='reaction')armReaction();
      else if(stage==='opening')say(['message'],source);
      return {ignored:true};
    }
    if(!listen())return {ignored:true};
    if(speaking||generation!==current||decision.unfinished){hold(text,source);return {ignored:true};}
    if(decision.terminate){end('Caller ended the conversation',source);return decision;}
    if(stage==='opening'){say(['message'],source);return decision;}
    if(decision.message_for_doug){
      const confirmation=await confirmMessage(text,decision).catch(()=>null);
      if(!listen())return {ignored:true};
      if(speaking||generation!==current){hold(text,source);return {ignored:true};}
      note(text);
      end('Message recorded',source,confirmation);
      return decision;
    }
    if(stage==='reaction'){
      if(decision.noise||decision.checking_connection)armReaction();
      else closeQuestion(source);
      return decision;
    }
    if(decision.noise)return {ignored:true};
    if(decision.checking_connection){say([prompt()],source);return decision;}
    if(decision.answer==='NO'){end('Caller had nothing else to add',source);return decision;}
    if(stage==='closing'&&decision.answer==='YES'){
      stage='message';clarified=false;say(['tell'],source);
      return decision;
    }
    unclear(source);
    return decision;
  }
  return {heard,relayPlayed,beginClosing(source){stage='reaction';closeQuestion(source);},speechStarted,speechStopped,noTranscript,stage:()=>stage,waitingForContinuation:()=>!!partial,dispose(){clearReaction();clearContinuation();}};
}
module.exports={createConversation,silenceCheck,SILENCE_MS,messageLanguage,REACTION_WAIT_MS,CONTINUATION_WAIT_MS};
