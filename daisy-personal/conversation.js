'use strict';

const {silenceCheck,SILENCE_MS}=require('../daisy-email/conversation');
const {spanish}=require('../program-policy');

function messageLanguage(message){
  return spanish(message)||/\b(?:te extraño|muchos besos|quiero verte|eres muy bonita|invitarte|encantaría)\b/iu.test(message)?'Spanish':'English';
}

function createConversation({interpret,say,finish,note,confirmMessage,listen=()=>true}){
  let stage='closing', clarified=false;
  const prompt=()=>stage==='message'?'tell':'clarify';
  function end(reason,source,confirmation){
    stage='done';
    finish(reason,source,confirmation);
  }
  function unclear(source){
    if(!clarified){
      clarified=true;
      say([prompt()],source);
      return;
    }
    note('Could not clarify whether the caller had anything to add.');
    end('Unable to clarify',source);
  }
  async function heard(raw,source){
    const text=String(raw||'').trim();
    if(!text||stage==='done'||!listen())return {ignored:true};
    let decision;
    try{decision=await interpret({stage,text});}
    catch{if(listen())unclear(source);return {ignored:false};}
    if(!listen()||decision.noise)return {ignored:true};
    if(decision.terminate){end('Caller ended the conversation',source);return decision;}
    if(decision.checking_connection){
      say([prompt()],source);
      return decision;
    }
    if(decision.message_for_doug){
      note(text);
      const confirmation=await confirmMessage(text,decision).catch(()=>null);
      if(listen())end('Message recorded',source,confirmation);
      return decision;
    }
    if(decision.answer==='NO'){end('Caller had nothing else to add',source);return decision;}
    if(stage==='closing'&&decision.answer==='YES'){
      stage='message';clarified=false;say(['tell'],source);
      return decision;
    }
    unclear(source);
    return decision;
  }
  return {heard};
}
module.exports={createConversation,silenceCheck,SILENCE_MS,messageLanguage};
