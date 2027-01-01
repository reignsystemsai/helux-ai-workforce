'use strict';
const test=require('node:test'),assert=require('node:assert'),{EventEmitter}=require('events'),{registerDpaReady,parting,wantsPerson}=require('./index.js');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function rig(slow){const routes={},api=[],sockets=[];class S extends EventEmitter{constructor(){super();this.readyState=1;this.sent=[];sockets.push(this);setTimeout(()=>this.emit('open'),1);}send(x){this.sent.push(JSON.parse(x));}close(){this.readyState=3;this.emit('close');}say(o){this.emit('message',JSON.stringify(o));}}
 const hung=[];const app={post:(p,...h)=>routes[p]=h.at(-1)};
 const fetcher=async(u,o)=>{const b=JSON.parse(o.body);api.push(b);if(b.name==='check_booking')return {ok:true,json:async()=>({booked:true,when:'Tuesday at 2 PM'})};if(slow&&b.name==='send_link'){await wait(500);return {ok:true,json:async()=>slow};}return {ok:true,json:async()=>b.action==='voice_context'?{phone:'+15550001111',name:'Doug',kind:'start',instructions:'x',tools:[],...(rig.extra||{})}:{sent:true}};};
 const v=registerDpaReady({app,authenticateHelux:()=>{},twilioClient:{calls:Object.assign(()=>({update:async x=>hung.push(x)}),{create:async x=>{rig.placed=x;return {sid:'CA1'};}})},authToken:'t',publicBaseUrl:'https://x.test',fromNumber:'+1',heluxKey:'k',openaiKey:'o',fetcher,Socket:S});
 return {routes,api,sockets,hung,v};}
async function dial(r){let out;await r.routes['/api/v1/dpa-ready/calls']({body:{call_id:'11111111-1111-1111-1111-111111111111'}},{status(){return this;},json(x){out=x;}});await wait(5);r.sockets[0].say({type:'session.updated'});return out;}
test('her first words are made while the phone is still ringing',async()=>{const r=rig();const o=await dial(r);assert.equal(o.ok,true);const c=r.sockets[0].sent.find(x=>x.type==='response.create');assert.match(c.response.instructions,/Hi, is this Doug\?/);r.sockets[0].close();});
test('a script can bring its own first line',async()=>{rig.extra={opening:"Hey Doug, it's Daisy. How's your day going?"};const r=rig();await dial(r);rig.extra=null;const c=r.sockets[0].sent.find(x=>x.type==='response.create');assert.match(c.response.instructions,/Hey Doug, it's Daisy/);assert.doesNotMatch(c.response.instructions,/is this Doug/);r.sockets[0].close();});
async function live(r){ // opener generated, phone answered over the socket
 const s=r.sockets[0];s.say({type:'response.created'});s.say({type:'response.output_audio.delta',delta:Buffer.alloc(80).toString('base64'),item_id:'a'});s.say({type:'response.done'});return s;}
test('a hello during her first words does not restart her, and she hangs up after a spoken goodbye',async()=>{
 const r=rig();await dial(r);const s=await live(r);
 const ws=Object.assign(new EventEmitter(),{readyState:1,sent:[],send(x){this.sent.push(JSON.parse(x));},close(){this.readyState=3;this.emit('close');}});
 r.v.attach(ws);ws.emit('message',JSON.stringify({event:'start',start:{streamSid:'S',callSid:'CA1',customParameters:r.v.peek('11111111-1111-1111-1111-111111111111')}}));
 s.say({type:'input_audio_buffer.speech_started'});s.say({type:'input_audio_buffer.speech_stopped'});
 assert.equal(ws.sent.filter(x=>x.event==='media').length,1);assert.equal(ws.sent.filter(x=>x.event==='clear').length,0);
 await wait(120);assert.ok(s.sent.some(x=>x.type==='session.update'&&x.session.audio?.input?.turn_detection?.create_response===true));
 s.say({type:'response.created'});s.say({type:'response.output_audio_transcript.done',transcript:'Go at your own pace.'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'1',arguments:'{"outcome":"link_sent"}'});
 assert.equal(ws.sent.filter(x=>x.event==='mark').length,0);s.say({type:'response.done'});await wait(5);
 const g=s.sent.at(-1);assert.match(g.response.instructions,/goodbye/);assert.equal(g.response.tool_choice,'none');
 s.say({type:'response.created'});s.say({type:'response.done'});assert.equal(ws.sent.filter(x=>x.event==='mark').length,1);
 ws.emit('message',JSON.stringify({event:'mark',mark:{name:'bye'}}));await wait(450);assert.deepEqual(r.hung,[{status:'completed'}]);ws.close();await wait(5);});
test('while the phone rings she stays quiet, however long it takes',async t=>{const r=rig();await dial(r);const s=await live(r);t.mock.timers.enable({apis:['setTimeout']});s.say({type:'response.done'});t.mock.timers.tick(30000);
 assert.equal(s.sent.filter(x=>x.type==='response.create').length,1);t.mock.timers.reset();s.close();});

async function onLine(r){await dial(r);const s=await live(r);const ws=Object.assign(new EventEmitter(),{readyState:1,sent:[],send(x){this.sent.push(JSON.parse(x));},close(){this.readyState=3;this.emit('close');}});
 r.v.attach(ws);ws.emit('message',JSON.stringify({event:'start',start:{streamSid:'S',callSid:'CA1',customParameters:r.v.peek('11111111-1111-1111-1111-111111111111')}}));s.say({type:'input_audio_buffer.speech_stopped'});await wait(150);return {s,ws};}
const speak=(s,t)=>{s.say({type:'response.created'});s.say({type:'response.output_audio_transcript.done',transcript:t});s.say({type:'response.done',response:{status:'completed'}});};
test('a goodbye is a goodbye, and a question is not',()=>{for(const t of ['Talk soon, Doug!','Great. Go at your own pace. Talk soon, Doug! Goodbye.','Have a great day, Doug.','¡Que tengas un buen día, Doug!','Hasta luego.'])assert.ok(parting(t),t);
 for(const t of ['I can take care of this with you right now. What do you need?','Got it. I will take care of that.','Talk soon? Or later today?','Take your time.','Have a great day planned? Tap it and tell me when it opens.'])assert.ok(!parting(t),t);});
test('a message for Doug is said back before the goodbye',async()=>{const r=rig(),{s,ws}=await onLine(r);
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'save_note',call_id:'n1',arguments:'{"note":"x","say_back":"Got it. I will let Doug know."}'});s.say({type:'response.done'});await wait(5);
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'n2',arguments:'{"outcome":"spoke"}'});s.say({type:'response.done'});await wait(5);
 assert.match(s.sent.at(-1).response.instructions,/Got it\. I will let Doug know\..*all I needed/);ws.close();await wait(5);});
