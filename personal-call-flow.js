'use strict';
// Timing for Doug's personal calls only: when Daisy starts talking, and how she closes and hangs up.
// PREPHUB lead calls do not use this file.
const QUIET_AFTER_MESSAGE_MS=2500, QUIET_AFTER_QUESTION_MS=8000;
const STILL_THERE={en:'Are you still there?',es:'¿Sigues ahí?'};

function loudness(payload){
 const bytes=Buffer.from(payload,'base64');if(!bytes.length)return {ms:0,level:0};
 let total=0;
 for(const byte of bytes){const v=~byte&255,sample=(((v&15)<<3)+132<<((v>>4)&7))-132;total+=sample;}
 return {ms:bytes.length/8,level:total/bytes.length};
}
/** Listens from the first instant of the call. Calls onReady once: right after a short "Hello?", or if nobody speaks. */
function createPickupListener(onReady,{threshold=350,helloGap=250,longGap=900,nobody=700}={}){
 let elapsed=0,voiced=0,quiet=0,done=false;
 return payload=>{
  if(done)return;
  const {ms,level}=loudness(payload);elapsed+=ms;
  if(level>threshold){voiced+=ms;quiet=0;}else quiet+=ms;
  const spoke=voiced>=80;
  // A long greeting is usually voicemail or a screener, so wait for a real pause before talking.
  if(spoke?quiet>=(voiced>1500?longGap:helloGap):elapsed>=nobody){done=true;onReady();}
 };
}
const plain=text=>String(text||'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[’']/g,'').replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
function isClosingQuestion(text){return /\?\s*$/.test(String(text||'').trim())&&/\b(?:before i let you go|pass along|anything else|something else|algo mas|alguna otra cosa|antes de despedirnos)\b/.test(plain(text));}
/** "No", "No, I'm good, thank you", "That's it" end the call. "No, but tell him…" does not. */
function nothingToShare(text){
 const words=plain(text);
 if(!words||words.split(' ').length>10||/\?/.test(String(text)))return false;
 if(/\b(?:but|tell|ask|actually|wait|hold on|question|can you|could you|one thing|let him|call me|pero|dile|digale|espera|pregunta)\b/.test(words))return false;
 return /^(?:(?:um|uh|oh|well|okay|ok|alright|all right) )*(?:no|nope|nah|not really|not at all|nothing|thats (?:all|it)|that is (?:all|it)|im (?:good|fine|okay|ok|all set)|i am (?:good|fine|all set)|all (?:good|set)|thank you|thanks|nada|eso es todo|gracias|estoy bien)\b/.test(words);
}
/** What Daisy says when the other person has gone quiet. */
function afterQuiet(lastLine,closing,spanish){
 const still=spanish?STILL_THERE.es:STILL_THERE.en;
 if(isClosingQuestion(lastLine)||plain(lastLine)===plain(still))return {hangUp:true};
 return {line:/\?\s*$/.test(String(lastLine||'').trim())?still:closing};
}
const quietDelay=lastLine=>/\?\s*$/.test(String(lastLine||'').trim())?QUIET_AFTER_QUESTION_MS:QUIET_AFTER_MESSAGE_MS;
/** A bare "Hello?" while she is already greeting needs no reply. */
const justHello=text=>/^(?:(?:hello|hi|hey|yes|yeah|hola|bueno|alo|si) ?)+$/.test(plain(text));
function audioFrames(base64,size=4000){const audio=Buffer.from(base64,'base64'),out=[];for(let i=0;i<audio.length;i+=size)out.push(audio.subarray(i,i+size).toString('base64'));return out;}
module.exports={createPickupListener,isClosingQuestion,nothingToShare,afterQuiet,quietDelay,justHello,audioFrames,loudness};
