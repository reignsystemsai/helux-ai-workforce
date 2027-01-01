'use strict';
// Daisy for 100% ready buyers. Its own module: it shares no script, stage or prompt with manager-calls.js.
// Wording, tools and the contact lock live in the DPA Help Center "dpa-ready" function.
// Two promises: she speaks as soon as the line opens, and she always hangs up.
const {randomUUID,timingSafeEqual}=require('crypto'),{EventEmitter}=require('events'),twilio=require('twilio'),WebSocket=require('ws'),{beepListener}=require('./beep.js');
const DEFAULT_API='https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/dpa-ready',DEFAULT_BASE='/api/v1/dpa-ready',OLD_LINE='https://helux-ai-inbound-calls.onrender.com/api/v1/twilio/inbound?line=old',FRAME=160;
// A goodbye is the last sentence she says, never a question ("I can take care of this. What do you need?").
const parting=t=>/\b(?:good ?bye|bye|talk soon|take care(?! of)|(?:great|good|wonderful) (?:day|night|evening|one)|adi[oó]s|hasta (?:luego|pronto|ma[nñ]ana)|que tengas? (?:un )?(?:buen|excelente|lindo)[^.!?]*)(?![\wáéíóú])[^.!?]*[.!]*\s*$/i.test(String(t||'').trim());
// "Agent", "operator", "can I speak to a human": they want a person, now. Not "are you a human?" and not "my real estate agent".
const WHO='(?:agents?|operator|human(?: being)?|representative|rep|person|specialist|manager|supervisor|someone|somebody|doug(?:las)?|bobby|agente|operador|operadora|persona|humano|representante|alguien)';
const FILL='(?:(?:please|uh|um|hey|hi|hello|yes|yeah|no|okay|ok|daisy|just|a|an|the|real|live|actual|por favor|un|una|otra|with|to) )*';
const wantsPerson=t=>{const all=String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f’']/g,'');
 return all.split(/[.!?;,¿¡]+/).some(part=>{const w=part.replace(/[^a-z ]/g,' ').replace(/\s+/g,' ').trim();if(!w||/\b(?:dont|do not|not|no quiero|are you|is this|eres|my|mi)\b/.test(w))return false;
  return new RegExp('^'+FILL+WHO+'(?: (?:please|now|right now|por favor|ahora))*$').test(w)&&!/^(?:no |yes |hi |hello )*(?:someone|somebody|person|alguien)$/.test(w)
   ||new RegExp('\\b(?:speak|talk|connect|transfer|forward|get|put|give|need|want|hablar|hable|comunicar|comuniqueme|comunicame|pasar|paseme|pasame|transferir|transfierame|quiero|necesito)\\b(?: (?:me|to|with|through|on|over|a|an|the|real|live|actual|speak|talk|con|una|un|hablar|phone|line|actually|directly))* '+WHO+'\\b').test(w)&&!/\b(?:need|want|quiero|necesito|get|give)(?: me)? (?:someone|somebody|alguien)\b/.test(w);});};
const same=(a,b)=>{const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&timingSafeEqual(x,y);};