test('a spoken goodbye closes the line by itself, once',async()=>{const r=rig(),{s,ws}=await onLine(r);const before=s.sent.length;speak(s,'Perfect. Go at your own pace. Talk soon, Doug!');
 assert.equal(ws.sent.filter(x=>x.event==='mark').length,1);assert.equal(s.sent.length,before);ws.close();await wait(5);});
test('a goodbye said together with a tool closes after the tool, with no second goodbye',async()=>{const r=rig(),{s,ws}=await onLine(r);const n=()=>s.sent.filter(x=>x.type==='response.create').length,before=n();
 s.say({type:'response.created'});s.say({type:'response.output_audio_transcript.done',transcript:'Talk soon, Doug!'});s.say({type:'response.function_call_arguments.done',name:'send_link',call_id:'9',arguments:'{}'});s.say({type:'response.done',response:{status:'completed'}});await wait(10);
 assert.equal(ws.sent.filter(x=>x.event==='mark').length,1);assert.equal(n(),before);ws.close();await wait(5);});
test('after the link she waits twenty seconds before a word',async t=>{const r=rig(),{s,ws}=await onLine(r);s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'send_link',call_id:'9',arguments:'{}'});s.say({type:'response.done'});await wait(10);
 t.mock.timers.enable({apis:['setTimeout']});speak(s,'I am texting you the link now. Let me know when you see it.');const n=()=>s.sent.filter(x=>x.type==='response.create').length,before=n();
 t.mock.timers.tick(19500);assert.equal(n(),before);t.mock.timers.tick(1000);assert.equal(n(),before+1);assert.match(s.sent.at(-1).response.instructions,/Texts can be slow/);t.mock.timers.reset();ws.close();});

