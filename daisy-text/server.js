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
const { prepareSpeech } = require('../personal-call-audio');
const { createConversation, silenceCheck, SILENCE_MS, RECEIPT_WAIT_MS } = require('./conversation');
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
const { resolveText } = require('./vault');
const smsSender = '+16892681400';
const testPhone = '+13055189384';
const enabled = process.env.DAISY_TEXT_ENABLED === 'true';
const syntheticPractice = process.env.DAISY_TEXT_PRACTICE_ENABLED === 'true';
const ownerSmokeOnly = process.env.DAISY_TEXT_OWNER_SMOKE_ONLY !== 'false';
const speechSilenceMs = 550;
const greetingAfterAnswerMs = 1500;
const functions = 'https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const terminal = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled']);
const app = express();
const server = http.createServer(app);
const sockets = new WebSocket.Server({ noServer:true });
const pool = new Pool({ connectionString:process.env.DATABASE_URL, max:3 });
const phone = twilio(account, auth, { timeout:8000 });
let ready;

function storage() {
  if (!ready) ready = pool.query('create table if not exists daisy_text_calls (id uuid primary key, token uuid not null, payload jsonb not null, audio jsonb not null default \'{}\', state text not null default \'claiming\', sid text, transcript jsonb not null default \'[]\', result jsonb not null default \'{}\', synced boolean not null default false, updated_at timestamptz not null default now())')
    .then(()=>pool.query("create unique index if not exists daisy_text_owner_smoke_dial_once on daisy_text_calls ((payload->>'owner_smoke')) where payload->>'owner_smoke'='true' and not (state='failed' and sid is null)"))
    .then(()=>pool.query("drop index if exists daisy_text_owner_smoke_once"))
    .catch(error => { ready = null; throw error; });
  return ready;
}
async function read(id) { return (await pool.query('select * from daisy_text_calls where id=$1',[id])).rows[0]; }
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
const confirm = "I'll text that to the number I'm calling, is that okay?";
const fixed = {
  confirm,
  silence:"Are you still there?",
  sent:"It's on its way.",
  got:"Perfect, I'll let Doug know you received it. " + closing,
  closing,
  goodbye:"Thanks, I'll let Doug know. Bye!",
  failed:"I couldn't confirm the text was sent. " + closing,
  working:"I'm sending it now.",
  notReceived:"It can take a minute — please check your spam folder too. I'll let Doug know so he can resend. " + closing,
  askNumber:"What number should I text?",
  messageGoodbye:"I'll pass that along to Doug. Thanks, bye!",
  noteCallBack:"I'll tell Doug you asked for a call. Thanks, bye!",
  noteDocuments:"I'll let Doug know about the documents. Thanks, bye!",
  noteAppointment:"I'll tell Doug about the appointment. Thanks, bye!",
  noteQuestion:"I'll pass your question to Doug. Thanks, bye!",
  noteThanks:"I'll pass your thanks to Doug. Bye!",
  receipt:"Did the text come through?",
  destination:"I can only text the number I'm calling. " + closing,
  declined:"Okay. " + closing,
  tell:"What would you like me to tell Doug?",
};
const digitNames=['zero','one','two','three','four','five','six','seven','eight','nine'];
const digitLines=Object.fromEntries(digitNames.map((name,index)=>['digit'+index,name]));
const warmLabel=resolveText({item:'prephub-sign-in'}).label;
const speechOptions={key:apiKey,voice:process.env.OPENAI_VOICE || 'marin',language:'English'};
let reusableAudio, warmGreeting, audioPreparationStatus='pending';

async function prepareClip(name,line){
  for(let attempt=0;attempt<3;attempt++){
    try{return {line,audio:await prepareSpeech(line,speechOptions)};}
    catch(error){
      if(attempt===2)throw Error('Audio clip '+name+': '+error.message);
      await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
    }
  }
}

async function prepareReusableAudio(){
  const lines={...fixed,...digitLines,readbackStart:"I heard",readbackEnd:"Is that right?"};
  const entries=Object.entries(lines), result={};
  for(let offset=0;offset<entries.length;offset+=4){
    await Promise.all(entries.slice(offset,offset+4).map(async([name,line])=>{
      result[name]=await prepareClip(name,line);
    }));
  }
  return result;
}

