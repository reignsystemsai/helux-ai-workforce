'use strict';

const express = require('express');
const http = require('node:http');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { Pool } = require('pg');
const twilio = require('twilio');
const WebSocket = require('ws');
const { prepareSpeech, words, emailFromSpeech, spellEmail } = require('../personal-call-audio');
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
const responseFallbackMs = 420;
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
  here:"I'm here.",
  sent:"Excellent, it's on its way. Let me know when it arrives, and I'll let Doug know you got it.",
  got:closingAudio,
  closing,
  goodbye:"Thanks, I'll let Doug know. Bye!",
  requestAddress:"Could you spell the email address for me?",
  mismatch:"I'll check with Doug before sending to a different address. " + closing,
  failed:"I couldn't confirm the email was sent. " + closing,
  working:"I'm sending it now.",
  wait:"Please let me know when the email arrives.",
  receipt:"Did the welcome email arrive?",
  acknowledged:"I'll pass that along to Doug. " + closing,
  tell:"What would you like me to tell Doug?",
};
const answerYes = text => /^(?:yes(?: .*)?|(?:yeah|yep|yup)(?: that(?: s| is) (?:right|correct|my email(?: address)?)| it is)?|that(?: s| is) my email(?: address)?|correct|that s (?:right|correct)|that is (?:right|correct)|i agree(?: with (?:that|it))?|absolutely|it is)$/.test(text) &&
  !/\b(?:but|wrong|different|no|not|neither)\b/.test(text);
const saysHello = text => /^(?:hello|hi|hey|are you there|can you hear me)(?: hello)*$/.test(text);
const endsNow = text => /^(?:bye|goodbye|i have to go|stop|stop calling|wrong number|that s it|that s all|nothing else|no that s it)$/.test(text);
const gotEmail = text => {
  const confirmation = text.replace(/^daisy\s+/, '').replace(/^i said\s+/, '');
  return /^(?:yes|correct|(?:yes |yeah )?(?:i )?(?:got it|got the (?:welcome )?email|received it|received the (?:welcome )?email|see it|have it|it arrived|the (?:welcome )?email arrived|it s here|it s in my inbox|it came(?: in| through)?))(?: (?:thanks|thank you|now))?$/.test(confirmation);
};

function prepareAudioFor(address) {
  const question = "I have your email as " + address + ". Is that correct?";
  const lines = { ...fixed, question, opening:"Hi! This is Daisy, Doug's digital assistant. Doug asked me to send you our welcome email. " + question };
  const speech = { key:apiKey, voice:process.env.OPENAI_VOICE || 'marin', language:'English' };
  return Promise.all(Object.entries(lines).map(async ([name,line]) => [name,{line,audio:await prepareSpeech(line,speech)}]))
    .then(Object.fromEntries);
}

app.use(express.json({limit:'64kb'}),express.urlencoded({extended:false,limit:'32kb'}));
app.get('/build',(_req,res)=>res.json({section:'Daisy Email Calls',trigger:'EMAIL',skill:skill.split('\n')[0],revision:process.env.RENDER_GIT_COMMIT||null,
  isolated_calls_table:'daisy_email_calls',dead_air_fallback_ms:responseFallbackMs,end_of_speech_ms:speechSilenceMs}));