function registerDpaReady({app,authenticateHelux,twilioClient,authToken,publicBaseUrl,fromNumber,heluxKey,openaiKey,voice='marin',model='gpt-realtime-2.1',fetcher=fetch,Socket=WebSocket,API=DEFAULT_API,BASE=DEFAULT_BASE,FALLBACK=OLD_LINE}){
 const calls=new Map(),handoffs=new Map(),media=new WebSocket.WebSocketServer({noServer:true}),base=String(publicBaseUrl).replace(/\/$/,'');
 async function api(action,body){const r=await fetcher(API,{method:'POST',headers:{'Content-Type':'application/json','x-helux-key':heluxKey},body:JSON.stringify({action:'voice_'+action,...body}),signal:AbortSignal.timeout(12000)});const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||'Function answered '+r.status);return j;}
 const realtime=()=>new Socket('wss://api.openai.com/v1/realtime?model='+encodeURIComponent(model),{headers:{Authorization:'Bearer '+openaiKey}});
 const audio=(silence,threshold,reply=true,heard='A phone call with a home buyer, in English or sometimes Spanish.')=>({input:{format:{type:'audio/pcmu'},noise_reduction:{type:'near_field'},transcription:{model:'gpt-4o-transcribe',prompt:heard},turn_detection:{type:'server_vad',threshold,prefix_padding_ms:300,silence_duration_ms:silence,create_response:reply,interrupt_response:reply}},output:{format:{type:'audio/pcmu'},voice}});

 // One Daisy. "line" is the phone (or the practice line): play(base64), clear(), mark(name), hangup().
 function daisy(call,ctx){
  const hears='A phone call with '+call.name+(call.kind==='realtor'?', a real estate agent':call.kind==='company'?', a business':', a home buyer')+', in English or sometimes Spanish. They may say: Hello? Yes, this is '+call.name+'. Speaking. Who is this?';
  const ai=realtime(),said=[],early=[],seen=new Set(),muted=new Set();let patience=0,line=null,ready=false,open=false,active=false,ending=false,closed=false,turns=0,asked=0,stoppedAt=0,live=false,opener,lastWords='',last=false,next=null,quiet,cap,poll,finish,itemId=null,sentMs=0,startedAt=0,working=0,parted=false,nudges=0,beep=null,waitBeep;
  const lags=[],now=()=>new Date().toISOString(),send=e=>{if(ai.readyState===1)ai.send(JSON.stringify(e));};
  const say=words=>send({type:'response.create',response:{instructions:words}});
  // On the inbound line she answers once every lookup is back, instead of talking over the ones still running.
  const more=()=>call.kind==='inbound'&&working>0,inTheirs=call.kind==='inbound'?', in the language you have been speaking':'',PAUSE=Number(ctx.pause)||550;
  const hush=ms=>{clearTimeout(quiet);if(open&&!closed&&!ending)quiet=setTimeout(nobody,ms);};
  // After a link goes out they are busy with their phone, so she gives them real time before she speaks.
  const busyWithPhone=()=>call.waiting||call.texted||(call.kind==='newtime'&&turns>2);
  function nobody(){if(closed||ending||active)return hush(4000);if(busyWithPhone()&&asked===0){asked++;const first=!nudges++&&call.texted;say(first?'Say only: "Take your time. Texts can be slow." Then wait.':'Say only: "Take your time. I\'m right here." Then wait.');return hush(call.waiting?35000:25000);}
   if(asked++<(busyWithPhone()?2:1)){say('Say only'+inTheirs+': "Are you still there?" Then wait.');return hush(9000);}
   if(patience++<(ctx.patient||0))return hush(20000); // a business may put her on hold
   bye('Say only'+inTheirs+': "I\'ll let you go for now. Talk soon!"');}
  // Sometimes she reaches for the phone before her closing words. Then the closing words are given to her.
  function closing(outcome){if(ctx.closings){ // the script brings its own last words; the news is always said before a goodbye
    const c=ctx.closings,told=said.some(x=>x.role==='daisy'&&ctx.news&&new RegExp(ctx.news,'i').test(x.text));const es=/[¿¡ñáéíóú]/i.test([...said].reverse().find(x=>x.role==='daisy')?.text||'');return outcome==='told'&&!told&&c.untold||es&&c[outcome+'_es']||c[outcome]||'';}
   const before=[...said].reverse().find(x=>x.role==='daisy')?.text||'',end=' Talk soon, '+call.name+'!';
   if(outcome==='booked')return !call.booked||before.includes(call.booked)?'':"Perfect, I see you're "+(call.kind==='handoff'?"booked for "+call.booked+". Thank you for your time today. You're one step closer to becoming a homeowner. Have a great day, "+call.name+'!':'set for '+call.booked+'.'+end);
   if(/own pace|left off|call you|works best for you|all I needed|whenever you're ready|confirmation text|\ball set\b|a tu ritmo|te llamo/i.test(before))return '';
   if(outcome==='stopped')return '';
   if(outcome==='not_now'&&(call.texted||call.waiting||call.kind==='newtime'))return "No problem. The link is in your texts whenever you're ready."+end;
   if(outcome==='said_booked')return "It may take a minute to show on my end. You'll get a confirmation text once it's set."+end;
   if(outcome==='callback')return "Got it, I'll call you then."+(call.texted?" The link is in your texts too, so you have it.":'')+end;
   if(outcome==='spoke')return "Perfect, that's all I needed. Thank you, "+call.name+". Have a great day!";
   if(outcome==='link_sent'&&call.texted)return (call.kind==='checkin'||call.kind==='newtime'?'Pick the time that works best for you.':call.kind==='finish'?"Perfect. It's saved right where you left off.":"Perfect. Go at your own pace, and it saves as you go. Once it's in, we'll get you booked with a realtor.")+end;
   return '';}
  // She said goodbye, so the call is over: no second goodbye and no "are you still there?".
  function close(told){if(!told)api('tool',{call_id:call.id,name:'end_call',args:{outcome:call.texted||call.waiting?'link_sent':'said_goodbye'}}).catch(()=>{});ending=last=true;clearTimeout(quiet);clearInterval(poll);clearTimeout(finish);finish=setTimeout(hang,15000);if(!active)line?.mark('bye');}
  // The last thing she says is spoken by itself, with no tools, and the line closes when it has played.
  function bye(words){ending=true;clearTimeout(quiet);clearInterval(poll);clearTimeout(finish);finish=setTimeout(hang,20000);if(active){next=words;return;}last=true;send({type:'response.create',response:{instructions:words,tool_choice:'none'}});}
  // Voicemail: hold the message until the greeting is over and the beep has played. Only for scripts that ask for it.
  function leaveMessage(words){ending=true;beep=beep||beepListener();clearTimeout(quiet);clearInterval(poll);clearTimeout(finish);finish=setTimeout(hang,75000);
   send({type:'session.update',session:{type:'realtime',audio:{input:{turn_detection:audio(550,.6,false).input.turn_detection}}}});
   const until=Date.now()+30000;waitBeep=setInterval(()=>{if(closed)return clearInterval(waitBeep);if(!beep.ready()&&Date.now()<until)return;clearInterval(waitBeep);
    said.push({role:'system',text:beep.beeped()?'message after the beep':'message after a quiet moment',at:now()});bye('This is a voicemail. Say exactly this and nothing else: "'+words+'"');clearTimeout(finish);finish=setTimeout(hang,45000);},50);}
  function hang(){if(closed)return;clearTimeout(finish);if(call.handTo&&line?.transfer){const to=call.handTo;call.handTo=null;return line.transfer(to);}line?.hangup();}
  // They asked for a person. She says one line, then their call rings the team's phone. Only for scripts that bring a number.
  function handOff(sorry){const to=ctx.transfer?.to;if(!to||call.handed||ending||closed)return;call.handed=true;call.handTo=to;said.push({role:'system',text:'transfer to a person',at:now()});api('tool',{call_id:call.id,name:'end_call',args:{outcome:'transferred'}}).catch(()=>{});
   const es=/[¿¡ñáéíóú]/i.test([...said].reverse().find(x=>x.role==='daisy')?.text||'');const talking=active;line?.clear();bye('Say exactly this and nothing else: "'+(es?sorry&&ctx.transfer.sorry_es||ctx.transfer.line_es:sorry&&ctx.transfer.sorry||ctx.transfer.line)+'"');if(talking)send({type:'response.cancel'});}
  async function tool(e){if(seen.has(e.call_id))return;seen.add(e.call_id);if(e.name==='transfer_to_person'&&ctx.transfer?.to){let why='';try{why=JSON.parse(e.arguments||'{}').why;}catch{}return handOff(why==='could_not_help');}if(call.handed)return;let args={},out;try{args=JSON.parse(e.arguments||'{}');}catch{}
   if(e.name==='end_call'){if(ending)return;api('tool',{call_id:call.id,name:e.name,args}).catch(()=>{});said.push({role:'system',text:'end_call '+(args.outcome||''),at:now()});
    if(args.outcome==='voicemail'&&ctx.wait_for_beep&&ctx.closings?.voicemail)return leaveMessage(ctx.closings.voicemail);
    if(args.outcome==='stopped'&&!ctx.closings&&!/off (?:our|the) list|lista/i.test(lastWords))return bye('Say exactly this, kindly, in the language you have been speaking: "I understand. I\'ll take you off our list. Have a great day, '+call.name+'."');
    if(!parted&&!parting(lastWords)){const w=[call.back,closing(args.outcome)].filter(Boolean).join(' ');if(w)return bye('Say exactly this, warmly, in the language you have been speaking: "'+w+'"');}
    if(!parted&&!parting(lastWords))return bye('Say one short, warm goodbye to '+call.name+' in the language you have been speaking, like "Talk soon, '+call.name+'!" Nothing else.');
    return close(true);}
   // What they asked her to pass along is said back before the goodbye, even if she reaches for the phone first.
   if(e.name==='save_note'&&args.say_back&&!lastWords.trim())call.back=String(args.say_back).slice(0,240);
   working++;
   try{const job=api('tool',{call_id:call.id,name:e.name,args});
    // A text takes a few seconds to go out. She talks while it sends, and hears about it only if it fails.
    if(e.name==='send_link'&&!call.texted&&!call.waiting){if(call.texting)out={sending:true};else{call.texting=true;const checked=job.catch(err=>({sent:false,error:err.message})).then(x=>{call.texting=false;return x;});
      out=await Promise.race([checked,new Promise(r=>setTimeout(()=>r({sending:true}),250))]);
      if(out.sending)checked.then(x=>{said.push({role:'system',text:'link '+JSON.stringify(x),at:now()});if(x.sent||closed||ending)return;call.texted=call.waiting=false;clearInterval(poll);
       send({type:'conversation.item.create',item:{type:'message',role:'system',content:[{type:'input_text',text:"The text did not go through, but the link is in their email. Tell them that in one short sentence."}]}});if(active)call.owe=true;else send({type:'response.create'});});}}
    else out=await job;}catch(err){out={error:'That did not go through.'};console.error('DPA ready tool:',e.name,err.message);}
   if(out.wait===true)call.waiting=call.held=true; // they are opening something: give them quiet time until they speak
   working--;if(e.name==='check_booking'&&out.booked)call.booked=out.when;
   said.push({role:'system',text:e.name+' '+JSON.stringify(args)+' → '+JSON.stringify(out),at:now()});
   if(e.name==='send_link'&&(out.sent||out.sending)){if(call.kind==='handoff'){call.waiting=true;watch();}else call.texted=true;}
   send({type:'conversation.item.create',item:{type:'function_call_output',call_id:e.call_id,output:JSON.stringify(out)}});if(parted&&!active&&!working&&!ending&&!closed)return close();if(!closed&&!ending)call.owe=true;if(!active&&call.owe&&!more()){call.owe=false;send({type:'response.create'});}}
  // While they choose a time, look every two seconds so she can confirm it herself.
  function watch(){clearInterval(poll);let busy=false;poll=setInterval(async()=>{if(busy||closed||ending)return;busy=true;try{const b=await api('tool',{call_id:call.id,name:'check_booking',args:{}});if(b.booked){clearInterval(poll);call.waiting=false;said.push({role:'system',text:'They booked '+b.when,at:now()});api('tool',{call_id:call.id,name:'end_call',args:{outcome:'booked'}}).catch(()=>{});bye('Say exactly this, warmly, in the language you have been speaking: "Perfect, I see you\'re booked for '+b.when+'. Thank you for your time today. You\'re one step closer to becoming a homeowner. Have a great day, '+call.name+'!"');}}catch{}busy=false;},2000);}
  ai.on('open',()=>send({type:'session.update',session:{type:'realtime',model,output_modalities:['audio'],reasoning:{effort:'minimal'},instructions:ctx.instructions,tools:ctx.tools,tool_choice:'auto',audio:audio(PAUSE,.6,false,hears)}}));
  ai.on('message',raw=>{let m;try{m=JSON.parse(raw);}catch{return;}
   if(m.type==='session.updated'&&!ready){ready=true;say('Say exactly this and nothing else: "'+(ctx.opening||'Hi, is this '+call.name+'?')+'"');}
   if(m.type==='response.created'){active=true;lastWords='';parted=false;sentMs=0;startedAt=0;}
   // This model likes to speak its thinking first ("commentary"). Buyers never hear that part.
   if(m.type==='response.output_item.added'&&m.item?.phase==='commentary')muted.add(m.item.id);
   if(m.item_id&&muted.has(m.item_id)&&/^response\.output_audio/.test(m.type)){if(m.type==='response.output_audio_transcript.done')said.push({role:'system',text:'(muted) '+m.transcript,at:now()});return;}
   if(m.type==='response.output_audio.delta'){itemId=m.item_id;sentMs+=Buffer.byteLength(m.delta,'base64')/8;if(open){if(!startedAt){startedAt=Date.now();if(stoppedAt){lags.push(Date.now()-stoppedAt);stoppedAt=0;}}line.play(m.delta);}else early.push(m.delta);}
   if(m.type==='input_audio_buffer.speech_started'){clearTimeout(quiet);if(call.held)call.waiting=call.held=false;asked=patience=0;parted=false;if(!ending&&live){line?.clear();if(active&&itemId&&startedAt)send({type:'conversation.item.truncate',item_id:itemId,content_index:0,audio_end_ms:Math.max(0,Math.min(sentMs,Date.now()-startedAt))|0});}}
   if(m.type==='input_audio_buffer.speech_stopped'){turns++;if(live)stoppedAt=Date.now();else greet();}
   if(m.type==='conversation.item.input_audio_transcription.completed'&&m.transcript?.trim()){said.push({role:'buyer',text:m.transcript.trim(),at:now()});if(live&&ctx.transfer?.to&&wantsPerson(m.transcript))handOff();}
   if(m.type==='response.output_audio_transcript.done')lastWords+=' '+(m.transcript||'');
   if(m.type==='response.output_audio_transcript.done'&&m.transcript?.trim()){said.push({role:'daisy',text:m.transcript.trim(),at:now()});call.back='';}
   if(m.type==='response.function_call_arguments.done')void tool(m);
   if(m.type==='response.done'){active=false;if(!ending&&open&&m.response?.status!=='cancelled'&&parting(lastWords)){parted=true;if(!working)return close();return;}if(next){const w=next;next=null;bye(w);}else if(last)line?.mark('bye');else if(ending)return;else if(call.owe&&!more()){call.owe=false;send({type:'response.create'});}else hush(Math.max(0,startedAt?startedAt+sentMs-Date.now():0)+(call.waiting?25000:busyWithPhone()?20000:8000));}
   if(m.type==='error')console.error('DPA ready voice:',m.error?.code||m.error?.message||'unknown');});
  ai.on('error',e=>{console.error('DPA ready voice connection:',e.message);hang();});
  ai.on('close',()=>{if(!closed)hang();});
  function greet(){if(open||closed)return;clearTimeout(opener);open=true;startedAt=Date.now();for(const a of early.splice(0))line.play(a);
   const ends=()=>{if(active)return setTimeout(ends,60);setTimeout(()=>{live=true;send({type:'session.update',session:{type:'realtime',audio:{input:{turn_detection:audio(PAUSE,.6).input.turn_detection}}}});hush(9000);},Math.max(0,startedAt+sentMs-Date.now()-150));};ends();}
  return {
   // True once she has something to say.
   async warm(ms){const until=Date.now()+ms;while(Date.now()<until&&!closed){if(early.length)return true;await new Promise(r=>setTimeout(r,25));}return false;},
   answer(l){line=l;call.answered=true;
    // The first words were made while the phone was ringing. They play the moment the person finishes
    // "hello", or after a beat of silence. Until they have played, a "hello" on top of them is not an answer.
    opener=setTimeout(greet,call.incoming?250:1100);cap=setTimeout(()=>bye('Say only: "I have to let you go now. We\'ll follow up '+(call.kind==='company'?'with you':'by text')+'. Talk soon!"'),(Number(ctx.minutes)||6)*60000);},
   hear(b64){if(ctx.wait_for_beep)(beep=beep||beepListener()).hear(b64);if(ready)send({type:'input_audio_buffer.append',audio:b64});},
   marked(n){if(n==='bye'&&ending)setTimeout(hang,350);},
   async end(extra={}){if(closed)return;closed=true;[quiet,cap,finish,opener].forEach(clearTimeout);clearInterval(poll);clearInterval(waitBeep);try{ai.close();}catch{}calls.delete(call.id);
    said.push({role:'system',text:'Reply speed (ms): '+(lags.join(', ')||'none'),at:now()});
    await api('end',{call_id:call.id,sid:call.sid,transcript:said,...(call.topic?{topic:call.topic}:{}),...extra}).catch(e=>console.error('DPA ready save:',e.message));}
  };
 }

 // Practice line: an AI buyer and Daisy talk with real audio at real speed. No phone rings.
 function practice(call,ctx,d){
  const buyer=realtime(),toBuyer=[],toDaisy=[];let marks=[],over=false,up=false;const quietFrame=Buffer.alloc(FRAME,255);
  const stop=()=>{if(over)return;over=true;clearInterval(tick);clearTimeout(limit);try{buyer.close();}catch{}void d.end();};
  const put=(q,b64)=>{const b=Buffer.from(b64,'base64');for(let i=0;i<b.length;i+=FRAME)q.push(b.subarray(i,i+FRAME));},frame=q=>{const f=q.shift();return (f&&f.length===FRAME?f:f?Buffer.concat([f,quietFrame],FRAME):quietFrame).toString('base64');};
  buyer.on('open',()=>buyer.send(JSON.stringify({type:'session.update',session:{type:'realtime',model,output_modalities:['audio'],instructions:'You are playing a real person answering a phone call. Your name is '+call.name+'. '+(ctx.buyer||'You are friendly and you have a few minutes.')+' Speak briefly and naturally, one short sentence at a time. Never act like an assistant and never help the caller. When the caller says goodbye, say bye.',audio:{...audio(700,.6),output:{format:{type:'audio/pcmu'},voice:'cedar'}}}})));
  buyer.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='session.updated'&&!up){up=true;buyer.send(JSON.stringify({type:'response.create',response:{instructions:'Your phone just rang and you picked up. Say only: "Hello?"'}}));d.answer({play:b=>put(toBuyer,b),clear:()=>{toBuyer.length=0;},mark:n=>marks.push(n),hangup:stop});}
   if(m.type==='response.output_audio.delta')put(toDaisy,m.delta);if(m.type==='input_audio_buffer.speech_started')toDaisy.length=0;});
  buyer.on('error',stop);
  let last=Date.now(),due=0;const tick=setInterval(()=>{due+=Date.now()-last;last=Date.now();while(due>=20){due-=20;if(!up)continue;d.hear(frame(toDaisy));if(buyer.readyState===1)buyer.send(JSON.stringify({type:'input_audio_buffer.append',audio:frame(toBuyer)}));if(!toBuyer.length&&marks.length){const n=marks;marks=[];n.forEach(x=>d.marked(x));}}},20);
  const limit=setTimeout(stop,4*60000);
 }

 app.post(BASE+'/calls',authenticateHelux,async(req,res)=>{try{
  const id=String(req.body?.call_id||'');if(!/^[0-9a-f-]{36}$/.test(id)||calls.has(id))return res.status(422).json({error:'A new call ID is required'});
  const ctx=await api('context',{call_id:id}),call={id,token:randomUUID(),name:ctx.name,kind:ctx.kind};call.missed=ctx.transfer?.missed||'';calls.set(id,call);call.daisy=daisy(call,ctx);
  if(ctx.mode==='loop'){practice(call,ctx,call.daisy);return res.json({ok:true,practice:true});}
  const q='?id='+id+'&t='+call.token;
  try{const c=await twilioClient.calls.create({to:ctx.phone,from:fromNumber,url:base+BASE+'/voice'+q,method:'POST',statusCallback:base+BASE+'/status'+q,statusCallbackMethod:'POST',statusCallbackEvent:['completed'],timeout:Math.min(Math.max(Number(ctx.ring)||28,15),55),timeLimit:420});call.sid=c.sid;res.json({ok:true,sid:c.sid});}
  catch(e){void call.daisy.end({status:'failed'});res.status(502).json({error:'The phone company did not place the call'+(e.code?' ('+e.code+')':'')});}
 }catch(e){console.error('DPA ready call:',e.message);res.status(e.message==='locked'?403:500).json({error:e.message});}});
 // Someone is calling us. Their phone keeps ringing until her first words are ready, so she speaks the moment it connects.
 // If anything goes wrong, the call goes back to the line that has always answered.
 app.post(BASE+'/incoming',async(req,res)=>{if(!twilio.validateRequest(authToken,req.headers['x-twilio-signature']||'',base+req.originalUrl,req.body||{}))return res.sendStatus(403);
  const x=new twilio.twiml.VoiceResponse();let call;
  try{const topic=String(req.query?.topic||'');const ctx=await api('context',{from:req.body.From||'',sid:req.body.CallSid||'',...(topic?{topic}:{})});call={id:ctx.call_id,topic,token:randomUUID(),name:ctx.name,kind:ctx.kind,sid:req.body.CallSid,incoming:true,missed:ctx.transfer?.missed||''};
   if(calls.has(call.id))throw Error('already answering');calls.set(call.id,call);call.daisy=daisy(call,ctx);if(!await call.daisy.warm(4000))throw Error('her voice did not start');
   const s=x.connect().stream({url:base.replace(/^http/,'ws')+BASE+'/media'});s.parameter({name:'id',value:call.id});s.parameter({name:'t',value:call.token});
   setTimeout(()=>{if(!call.answered)void call.daisy.end({status:'failed'});},20000).unref?.();
  }catch(e){console.error('DPA ready incoming:',e.message);if(call?.daisy)void call.daisy.end({status:'failed'});x.redirect({method:'POST'},FALLBACK+(FALLBACK!==OLD_LINE&&req.query?.topic==='message'?'?topic=message':''));}
  res.type('text/xml').send(x.toString());});
 const known=req=>{const c=calls.get(String(req.query.id||''));return c&&same(req.query.t,c.token)&&twilio.validateRequest(authToken,req.headers['x-twilio-signature']||'',base+req.originalUrl,req.body||{})?c:null;};
 app.post(BASE+'/voice',(req,res)=>{const c=known(req);if(!c)return res.sendStatus(403);const x=new twilio.twiml.VoiceResponse(),s=x.connect().stream({url:base.replace(/^http/,'ws')+BASE+'/media'});s.parameter({name:'id',value:c.id});s.parameter({name:'t',value:c.token});res.type('text/xml').send(x.toString());});
 // Nobody picked up the transfer: say so kindly and tell the team.
 app.post(BASE+'/after',(req,res)=>{const h=handoffs.get(String(req.query.k||''));if(!h||!twilio.validateRequest(authToken,req.headers['x-twilio-signature']||'',base+req.originalUrl,req.body||{}))return res.sendStatus(403);handoffs.delete(String(req.query.k));
  const x=new twilio.twiml.VoiceResponse(),ok=req.body.DialCallStatus==='completed';if(!ok&&h.line)x.say({voice:'Polly.Joanna-Neural'},h.line);x.hangup();res.type('text/xml').send(x.toString());
  api('tool',{call_id:h.id,name:'transfer_result',args:{answered:ok,status:String(req.body.DialCallStatus||'')}}).catch(err=>console.error('DPA ready transfer result:',err.message));});
 app.post(BASE+'/status',(req,res)=>{const c=known(req);res.sendStatus(204);if(c)void c.daisy.end(['no-answer','busy','failed','canceled'].includes(req.body.CallStatus)?{status:req.body.CallStatus,no_answer:true}:{});});
 media.on('connection',ws=>{let call,stream;const out=e=>{if(ws.readyState===1)ws.send(JSON.stringify({streamSid:stream,...e}));};
  ws.on('message',raw=>{let e;try{e=JSON.parse(raw);}catch{return;}
   if(e.event==='start'){const p=e.start?.customParameters||{},c=calls.get(p.id);if(!c||!same(p.t,c.token))return ws.close(1008);call=c;stream=e.start.streamSid;
    c.daisy.answer({play:b=>out({event:'media',media:{payload:b}}),clear:()=>out({event:'clear'}),mark:n=>out({event:'mark',mark:{name:n}}),hangup:()=>{twilioClient.calls(e.start.callSid).update({status:'completed'}).catch(()=>{});setTimeout(()=>ws.close(),500);},
     transfer:to=>{const key=randomUUID(),x=new twilio.twiml.VoiceResponse();handoffs.set(key,{id:c.id,line:c.missed});setTimeout(()=>handoffs.delete(key),3600000).unref?.();x.dial({callerId:fromNumber,answerOnBridge:true,timeout:25,action:base+BASE+'/after?k='+key,method:'POST'}).number(to);
      twilioClient.calls(e.start.callSid).update({twiml:x.toString()}).catch(err=>{console.error('DPA ready transfer:',err.message);twilioClient.calls(e.start.callSid).update({status:'completed'}).catch(()=>{});});}});}
   else if(e.event==='media')call?.daisy.hear(e.media.payload);else if(e.event==='mark')call?.daisy.marked(e.mark?.name);});
  ws.on('close',()=>void call?.daisy.end());});
 return {attach:ws=>media.emit('connection',ws),peek:id=>({id,t:calls.get(id)?.token}),handleUpgrade(req,socket,head){if(new URL(req.url,'http://x').pathname!==BASE+'/media')return false;media.handleUpgrade(req,socket,head,ws=>media.emit('connection',ws,req));return true;}};
}
module.exports={registerDpaReady,parting,wantsPerson};
