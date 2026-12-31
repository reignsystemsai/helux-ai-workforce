'use strict';
const test=require('node:test'),assert=require('node:assert'),{beepListener}=require('./beep.js');
const enc=v=>{let s=Math.max(-32635,Math.min(32635,Math.round(v*32767))),n=s<0?128:0;s=Math.abs(s)+132;let e=7;for(let m=0x4000;!(s&m)&&e>0;m>>=1)e--;return ~(n|e<<4|(s>>e+3&15))&255;};
const make=(ms,f)=>Buffer.from(Array.from({length:ms*8},(_,i)=>enc(f(i/8000)))).toString('base64');
const tone=(ms,hz,g=.3)=>make(ms,t=>g*Math.sin(2*Math.PI*hz*t)),hush=ms=>make(ms,()=>0);
let seed=7;const rnd=()=>(seed=seed*16807%2147483647)/2147483647-.5;
// Speech-like: a gliding voice with harmonics and breath.
const talk=ms=>make(ms,t=>{const f=120+30*Math.sin(9*t);let v=0;for(let k=1;k<9;k++)v+=Math.sin(2*Math.PI*f*k*t)/k;return .12*v*(.6+.4*Math.sin(20*t))+.03*rnd();});
test('she waits through the greeting and its pauses, then talks right after the beep',()=>{for(const hz of [440,850,1000,1400,2000]){const b=beepListener();b.hear(talk(3000));assert.equal(b.ready(),false);b.hear(hush(900));assert.equal(b.ready(),false);b.hear(talk(2500));b.hear(hush(700));assert.equal(b.ready(),false);b.hear(tone(400,hz));assert.equal(b.ready(),false,'not during the beep');b.hear(hush(320));assert.equal(b.ready(),true,String(hz));assert.equal(b.beeped(),true);}});
test('no beep: a long quiet is enough, a short one is not',()=>{const b=beepListener();b.hear(talk(3000));b.hear(hush(2000));assert.equal(b.ready(),false);b.hear(hush(700));assert.equal(b.ready(),true);assert.equal(b.beeped(),false);});
test('a tone before the greeting does not count',()=>{const b=beepListener();b.hear(tone(400,950));b.hear(talk(2000));b.hear(hush(500));assert.equal(b.ready(),false);});
test('a beep that already played before she noticed still counts, and odd chunk sizes are fine',()=>{const b=beepListener(),a=Buffer.concat([Buffer.from(talk(1000),'base64'),Buffer.from(tone(300,1000),'base64'),Buffer.from(hush(400),'base64')]);for(let i=0;i<a.length;i+=77)b.hear(a.subarray(i,i+77).toString('base64'));assert.equal(b.ready(),true);});