app.get('/health',async(_req,res)=>{
  if(!base||!key||!apiKey||!auth||!account||!sender)return res.sendStatus(503);
  try{await storage();res.sendStatus(200);}catch{res.sendStatus(503);}
});
app.post('/calls',async(req,res)=>{
  if(!authorized(req))return res.sendStatus(401);
  const {action_id:id,phone:to,personal_vault_email:email}=req.body||{};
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
    const bullets=[...notes];
    if(email?.id)bullets.push('📧 Sent: DPA Help Center welcome email → '+row.payload.email.address+'. Received: '+(email.received?'YES':'NO')+'.');
    else bullets.push('DPA Help Center welcome email was not sent.');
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

sockets.on('connection',socket=>{
  let row, streamSid, ai, sessionReady=false, stage='confirm', previousQuestion='question', activeMark=null;
  let turn=0, markCounter=0, lastStop=null, voicedTurn=null, firstAudio=null, unsure=false, closed=false, finishing=false;
  let readinessTimer, deadline, idle, hangupSafety, finishLimit, requestInProgress, queuedReply, callerSpeaking=false;
  const transcript=[], replyTiming=[], notes=[], buffered=[];
  let emailResult=null, resultWrites=Promise.resolve();
  const write=patch=>{
    if(!row)return;
    resultWrites=resultWrites.then(()=>pool.query('update daisy_email_calls set transcript=$2,result=result||$3,updated_at=now() where id=$1',
      [row.id,JSON.stringify(transcript),JSON.stringify(patch||{})])).catch(error=>console.error('EMAIL transcript update',row.id,error.code||error.name));
  };
  const log=(role,text)=>{transcript.push({role,text,at:new Date().toISOString()});write();};
  const viaTwilio=message=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({...message,streamSid}));};
  const viaAI=message=>{if(ai?.readyState===WebSocket.OPEN)ai.send(JSON.stringify(message));};
  const hangingUp=()=>phone.calls(row.sid).update({status:'completed'}).catch(()=>{});
  const goodbye=createGoodbyePlayback({sendMark:name=>viaTwilio({event:'mark',mark:{name}}),
    onPlayed:async at=>{write({goodbye_playback_confirmed_at:new Date(at).toISOString(),goodbye_hangup_requested_at:new Date().toISOString()});await hangingUp();}});
  function idleTimer(){
    clearTimeout(idle);
    if(!closed&&!finishing)idle=setTimeout(()=>finish('Caller silent'),55000);
  }
  function play(entries,source=lastStop) {
    const clips=entries.map(x=>typeof x==='string'?row.audio[x]:x).filter(Boolean);
    if(!clips.length||closed)return;
    if(!firstAudio){firstAudio=new Date().toISOString();write({first_audio_to_stream_at:firstAudio});}
    const at=Date.now();
    if(source&&voicedTurn!==source.turn){
      voicedTurn=source.turn;replyTiming.push({turn:source.turn,speech_stop_to_first_audio_ms:at-source.at});
    }
    for(const clip of clips)viaTwilio({event:'media',media:{payload:clip.audio}});
    log('daisy',clips.map(x=>x.line).join(' '));
    activeMark='email-playback-'+(++markCounter);
    viaTwilio({event:'mark',mark:{name:activeMark}});
  }
  function tell(entries,source){
    if(finishing||closed)return;
    if(callerSpeaking){queuedReply={entries,source};return;}
    play(entries,source);
  }
  function finish(reason){
    if(finishing||closed)return;
    finishing=true;clearTimeout(deadline);clearTimeout(idle);
    if(activeMark)viaTwilio({event:'clear'});
    activeMark=null;
    write({normal_end_requested:true,outcome:'completed',ending:reason,messages_for_doug:notes,personal_vault_email:emailResult,
      stopped_reply_timing:replyTiming});
    goodbye.begin(++markCounter);
    play(['goodbye']);
    goodbye.audio();
    goodbye.complete('completed');
    finishLimit=setTimeout(()=>{if(!closed)void hangingUp();},15000);
  }
  async function sendWelcome(source){
    if(requestInProgress||emailResult?.id)return;
    stage='sending';previousQuestion='working';unsure=false;
    if(voicedTurn!==source?.turn)tell(['working'],source);
    requestInProgress=(async()=>{
      try{
        const email=row.payload.email;
        const result=await fetch(functions+'manager-daisy',{method:'POST',headers:{'Content-Type':'application/json','x-helux-key':key},
          body:JSON.stringify({action:'personal_vault_email',action_id:row.id,item:email.item,address:email.address}),
          signal:AbortSignal.timeout(14000)});
        const data=await result.json();
        if(!result.ok||!data.id)throw Error('Welcome send not accepted');
        emailResult={item:email.item,address:email.address,id:data.id,resend_id:data.id,status:'accepted',received:false};
        write({personal_vault_email:emailResult});
        if(!closed&&!finishing){stage='receipt';previousQuestion='receipt';tell(['sent'],source);}
      }catch(error){
        if(!closed&&!finishing){stage='closing';previousQuestion='closing';tell(['failed'],source);}
        console.error('EMAIL welcome send failed',row.id,error.message);
      }
    })();
  }
  function unclear(source){
    if(unsure){if(voicedTurn!==source?.turn)tell(['here'],source);return;}
    unsure=true;tell([previousQuestion],source);
  }
  async function heard(transcriptText){
    if(!row||closed||finishing)return;
    const text=String(transcriptText||'').trim();
    const source=lastStop;
    clearTimeout(deadline);
    if(!text){unclear(source);return;}
    log('client',text);
    const normalized=words(text);
    if(saysHello(normalized)){tell(voicedTurn===source?.turn?[previousQuestion]:['here',previousQuestion],source);return;}
    if(endsNow(normalized)){finish('Caller ended the conversation');return;}
    if(stage==='sending'){tell(['working'],source);return;}
    if(stage==='confirm'||stage==='readback'){
      if(answerYes(normalized)){await sendWelcome(source);return;}
      if(/^(?:no|incorrect|wrong|wrong address|that s wrong)$/.test(normalized)){
        stage='address';previousQuestion='requestAddress';unsure=false;tell(['requestAddress'],source);return;
      }
    }
    if(stage==='address'||stage==='confirm'){
      const claimed=emailFromSpeech(text);
      if(claimed){
        const matches=claimed===row.payload.email.address;
        const line="I heard "+spellEmail(claimed)+".";
        tell(['here'],source);
        const audio=await prepareSpeech(line,{key:apiKey,voice:process.env.OPENAI_VOICE||'marin',language:'English'}).catch(()=>null);
        stage=matches?'readback':'closing';
        previousQuestion=matches?'question':'closing';
        tell([audio?{line,audio}:null,matches?'question':'mismatch'],source);
        return;
      }
    }
    if(stage==='receipt'){
      if(gotEmail(normalized)){
        emailResult={...emailResult,received:true};write({personal_vault_email:emailResult});
        stage='closing';previousQuestion='closing';unsure=false;tell(['got'],source);return;
      }
      if(/^(?:no|not yet|nothing yet|i don t see it|i haven t received it)$/.test(normalized)){
        tell(['wait'],source);return;
      }
    }
    if(stage==='closing'){
      if(/^(?:no|no thanks|no thank you|all set)$/.test(normalized)){finish('Caller had nothing else to add');return;}
      if(/^(?:yes|yes please)$/.test(normalized)){stage='message';previousQuestion='tell';unsure=false;tell(['tell'],source);return;}
    }
    if(stage==='message'||stage==='closing'){
      if(normalized.split(' ').length>=3&&!/\b(?:what|who|where|how|why)\b/.test(normalized)){
        notes.push(text);stage='closing';previousQuestion='closing';unsure=false;tell(['acknowledged'],source);return;
      }
    }
    unclear(source);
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
        if(event.type==='session.updated'){clearTimeout(readinessTimer);sessionReady=true;for(const payload of buffered.splice(0))viaAI({type:'input_audio_buffer.append',audio:payload});}
        if(event.type==='input_audio_buffer.speech_started'&&!finishing){
          callerSpeaking=true;clearTimeout(deadline);queuedReply=null;
          if(activeMark){activeMark=null;viaTwilio({event:'clear'});}
          idleTimer();
        }
        if(event.type==='input_audio_buffer.speech_stopped'&&!finishing){
          callerSpeaking=false;lastStop={turn:++turn,at:Date.now()};const stopped=lastStop;
          clearTimeout(deadline);deadline=setTimeout(()=>{if(!closed&&!finishing)tell(['here'],stopped);},responseFallbackMs);
          if(queuedReply){const next=queuedReply;queuedReply=null;tell(next.entries,next.source);}
          idleTimer();
        }
        if(event.type==='conversation.item.input_audio_transcription.completed')void heard(event.transcript).catch(()=>unclear(lastStop));
        if(event.type==='conversation.item.input_audio_transcription.failed'){clearTimeout(deadline);unclear(lastStop);}
        if(event.type==='error'&&!sessionReady){tell(['failed']);finish('Speech provider unavailable');}
      }catch{if(sessionReady&&!finishing)unclear(lastStop);}
    });
    ai.on('error',()=>{if(!closed&&!finishing){tell(['failed']);finish('Speech provider unavailable');}});
    readinessTimer=setTimeout(()=>{if(!sessionReady&&!closed){tell(['failed']);finish('Speech provider unavailable');}},7000);
  }
  socket.on('message',async raw=>{
    try{
      const event=JSON.parse(raw);
      if(event.event==='start'&&!row){
        const custom=event.start.customParameters||{};
        if(!uuid.test(custom.id||''))return socket.close(1008);
        const saved=await read(custom.id);
        if(!saved||!equal(saved.token,custom.token)||saved.sid!==event.start.callSid)return socket.close(1008);
        row=saved;streamSid=event.start.streamSid;live.set(row.id,socket);
        play(['opening']);idleTimer();connectAudio();
      }else if(event.event==='media'&&row&&!finishing){
        if(sessionReady)viaAI({type:'input_audio_buffer.append',audio:event.media.payload});
        else if(buffered.length<300)buffered.push(event.media.payload);
      }else if(event.event==='mark'&&row){
        if(!finishing&&activeMark===event.mark.name)activeMark=null;
        if(finishing&&goodbye.acknowledge(event.mark.name)){
          hangupSafety=setTimeout(()=>{if(!closed)void hangingUp();},8000);
        }
      }else if(event.event==='stop'){socket.close();}
    }catch{socket.close(1008);}
  });
  socket.on('close',async()=>{
    closed=true;clearTimeout(deadline);clearTimeout(idle);clearTimeout(hangupSafety);clearTimeout(finishLimit);clearTimeout(readinessTimer);
    goodbye.invalidate();ai?.close();
    if(!row)return;
    await requestInProgress;
    write({stopped_reply_timing:replyTiming,messages_for_doug:notes,personal_vault_email:emailResult});
    await resultWrites;live.delete(row.id);await report(row.id).catch(()=>{});
  });
  socket.on('error',()=>socket.close());
});
server.on('upgrade',(req,socket,head)=>{
  if(req.url!=='/media'){socket.destroy();return;}
  sockets.handleUpgrade(req,socket,head,ws=>sockets.emit('connection',ws,req));
});
if(require.main===module)server.listen(Number(process.env.PORT)||10000,'0.0.0.0');
module.exports={answerYes,saysHello,endsNow,gotEmail};