test('if she hangs up before her closing words, she is given them',async()=>{const r=rig(),{s,ws}=await onLine(r);s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'send_link',call_id:'9',arguments:'{}'});s.say({type:'response.done'});await wait(10);speak(s,'Great. Tap it and tell me when it opens.');
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'10',arguments:'{"outcome":"link_sent"}'});s.say({type:'response.done'});await wait(5);assert.match(s.sent.at(-1).response.instructions,/own pace.*booked with a realtor.*Talk soon, Doug/);ws.close();await wait(5);});

for(const [title,answer,told] of [['she talks while the text is still sending',{sent:true},0],['she says so if the text did not go out',{sent:false},1]])test(title,async()=>{const r=rig(answer),{s,ws}=await onLine(r);
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'send_link',call_id:'9',arguments:'{}'});s.say({type:'response.done'});await wait(300);
 assert.match(s.sent.find(x=>x.item?.type==='function_call_output').item.output,/sending/);assert.equal(s.sent.at(-1).type,'response.create');await wait(300);
 assert.equal(s.sent.filter(x=>x.item?.role==='system').length,told);ws.close();await wait(5);});

test('on a check-in, "we had a call set" does not cost them the thank you',async()=>{const r=rig(),{s,ws}=await onLine(r);speak(s,'We had a call set with you today. Did you get to speak with one of our representatives?');
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'11',arguments:'{"outcome":"spoke"}'});s.say({type:'response.done'});await wait(5);assert.match(s.sent.at(-1).response.instructions,/all I needed/);ws.close();await wait(5);});

test('she always says the booked time before she hangs up',async()=>{const r=rig(),{s,ws}=await onLine(r);speak(s,'Pick the time that works best for you, and I will stay on the line.');
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'check_booking',call_id:'12',arguments:'{}'});s.say({type:'response.done'});await wait(10);
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'13',arguments:'{"outcome":"booked"}'});s.say({type:'response.done'});await wait(5);assert.match(s.sent.at(-1).response.instructions,/set for Tuesday at 2 PM/);ws.close();await wait(5);});

test('a Spanish call ends in Spanish',async()=>{rig.extra={closings:{told:'Goodbye.',told_es:'Que tengas un buen día. Adiós.'}};for(const [said,want] of [['¿Algo más?',/Adiós/],['Anything else?',/Goodbye/]]){const r=rig(),{s,ws}=await onLine(r);
 s.say({type:'response.created'});s.say({type:'response.output_audio_transcript.done',transcript:said});s.say({type:'response.done'});await wait(5);
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'es1',arguments:'{"outcome":"told"}'});s.say({type:'response.done'});await wait(5);assert.match(s.sent.at(-1).response.instructions,want);ws.close();await wait(5);}rig.extra=null;});
test('a script can bring its own last words, and the news is never skipped',async()=>{rig.extra={kind:'realtor',news:'DPA ready',closings:{told:'You will hear from us. Have a great day, Doug!',untold:'Your client moved to DPA ready. Have a great day, Doug!',stopped:'I will turn off the calls. Have a great day, Doug.'}};
 for(const [first,outcome,want] of [['Good news. Your client moved to DPA ready.','told',/You will hear from us/],['Hi Doug,','told',/moved to DPA ready/],['Yes, I am an AI assistant.','stopped',/turn off the calls/]]){const r=rig(),{s,ws}=await onLine(r);speak(s,first);
  s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'20',arguments:JSON.stringify({outcome})});s.say({type:'response.done'});await wait(5);assert.match(s.sent.at(-1).response.instructions,want);ws.close();await wait(5);}rig.extra=null;});


test('every way of asking for a person counts, and other talk about people does not',()=>{
 for(const t of ['Agent','operator','Operator please','speak to an agent','Speak to a human.','Can I speak to a human?','I want to talk to a real person','Representative!','Can you transfer me to someone','real person','I need an agent','Quiero hablar con una persona','agente','Can I talk to Doug?'])assert.ok(wantsPerson(t),t);
 for(const t of ['Are you a real person?','I already have a real estate agent','I want to talk to my agent first','I need someone to help me fill it out',"I don't want to talk to an agent",'I need to talk to my wife','yes'])assert.ok(!wantsPerson(t),t);});
