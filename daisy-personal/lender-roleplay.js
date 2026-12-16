'use strict';

const ownerPhone='+13055189384';
const opening="I'm calling about the Lopez file at 1452 Palm Avenue, set to close on the 30th.";
const questions=[
  'Has the appraisal come in, and did it come in at the $385,000 contract price?',
  'Is the loan clear to close, or are there any conditions still open?',
  "The inspection flagged the roof — will the lender need a repair or a roofer's report before closing?",
];
const brief=[opening,...questions].join('\n');
const clips=Object.fromEntries(questions.map((question,index)=>['lender'+index,question]));
const summaryLabels=['Appraisal','Clear to close / conditions','Roof / inspection','Other notes'];

function lenderSummary(answers,notes){
  return summaryLabels.map((label,index)=>label+': '+(index===3?notes.join(' ')||'None.':answers[index]||'No answer.'));
}

function createLenderRoleplay(options){
  const closing=options.createClosing(options);
  let index=-1, generation=0, active=false, done=false;
  let partial='';
  const ask=source=>options.say(['lender'+index],source);
  return {
    stage:()=>done?'done':index>=questions.length?closing.stage():index<0?'opening':'lender',
    waitingForContinuation:()=>!!partial||closing.waitingForContinuation(),
    dispose:()=>closing.dispose(),
    noTranscript(source){
      if(index>=questions.length)closing.noTranscript(source);
      else if(!active&&options.listen())options.say(['message'],source);
    },
    relayPlayed(){
      if(index!==-1)return;
      index=0;active=true;ask(null);
    },
    speechStarted(){generation++;closing.speechStarted();},
    speechStopped(){closing.speechStopped();},
    async heard(raw,source){
      if(done||!options.listen())return {ignored:true};
      if(index>=questions.length)return closing.heard(raw,source);
      const text=[partial,String(raw||'').trim()].filter(Boolean).join(' ');
      if(!text)return {ignored:true};
      const version=source?.generation??generation;
      let decision;
      try{decision=await options.interpret({stage:'reaction',text});}
      catch{return {ignored:true};}
      if(!options.listen())return {ignored:true};
      if(version!==generation||decision.unfinished){partial=text;return {ignored:true};}
      partial='';
      if(decision.terminate){done=true;options.finish('Caller ended the conversation',source);return decision;}
      if(!active){options.say(['message'],source);return decision;}
      if(decision.checking_connection){ask(source);return decision;}
      if(decision.noise)return {ignored:true};
      options.answer(index,text);
      index++;
      if(index<questions.length)ask(source);
      else closing.beginClosing(source);
      return decision;
    },
  };
}
module.exports={ownerPhone,opening,brief,clips,lenderSummary,createLenderRoleplay};