function prepareAudioFor(label) {
  const opening="Hi! This is Daisy, Doug's digital assistant. Doug asked me to send "+label+". "+confirm;
  if(!reusableAudio){
    reusableAudio=prepareReusableAudio().catch(error=>{reusableAudio=null;throw error;});
  }
  if(label===warmLabel&&!warmGreeting){
    warmGreeting=prepareClip('opening',opening).catch(error=>{warmGreeting=null;throw error;});
  }
  const greeting=label===warmLabel?warmGreeting:prepareClip('opening',opening);
  return Promise.all([reusableAudio,greeting]).then(([clips,openingClip])=>({...clips,opening:openingClip}));
}

async function checkTextEligibility(id,to,brief) {
  const response=await fetch(functions+'manager-daisy',{
    method:'POST',headers:{'Content-Type':'application/json','x-helux-key':key},
    body:JSON.stringify({action:'personal_vault_text_allowed',action_id:id,phone:to,brief}),
    signal:AbortSignal.timeout(3500),
  });
  if(!response.ok)throw Error('SMS eligibility gateway returned '+response.status);
  const data=await response.json();
  if(typeof data.allowed!=='boolean')throw Error('SMS eligibility gateway returned no decision');
  return data.allowed;
}
async function eligibleToText(id,to,brief) {
  return checkTextEligibility(id,to,brief).catch(()=>false);
}

async function verifiedSender() {
  const numbers=await phone.incomingPhoneNumbers.list({phoneNumber:smsSender,limit:1});
  return numbers.some(number=>number.phoneNumber===smsSender&&number.capabilities?.sms===true);
}

let practiceSenderStatus='unchecked';
let eligibilityGatewayStatus='unchecked';

app.use(express.json({limit:'64kb'}),express.urlencoded({extended:false,limit:'32kb'}));
app.get('/build',(_req,res)=>res.json({section:'Daisy Text Calls',trigger:'TEXT',skill:skill.split('\n')[0],revision:process.env.RENDER_GIT_COMMIT||null,
  isolated_calls_table:'daisy_text_calls',silence_prompt_ms:SILENCE_MS,receipt_wait_ms:RECEIPT_WAIT_MS,greeting_after_answer_ms:greetingAfterAnswerMs,live_calls_enabled:enabled,synthetic_practice_enabled:syntheticPractice,owner_smoke_only:ownerSmokeOnly,sms_sender_status:practiceSenderStatus,eligibility_gateway_status:eligibilityGatewayStatus,audio_preparation_status:audioPreparationStatus,end_of_speech_ms:speechSilenceMs}));
app.get('/health',async(_req,res)=>{
  if(!base||!key||!apiKey||!auth||!account||!sender)return res.sendStatus(503);
  try{await storage();res.sendStatus(200);}catch{res.sendStatus(503);}
});
const practiceRevision=process.env.RENDER_GIT_COMMIT||'local';
let practicePromise;
function initializePractice(){
  if(!practicePromise)practicePromise=(async()=>{
    await pool.query('create table if not exists daisy_text_practice_results (revision text primary key, results jsonb, updated_at timestamptz not null default now())');
    const existing=(await pool.query('select results from daisy_text_practice_results where revision=$1',[practiceRevision])).rows[0];
    if(existing?.results)return existing.results;
    await pool.query('insert into daisy_text_practice_results(revision) values($1) on conflict do nothing',[practiceRevision]);
    const checks=await runPractice(input=>classifyAnswer({...input,apiKey}));
    await pool.query('update daisy_text_practice_results set results=$2,updated_at=now() where revision=$1',[practiceRevision,JSON.stringify(checks)]);
    return checks;
  })().catch(error=>{practicePromise=null;throw error;});
  return practicePromise;
}
app.get('/practice',async(_req,res)=>{
  try{
    const row=(await pool.query('select results from daisy_text_practice_results where revision=$1',[practiceRevision])).rows[0];
    const checks=row?.results;
    return res.json({revision:practiceRevision,state:Array.isArray(checks)?'complete':'pending',checks:checks??[]});
  }catch{return res.status(503).json({revision:practiceRevision,state:'pending',checks:[]});}
});