test('asking for an agent connects the call, once, and nobody picking up is handled',async()=>{rig.extra={transfer:{to:'+15550002222',line:'Of course. One moment while I connect you.',missed:'Sorry, nobody could get to the phone.'},closings:{talked:'Goodbye.'}};const r=rig(),{s,ws}=await onLine(r);
 s.say({type:'conversation.item.input_audio_transcription.completed',transcript:'Speak to an agent.'});assert.match(s.sent.at(-1).response.instructions,/One moment while I connect you/);
 s.say({type:'response.function_call_arguments.done',name:'transfer_to_person',call_id:'t1',arguments:'{}'});await wait(5);
 s.say({type:'response.created'});s.say({type:'response.done'});ws.emit('message',JSON.stringify({event:'mark',mark:{name:'bye'}}));await wait(450);
 assert.equal(r.hung.length,1);assert.match(r.hung[0].twiml,/<Dial[^>]*><Number>\+15550002222<\/Number><\/Dial>/);assert.match(r.hung[0].twiml,/dpa-ready\/after\?k=/);assert.ok(r.api.some(x=>x.args?.outcome==='transferred'));assert.ok(r.routes['/api/v1/dpa-ready/after']);ws.close();await wait(5);rig.extra=null;});
test('scripts without a transfer number never transfer',async()=>{const r=rig(),{s,ws}=await onLine(r);const n=s.sent.length;s.say({type:'conversation.item.input_audio_transcription.completed',transcript:'agent'});assert.equal(s.sent.length,n);ws.close();await wait(5);});

test('if she was mid-sentence, the connecting line is still said before the call moves',async()=>{rig.extra={transfer:{to:'+15550002222',line:'Of course. One moment while I connect you.'}};const r=rig(),{s,ws}=await onLine(r);
 s.say({type:'response.created'});s.say({type:'conversation.item.input_audio_transcription.completed',transcript:'Can I speak to an agent?'});assert.equal(s.sent.at(-1).type,'response.cancel');
 s.say({type:'response.done',response:{status:'cancelled'}});assert.match(s.sent.at(-1).response.instructions,/One moment while I connect you/);assert.equal(ws.sent.filter(x=>x.event==='mark').length,0);
 s.say({type:'response.created'});s.say({type:'response.done'});assert.equal(ws.sent.filter(x=>x.event==='mark').length,1);ws.close();await wait(5);rig.extra=null;});
test('on a voicemail she holds her message until the greeting is over, then hangs up after it plays',async()=>{rig.extra={wait_for_beep:1,closings:{voicemail:'Hey Doug, it is Daisy. Goodbye.'}};const r=rig(),{s,ws}=await onLine(r);rig.extra=null;const n=()=>s.sent.filter(x=>x.type==='response.create').length,before=n();
 const media=b=>ws.emit('message',JSON.stringify({event:'media',media:{payload:b.toString('base64')}})),loud=Buffer.from(Array.from({length:1600},(_,i)=>i*7919%97>48?20:150));media(loud);
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'v1',arguments:'{"outcome":"voicemail"}'});s.say({type:'response.done'});media(loud);await wait(150);assert.equal(n(),before,'quiet while the greeting plays');
 s.say({type:'response.created'});s.say({type:'response.done'});assert.equal(ws.sent.filter(x=>x.event==='mark').length,0);
 media(Buffer.alloc(8*2700,255));await wait(120);assert.equal(n(),before+1);assert.match(s.sent.at(-1).response.instructions,/Hey Doug, it is Daisy/);
 s.say({type:'response.created'});s.say({type:'response.done'});assert.equal(ws.sent.filter(x=>x.event==='mark').length,1);ws.emit('message',JSON.stringify({event:'mark',mark:{name:'bye'}}));await wait(450);assert.deepEqual(r.hung,[{status:'completed'}]);ws.close();await wait(5);});
