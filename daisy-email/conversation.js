'use strict';

const SILENCE_MS=6000;
const RECEIPT_SILENCE_MS=20000;
const ENDS_WITH_ADDRESS=/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
function createConversation({address,lines,interpret,say,send,receipt,note,finish,confirmMessage=async()=>null,prepareReadback,readbackPlayed,runSend=operation=>operation(),listen=()=>true}){
  let stage='confirm', question='question', clarified=false, corrected, readback, awaitingPresence=false, presenceStage;
  const briefQuestion=()=>stage==='readback'?readback:stage==='confirm'?'confirmSimple':stage==='receipt'?'receipt':question;
  function close(clip,source){
    stage='closing';question='closing';clarified=false;
    say([clip],source);
  }
  function unclear(source){
    if(!clarified){clarified=true;say([briefQuestion()],source);return;}
    note('Could not confirm '+({confirm:'the email address',readback:'the email address',address:'the email address',receipt:'whether the email arrived',closing:'whether anything else was needed',message:'the message'}[stage]||'the response')+'.');
    if(stage==='closing'||stage==='message'){stage='done';finish('Unable to clarify the caller’s closing response',source);return;}
    close('closing',source);
  }
  function askPresence(){
    if(stage==='done'||stage==='sending'||presenceStage===stage)return;
    awaitingPresence=true;
    presenceStage=stage;
    say(['silence']);
  }
  async function heard(value,source){
    const text=String(value||'').trim();
    if(!text||stage==='done'||!listen())return {ignored:true};
    const previous=stage;
    if(stage==='sending')return {ignored:true};
    const pendingDecision=interpret({stage,question:lines[question],text});
    const pendingConfirmation=['closing','message'].includes(stage)
      ? pendingDecision.then(decision=>decision.message_for_doug ? confirmMessage(text,decision) : null).catch(()=>null)
      : Promise.resolve(null);
    let decision;
    try{decision=await pendingDecision;}catch{unclear(source);return {ignored:false};}
    if(!listen()||stage!==previous)return {ignored:true};
    if(decision.noise)return {ignored:true};
    if(decision.terminate){stage='done';finish('Caller ended the conversation',source);return decision;}
    const wasPresence=awaitingPresence;
    awaitingPresence=false;
    if(decision.checking_connection||(wasPresence&&!decision.address&&!(stage==='receipt'&&decision.explicit_receipt))){
      say([briefQuestion()],source);
      return decision;
    }
    const supplied=String(decision.address||'').toLowerCase().trim();
    if((stage==='confirm'||stage==='readback'||stage==='address')&&ENDS_WITH_ADDRESS.test(supplied)){
      clarified=false;
      try{
        readback=await prepareReadback(supplied);
        if(!listen())return {ignored:true};
        corrected=supplied;
        stage='readback';question='question';
        say([readback],source);
      }catch{
        note('Could not prepare or authorize the corrected email address.');
        close('mismatch',source);
      }
      return decision;
    }
    if(decision.answer==='OTHER-QUESTION'){
      if(clarified){unclear(source);return decision;}
      clarified=true;say([briefQuestion()],source);return decision;
    }
    if(stage==='sending')return decision;
    if((stage==='closing'||stage==='message')&&decision.message_for_doug){
      note(text);
      stage='done';
      const confirmation=await pendingConfirmation;
      if(listen())finish('Message recorded',source,confirmation);
      return decision;
    }
    if(stage==='confirm'||stage==='readback'){
      if(decision.answer==='YES'){
        const playedAt=stage==='readback'?readbackPlayed(readback):undefined;
        if(stage==='readback'&&(!playedAt||playedAt>(source?.at||Date.now()))){unclear(source);return decision;}
        const confirmation=corrected&&corrected!==address?{played_at:playedAt,confirmed_at:Date.now()}:undefined;
        stage='sending';question='working';clarified=false;say(['working'],source);
        await runSend(async()=>{
          try{await send(corrected||address,confirmation);if(listen()){stage='receipt';question='receipt';say(['sent'],source);}}
          catch{if(listen())close('failed',source);}
        });
        return decision;
      }
      if(decision.answer==='NO'){
        corrected=undefined;readback=undefined;stage='address';question='requestAddress';clarified=false;say(['requestAddress'],source);return decision;
      }
    }
    if(stage==='receipt'){
      if(decision.answer==='YES'){receipt(true);close('got',source);return decision;}
      if(decision.answer==='NO'){receipt(false);close('notReceived',source);return decision;}
    }
    if(stage==='closing'){
      if(decision.answer==='NO'){stage='done';finish('Caller had nothing else to add',source);return decision;}
      if(decision.answer==='YES'){stage='message';question='tell';clarified=false;say(['tell'],source);return decision;}
    }
    unclear(source);return decision;
  }
  return {heard,askPresence,stage:()=>stage};
}

function silenceCheck({speak,setTimer=setTimeout,clearTimer=clearTimeout}){
  let timer;
  function cancel(){if(timer!==undefined)clearTimer(timer);timer=undefined;}
  return {cancel,arm(delay=SILENCE_MS){cancel();timer=setTimer(()=>{timer=undefined;speak();},delay);}};
}
module.exports={createConversation,silenceCheck,SILENCE_MS,RECEIPT_SILENCE_MS};
