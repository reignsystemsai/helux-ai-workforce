'use strict';
const {createConversation}=require('./conversation');
const {createLenderRoleplay,lenderSummary}=require('./lender-roleplay');
const scenarios=[
  ['At price and clear',['Yes, it appraised at the contract price.','Yes, the loan is clear to close.','No roof repair or report is needed.','No thanks.']],
  ['Below contract',['The appraisal came in at three hundred seventy-five thousand dollars.','The buyer must submit updated bank statements.','Underwriting needs a roofer’s report.','No, that covers it.']],
  ['Appraisal pending',['The appraisal has not come back yet.','Two pay stubs are still missing.','A licensed roofer needs to repair it.','No thanks.']],
  ['Conditional approval',['It came in at three hundred eighty-five thousand dollars.','Insurance is the last open condition.','A roofer’s report will be sufficient.','Tell Doug I will send him the report tomorrow.']],
  ['Roof item waived',['It came in above the contract price.','There are no open conditions.','Underwriting waived the roof item.','No, that’s everything.']],
];

async function runLenderPractice(interpret){
  const result=[];
  for(const [name,inputs] of scenarios){
    const spoken=[],answers=[],notes=[];
    let ending;
    const flow=createLenderRoleplay({
      interpret,createClosing:createConversation,say:clips=>spoken.push(...clips),
      answer:(i,text)=>{answers[i]=text;},note:text=>notes.push(text),
      confirmMessage:async(_text,decision)=>decision.short_message||null,
      finish:(_reason,_source,confirmation)=>{ending={confirmation};spoken.push('goodbye');},
      listen:()=>!ending,
    });
    try{
      flow.relayPlayed();
      if(spoken.join()!=='lender0')throw Error('Questions did not start one at a time');
      for(const [i,text] of inputs.entries()){
        flow.speechStarted();flow.speechStopped();
        await flow.heard(text,{generation:i+1,at:Date.now(),turn:i+1});
        if(i<3&&spoken.length!==i+2)throw Error('Question was skipped or bundled');
      }
      const expected=['lender0','lender1','lender2','closing','goodbye'];
      const pass=spoken.join()===expected.join()&&answers.join()===inputs.slice(0,3).join()&&
        (name!=='Conditional approval'||(notes[0]===inputs[3]&&!!ending?.confirmation));
      result.push({name,pass,spoken,bullets:lenderSummary(answers,notes)});
    }catch(error){result.push({name,pass:false,error:error.message,spoken});}
    finally{flow.dispose();}
  }
  return result;
}
module.exports={runLenderPractice};
