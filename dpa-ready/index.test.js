'use strict';
const test=require('node:test'),assert=require('node:assert'),{EventEmitter}=require('events'),{registerDpaReady}=require('./index.js');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function rig(){const routes={},api=[],sockets=[];class S extends EventEmitter{constructor(){super();this.readyState=1;this.sent=[];sockets.push(this);setTimeout(()=>this.emit('open'),1);}send(x){this.sent.push(JSON.parse(x));}close(){this.readyState=3;this.emit('close');}say(o){this.emit('message',JSON.stringify(o));}}
 const hung=[];const app={post:(p,...h)=>routes[p]=h.at(-1)};
 const fetcher=async(u,o)=>{const b=JSON.parse(o.body);api.push(b);return {ok:true,json:async()=>b.action==='voice_context'?{phone:'+15550001111',name:'Doug',kind:'start',instructions:'x',tools:[]}:{sent:true}};};
 const v=registerDpaReady({app,authenticateHelux:()=>{},twilioClient:{calls:Object.assign(()=>({update:async x=>hung.push(x)}),{create:async()=>({sid:'CA1'})})},authToken:'t',publicBaseUrl:'https://x.test',fromNumber:'+1',heluxKey:'k',openaiKey:'o',fetcher,Socket:S});
 return {routes,api,sockets,hung,v};}
async function dial(r){let out;await r.routes['/api/v1/dpa-ready/calls']({body:{call_id:'11111111-1111-1111-1111-111111111111'}},{status(){return this;},json(x){out=x;}});await wait(5);r.sockets[0].say({type:'session.updated'});return out;}
test('her first words are made while the phone is still ringing',async()=>{const r=rig();const o=await dial(r);assert.equal(o.ok,true);const c=r.sockets[0].sent.find(x=>x.type==='response.create');assert.match(c.response.instructions,/Hi, is this Doug\?/);r.sockets[0].close();});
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
