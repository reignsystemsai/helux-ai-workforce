'use strict';
// The phone menu in front of Daisy on the incoming line. Plain phone-company voice, so it answers even when the AI is down.
// 1 application, 2 programs, 3 PREPHUB, 4 a person, anything else or nothing: Daisy.
const twilio=require('twilio');
const VOICE={voice:'Polly.Joanna-Neural'};
const GREETING='Thank you for calling the D P A Help Center. This call may be recorded. For questions about your application, press 1. For down payment programs, press 2. For help with Prep Hub, or signing in, press 3. To speak to an agent, press 4. Or stay on the line for Daisy, our virtual assistant.';
const TOPICS={1:'application',2:'programs',3:'prephub'};
function registerInboundMenu({app,authToken,publicBaseUrl,fromNumber,heluxKey,fetcher=fetch,API='https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/inbound-call',BASE='/api/v1/inbound-menu',DAISY='/api/v1/inbound-call/incoming'}){
 const base=String(publicBaseUrl).replace(/\/$/,'');
 async function api(action,body){const r=await fetcher(API,{method:'POST',headers:{'Content-Type':'application/json','x-helux-key':heluxKey},body:JSON.stringify({action:'voice_'+action,...body}),signal:AbortSignal.timeout(6000)});const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||'Function answered '+r.status);return j;}
 const caller=b=>api('menu',{from:b.From||'',sid:b.CallSid||''}),quietly=p=>p.catch(e=>console.error('Inbound menu:',e.message));
 const page=(path,make)=>app.post(BASE+path,async(req,res)=>{if(!twilio.validateRequest(authToken,req.headers['x-twilio-signature']||'',base+req.originalUrl,req.body||{}))return res.sendStatus(403);
  const x=new twilio.twiml.VoiceResponse();await make(x,req.body||{},req.query||{});res.type('text/xml').send(x.toString());});
 const daisy=(x,topic)=>x.redirect({method:'POST'},base+DAISY+'?topic='+topic);
 const ring=(x,to,down)=>{x.say(VOICE,'One moment while I connect you.');x.dial({callerId:fromNumber,answerOnBridge:true,timeout:20,action:base+BASE+'/after'+(down?'?down=1':''),method:'POST'}).number(to);};
 const voicemail=x=>{x.say(VOICE,'Nobody can get to the phone right now. Please leave your name, your number, and what you need after the tone, and someone will call you back.');
  x.record({maxLength:120,timeout:6,playBeep:true,transcribe:true,transcribeCallback:base+BASE+'/voicemail',action:base+BASE+'/bye',method:'POST'});x.redirect({method:'POST'},base+BASE+'/silent');};
 page('',x=>{x.gather({numDigits:1,timeout:4,action:base+BASE+'/choice',method:'POST'}).say(VOICE,GREETING);x.redirect({method:'POST'},base+BASE+'/choice');});
 page('/choice',async(x,b)=>{const d=String(b.Digits||'');if(d!=='4'){x.say(VOICE,'One moment.');return daisy(x,TOPICS[d]||'general');}
  const c=await quietly(caller(b));if(c?.transfer_to)ring(x,c.transfer_to);else daisy(x,'message');});
 // Nobody picked up: Daisy takes the message. If Daisy is down too, they leave a voicemail.
 page('/after',async(x,b,q)=>{if(b.DialCallStatus!=='completed')return q.down?voicemail(x):daisy(x,'message');
  x.hangup();await quietly((async()=>{const c=await caller(b);await api('tool',{call_id:c.call_id,name:'end_call',args:{outcome:'transferred'}});await api('tool',{call_id:c.call_id,name:'transfer_result',args:{answered:true,status:'completed'}});await api('end',{call_id:c.call_id,transcript:[{role:'system',text:'Pressed 4 and talked with a person',at:new Date().toISOString()}]});})());});
 // Daisy could not start. Ring the team, or take a voicemail. Never a dead line.
 page('/down',async(x,b,q)=>{const c=q.topic==='message'?null:await quietly(caller(b));if(c?.transfer_to)ring(x,c.transfer_to,true);else voicemail(x);});
 page('/bye',x=>{x.say(VOICE,'Thank you. Goodbye.');x.hangup();});
 page('/silent',async(x,b)=>{x.hangup();await quietly(caller(b).then(c=>api('tool',{call_id:c.call_id,name:'transfer_result',args:{answered:false,status:'no voicemail'}})));});
 page('/voicemail',async(x,b)=>{const said=String(b.TranscriptionText||'').trim().slice(0,300);await quietly(caller(b).then(c=>api('tool',{call_id:c.call_id,name:'take_message',args:{note:said?'Voicemail: '+said:'Left a voicemail. The recording is in Twilio.',call_back:true}})));});
 return {down:base+BASE+'/down'};
}
module.exports={registerInboundMenu,GREETING};
