'use strict';
// Listens to a voicemail greeting and says when it is time to talk: right after the beep, or after a long quiet when there is no beep.
// Audio is phone audio: 8,000 mu-law samples a second.
const ULAW=Float64Array.from({length:256},(_,i)=>{const u=~i&255,t=(((u&15)<<3)+132<<((u&112)>>4))-132;return (u&128?-t:t)/32768;});
const TONES=Array.from({length:39},(_,i)=>2*Math.cos(2*Math.PI*(350+i*50)/8000)),FRAME=160;
// 1 when the frame is one pure tone, close to 0 for speech and noise.
function purity(x,energy){let best=0;for(const c of TONES){let a=0,b=0;for(let i=0;i<x.length;i++){const s=x[i]+c*a-b;b=a;a=s;}const p=a*a+b*b-c*a*b;if(p>best)best=p;}return energy?2*best/(x.length*energy):0;}
function beepListener({quietMs=2600,afterBeepMs=300}={}){
 let rest=Buffer.alloc(0),tone=0,talk=0,beeped=false,quiet=0;
 return {
  hear(b64){rest=Buffer.concat([rest,Buffer.from(b64,'base64')]);
   while(rest.length>=FRAME){const x=Array.from(rest.subarray(0,FRAME),b=>ULAW[b]);rest=rest.subarray(FRAME);const e=x.reduce((s,v)=>s+v*v,0),loud=Math.sqrt(e/FRAME)>.008;
    if(!loud){quiet+=20;tone=0;}
    else{quiet=0;if(purity(x,e)>.85){if(++tone>=10){beeped=true;talk=0;}}else{tone=0;if(++talk>=15)beeped=false;}}}},
  ready:()=>beeped?quiet>=afterBeepMs:quiet>=quietMs,beeped:()=>beeped};
}
module.exports={beepListener};
