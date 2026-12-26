const test=require('node:test'),assert=require('node:assert/strict');
// Reuse the phone-call test bench from manager-calls.test.js without running that file's own tests.
const bench=require('node:fs').readFileSync(require('node:path').join(__dirname,'manager-calls.test.js'),'utf8').split('\n').filter(line=>!/^(?:test\(|for\()/.test(line)).slice(0,14).join('\n');
const {fixture,liveSession,event}=new Function('require','__dirname',bench+'\nreturn {fixture,liveSession,event};')(require,__dirname);


// ---- Doug's personal calls: instant greeting, his closing line, and hanging up ----
const flow=require('./personal-call-flow');
const VOICE=Buffer.alloc(160,0x20).toString('base64'),SILENT=Buffer.alloc(160,0xff).toString('base64');
const tick=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function personalCall({text='This is a test call.',audio=true}={}){
 const f=fixture(),original=f.context.fetch;
 f.context.fetch=async(url,options)=>String(url).endsWith('/audio/speech')?(audio?{ok:true,arrayBuffer:async()=>Buffer.alloc(24000,0x30)}:{ok:false}):original(url,options);
 // Quiet waits run 100x faster so the whole ending can be tested.
 const realTimer=f.context.setTimeout;f.context.setTimeout=(fn,ms)=>[1800,2500,8000].includes(ms)?setTimeout(fn,ms/100):realTimer(fn,ms);
 Object.assign(f.payload,{lead_id:null,phone:'+15555550101',direct_number:true,call_mode:'direct_number',owner_authorized:true,caller_settings:{version:11,settings:{recording_mode:'off',script_delivery:'verbatim',voice:'marin'}},
  script:{objective:'Test',opening:'Hi, this is Daisy with DPA Help Center.',key_points:['Test'],script_text:'Hi, this is Daisy with DPA Help Center.\n'+text}});
 const {ai,socket,c}=await liveSession(f);await tick(5);
 const said=()=>ai.sent.filter(e=>e.type==='response.create').map(e=>e.response.instructions||'');
 const hear=async(payload,n)=>{for(let i=0;i<n;i++)await event(socket,{event:'media',media:{payload}});};
 const client=async(words,id)=>{await event(ai,{type:'input_audio_buffer.speech_started'});await event(ai,{type:'input_audio_buffer.speech_stopped'});await event(ai,{type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript:words});};
 const daisy=async(words,id)=>{await event(ai,{type:'response.created'});await event(ai,{type:'response.output_audio.delta',delta:VOICE});await event(ai,{type:'response.output_audio_transcript.done',item_id:id,transcript:words});await event(ai,{type:'response.done',response:{status:'completed'}});const mark=socket.sent.filter(e=>e.event==='mark').at(-1);await event(socket,{event:'mark',mark:mark.mark});};
 return {f,ai,socket,c,said,hear,client,daisy};
}
const CLOSING="Thank you. Is there anything you'd like me to pass along to Doug before I let you go?",BYE='Thank you for your time. It was a pleasure speaking with you. Have a nice day. Goodbye.';

test('Personal call: greeting plays right after hello, before the voice model is even ready',async()=>{
 const p=await personalCall();
 await p.hear(VOICE,20);assert.equal(p.socket.sent.filter(e=>e.event==='media').length,0,'never talks over the hello');
 await p.hear(SILENT,14);assert.ok(p.socket.sent.some(e=>e.event==='media'),'speaks within 300ms of the hello');
 assert.match(p.c.transcript[0]?.text||'',/^Hi! This is Daisy, Doug's digital assistant\. This is a test call\./);
 assert.equal(p.said().length,0);p.socket.close();
});
test('Personal call: if nobody says hello she still starts within a second',async()=>{
 const p=await personalCall();await p.hear(SILENT,30);assert.equal(p.socket.sent.filter(e=>e.event==='media').length,0);
 await p.hear(SILENT,6);assert.ok(p.socket.sent.some(e=>e.event==='media'));p.socket.close();
});
test('Personal call: message, then his closing line, then goodbye and hang up',async()=>{
 const p=await personalCall();await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);
 assert.ok(p.ai.sent.some(e=>e.item?.role==='assistant'),'the model knows what was already said');
 await event(p.socket,{event:'mark',mark:{name:'personal-opening'}});await tick(60);
 assert.ok(p.said().at(-1).includes(CLOSING));await p.daisy(CLOSING,'close');
 await p.client("No, I'm good. Thank you.",'no');await tick(5);
 assert.ok(p.said().at(-1).includes(BYE));assert.equal(p.f.counts.hangups||0,0);
 await p.daisy(BYE,'bye');await tick(1100);assert.equal(p.f.counts.hangups,1);p.socket.close();
});
test('Personal call: silence after the closing line still ends the call',async()=>{
 const p=await personalCall();await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);
 await event(p.socket,{event:'mark',mark:{name:'personal-opening'}});await tick(60);await p.daisy(CLOSING,'close');await tick(120);
 assert.ok(p.said().at(-1).includes(BYE));p.socket.close();
});
async function toClosing(){
 const p=await personalCall();await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);
 await event(p.socket,{event:'mark',mark:{name:'personal-opening'}});await tick(60);await p.daisy(CLOSING,'close');return p;
}
test('Personal call: they share something, she reads it back once, then goodbye and hang up',async()=>{
 const p=await toClosing();await p.client('Yes, tell Doug I will be there at five.','share');await tick(5);
 assert.match(p.said().at(-1),/read back/);assert.match(p.said().at(-1),/I'll let Doug know/);
 await p.daisy("I'll let Doug know you'll be there at five.",'readback');await tick(60);
 assert.ok(p.said().at(-1).includes(BYE));await p.daisy(BYE,'bye');await tick(1100);assert.equal(p.f.counts.hangups,1);
 assert.equal(p.said().filter(x=>x.includes(CLOSING)).length,1,'the signature question is asked once');p.socket.close();
});
test('Personal call: talking over the goodbye cannot cut it off or keep the line open',async()=>{
 const p=await toClosing();await p.client("No, that's all.",'no');await tick(5);
 const mute=p.ai.sent.findIndex(e=>e.type==='session.update'&&e.session.audio?.input?.turn_detection===null),bye=p.ai.sent.findIndex(e=>e.response?.instructions?.includes(BYE));
 assert.ok(mute>-1&&mute<bye,'stops listening for interruptions before the goodbye');
 await event(p.ai,{type:'response.created'});await event(p.ai,{type:'response.output_audio.delta',delta:VOICE});
 await event(p.ai,{type:'input_audio_buffer.speech_started'});await event(p.ai,{type:'response.done',response:{status:'cancelled'}});
 await tick(1100);assert.equal(p.f.counts.hangups,1);p.socket.close();
});
test('Personal call: a plain yes gets go ahead, then the readback',async()=>{
 const p=await toClosing();await p.client('Yes, actually.','yes');await tick(5);assert.match(p.said().at(-1),/go ahead/);
 await p.daisy("Of course, go ahead. I'm listening.",'listen');await p.client('Ask him to bring the keys.','share');await tick(5);
 assert.match(p.said().at(-1),/read back/);p.socket.close();
});
test('Personal call: a correction is read back again; agreement ends the call',async()=>{
 const p=await toClosing();await p.client('Tell him five.','share');await p.daisy("I'll let Doug know five.",'r1');
 await p.client('No, I said nine, not five.','fix');await tick(5);assert.match(p.said().at(-1),/corrected version/);assert.equal(p.c.result.normal_end_requested,undefined);
 await p.daisy("I'll let Doug know nine.",'r2');await p.client("Yes, that's right. Thank you.",'ok');await tick(5);assert.ok(p.said().at(-1).includes(BYE));p.socket.close();
});
test('Personal call: without prepared audio she falls back to speaking live',async()=>{
 const p=await personalCall({audio:false});await p.hear(SILENT,40);assert.equal(p.said().length,0);
 await event(p.ai,{type:'session.updated'});await tick(1000);assert.match(p.said()[0],/This is Daisy, Doug's digital assistant/);p.socket.close();
});
test('Personal call: a hello during the greeting does not make her start over',async()=>{
 const p=await personalCall();await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);await p.client('Hello?','hello');await tick(5);assert.equal(p.said().length,0);p.socket.close();
});
test('No, but tell him is not a goodbye',()=>{
 for(const yes of ['No.','Nope, that’s it.','No thank you','No, I’m good, thanks','No, that’s all. Have a good day.','That’s all','Nothing else','Okay, no.','No, gracias'])assert.equal(flow.nothingToShare(yes),true,yes);
 for(const no of ['No, but tell him to call me','No, I said nine, not five.','No parking after six','Yes','Actually one thing','No wait, I have a question','Can you repeat that?','Who is this?'])assert.equal(flow.nothingToShare(no),false,no);
 assert.equal(flow.isClosingQuestion(CLOSING),true);assert.equal(flow.isClosingQuestion('What time works?'),false);
});

test('Daisy knows a personal call from a business call and introduces herself once',async()=>{
 const p=await personalCall({text:'This is Daisy with DPA Help Center. I would like to book a table for two on Friday at seven.'});
 await p.hear(SILENT,36);const said=p.c.transcript[0].text;
 assert.equal(said,"Hi! This is Daisy, Doug's digital assistant. I would like to book a table for two on Friday at seven.");
 assert.match(p.ai.sent[0].session.instructions,/PERSONAL call for Doug/);p.socket.close();
 const b=await personalCall({text:'Your PREPHUB plan is ready and Doug wants to go over your down payment options.'});
 await b.hear(SILENT,36);assert.match(b.c.transcript[0].text,/^Hi! This is Daisy from the Down Payment Assistance Help Center\. Your PREPHUB plan/);assert.match(b.ai.sent[0].session.instructions,/BUSINESS call/);b.socket.close();
 assert.equal(flow.isBusinessCall('Tell my mom I will call her tonight'),false);assert.equal(flow.isBusinessCall('Ask the inspector if he can come Tuesday'),false);
});
test('Home buying calls for a client are First-Time Homebuyers; his own house stays personal; loans stay DPA',async()=>{
 const p=await personalCall({text:"I'm calling to schedule a home inspection for our client Maya Lopez at 12 Oak Street in Miami. Do you have anything Tuesday morning?"});
 await p.hear(SILENT,36);assert.match(p.c.transcript[0].text,/^Hi! This is Daisy with First-Time Homebuyers\. I'm calling to schedule a home inspection/);assert.match(p.ai.sent[0].session.instructions,/BUSINESS call for First-Time Homebuyers/);assert.doesNotMatch(p.ai.sent[0].session.instructions,/Introduce yourself as Daisy from the Down Payment/);p.socket.close();
 for(const t of ['We need a home insurance quote for our client.','I am calling the listing agent about 4 Pine Road.','Can you confirm the property showing at two?'])assert.equal(flow.isHomesCall(t),true,t);
 for(const t of ['Ask when they can do the home inspection at my house','Your PREPHUB plan is ready.','Doug wants to go over your down payment options.','Ask the inspector if he can come Tuesday','I would like to book a table for two.'])assert.equal(flow.isHomesCall(t),false,t);
});
test('Restaurant call: she keeps working on the booking instead of closing early',async()=>{
 const p=await personalCall({text:'I would like to book a table for two on Friday at seven.'});await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);
 await p.client('Sure, what name is that under?','name');await tick(5);const said=p.said().at(-1);
 assert.match(said,/If the goal is not finished/);assert.match(p.ai.sent[0].session.instructions,/Douglas Thompson/);assert.match(p.ai.sent[0].session.instructions,/never accept a different time/);p.socket.close();
});

test('On hold: Daisy waits quietly instead of closing or hanging up',async()=>{
 const p=await personalCall({text:'I would like to book a table for two on Friday at seven.'});await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);
 await p.client('Sure, please hold while I check.','hold');await p.daisy('Of course, thank you.','ok');const before=p.said().length;await tick(150);
 assert.equal(p.said().length,before);assert.equal(p.f.counts.hangups||0,0);
 assert.equal(flow.quietDelay('talking','Of course.','Please hold.'),55000);assert.equal(flow.quietDelay('talking','Of course.','Seven works.'),12000);
 assert.equal(flow.afterQuiet('talking','Of course.','close').line,'Are you still there?');assert.equal(flow.afterQuiet('talking','Are you still there?','close').hangUp,true);p.socket.close();
});

