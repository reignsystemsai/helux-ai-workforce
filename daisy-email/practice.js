'use strict';

const {createConversation,silenceCheck}=require('./conversation');
const {createGoodbyePlayback}=require('../goodbye-playback');
const address='owner@example.test';
const prompt={question:'Is the approved email address correct?',confirmSimple:'Just to confirm, is the authorized address right?',receipt:'Did the email come through?',closing:'Is there anything else to share?',requestAddress:'Could you spell your email address?',working:'Sending the welcome email',tell:'What would you like me to tell Doug?'};

const normal=['working','sent','got','goodbye','hangup'];
const cases=[
  ['Plain yes and no',['Yes','Yes','No'],normal,true,1],
  ['Yeah, that’s my email',['Yeah, that’s my email','It came','No thanks'],normal,true,1],
  ['Agreement and receipt',['I agree with that','I got it','Nothing else'],normal,true,1],
  ['Correct and arrival',['Correct','Yes, it arrived','No'],normal,true,1],
  ['Yep and inbox',['Yep','It’s in my inbox now','No'],normal,true,1],
  ['That’s right',['That’s right','It arrived','No'],normal,true,1],
  ['Spelled approved address and then confirmed',['No','owner@example.test','That address belongs to me','I just received the welcome email','No'],['requestAddress','readback',...normal],true,1],
  ['Receipt correction',['Yes','I said yes, it arrived','No'],normal,true,1],
  ['No receipt',['Yes','No, it hasn’t arrived','No'],['working','sent','notReceived','goodbye','hangup'],false,1],
  ['Address rejected then clear opt-out',['No, wrong address','Goodbye'],['requestAddress','goodbye','hangup'],false,0],
  ['Corrected address read back and explicitly accepted',['No, use other@example.test instead','Yes','It came','No'],['readback',...normal],true,1,false,'other@example.test'],
  ['Corrected address declined after readback',['No','other@example.test','No','Goodbye'],['requestAddress','readback','requestAddress','goodbye','hangup'],false,0],
  ['Noise fragment Brett',['Brett','Yes','It came','No'],normal,true,1],
  ['Noise fragment Homeworking',['Yes','Homeworking','Got it','No'],normal,true,1],
  ['Hello during address check',['Hello?','Yes','Got it','No'],['confirmSimple',...normal],true,1],
  ['Hello while waiting for receipt',['Yes','Hello?','It came','No'],['working','sent','receipt','got','goodbye','hangup'],true,1],
  ['Initial silence for six seconds',[null,'Yes','Yes','Got it','No'],['silence','confirmSimple',...normal],true,1],
  ['Twenty seconds of silence after send',['Yes',null,'I got it','No'],['working','sent','silence','got','goodbye','hangup'],true,1],
  ['Unclear address twice',['I’m not sure','I still cannot tell','No'],['confirmSimple','closing','goodbye','hangup'],false,0,true],
  ['Unclear receipt twice',['Yes','I’m not sure','I still cannot tell','No'],['working','sent','receipt','closing','goodbye','hangup'],false,1,true],
];

async function runPractice(interpret){
  async function run([name,utterances,expected,receivedExpected,sendsExpected,needsNote,correctedExpected]){
    const actions=[],notes=[];
    let mark, timer, waited, premature=false, sent=0, received=false, correctedSent, readbackAt;
    const goodbye=createGoodbyePlayback({
      sendMark:value=>{mark=value;},onPlayed:()=>actions.push('hangup'),
      setTimer:(fn,ms)=>{timer=fn;waited=ms;return 1;},clearTimer:()=>{},now:()=>1,
    });
    const silence=silenceCheck({speak:()=>call.askPresence(),setTimer:(fn,ms)=>{timer=fn;waited=ms;return 2;},clearTimer:()=>{}});
    const call=createConversation({address,lines:prompt,interpret,
      prepareReadback:async()=> 'readback',readbackPlayed:()=>readbackAt,
      say:clips=>{actions.push(...clips);if(clips.includes('readback'))readbackAt=Date.now();},
      send:async(to,confirmation)=>{sent++;if(confirmation?.played_at&&confirmation?.confirmed_at)correctedSent=to;},receipt:value=>{received=value;},note:text=>notes.push(text),
      finish:()=>{
        actions.push('goodbye');goodbye.begin(1);goodbye.audio();goodbye.complete('completed');
        if(actions.includes('hangup')||!mark||goodbye.acknowledge('unrelated-mark'))premature=true;
        if(!goodbye.acknowledge(mark)||actions.includes('hangup')||waited!==1000)premature=true;
        timer();
      },
    });
    try{
      for(const text of utterances){
        if(text===null){
          const before=actions.length;const delay=call.stage()==='receipt'?20000:6000;silence.arm(delay);if(actions.length!==before||waited!==delay)premature=true;timer();
        }else{await call.heard(text);}
      }
      const pass=!premature&&correctedSent===correctedExpected&&sent===sendsExpected&&received===receivedExpected&&(!needsNote||notes.length>0)&&
        JSON.stringify(actions)===JSON.stringify(expected);
      return {name,pass,actions,...(!pass?{expected,received,sent,notes,premature}:{})};
    }catch(error){return {name,pass:false,error:error.message};}
  }
  const rows=[];
  for(let offset=0;offset<cases.length;offset+=4)rows.push(...await Promise.all(cases.slice(offset,offset+4).map(run)));
  return rows;
}
module.exports={runPractice};
