'use strict';
const express=require('express');
const {createSession,goodbye}=require('./realtime');
const {prepareSpeech}=require('../personal-call-audio');
const {createGoodbyePlayback}=require('../goodbye-playback');
const {setTimeout:delay}=require('node:timers/promises');
const {Pool}=require('pg');

const app=express();
const key=process.env.OPENAI_API_KEY;
const voice=process.env.OPENAI_VOICE||'marin';
const model=process.env.DAISY_REALTIME_CANDIDATE_MODEL||'gpt-realtime';
const revision=process.env.RENDER_GIT_COMMIT||'local';
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const options={key,voice,language:'English'};
const sections=['personal','email','text'];
const shortNotes=['Tell Doug I love him.','Tell Doug I will see him at two.','Tell Doug I sent the papers.','Tell Doug thanks for his help.','Tell him I like Oreo cookies.'];
const consents=['Yes.','Correct.','Yeah, that’s right.','I agree with that.','Absolutely.'];
const receipts=['I got it.','It came.','I don’t see it.','Yes, it arrived.','It still hasn’t arrived.'];
const noteChecks=[/you love (?:him|Doug)/i,/you(?:'ll| will) see (?:him|Doug) at (?:2|two)/i,/you sent (?:him |Doug )?the papers/i,/you (?:say thanks|thank (?:him|Doug))|thanks for his help/i,/you like Oreo cookies/i];
const endings=['No thanks.','No.','That’s all.','Nothing else.','That covers it.'];
const cache=new Map();
const results={};
function synth(text){
  if(!cache.has(text))cache.set(text,prepareSpeech(text,options));
  return cache.get(text);
}
function voicedEnd(audio){
  for(let i=audio.length-1;i>=0;i--){
    const byte=(~audio[i])&127;
    const amplitude=((132+((byte&15)<<3))<<((byte>>4)&7))-132;
    if(amplitude>350)return audio.subarray(0,i+1);
  }
  throw Error('Caller clip was silent');
}
function scenario(section,n) {
  const i=n%5;
  const last=n<5?endings[i]:shortNotes[i];
  return section==='personal'?
    {lines:[n%2?'Thanks.':'Okay.',last],expectSend:false,expectNote:n>=5}:
    {lines:[consents[i],receipts[i],last],expectSend:true,expectReceipt:[2,4].includes(i)?'no':'yes',expectNote:n>=5};
}
function greeting(section){
  if(section==='personal')return "Hi! This is Daisy, Doug's digital assistant. Doug says thanks for your help today.";
  if(section==='email')return "Hi! This is Daisy, Doug's digital assistant. Doug asked me to send the welcome email to owner@example.test. Is that address correct?";
  return "Hi! This is Daisy, Doug's digital assistant. Doug asked me to send the PREPHUB link. May I text it to the number I'm calling?";
}
async function until(check, description, timeout=8000){
  const deadline=performance.now()+timeout;
  while(performance.now()<deadline){
    if(check())return;
    await delay(20);
  }
  throw Error('Timed out waiting for '+description);
}
async function practice(section,n){
  const expected=scenario(section,n);
  const timings=[], dialogue=[], errors=[];
  const intro=greeting(section);
  const clips=await Promise.all(expected.lines.map(async line=>voicedEnd(Buffer.from(await synth(line),'base64'))));
  const firstClip=await synth(intro), goodbyeClip=await synth(goodbye);
  let ready=false, markCount=0, first, callerEnd, finished=false, approved=0, completed, playedGoodbye=false;
  function measure(payload) {
    if(payload&&first===undefined&&callerEnd!==undefined){
      first=Math.round(performance.now()-callerEnd);
      timings.push(first);
    }
  }
  const playback=createGoodbyePlayback({
    sendMark:name=>setImmediate(()=>playback.acknowledge(name)),
    onPlayed:()=>{playedGoodbye=true;finished=true;},
  });
  const session=createSession({
    key,model,voice,section,
    brief:{greeting:intro,item:section==='email'?'the welcome email':'the PREPHUB link'},
    ready:()=>{ready=true;},
    error:err=>errors.push(err.message),
    media(event){
      if(event.event==='media')measure(event.media.payload);
      if(event.event==='mark')markCount++;
    },
    async sendApproved(){
      if(timings.length>1||approved)return {accepted:false};
      approved++;return {accepted:true,providerId:'simulated-'+section+'-'+n};
    },
    save(event){
      if(event.daisy)dialogue.push(event.daisy);
      if(event.reason==='close')completed=event;
    },
    finishAfterPlayback(){
      measure(goodbyeClip);
      markCount++;
      dialogue.push(goodbye);
      playback.begin(1);
      playback.audio();
      playback.complete('completed');
    },
  });
  try {
    await until(()=>ready||errors.length,'session');
    if(errors.length)throw Error(errors[0]);
    await delay(1500);
    if(!firstClip.length)throw Error('Greeting clip missing');
    dialogue.push(intro);
    session.openingPlayed();
    for(const audio of clips){
      const previous=markCount;
      first=undefined;callerEnd=undefined;
      for(let offset=0;offset<audio.length;offset+=160){
        const frame=audio.subarray(offset,offset+160);
        if(offset+160>=audio.length)callerEnd=performance.now();
        session.append(frame.toString('base64'));
        await delay(20);
      }
      const silence=Buffer.alloc(160,255).toString('base64');
      for(let i=0;i<45&&markCount===previous&&!finished;i++){
        session.append(silence);await delay(20);
      }
      await until(()=>markCount>previous||finished||errors.length,'reply audio and end');
      if(errors.length)throw Error(errors[0]);
      if(finished)break;
    }
    await until(()=>finished,'goodbye playback');
    const spokenConfirmation=dialogue.slice(1,-1).find(line=>/tell Doug|let Doug know|pass.*along|diré a Doug/i.test(line));
    const spokenClosing=dialogue.filter(line=>/anything else.*share with Doug/i.test(line)).length;
    const pass=timings.length===expected.lines.length&&spokenClosing===1&&
      approved===Number(expected.expectSend)&&
      (!expected.expectReceipt||expected.expectReceipt===completed?.receipt)&&
      (!expected.expectNote||!!completed?.note&&!!spokenConfirmation&&noteChecks[n%5].test(spokenConfirmation))&&playedGoodbye;
    return {run:n+1,pass,turns_ms:timings,approved,receipt:completed?.receipt,note:completed?.note,dialogue,...(!pass?{expected}:{})};
  }catch(error){
    return {run:n+1,pass:false,turns_ms:timings,approved,error:error.message,dialogue,expected};
  }finally{playback.invalidate();session.close();}
}

async function run(){
  await pool.query('create table if not exists daisy_realtime_candidate_results (revision text, section text, results jsonb, primary key(revision,section))');
  for(const section of sections){
    const cached=await pool.query('select results from daisy_realtime_candidate_results where revision=$1 and section=$2',[revision,section]);
    if(cached.rows.length){results[section]=cached.rows[0].results;continue;}
    const rows=[];
    for(let offset=0;offset<10;offset+=3){
      const first=offset;
      const batch=await Promise.allSettled(Array.from({length:Math.min(3,10-offset)},(_,i)=>practice(section,first+i)));
      batch.forEach((entry,i)=>rows.push(entry.status==='fulfilled'?entry.value:{run:first+i+1,pass:false,turns_ms:[],error:entry.reason.message}));
    }
    results[section]=rows;
    await pool.query('insert into daisy_realtime_candidate_results values($1,$2,$3) on conflict do nothing',[revision,section,JSON.stringify(rows)]);
  }
}
app.get('/health',(_req,res)=>res.sendStatus(200));
app.get('/practice',(_req,res)=>res.json({revision,model,results}));
app.listen(Number(process.env.PORT)||10000,'0.0.0.0',()=>void run().catch(error=>console.error('Realtime candidate practice:',error.message)));