test('Personal call: "Um" is thinking, not an answer, so she never asks twice',async()=>{
 const p=await personalCall({text:'Dinner is at 8 p.m.'});await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);await event(p.socket,{event:'mark',mark:{name:'personal-opening'}});
 await p.client("Oh, okay. 8 sounds good. I'll be there on time.",'ok');await tick(5);const n=p.said().length;
 assert.match(p.said().at(-1),/Never ask permission to pass something along/);assert.ok(p.said().at(-1).includes(CLOSING));
 await p.client('Um','um');await tick(5);assert.equal(p.said().length,n,'no second reply');p.socket.close();
});
test('Personal call: an "Um" that cuts her off does not leave her silent',async()=>{
 const p=await personalCall();await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);await event(p.socket,{event:'mark',mark:{name:'personal-opening'}});
 await p.client('Sounds good to me.','ok');await tick(5);const n=p.said().length;
 await event(p.ai,{type:'response.created'});await event(p.ai,{type:'input_audio_buffer.speech_started'});await event(p.ai,{type:'response.done',response:{status:'cancelled'}});await event(p.ai,{type:'input_audio_buffer.speech_stopped'});
 await event(p.ai,{type:'conversation.item.input_audio_transcription.completed',item_id:'um',transcript:'Um...'});await tick(5);
 assert.equal(p.said().length,n+1);assert.equal(p.said().at(-1),p.said().at(-2));p.socket.close();
});

