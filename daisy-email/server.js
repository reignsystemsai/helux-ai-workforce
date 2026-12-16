'use strict';

const express = require('express');
const { runReplyTiming } = require('../reply-timing-practice');
const http = require('node:http');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { Pool } = require('pg');
const twilio = require('twilio');
const WebSocket = require('ws');
const { repeatBack } = require('../repeat-back');
const { speechClip, sendClip, runBackground } = require('../stream-reply-audio');
const { prepareSpeech, spellEmail } = require('../personal-call-audio');
const { createConversation, silenceCheck, SILENCE_MS, RECEIPT_SILENCE_MS } = require('./conversation');
const { classifyAnswer } = require('./classify-answer');
const { runPractice } = require('./practice');
const { createGoodbyePlayback } = require('../goodbye-playback');
const { authorizeLiveOutbound } = require('../outbound-dispatch-gate');

const skill = require('node:fs').readFileSync(require('node:path').join(__dirname, 'skill-sheet.md'), 'utf8');
const key = process.env.HELUX_API_KEY;
const base = String(process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
const apiKey = process.env.OPENAI_API_KEY;
const account = process.env.TWILIO_ACCOUNT_SID;
const auth = process.env.TWILIO_AUTH_TOKEN;
const sender = process.env.TWILIO_FROM_NUMBER;
const model = process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime';
const vaultItem = 'dpa-welcome';
const speechSilenceMs = 550;
const greetingDelayMs = 1500;
const speech = { key:apiKey, voice:process.env.OPENAI_VOICE || 'marin', language:'English' };
const functions = 'https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const addressPattern = /^[^\s@]+@[^\s@]+\.[a-z]+$/i;
const terminal = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled']);
const app = express();
const server = http.createServer(app);
const sockets = new WebSocket.Server({ noServer:true });
const pool = new Pool({ connectionString:process.env.DATABASE_URL, max:3 });
const phone = twilio(account, auth, { timeout:8000 });
let ready;

function storage() {
  if (!ready) ready = pool.query('create table if not exists daisy_email_calls (id uuid primary key, token uuid not null, payload jsonb not null, audio jsonb not null default \'{}\', state text not null default \'claiming\', sid text, transcript jsonb not null default \'[]\', result jsonb not null default \'{}\', synced boolean not null default false, updated_at timestamptz not null default now())')
    .catch(error => { ready = null; throw error; });
  return ready;
}
async function read(id) { return (await pool.query('select * from daisy_email_calls where id=$1',[id])).rows[0]; }
function equal(a,b) {
  const x=Buffer.from(String(a || '')), y=Buffer.from(String(b || ''));
  return x.length===y.length&&timingSafeEqual(x,y);
}
function authorized(req) { return key && equal(key,req.get('x-helux-key')); }
function twilioAuthorized(req,row) {
  return row && equal(req.query.token,row.token) &&
    (!row.sid || row.sid===req.body.CallSid) &&
    twilio.validateRequest(auth,req.get('x-twilio-signature') || '',base+req.originalUrl,req.body);
}
const callback = (row,kind) => base + '/' + kind + '?id=' + row.id + '&token=' + row.token;

const closing = "Anything else you'd like me to share with Doug before I let you go?";
const closingAudio = "Perfect, I'll let Doug know you received it. " + closing;
const fixed = {
  silence:"Are you still there?",
  sent:"Excellent, it's on its way. Let me know when it arrives, and I'll let Doug know you got it.",
  got:closingAudio,
  closing,
  goodbye:"Thanks, I'll let Doug know. Bye!",
  requestAddress:"Could you spell the email address for me?",
  mismatch:"I'll check with Doug before sending to a different address. " + closing,
  failed:"I couldn't confirm the email was sent. " + closing,
  working:"I'm sending it now.",
  notReceived:"It can take a minute — please check your spam folder too. I'll let Doug know so he can resend. " + closing,
  receipt:"Did the email come through?",
  acknowledged:"I'll pass that along to Doug.",
  tell:"What would you like me to tell Doug?",
};
function prepareAudioFor(address) {
  const question = "I have your email as " + address + ". Is that correct?";
  const lines = { ...fixed, question, confirmSimple:"Just to confirm, is " + address + " right?", opening:"Hi! This is Daisy, Doug's digital assistant. Doug asked me to send you our welcome email. " + question };
  lines.readback='I have '+spellEmail(address)+'. Is that correct?';
  return Promise.all(Object.entries(lines).map(async ([name,line]) => [name,{line,audio:await prepareSpeech(line,speech)}]))
    .then(Object.fromEntries);
}

app.use(express.json({limit:'64kb'}),express.urlencoded({extended:false,limit:'32kb'}));
app.get('/build',(_req,res)=>res.json({section:'Daisy Email Calls',trigger:'EMAIL',skill:skill.split('\n')[0],revision:process.env.RENDER_GIT_COMMIT||null,
  isolated_calls_table:'daisy_email_calls',silence_prompt_ms:SILENCE_MS,semantic_classification:true,end_of_speech_ms:speechSilenceMs,greeting_delay_ms:greetingDelayMs,receipt_silence_ms:RECEIPT_SILENCE_MS}));
app.get('/health',async(_req,res)=>{
  if(!base||!key||!apiKey||!auth||!account||!sender)return res.sendStatus(503);
  try{await storage();res.sendStatus(200);}catch{res.sendStatus(503);}
});
const practiceRevision=process.env.RENDER_GIT_COMMIT||'local';
let practicePromise;
function initializePractice(){
  if(!practicePromise)practicePromise=(async()=>{
    await pool.query('create table if not exists daisy_email_practice_results (revision text primary key, results jsonb, updated_at timestamptz not null default now())');
    const existing=(await pool.query('select results from daisy_email_practice_results where revision=$1',[practiceRevision])).rows[0];
    if(existing?.results)return existing.results;
    await pool.query('insert into daisy_email_practice_results(revision) values($1) on conflict do nothing',[practiceRevision]);
    const checks=await runPractice(input=>classifyAnswer({...input,apiKey}));
    await pool.query('update daisy_email_practice_results set results=$2,updated_at=now() where revision=$1',[practiceRevision,JSON.stringify(checks)]);
    return checks;
  })().catch(error=>{practicePromise=null;throw error;});
  return practicePromise;
}
app.get('/practice',async(_req,res)=>{
  try{
    const row=(await pool.query('select results from daisy_email_practice_results where revision=$1',[practiceRevision])).rows[0];
    const checks=row?.results;
    return res.json({revision:practiceRevision,state:Array.isArray(checks)?'complete':'pending',checks:checks??[]});
  }catch{return res.status(503).json({revision:practiceRevision,state:'pending',checks:[]});}
});

app.post('/calls',async(req,res)=>{
  if(!authorized(req))return res.sendStatus(401);
  const {action_id:id,phone:to,personal_vault_email:email}=req.body||{};
  if(to==='+13055189384'&&String(email?.address||'').toLowerCase()!=='drtglobal@gmail.com')return res.sendStatus(403);
  if(!uuid.test(id||'')||!/^\+[1-9]\d{7,14}$/.test(to||'')||req.body.voice_section!=='daisy-email'||
     req.body.direct_number!==true||req.body.owner_authorized!==true||email?.item!==vaultItem||
     typeof email.address!=='string'||email.address.length>254||!addressPattern.test(email.address)){
    return res.status(422).json({error:'A complete owner-approved EMAIL call is required'});
  }
  try{
    await storage();
    const payload={to,email:{item:vaultItem,address:email.address.toLowerCase()}};
    const inserted=await pool.query('insert into daisy_email_calls(id,token,payload) values($1,$2,$3) on conflict(id) do nothing returning *',[id,randomUUID(),payload]);
    if(!inserted.rowCount){
      const previous=await read(id);
      return res.status(previous?.sid?200:409).json(previous?.sid?{ok:true,call_sid:previous.sid,status:previous.state}:{error:'Existing EMAIL dispatch is unconfirmed'});
    }
    const row=inserted.rows[0];
    if(!await authorizeLiveOutbound({actionId:id,phone:to,key})){
      await pool.query("update daisy_email_calls set state='canceled' where id=$1",[id]);
      return res.status(403).json({error:'Call blocked by existing outbound requirements'});
    }
    let audio;
    try{audio=await prepareAudioFor(payload.email.address);}catch{
      await pool.query("update daisy_email_calls set state='failed' where id=$1",[id]);
      return res.status(502).json({error:'Approved call audio could not be prepared. No number was dialed.'});
    }
    await pool.query('update daisy_email_calls set audio=$2 where id=$1',[id,audio]);
    const call=await phone.calls.create({to,from:sender,url:callback(row,'voice'),method:'POST',
      statusCallback:callback(row,'status'),statusCallbackMethod:'POST',statusCallbackEvent:['initiated','ringing','answered','completed'],timeout:40,timeLimit:180});
    await pool.query("update daisy_email_calls set sid=$2,state=case when state='claiming' then $3 else state end where id=$1",[id,call.sid,call.status]);
    return res.json({ok:true,call_sid:call.sid,status:call.status});
  }catch(error){console.error('EMAIL call dispatch failed',id,error.code||error.name);return res.status(502).json({error:'EMAIL call dispatch unconfirmed; check status before retrying'});}
});

app.post('/voice',async(req,res)=>{
  try{
    const row=await read(req.query.id);
    if(!twilioAuthorized(req,row))return res.sendStatus(403);
    await pool.query("update daisy_email_calls set sid=$2,state='in-progress',result=result||$3 where id=$1 AND state NOT IN ('completed','busy','failed','no-answer','canceled')",
      [row.id,req.body.CallSid,{answer_webhook_at:new Date().toISOString()}]);
    const xml=new twilio.twiml.VoiceResponse();
    const stream=xml.connect().stream({url:base.replace(/^https/,'wss')+'/media'});
    stream.parameter({name:'id',value:row.id});stream.parameter({name:'token',value:row.token});
    res.type('text/xml').send(xml.toString());
  }catch{res.sendStatus(500);}
});

const live = new Map();
const syncing = new Set();
async function report(id){
  if(syncing.has(id))return;
  syncing.add(id);
  try{
    const row=await read(id);
    if(!row?.sid||row.synced||!terminal.has(row.state)||live.has(id))return;
    const email=row.result.personal_vault_email;
    const notes=Array.isArray(row.result.messages_for_doug)?row.result.messages_for_doug.slice(0,4):[];
    const bullets=['Message delivered: '+(row.result.first_audio_to_stream_at?'DPA Help Center welcome email offer.':'No.'),'What they said: '+(notes.join(' ')||'No message for Doug.')];
    if(email?.id)bullets.push('Sent: DPA Help Center welcome email → '+email.address+'. Received: '+(email.received?'YES':'NO')+'.'+(email.corrected?' ⚠️ Sent to corrected address.':''));
    else bullets.push('Sent: None. Received: NO.');
    const body=JSON.stringify({action_id:row.id,call_sid:row.sid,status:row.state,transcript:row.transcript,
      result:{...row.result,summary_source:'daisy_email_call',summary_bullets:bullets,summary:bullets.join(' ')},provider_updated_at:row.updated_at});
    const stamp=String(Date.now());
    const signature=createHmac('sha256',key).update(stamp+'.'+body).digest('hex');
    const response=await fetch(functions+'manager-daisy-call-result',{method:'POST',
      headers:{'Content-Type':'application/json','x-helux-timestamp':stamp,'x-helux-signature':signature},body,signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error('Could not sync EMAIL result');
    await pool.query('update daisy_email_calls set synced=true where id=$1',[id]);
  }finally{syncing.delete(id);}
}

app.post('/status',async(req,res)=>{
  try{
    const row=await read(req.query.id);
    if(!twilioAuthorized(req,row))return res.sendStatus(403);
    const state=req.body.CallStatus;
    if(terminal.has(state)){
      await pool.query("update daisy_email_calls set state=$2,sid=$3,result=result||$4,updated_at=now() where id=$1",
        [row.id,state,req.body.CallSid,{duration_seconds:Number(req.body.CallDuration)||0}]);
      await report(row.id).catch(error=>console.error('EMAIL result pending',row.id,error.message));
    }
    return res.sendStatus(204);
  }catch{return res.sendStatus(500);}
});
setInterval(async()=>{
  try{
    await storage();
    const done=await pool.query("select id from daisy_email_calls where synced=false and sid is not null and state in ('completed','busy','failed','no-answer','canceled') order by updated_at desc limit 12");
    for(const {id} of done.rows)void report(id).catch(()=>{});
  }catch{}
},7000).unref();

async function initializeReplyTiming(){
  await pool.query('create table if not exists daisy_reply_timing_practice (section text, revision text, results jsonb, primary key(section,revision))');
  const existing=await pool.query('select results from daisy_reply_timing_practice where section=$1 and revision=$2',['email',practiceRevision]);
  if(existing.rows.length)return;
  const payload={to:'+12025550123',email:{address:'owner@example.test',item:'dpa-welcome'}};
  const audio=await prepareAudioFor(payload.email.address);
  const results=await runReplyTiming({
    section:'email',fixture:{audio,payload},
    attach:(socket,simulation)=>sockets.emit('connection',socket,undefined,simulation),
    synthesize:line=>prepareSpeech(line,speech),
  });
  await pool.query('insert into daisy_reply_timing_practice(section,revision,results) values($1,$2,$3) on conflict(section,revision) do update set results=excluded.results',
    ['email',practiceRevision,JSON.stringify(results)]);
}

sockets.on('connection',(socket,_req,simulation)=>{
  let row, streamSid, ai, conversation, sessionReady=false, activeMark=null;
  let turn=0, markCounter=0, lastStop=null, voicedTurn=null, firstAudio=null, closed=false, finishing=false;
  let greetingTimer, readinessTimer, idle, hangupSafety, queuedReply, callerSpeaking=false;
  let answerQueue=Promise.resolve(), processing=0, activeReadback;
  const playedReadbacks=new WeakMap();
  const pendingSends=new Set();
  const speechTurns=new Map();
  const transcript=[], replyTiming=[], notes=[], buffered=[];
  let emailResult=null, resultWrites=Promise.resolve();
  const silence=silenceCheck({speak:()=>{if(!callerSpeaking&&!processing&&!activeMark)conversation.askPresence();}});
  function armSilence(){if(firstAudio&&!closed&&!finishing&&!callerSpeaking&&!activeMark&&!activePlayback&&!processing)silence.arm(conversation.stage()==='receipt'?RECEIPT_SILENCE_MS:SILENCE_MS);}
  const write=patch=>{
    if(!row||simulation)return;
    resultWrites=resultWrites.then(()=>pool.query('update daisy_email_calls set transcript=$2,result=result||$3,updated_at=now() where id=$1',
      [row.id,JSON.stringify(transcript),JSON.stringify(patch||{})])).catch(error=>console.error('EMAIL transcript update',row.id,error.code||error.name));
  };
  const log=(role,text)=>{transcript.push({role,text,at:new Date().toISOString()});write();};
  const viaTwilio=message=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({...message,streamSid}));};
  const viaAI=message=>{if(ai?.readyState===WebSocket.OPEN)ai.send(JSON.stringify(message));};
  const hangingUp=()=>simulation?Promise.resolve(simulation.hangup()):phone.calls(row.sid).update({status:'completed'}).catch(()=>{});
  const goodbye=createGoodbyePlayback({sendMark:name=>viaTwilio({event:'mark',mark:{name}}),
    onPlayed:async at=>{write({goodbye_playback_confirmed_at:new Date(at).toISOString(),goodbye_hangup_requested_at:new Date().toISOString()});await hangingUp();}});
  function idleTimer(){
    clearTimeout(idle);
    if(!closed&&!finishing)idle=setTimeout(()=>finish('Caller silent'),55000);
  }
  let activePlayback;
  function cancelPlayback(){
    activePlayback?.abort();
    activePlayback=undefined;
  }
  async function play(entries,source=lastStop) {
    if(closed)return false;
    silence.cancel();
    const controller=new AbortController();
    activePlayback=controller;
    const send=payload=>viaTwilio({event:'media',media:{payload}});
    function markFirstAudio(){
      const at=Date.now();
      if(!firstAudio){
        firstAudio=new Date(at).toISOString();
        write({first_audio_to_stream_at:firstAudio});
      }
      if(source&&voicedTurn!==source.turn){
        voicedTurn=source.turn;replyTiming.push({turn:source.turn,speech_stop_to_first_audio_ms:at-source.at});
      }
    }
    const played=[];
    for(const entry of entries){
      if(controller.signal.aborted||closed)return false;
      const clip=typeof entry==='string'?row.audio[entry]:entry;
      if(!clip)continue;
      if(clip.stream){
        try{
          if(!await sendClip(clip,{send,signal:controller.signal,onFirst:markFirstAudio}))return false;
        }catch(error){
          if(controller.signal.aborted||closed)return false;
          console.error('EMAIL streamed reply failed',row.id,error.name);
          if(!clip.fallback)continue;
          const fallback=row.audio[clip.fallback];
          if(!fallback)continue;
          markFirstAudio();
          send(fallback.audio);
          played.push(fallback);
          continue;
        }
      }else{
        markFirstAudio();
        send(clip.audio);
      }
      if(controller.signal.aborted||closed)return false;
      played.push(clip);

    }
    if(!played.length)return false;
    log('daisy',played.map(clip=>clip.line).join(' '));
    activeMark='email-playback-'+(++markCounter);
    activeReadback=played.find(clip=>clip.readback===true);
    if(activeReadback)playedReadbacks.delete(activeReadback);
    viaTwilio({event:'mark',mark:{name:activeMark}});
    return true;
  }
  function tell(entries,source){
    if(finishing||closed)return;
    if(callerSpeaking){queuedReply={entries,source};return;}
    void play(entries,source);
  }
  function finish(reason,source,confirmation){
    if(finishing||closed)return;
    finishing=true;silence.cancel();clearTimeout(idle);clearTimeout(greetingTimer);
    cancelPlayback();
    if(activeMark)viaTwilio({event:'clear'});
    activeMark=null;
    write({normal_end_requested:true,outcome:'completed',ending:reason,messages_for_doug:notes,personal_vault_email:emailResult,
      stopped_reply_timing:replyTiming});
    goodbye.begin(++markCounter);
    void play(confirmation?[confirmation,'goodbye']:['goodbye'],source).then(played=>{
      if(played&&!closed){goodbye.audio();goodbye.complete('completed');}
    });
  }
  async function sendWelcome(address,confirmation){
    const email=row.payload.email;
    if(simulation){emailResult={id:'synthetic',address,received:false,status:'accepted'};return;}
    const result=await fetch(functions+'manager-daisy',{method:'POST',headers:{'Content-Type':'application/json','x-helux-key':key},
      body:JSON.stringify({action:'personal_vault_email',action_id:row.id,item:email.item,address,corrected_address_confirmation:confirmation}),
      signal:AbortSignal.timeout(14000)});
    const data=await result.json();
    if(!result.ok||!data.id)throw Error('Welcome send not accepted');
    emailResult={item:email.item,address,corrected:address!==email.address,id:data.id,resend_id:data.id,status:'accepted',received:false};
    write({personal_vault_email:emailResult});
  }
  function queueAnswer(event){
    const text=String(event.transcript||'').trim();
    if(!text||!firstAudio){armSilence();return;}
    const source=speechTurns.get(event.item_id)||lastStop;
    speechTurns.delete(event.item_id);
    processing++;silence.cancel();
    answerQueue=answerQueue.then(async()=>{
      if(closed||finishing)return;
      log('client',text);
      const result=await conversation.heard(text,source);
      if(!result?.ignored)idleTimer();
    }).catch(error=>console.error('EMAIL answer processing',row.id,error.name)).finally(()=>{
      processing--;armSilence();
    });
  }
  function connectAudio(){
    ai=new WebSocket('wss://api.openai.com/v1/realtime?model='+encodeURIComponent(model),{headers:{Authorization:'Bearer '+apiKey}});
    ai.on('open',()=>viaAI({type:'session.update',session:{type:'realtime',model,output_modalities:['audio'],
      audio:{input:{format:{type:'audio/pcmu'},noise_reduction:{type:'near_field'},
        transcription:{model:'gpt-4o-transcribe',language:'en'},
        turn_detection:{type:'server_vad',threshold:.65,prefix_padding_ms:300,silence_duration_ms:speechSilenceMs,create_response:false,interrupt_response:false}}}}}));
    ai.on('message',raw=>{
      try{
        const event=JSON.parse(raw);
        if(event.type==='session.updated'){clearTimeout(readinessTimer);sessionReady=true;if(simulation)simulation.ready=true;for(const payload of buffered.splice(0))viaAI({type:'input_audio_buffer.append',audio:payload});}
        if(event.type==='input_audio_buffer.speech_started'&&!finishing){
          const wasPlaying=!!activePlayback;
          cancelPlayback();
          callerSpeaking=true;silence.cancel();
          if(activeMark||wasPlaying){viaTwilio({event:'clear'});activeMark=null;activeReadback=null;}
        }
        if(event.type==='input_audio_buffer.speech_stopped'&&!finishing){
          callerSpeaking=false;lastStop={turn:++turn,at:Date.now()-speechSilenceMs};
          if(event.item_id)speechTurns.set(event.item_id,lastStop);
          queuedReply=null;
          armSilence();
        }
        if(event.type==='conversation.item.input_audio_transcription.completed')queueAnswer(event);
        if(event.type==='conversation.item.input_audio_transcription.failed'){speechTurns.delete(event.item_id);armSilence();}
        if(event.type==='error'&&!sessionReady)finish('Speech provider unavailable');
      }catch{armSilence();}
    });
    ai.on('error',()=>{if(!closed&&!finishing)finish('Speech provider unavailable');});
    readinessTimer=setTimeout(()=>{if(!sessionReady&&!closed)finish('Speech provider unavailable');},7000);
  }
  socket.on('message',async raw=>{
    try{
      const event=JSON.parse(raw);
      if(event.event==='start'&&!row){
        const custom=event.start.customParameters||{};
        if(simulation){
          row={id:randomUUID(),...simulation.fixture,result:{answer_webhook_at:new Date().toISOString()}};
          streamSid=event.start.streamSid;
        }else{
          if(!uuid.test(custom.id||''))return socket.close(1008);
          const saved=await read(custom.id);
          if(!saved||!equal(saved.token,custom.token)||saved.sid!==event.start.callSid)return socket.close(1008);
          row=saved;streamSid=event.start.streamSid;live.set(row.id,socket);
        }
        const lines=Object.fromEntries(Object.entries(row.audio).map(([name,clip])=>[name,clip.line]));
        conversation=createConversation({address:row.payload.email.address,lines,
          interpret:input=>classifyAnswer({...input,apiKey}),
          runSend:operation=>runBackground(pendingSends,operation),
          say:tell,send:sendWelcome,finish,
          prepareReadback:async address=>{
            if(row.payload.to==='+13055189384'&&address!=='drtglobal@gmail.com')throw Error('Owner test address is fixed');
            const line='I have '+spellEmail(address)+'. Is that correct?';
            return {...speechClip(line,speech),readback:true,fallback:'mismatch'};
          },
          readbackPlayed:clip=>playedReadbacks.get(clip),
          confirmMessage:async(_text,decision)=>{
            const line=repeatBack(decision.short_message);
            if(!line)return row.audio.acknowledged;
            return {...speechClip(line,speech),fallback:'acknowledged'};
          },listen:()=>!closed&&!finishing,
          receipt:value=>{if(emailResult){emailResult={...emailResult,received:value};write({personal_vault_email:emailResult});}},
          note:value=>notes.push(value),
        });
        connectAudio();
        const answeredAt=Date.parse(row.result.answer_webhook_at)||Date.now();
        greetingTimer=setTimeout(()=>{if(!finishing&&!closed){play(['opening']);idleTimer();}},Math.max(0,greetingDelayMs-(Date.now()-answeredAt)));
      }else if(event.event==='media'&&row&&!finishing){
        if(sessionReady)viaAI({type:'input_audio_buffer.append',audio:event.media.payload});
        else if(buffered.length<300)buffered.push(event.media.payload);
      }else if(event.event==='mark'&&row){
        if(!finishing&&activeMark===event.mark.name){
          if(activeReadback)playedReadbacks.set(activeReadback,Date.now());
          activeReadback=null;activeMark=null;activePlayback=undefined;armSilence();
        }
        if(finishing&&goodbye.acknowledge(event.mark.name)){
          hangupSafety=setTimeout(()=>{if(!closed)void hangingUp();},8000);
        }
      }else if(event.event==='stop'){socket.close();}
    }catch{socket.close(1008);}
  });
  socket.on('close',async()=>{
    closed=true;cancelPlayback();silence.cancel();clearTimeout(idle);clearTimeout(hangupSafety);clearTimeout(readinessTimer);clearTimeout(greetingTimer);
    goodbye.invalidate();ai?.close();
    if(!row||simulation)return;
    await answerQueue;
    await Promise.allSettled([...pendingSends]);
    write({stopped_reply_timing:replyTiming,messages_for_doug:notes,personal_vault_email:emailResult});
    await resultWrites;live.delete(row.id);await report(row.id).catch(()=>{});
  });
  socket.on('error',()=>socket.close());
});
server.on('upgrade',(req,socket,head)=>{
  if(req.url!=='/media'){socket.destroy();return;}
  sockets.handleUpgrade(req,socket,head,ws=>sockets.emit('connection',ws,req));
});
if(require.main===module)server.listen(Number(process.env.PORT)||10000,'0.0.0.0',()=>{
  if(process.env.RENDER_GIT_COMMIT)void initializeReplyTiming().catch(error=>console.error('email reply timing practice failed',error.message));
  if(process.env.RENDER_GIT_COMMIT)void initializePractice().catch(error=>console.error('EMAIL practice failed',error.message));
});
module.exports={createConversation};
