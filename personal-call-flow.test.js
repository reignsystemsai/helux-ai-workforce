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
 const realTimer=f.context.setTimeout;f.context.setTimeout=(fn,ms)=>[2500,8000].includes(ms)?setTimeout(fn,ms/100):realTimer(fn,ms);
 Object.assign(f.payload,{lead_id:null,phone:'+15555550101',direct_number:true,call_mode:'direct_number',owner_authorized:true,caller_settings:{version:11,settings:{recording_mode:'off',script_delivery:'verbatim',voice:'marin'}},
  script:{objective:'Test',opening:'Hi, this is Daisy with DPA Help Center.',key_points:['Test'],script_text:'Hi, this is Daisy with DPA Help Center.\n'+text}});
 const {ai,socket,c}=await liveSession(f);await tick(5);
 const said=()=>ai.sent.filter(e=>e.type==='response.create').map(e=>e.response.instructions||'');
 const hear=async(payload,n)=>{for(let i=0;i<n;i++)await event(socket,{event:'media',media:{payload}});};
 const client=async(words,id)=>{await event(ai,{type:'input_audio_buffer.speech_started'});await event(ai,{type:'input_audio_buffer.speech_stopped'});await event(ai,{type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript:words});};
 const daisy=async(words,id)=>{await event(ai,{type:'response.created'});await event(ai,{type:'response.output_audio.delta',delta:VOICE});await event(ai,{type:'response.output_audio_transcript.done',item_id:id,transcript:words});await event(ai,{type:'response.done',response:{status:'completed'}});const mark=socket.sent.filter(e=>e.event==='mark').at(-1);await event(socket,{event:'mark',mark:mark.mark});};
 return {f,ai,socket,c,said,hear,client,daisy};
}
const CLOSING='Before I let you go, is there anything you want to share with me that I can pass along?',BYE='Thank you for your time. I appreciate it. Have a good day. Bye-bye.';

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
test('Personal call: sharing something is heard, then she asks again and does not hang up early',async()=>{
 const p=await personalCall();await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);
 await event(p.socket,{event:'mark',mark:{name:'personal-opening'}});await tick(60);await p.daisy(CLOSING,'close');
 await p.client('Yes, tell Doug I will be there at five.','share');await tick(5);
 assert.ok(p.said().at(-1).includes(CLOSING));assert.ok(!p.said().at(-1).includes(BYE));assert.equal(p.c.result.normal_end_requested,undefined);p.socket.close();
});
test('Personal call: without prepared audio she falls back to speaking live',async()=>{
 const p=await personalCall({audio:false});await p.hear(SILENT,40);assert.equal(p.said().length,0);
 await event(p.ai,{type:'session.updated'});await tick(1000);assert.match(p.said()[0],/This is Daisy, Doug's digital assistant/);p.socket.close();
});
test('Personal call: a hello during the greeting does not make her start over',async()=>{
 const p=await personalCall();await event(p.ai,{type:'session.updated'});await p.hear(SILENT,36);await p.client('Hello?','hello');await tick(5);assert.equal(p.said().length,0);p.socket.close();
});
test('No, but tell him is not a goodbye',()=>{
 for(const yes of ['No.','Nope, that’s it.','No thank you','No, I’m good, thanks','That’s all','Nothing else','Okay, no.','No, gracias'])assert.equal(flow.nothingToShare(yes),true,yes);
 for(const no of ['No, but tell him to call me','Yes','Actually one thing','No wait, I have a question','Can you repeat that?','Who is this?'])assert.equal(flow.nothingToShare(no),false,no);
 assert.equal(flow.isClosingQuestion(CLOSING),true);assert.equal(flow.isClosingQuestion('What time works?'),false);
});
