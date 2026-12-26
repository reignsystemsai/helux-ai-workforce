'use strict';
// Timing for Doug's personal calls only: when Daisy starts talking, and how she closes and hangs up.
// PREPHUB lead calls do not use this file.
const QUIET_AFTER_MESSAGE_MS=2500, QUIET_AFTER_QUESTION_MS=8000, READBACK_PAUSE_MS=1800, TALKING_MS=12000, HOLD_MS=55000;
const STILL_THERE={en:'Are you still there?',es:'¿Sigues ahí?'};

function loudness(payload){
 const bytes=Buffer.from(payload,'base64');if(!bytes.length)return {ms:0,level:0};
 let total=0;
 for(const byte of bytes){const v=~byte&255,sample=(((v&15)<<3)+132<<((v>>4)&7))-132;total+=sample;}
 return {ms:bytes.length/8,level:total/bytes.length};
}
/** Listens from the first instant of the call. Calls onReady once: right after a short "Hello?", or if nobody speaks. */
function createPickupListener(onReady,{threshold=350,helloGap=250,longGap=1800,nobody=700}={}){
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
function isClosingQuestion(text){return /\?\s*$/.test(String(text||'').trim())&&/\b(?:before i let you go|anything else|something else|algo mas|alguna otra cosa|antes de despedirnos)\b/.test(plain(text));}
/** "No", "No, I'm good, thank you", "That's it" end the call. "No, but tell him…" and "No, I said nine" do not. */
function nothingToShare(text){
 if(/\?/.test(String(text)))return false;
 const words=plain(text);
 return /^(?:(?:um|uh|oh|well|okay|ok|alright|all right|no|nope|nah|not really|not at all|not right now|nothing(?: else)?|thats (?:all|it|everything)|that is (?:all|it|everything)|(?:im|i am|we are|were) (?:good|fine|okay|ok|all set)|all (?:good|set)|i dont think so|you too|have a (?:good|nice|great) (?:day|one|night|evening)|thank you|thanks|so much|very much|daisy|maam|bye|goodbye|gracias|nada(?: mas)?|eso es todo|estoy bien|que no)(?: |$))+$/.test(words)&&words.length>0;
}
/** Doug's own errands are personal. Anything about DPA Help Center, PREPHUB or buying a home is business. */
const BUSINESS=/\b(?:dpa|d p a|prep ?hub|down payment|closing costs?|home ?buy(?:er|ing)s?|first time (?:home ?)?buyers?|mortgage|pre ?approv(?:al|ed)|loan application|readiness|credit (?:plan|repair|report|score)|lead ?leve|business call|pago inicial|hipoteca)\b/;
/** Homes side of the business: inspections, home insurance, showings and listing agents for a buyer. Doug's own house stays a personal errand. */
const HOMES=/\b(?:ft ?home ?buyers?|first time home ?buyers? (?:client|buyer|brokerage|office|realtor|agent)s?|home inspect(?:ion|or)s?|home ?owners? insurance|home insurance|insurance quote for (?:the|a|their|her|his) (?:home|house)|four point|4 point|wind mitigation|listing agent|show(?:ing)? (?:the|a|your|this) (?:home|house|property|listing)|(?:home|house|property) showings?|title company|final walk ?through|inspeccion de (?:la )?casa|seguro de (?:la )?(?:casa|vivienda))\b/,OWN=/\b(?:my|dougs|doug thompsons) (?:own )?(?:home|house|place|property|condo|roof|policy)\b/;
const isHomesCall=(...words)=>{const t=plain(words.join(' '));return HOMES.test(t)&&!OWN.test(t);};
const isBusinessCall=(...words)=>isHomesCall(...words)||BUSINESS.test(plain(words.join(' ')));
/** Drops any introduction already written into the message, so she introduces herself once. */
const withoutIntro=text=>String(text||'').replace(/(?:^|(?<=[.!?]\s))(?:(?:hi|hello|hey|good (?:morning|afternoon|evening)|hola)[,!. ]+)?(?:this is|i['’]m|it['’]s|my name is|soy|habla) daisy\b[^.!?]*[.!?]\s*/gi,'').trim();
/** Stages: message (delivered, no reply yet), talking (back and forth), asked (signature question asked, once), listening (they said yes), readback (she repeated it back). */
function afterQuiet(stage,lastLine,closing,spanish){
 const still=spanish?STILL_THERE.es:STILL_THERE.en;
 if(stage==='asked'||stage==='readback'||plain(lastLine)===plain(still))return {hangUp:true};
 if(stage==='listening'||stage==='talking')return {line:still};
 return {line:/\?\s*$/.test(String(lastLine||'').trim())?still:closing};
}
const onHold=text=>/\b(?:hold|one (?:moment|second|sec|minute)|just a (?:moment|second|sec|minute)|give me a|let me (?:check|see|look|get|ask|grab|transfer)|bear with me|un (?:momento|segundo)|dejame)\b/.test(plain(text));
const quietDelay=(stage,lastLine,theirLine='')=>stage==='talking'&&onHold(theirLine)?HOLD_MS:stage==='talking'?TALKING_MS:stage==='readback'?READBACK_PAUSE_MS:stage==='listening'||/\?\s*$/.test(String(lastLine||'').trim())?QUIET_AFTER_QUESTION_MS:QUIET_AFTER_MESSAGE_MS;
/** "Yes" on its own: they have something to say but have not said it yet. */
const justYes=text=>/^(?:(?:um|uh|oh|well|okay|ok) )*(?:yes|yeah|yep|yup|sure|i do|yes i do|yes please|yes there is|actually yes|si|claro)(?: (?:actually|please|i do|there is|daisy|maam))*$/.test(plain(text));
/** They agree with what she read back. */
const agrees=text=>/^(?:(?:yes|yeah|yep|yup|correct|right|exactly|perfect|great|okay|ok|sounds good|thats (?:right|correct|it|all|perfect|good)|you got it|thank you|thanks|you too|si|correcto|perfecto|gracias|asi es)(?: |$))+(?:daisy|so much|very much)?$/.test(plain(text));
/** A bare "Hello?" while she is already greeting needs no reply. */
const justHello=text=>/^(?:(?:hello|hi|hey|yes|yeah|hola|bueno|alo|si) ?)+$/.test(plain(text));
/** A phone answering for its owner: it wants a name and reason, then decides whether to ring through. */
const asksWhoIsCalling=text=>/\b(?:record|state|say|tell me|give) (?:your|the) name\b|\bname and (?:the )?reason\b|\breason (?:for|you(?: a|')?re) calling\b|\b(?:who is|whos) calling\b|\bcall(?:er)? screening\b|\bscreening (?:this|your|the) call\b|\bsee if (?:this|that|the) person is available\b|\bperson youre calling\b[^.]*\bscreen/.test(plain(text));
const screenerWaiting=text=>/^(?:(?:ok|okay|great|thanks|thank you|got it|one moment|please|just|now|stay on the line|remain on the line|hold(?: on)?(?: the line)?|wait|while i (?:try to )?(?:connect|reach|check)\b.*|(?:im |ill )?(?:connecting|checking|try to connect)\b.*|i(?:ll| will) see if .*)(?: |$))+$/.test(plain(text));
/** Doug's message already asks if they want to share something, so the closing line needs different words. */
const alreadyAsks=text=>(String(text||'').match(/[^.!?]*\?/g)||[]).some(q=>/\b(?:anything|something|a message|algo|algun mensaje)\b.*\b(?:share|tell|say|pass|send|know|give|compartir|decir|digas|diga|sepa)\b/.test(plain(q)));
/** Sounds people make while thinking. */
const justThinking=text=>/^(?:(?:um+|uh+|hm+|mm+|er+|ah+|eh+|este) ?)+$/.test(plain(text));
function audioFrames(base64,size=4000){const audio=Buffer.from(base64,'base64'),out=[];for(let i=0;i<audio.length;i+=size)out.push(audio.subarray(i,i+size).toString('base64'));return out;}
module.exports={isBusinessCall,isHomesCall,withoutIntro,createPickupListener,isClosingQuestion,nothingToShare,afterQuiet,quietDelay,onHold,justYes,agrees,justHello,justThinking,asksWhoIsCalling,screenerWaiting,alreadyAsks,audioFrames,loudness};