test('Personal call: call screening gets her name, then she waits and gives the message to the real person',async()=>{
 const p=await personalCall({text:'Doug says thank you.'});await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);
 const played=()=>p.socket.sent.filter(e=>e.event==='mark'&&e.mark.name==='personal-opening').length;assert.equal(played(),1);
 await p.client("Hi, if you record your name and reason for calling, I'll see if this person is available.",'screen');await tick(5);
 assert.ok(p.socket.sent.some(e=>e.event==='clear'),'stops reading the message to a recording');
 assert.match(p.said().at(-1),/This is Daisy, Doug Thompson's assistant\. I have a message from Doug\./);
 await p.daisy("This is Daisy, Doug Thompson's assistant. I have a message from Doug.",'name');const n=p.said().length;
 await p.client('Thanks. Please stay on the line.','thanks');await tick(120);
 assert.equal(p.said().length,n,'no closing question or goodbye to the screener');assert.equal(p.f.counts.hangups||0,0);
 await p.client('Hello?','mom');await tick(5);assert.equal(played(),2,'the message starts from the top for the real person');
 await event(p.socket,{event:'mark',mark:{name:'personal-opening'}});await p.client("Oh, that's so sweet. Tell him I love him.",'reply');await tick(5);
 assert.ok(p.said().at(-1).includes(CLOSING));p.socket.close();
});
test('Call screening wording, and ordinary replies that are not screening',()=>{
 for(const x of ["Hi, if you record your name and reason for calling, I'll see if this person is available.",'Please say your name and why you are calling','Who is calling, please?'])if(!/why you/.test(x))assert.ok(flow.asksWhoIsCalling(x),x);
 for(const x of ['Hello?','Tell him I said thank you','Yes, this is she','What time is dinner?'])assert.ok(!flow.asksWhoIsCalling(x),x);
 for(const x of ['Thanks.','Thank you. Please stay on the line.','One moment please'])assert.ok(flow.screenerWaiting(x),x);
 for(const x of ['Hello?','Hi Daisy','Thanks, who is this'])assert.ok(!flow.screenerWaiting(x),x);
});

