'use strict';

const {createConversation,silenceCheck}=require('./conversation');
const {createGoodbyePlayback}=require('../goodbye-playback');
const normal=['working','sent','got','goodbye','hangup'];
const cases=[
  ['Natural yes and receipt',['Yes','I got it','No'],normal,true,1],
  ['Permission given colloquially',['Yep, go ahead','The text came through','Nothing else'],normal,true,1],
  ['Corrected destination confirmed',['No, use 202-555-0123','Those digits are correct','It arrived','No'],['readback',...normal],true,1,false,'+12025550123'],
  ['Read back a substantive caller note',['Please do','I received the text','Could you tell Doug to give me a call tomorrow?'],['working','sent','got','noteCallBack','hangup'],true,1],
  ['Received the link',['Absolutely','I can see the link now','No'],normal,true,1],
  ['Unambiguous refusal',['Please do not text me','No'],['declined','goodbye','hangup'],false,0],
  ['Plain no to permission',['No','Nothing else'],['declined','goodbye','hangup'],false,0],
  ['Different destination without digits',['Could you send it to another number?','I am not sure','I still cannot tell','No'],['askNumber','askNumber','closing','goodbye','hangup'],false,0],
  ['Spoken corrected number refused',['Use two zero two five five five zero one two three instead','No','No'],['readback','declined','goodbye','hangup'],false,0],
  ['Text has not arrived',['Yes','I have not received it','No'],['working','sent','notReceived','goodbye','hangup'],false,1],
  ['Unclear permission then yes',['I am not sure','Yes, please text it','I got it','No'],['confirm',...normal],true,1],
  ['Unclear permission twice',['I am not sure','I cannot tell if I want that','No'],['confirm','closing','goodbye','hangup'],false,0],
  ['Unclear receipt twice',['Yes','I am not sure','I still cannot tell','No'],['working','sent','receipt','closing','goodbye','hangup'],false,1],
  ['Ignore a stray name',['Martin','Yes','I got it','No'],normal,true,1],
  ['Ignore a stray topic',['Yes','Skydiving','It arrived','No'],normal,true,1],
  ['Hello during permission',['Hello?','Yes','I got it','No'],['confirm',...normal],true,1],
  ['Connection check while waiting',['Yes','Can you hear me?','It arrived','No'],['working','sent','receipt','got','goodbye','hangup'],true,1],
  ['Silence while confirming, then resume',[null,'Yes','Yes','I got it','No'],['silence','confirm',...normal],true,1],
  ['Silence while waiting for the text',['Yes',null,'I got it','No'],['working','sent','silence','got','goodbye','hangup'],true,1],
  ['Send failure does not claim success',['Yes','No'],['working','failed','goodbye','hangup'],false,1,true],
];

async function runPractice(interpret){
  async function run([name,utterances,expected,receivedExpected,expectedAttempts,failSend,expectedNumber]){
    const actions=[];
    let mark,timer,waited,premature=false,attempts=0,received=false, sentNumber;
    const goodbye=createGoodbyePlayback({
      sendMark:value=>{mark=value;},onPlayed:()=>actions.push('hangup'),
      setTimer:(fn,ms)=>{timer=fn;waited=ms;return 1;},clearTimer:()=>{},now:()=>1,
    });
    const call=createConversation({interpret,say:clips=>actions.push(...clips),
      prepareNumber:async()=> 'readback',
      send:async (number)=>{sentNumber=number;attempts++;if(failSend)throw Error('Simulated provider rejection');},
      receipt:value=>{received=value;},note:()=>{},
      finish:(_reason,_source,clip='goodbye')=>{
        actions.push(clip);goodbye.begin(1);goodbye.audio();goodbye.complete('completed');
        if(actions.includes('hangup')||!mark||goodbye.acknowledge('unrelated-mark'))premature=true;
        if(!goodbye.acknowledge(mark)||actions.includes('hangup')||waited!==1000)premature=true;
        timer();
      },
    });
    const silence=silenceCheck({speak:()=>call.askPresence(),setTimer:(fn,ms)=>{timer=fn;waited=ms;return 2;},clearTimer:()=>{}});
    try{
      for(const text of utterances){
        if(text===null){
          const before=actions.length;silence.arm(call.silenceDelay());if(actions.length!==before||waited!==(call.stage()==='receipt'?20000:6000))premature=true;timer();
        }else{await call.heard(text);}
      }
      const pass=!premature&&attempts===expectedAttempts&&sentNumber===expectedNumber&&received===receivedExpected&&JSON.stringify(actions)===JSON.stringify(expected);
      return {name,pass,actions,...(!pass?{expected,received,attempts,premature}:{})};
    }catch(error){return {name,pass:false,error:error.message};}
  }
  const rows=[];
  for(let offset=0;offset<cases.length;offset+=4)rows.push(...await Promise.all(cases.slice(offset,offset+4).map(run)));
  return rows;
}
module.exports={runPractice};
