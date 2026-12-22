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