app.post('/calls',async(req,res)=>{
  if(!authorized(req))return res.sendStatus(401);
  if(!enabled)return res.status(503).json({error:'Live TEXT calls are disabled'});
  const {action_id:id,phone:to,personal_vault_text:brief}=req.body||{};
  const message=resolveText(brief);
  if(!uuid.test(id||'')||!/^\+[1-9]\d{7,14}$/.test(to||'')||req.body.voice_section!=='daisy-text'||
     req.body.direct_number!==true||req.body.owner_authorized!==true||!message){
    return res.status(422).json({error:'A complete owner-approved TEXT call is required'});
  }
  try{
    await storage();
    if(ownerSmokeOnly && to!==testPhone)return res.status(403).json({error:'This deployment is limited to the approved owner test number'});
    const practices=await initializePractice();
    if(practices.length!==20||practices.some(check=>!check.pass))return res.status(503).json({error:'TEXT practice gate has not passed'});
    if(!await eligibleToText(id,to,brief))return res.status(403).json({error:'Number does not meet the existing SMS eligibility requirements'});
    if(!await verifiedSender())return res.status(503).json({error:'The approved DPA SMS sender could not be verified'});
    const payload={to,brief,message,owner_smoke:ownerSmokeOnly};
    const inserted=await pool.query('insert into daisy_text_calls(id,token,payload) values($1,$2,$3) on conflict do nothing returning *',[id,randomUUID(),payload]);
    if(!inserted.rowCount){
      const previous=await read(id);
      return res.status(previous?.sid?200:409).json(previous?.sid?{ok:true,call_sid:previous.sid,status:previous.state}:{error:previous?'Existing TEXT dispatch is unconfirmed':'The approved owner smoke call has already been claimed'});
    }
    const row=inserted.rows[0];
    if(!await authorizeLiveOutbound({actionId:id,phone:to,key})){
      await pool.query("update daisy_text_calls set state='canceled' where id=$1",[id]);
      return res.status(403).json({error:'Call blocked by existing outbound requirements'});
    }
    let audio;
    try{audio=await prepareAudioFor(payload.message.label);}catch(error){
      console.error('TEXT audio preparation failed',id,error.message);
      await pool.query("update daisy_text_calls set state='failed' where id=$1",[id]);
      return res.status(502).json({error:'Approved call audio could not be prepared. No number was dialed.'});
    }
    await pool.query('update daisy_text_calls set audio=$2 where id=$1',[id,audio]);
    const call=await phone.calls.create({to,from:sender,url:callback(row,'voice'),method:'POST',
      statusCallback:callback(row,'status'),statusCallbackMethod:'POST',statusCallbackEvent:['initiated','ringing','answered','completed'],timeout:40,timeLimit:180});
    await pool.query("update daisy_text_calls set sid=$2,state=case when state='claiming' then $3 else state end where id=$1",[id,call.sid,call.status]);
    return res.json({ok:true,call_sid:call.sid,status:call.status});
  }catch(error){console.error('TEXT call dispatch failed',id,error.code||error.name);return res.status(502).json({error:'TEXT call dispatch unconfirmed; check status before retrying'});}
});