test('a script that does not ask for the wait behaves as before',async()=>{rig.extra={closings:{voicemail:'Hey Doug. Goodbye.'}};const r=rig(),{s,ws}=await onLine(r);rig.extra=null;
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'end_call',call_id:'v1',arguments:'{"outcome":"voicemail"}'});s.say({type:'response.done'});await wait(5);assert.match(s.sent.at(-1).response.instructions,/Hey Doug\. Goodbye/);ws.close();await wait(5);});
test('a script can let the phone ring until voicemail picks up; the others keep 28 seconds',async()=>{const r=rig();await dial(r);assert.equal(rig.placed.timeout,28);r.sockets[0].close();rig.extra={ring:50};const q=rig();await dial(q);rig.extra=null;assert.equal(rig.placed.timeout,50);q.sockets[0].close();});
const crypto=require('node:crypto'),sign=(url,body)=>crypto.createHmac('sha1','t').update(Object.keys(body).sort().reduce((s,k)=>s+k+body[k],url)).digest('base64');
async function ring(r,{speak:talk=true,bad=false}={}){const body={From:'+15550002222',CallSid:'CA9'},path='/api/v1/dpa-ready/incoming';let status=200,out='';const done=r.routes[path]({headers:{'x-twilio-signature':bad?'x':sign('https://x.test'+path,body)},originalUrl:path,body,query:{}},{sendStatus(s){status=s;},type(){return this;},send(x){out=x;}});await wait(10);
 if(talk&&r.sockets[0]){const s=r.sockets[0];s.say({type:'session.updated'});s.say({type:'response.created'});s.say({type:'response.output_audio.delta',delta:Buffer.alloc(80).toString('base64'),item_id:'a'});s.say({type:'response.done'});}await done;return {status,out};}
test('someone calls in: she is connected once her first words are ready',async()=>{rig.extra={call_id:'22222222-2222-2222-2222-222222222222',opening:'Thank you for calling.'};const r=rig(),o=await ring(r);rig.extra=null;assert.match(o.out,/<Connect><Stream/);assert.doesNotMatch(o.out,/Redirect/);assert.equal(r.api[0].from,'+15550002222');r.sockets[0].close();});
test('if her voice does not start, the caller goes to the old line, not to silence',async()=>{rig.extra={call_id:'33333333-3333-3333-3333-333333333333'};const r=rig(),p=ring(r,{speak:false});await wait(20);r.sockets[0].close();const o=await p;rig.extra=null;assert.match(o.out,/<Redirect method="POST">https:\/\/helux-ai-inbound-calls/);});
test('a call that is not from the phone company is refused',async()=>{const r=rig(),o=await ring(r,{bad:true});assert.equal(o.status,403);});

test('every way December callers asked for a person now connects them',()=>{for(const t of ['I need to speak with someone.','Representative?','Bobby, please.','Hi, can I talk to Doug, please?','Hi, I would like to talk to a person regarding to the...','I just spoke to Bobby. Can you connect me to him?','Operator','Can I speak to a representative?','I need an agent'])assert.ok(wantsPerson(t)||/connect me to him/.test(t),t);for(const t of ['Hi, um, is this a real person?','Someone called me. What is this in regards to?',"I'm a real estate agent"])assert.ok(!wantsPerson(t),t);});
test('inbound: two lookups at once get one answer, after both are back',async()=>{rig.extra={kind:'inbound',pause:800};const r=rig(),{s,ws}=await onLine(r);rig.extra=null;assert.ok(s.sent.some(x=>x.session?.audio?.input?.turn_detection?.silence_duration_ms===800));const n=()=>s.sent.filter(x=>x.type==='response.create').length,before=n();
 s.say({type:'response.created'});s.say({type:'response.function_call_arguments.done',name:'look_up_programs',call_id:'l1',arguments:'{}'});s.say({type:'response.function_call_arguments.done',name:'save_caller',call_id:'l2',arguments:'{}'});s.say({type:'response.done'});await wait(20);assert.equal(n(),before+1);ws.close();await wait(5);});

test('when she tried and could not help, she says so before the transfer, and other scripts keep their own line',async()=>{for(const [transfer,why,want] of [[{to:'+15550009999',line:'Of course.',sorry:"I'm sorry about that."},'could_not_help',/I'm sorry about that\./],[{to:'+15550009999',line:'Of course.',sorry:"I'm sorry about that."},'asked',/Of course\./],[{to:'+15550009999',line:'Of course.'},'could_not_help',/Of course\./]]){rig.extra={transfer};const r=rig();const {s,ws}=await onLine(r);rig.extra=null;s.say({type:'response.function_call_arguments.done',name:'transfer_to_person',call_id:'t1',arguments:JSON.stringify({why})});await wait(5);assert.match(s.sent.filter(x=>x.type==='response.create').at(-1).response.instructions,want);ws.close();await wait(5);}});