test('Personal call: when Doug\'s message already asks for a reply, the closing uses different words',async()=>{
 const p=await personalCall({text:"Doug says thanks, Mom, and he loves you. Is there anything you'd like to share with Doug?"});await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);await event(p.socket,{event:'mark',mark:{name:'personal-opening'}});
 await p.client('Tell him I love him too.','r');await tick(5);
 assert.ok(p.said().at(-1).includes('Got it. Anything else you want Doug to know before I let you go?'));assert.ok(!p.said().at(-1).includes(CLOSING));
 await p.daisy("I'll tell him. Got it. Anything else you want Doug to know before I let you go?",'c');await p.client("No, that's it.",'n');await tick(5);
 assert.ok(p.said().at(-1).includes(BYE));p.socket.close();
});
test('Only a question about sharing something changes the closing line',()=>{
 assert.ok(flow.alreadyAsks("Is there anything you want to tell Doug?"));
 for(const x of ['Dinner is at 8.','What time is dinner?','Can you share the address?'])assert.ok(!flow.alreadyAsks(x),x);
});

test('Direct call: "No, that\'s it" ends the call even while a recording is running and cannot be stopped',async()=>{
 const p=await personalCall({text:'You were asking about down payment assistance. Has anyone from our team spoken with you since?'});
 p.c.payload.caller_settings={version:11,settings:{recording_mode:'owner_managed',script_delivery:'verbatim',voice:'marin'}};p.c.recording_sid='RE'+'a'.repeat(32);
 await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);
 assert.match(p.c.transcript[0].text,/^Hi! This is Daisy from the Down Payment Assistance Help Center\. You were asking/);
 await p.client('No','a1');await p.daisy(CLOSING,'d1');await p.client("No, that's it, thank you.",'a2');await tick(5);
 assert.ok(p.said().some(x=>x.includes(BYE)),'she says goodbye');assert.ok(!p.c.result.recording_declined,'a plain no is not about recording');p.socket.close();
});