app.post('/voice',async(req,res)=>{
  try{
    const row=await read(req.query.id);
    if(!twilioAuthorized(req,row))return res.sendStatus(403);
    await pool.query("update daisy_text_calls set sid=$2,state='in-progress',result=result||$3 where id=$1 AND state NOT IN ('completed','busy','failed','no-answer','canceled')",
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
    let text=row.result.personal_vault_text;
    if(text?.sid){
      const delivery=await phone.messages(text.sid).fetch().catch(()=>null);
      if(delivery)text={...text,status:delivery.status,error_code:delivery.errorCode};
    }
    const notes=Array.isArray(row.result.messages_for_doug)?row.result.messages_for_doug.slice(0,4):[];
    const bullets=[
      'Message delivered: '+(text?.received?'YES':'NO'),
      'What they said: '+(notes.length?notes.join(' '):text?.received?'They confirmed the text arrived.':'No additional message.'),
    ];
    if(text?.sid)bullets.push('Sent: '+row.payload.message.label+' → '+(text.to||row.payload.to)+'. Received: '+(text.received?'YES':'NO')+'.'+(text.corrected_number?' ⚠️ Sent to corrected number':''));
    else bullets.push('Sent: '+(text?.status==='submitting'?'Submission unconfirmed.':'No text sent.'));
    if(['failed','undelivered','canceled'].includes(text?.status))bullets.push('Provider status: '+text.status+'.');
    const body=JSON.stringify({action_id:row.id,call_sid:row.sid,status:row.state,transcript:row.transcript,
      result:{...row.result,...(text?{personal_vault_text:text}:{}),summary_source:'daisy_text_call',summary_bullets:bullets,summary:bullets.join(' ')},provider_updated_at:row.updated_at});
    const stamp=String(Date.now());
    const signature=createHmac('sha256',key).update(stamp+'.'+body).digest('hex');
    const response=await fetch(functions+'manager-daisy-call-result',{method:'POST',
      headers:{'Content-Type':'application/json','x-helux-timestamp':stamp,'x-helux-signature':signature},body,signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error('Could not sync TEXT result');
    await pool.query('update daisy_text_calls set synced=true,result=result||$2 where id=$1',[id,text?{personal_vault_text:text}:{}]);
  }finally{syncing.delete(id);}
}

app.post('/status',async(req,res)=>{
  try{
    const row=await read(req.query.id);
    if(!twilioAuthorized(req,row))return res.sendStatus(403);
    const state=req.body.CallStatus;
    if(terminal.has(state)){
      await pool.query("update daisy_text_calls set state=$2,sid=$3,result=result||$4,updated_at=now() where id=$1",
        [row.id,state,req.body.CallSid,{duration_seconds:Number(req.body.CallDuration)||0}]);
      await report(row.id).catch(error=>console.error('TEXT result pending',row.id,error.message));
    }
    return res.sendStatus(204);
  }catch{return res.sendStatus(500);}
});
setInterval(async()=>{
  try{
    await storage();
    const done=await pool.query("select id from daisy_text_calls where synced=false and sid is not null and state in ('completed','busy','failed','no-answer','canceled') order by updated_at desc limit 12");
    for(const {id} of done.rows)void report(id).catch(()=>{});
  }catch{}
},7000).unref();

async function initializeReplyTiming(){
  await pool.query('create table if not exists daisy_reply_timing_practice (section text, revision text, results jsonb, primary key(section,revision))');
  const existing=await pool.query('select results from daisy_reply_timing_practice where section=$1 and revision=$2',['text',practiceRevision]);
  if(existing.rows.length)return;
  const payload={to:'+12025550123',message:{label:'the PREPHUB sign-in link'},brief:{item:'prephub-sign-in'}};
  const audio=await prepareAudioFor(payload.message.label);
  const results=await runReplyTiming({
    section:'text',fixture:{audio,payload},
    attach:(socket,simulation)=>sockets.emit('connection',socket,undefined,simulation),
    synthesize:line=>prepareSpeech(line,speechOptions),
  });
  await pool.query('insert into daisy_reply_timing_practice(section,revision,results) values($1,$2,$3) on conflict(section,revision) do update set results=excluded.results',
    ['text',practiceRevision,JSON.stringify(results)]);
}

sockets.on('connection',(socket,_req,simulation)=>{
  let row, streamSid, ai, conversation, sessionReady=false, activeMark=null;
  let turn=0, markCounter=0, lastStop=null, voicedTurn=null, firstAudio=null, closed=false, finishing=false;
  let readinessTimer, openingTimer, idle, hangupSafety, queuedReply, callerSpeaking=false;
  let answerQueue=Promise.resolve(), processing=0;
  const pendingSends=new Set();
  const speechTurns=new Map();
  const transcript=[], replyTiming=[], notes=[], buffered=[];
  let textResult=null, resultWrites=Promise.resolve();
  const silence=silenceCheck({speak:()=>{if(!callerSpeaking&&!processing&&!activeMark)tell(['silence']);}});
  function armSilence(){if(firstAudio&&!closed&&!finishing&&!callerSpeaking&&!activeMark&&!activePlayback&&!processing)silence.arm(conversation.silenceDelay());}
  const write=patch=>{
    if(!row||simulation)return;
    resultWrites=resultWrites.then(()=>pool.query('update daisy_text_calls set transcript=$2,result=result||$3,updated_at=now() where id=$1',
      [row.id,JSON.stringify(transcript),JSON.stringify(patch||{})])).catch(error=>console.error('TEXT transcript update',row.id,error.code||error.name));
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
        const answerAt=Date.parse(row.result.answer_webhook_at);
        write({first_audio_to_stream_at:firstAudio,greeting_clock:'answer_webhook',...(Number.isFinite(answerAt)?{answer_to_greeting_ms:at-answerAt}:{})});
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
          console.error('TEXT streamed reply failed',row.id,error.name);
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
    activeMark='text-playback-'+(++markCounter);

    viaTwilio({event:'mark',mark:{name:activeMark}});
    return true;
  }
  function tell(entries,source){
    if(finishing||closed)return;
    if(callerSpeaking){queuedReply={entries,source};return;}
    void play(entries,source);
  }
  function finish(reason,source,goodbyeClip='goodbye'){
    if(finishing||closed)return;
    finishing=true;silence.cancel();clearTimeout(idle);
    cancelPlayback();
    if(activeMark)viaTwilio({event:'clear'});
    activeMark=null;
    write({normal_end_requested:true,outcome:'completed',ending:reason,messages_for_doug:notes,personal_vault_text:textResult,
      stopped_reply_timing:replyTiming});
    goodbye.begin(++markCounter);
    void play([goodbyeClip],source).then(played=>{
      if(played&&!closed){goodbye.audio();goodbye.complete('completed');}
    });
  }
  function prepareNumber(number){
    const digits=[...number.replace('+','')];
    const pieces=[row.audio.readbackStart,...digits.map(digit=>row.audio['digit'+digit]),row.audio.readbackEnd];
    // Readback is assembled locally. Digits from this call never form a TTS request.
    return {
      line:"I heard "+digits.map(digit=>digitNames[Number(digit)]).join(', ')+". Is that right?",
      audio:Buffer.concat(pieces.map(piece=>Buffer.from(piece.audio,'base64'))).toString('base64'),
    };
  }
  async function sendText(corrected){
    const to=corrected||row.payload.to;
    if(simulation){textResult={sid:'synthetic',to,received:false,status:'accepted'};return;}
    if(ownerSmokeOnly&&to!==testPhone)throw Error('This call cannot text a different number');
    if(!await eligibleToText(row.id,to,row.payload.brief))throw Error('SMS is no longer allowed');
    const claim=await pool.query(
      "update daisy_text_calls set result=result||$2 where id=$1 and not (result ? 'personal_vault_text') and state='in-progress' returning id",
      [row.id,{personal_vault_text:{status:'submitting',received:false}}]);
    if(!claim.rowCount)throw Error('This SMS already has a send attempt or the call ended');
    textResult={status:'submitting',received:false};
    const message=await phone.messages.create({from:smsSender,to,body:row.payload.message.body});
    textResult={sid:message.sid,item:row.payload.brief.item||null,sender:smsSender,to,corrected_number:!!corrected,status:message.status,received:false};
    write({personal_vault_text:textResult});
    if(!message.sid||['failed','undelivered','canceled'].includes(message.status))throw Error('SMS provider declined the send');
  }
  function queueAnswer(event){
    const text=String(event.transcript||'').trim();
    if(!text){armSilence();return;}
    const source=speechTurns.get(event.item_id)||lastStop;
    speechTurns.delete(event.item_id);
    processing++;silence.cancel();
    answerQueue=answerQueue.then(async()=>{
      if(closed||finishing)return;
      log('client',text);
      const result=await conversation.heard(text,source);
      if(!result?.ignored)idleTimer();
    }).catch(error=>console.error('TEXT answer processing',row.id,error.name)).finally(()=>{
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
          if(activeMark||wasPlaying){viaTwilio({event:'clear'});activeMark=null;}
        }
        if(event.type==='input_audio_buffer.speech_stopped'&&!finishing){
          callerSpeaking=false;lastStop={turn:++turn,at:Date.now()-speechSilenceMs};
          if(event.item_id)speechTurns.set(event.item_id,lastStop);
          if(queuedReply){const next=queuedReply;queuedReply=null;tell(next.entries,next.source);}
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
          if(!enabled||!saved||!equal(saved.token,custom.token)||saved.sid!==event.start.callSid)return socket.close(1008);
          row=saved;streamSid=event.start.streamSid;live.set(row.id,socket);
        }
        conversation=createConversation({
          interpret:input=>classifyAnswer({...input,apiKey}),
          runSend:operation=>runBackground(pendingSends,operation),
          say:tell,send:sendText,prepareNumber,finish,
          confirmMessage:async answer=>{
            const confirmation=repeatBack(answer.short_message);
            if(!confirmation)return null;
            const line=confirmation+" "+fixed.goodbye;
            return {...speechClip(line,speechOptions),fallback:'messageGoodbye'};
          },
          listen:()=>!closed&&!finishing,
          receipt:value=>{if(textResult){textResult={...textResult,received:value};write({personal_vault_text:textResult});}},
          note:value=>notes.push(value),
        });
        const answered=Date.parse(row.result.answer_webhook_at);
        const delay=Number.isFinite(answered)?Math.max(0,greetingAfterAnswerMs-(Date.now()-answered)):greetingAfterAnswerMs;
        openingTimer=setTimeout(()=>{tell(['opening']);idleTimer();},delay);connectAudio();
      }else if(event.event==='media'&&row&&!finishing){
        if(sessionReady)viaAI({type:'input_audio_buffer.append',audio:event.media.payload});
        else if(buffered.length<300)buffered.push(event.media.payload);
      }else if(event.event==='mark'&&row){
        if(!finishing&&activeMark===event.mark.name){activeMark=null;activePlayback=undefined;armSilence();}
        if(finishing&&goodbye.acknowledge(event.mark.name)){
          hangupSafety=setTimeout(()=>{if(!closed)void hangingUp();},8000);
        }
      }else if(event.event==='stop'){socket.close();}
    }catch{socket.close(1008);}
  });
  socket.on('close',async()=>{
    closed=true;cancelPlayback();silence.cancel();clearTimeout(idle);clearTimeout(hangupSafety);clearTimeout(readinessTimer);clearTimeout(openingTimer);
    goodbye.invalidate();ai?.close();
    if(!row||simulation)return;
    await answerQueue;
    await Promise.allSettled([...pendingSends]);
    write({stopped_reply_timing:replyTiming,messages_for_doug:notes,personal_vault_text:textResult});
    await resultWrites;live.delete(row.id);await report(row.id).catch(()=>{});
  });
  socket.on('error',()=>socket.close());
});
server.on('upgrade',(req,socket,head)=>{
  if(req.url!=='/media'){socket.destroy();return;}
  sockets.handleUpgrade(req,socket,head,ws=>sockets.emit('connection',ws,req));
});
if(require.main===module)server.listen(Number(process.env.PORT)||10000,'0.0.0.0',()=>{
  if(process.env.RENDER_GIT_COMMIT)void initializeReplyTiming().catch(error=>console.error('text reply timing practice failed',error.message));
  if(enabled){
    void prepareAudioFor(warmLabel).then(
      ()=>{audioPreparationStatus='ready';console.info('TEXT approved audio cache ready');},
      error=>{audioPreparationStatus='failed';console.error('TEXT audio warmup failed',error.message);},
    );
  }
  if(syntheticPractice&&process.env.RENDER_GIT_COMMIT){
    void initializePractice().catch(error=>console.error('TEXT practice failed',error.message));
    void checkTextEligibility('00000000-0000-4000-8000-000000000000','+12025550123',{item:'prephub-sign-in'}).then(
      allowed=>{eligibilityGatewayStatus=allowed?'unexpected-allow':'verified-rejected-inactive-call';},
      ()=>{eligibilityGatewayStatus='gateway-unavailable';},
    );
    void verifiedSender().then(
      verified=>{practiceSenderStatus=verified?'verified':'not-on-account-or-not-sms-capable';},
      error=>{practiceSenderStatus='lookup-failed';console.error('TEXT sender lookup failed',error.code||error.name);},
    );
  }
});
module.exports={createConversation};
