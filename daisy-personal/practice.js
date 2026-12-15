'use strict';

const {createConversation,silenceCheck,SILENCE_MS}=require('./conversation');
const {createGoodbyePlayback}=require('../goodbye-playback');

const cases=[
  ['Plain no',['No'],[],false],
  ['Polite decline',['No thanks, that covers it'],[],false],
  ['Colloquial decline',['I’m all set'],[],false],
  ['Clear goodbye',['Thanks, goodbye'],[],false],
  ['Spanish decline',['No, nada más, gracias'],[],false],
  ['Spanish goodbye',['Muchas gracias, adiós'],[],false],
  ['Affirmative then a message',['Yes','Tell Doug I’ll meet him at 2 at the café'],['tell'],true],
  ['Natural affirmative then a message',['I do, actually','Please tell Doug the deposit was sent this morning'],['tell'],true],
  ['Spanish affirmative and message',['Sí, tengo un mensaje','Dile que nos vemos a las dos en el café'],['tell'],true],
  ['Message volunteered on closing',['Tell Doug I’ll see him tomorrow morning'],[],true],
  ['Schedule relayed to Doug',['Please tell Doug that Tuesday at two works on my end'],[],true],
  ['Question for Doug',['Can you tell Doug to bring the paperwork on Friday?'],[],true],
  ['Reconnect on closing',['Hello?','No, that’s everything'],['clarify'],false],
  ['Reconnect while leaving a message',['Yes','Can you hear me?','Tell Doug the escrow is ready'],['tell','tell'],true],
  ['Stray name ignored',['Brett','No'],[],false],
  ['Activity, filler and an unfinished phrase ignored',['Homeworking','Okay','How about','No'],[],false],
  ['Clarify once',['I’m not sure','No thanks'],['clarify'],false],
  ['Stop after two unclear answers',['I’m not sure','I still can’t tell'],['clarify'],false],
  ['Silence then response',[null,'No'],['silence'],false],
  ['Yes then changed mind',['Yes','Actually no, never mind'],['tell'],false],
];

async function runPractice(interpret){
  async function run([name,inputs,prompts,shouldNote]){
    const actions=[],notes=[];
    let mark,timer,delay;
    const playback=createGoodbyePlayback({
      sendMark:value=>{mark=value;},
      onPlayed:()=>actions.push('hangup'),
      setTimer:(fn,ms)=>{timer=fn;delay=ms;},
      clearTimer:()=>{},
    });
    const silence=silenceCheck({
      speak:()=>actions.push('silence'),
      setTimer:(fn,ms)=>{timer=fn;delay=ms;},
      clearTimer:()=>{},
    });
    let valid=true;
    const call=createConversation({
      interpret,say:lines=>actions.push(...lines),
      note:line=>notes.push(line),
      confirmMessage:async()=>({line:'confirmation'}),
      finish:(_reason,_source,confirmation)=>{
        if(confirmation)actions.push('confirmation');
        actions.push('goodbye');
        playback.begin(1);
        playback.audio();
        playback.complete('completed');
        valid=valid&&!!mark&&!playback.acknowledge('irrelevant')&&playback.acknowledge(mark)&&delay===1000&&!actions.includes('hangup');
        timer?.();
      },
    });
    try{
      for(const input of inputs){
        if(input===null){
          silence.arm();
          valid=valid&&delay===SILENCE_MS;
          timer?.();
        }else await call.heard(input);
      }
      const expected=[...prompts,...(shouldNote?['confirmation']:[]),'goodbye','hangup'];
      const pass=valid&&(!shouldNote||notes.length===1)&&JSON.stringify(actions)===JSON.stringify(expected);
      return {name,pass,actions,...(!pass?{expected,notes}:{} )};
    }catch(error){return {name,pass:false,error:error.message};}
  }
  const rows=[];
  for(let offset=0;offset<cases.length;offset+=4)rows.push(...await Promise.all(cases.slice(offset,offset+4).map(run)));
  return rows;
}
module.exports={runPractice};
