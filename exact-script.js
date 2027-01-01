'use strict';
// Scripts Doug and Helix wrote together: Daisy says those words, in that order. Only direct calls whose order carries quoted words and pauses.
// PREPHUB lead calls and plain messages from Doug do not use this file.
const plain=text=>String(text||'').toLowerCase().replace(/[’']/g,'').replace(/\//g,' slash ').replace(/[^\p{L}\p{N} ]+/gu,' ').replace(/\s+/g,' ').trim();
/** She has already said who she is, so an introduction inside the script goes, and only that: the rest of its sentence stays. */
function withoutSelfIntro(text){
 return String(text||'').replace(/(^|[.!?]\s+)(?:(?:hi|hello|hey)(?:\s+[A-Z][\w'’-]*)?[,!.]?\s+)?(?:this is|i['’]m|it['’]s|my name is)\s+daisy\b(?:,?\s+(?:calling\s+)?(?:from|with|at|for)\s+[^,.!?]*)?(?:,?\s+and\s+|,\s*|[.!?]+\s*|$)/gi,'$1')
  .replace(/(^|[.!?]\s+)(\p{Ll})/gu,(_,a,b)=>a+b.toUpperCase()).trim();
}
/** Steps in order. Each is said in one go, then she listens. `branches` are the lines that depend on the answer before it. */
function parse(payload){
 if(payload?.direct_number!==true)return null;
 const order=String(payload.owner_override?.reason||''),at=order.match(/\btell them:\s*(["“[][\s\S]*)$/i);
 if(!at||!/["“]/.test(at[1])||!/\[\s*(?:pause|wait)\b/i.test(at[1]))return null;
 const steps=[];let step={branches:[],say:''},branch=null;
 const close=()=>{if(step.say||step.branches.length)steps.push(step);step={branches:[],say:''};branch=null;};
 for(const part of at[1].split(/(\[[^\]]*\])/)){
  const words=part.trim();if(!words)continue;
  if(words.startsWith('[')){
   const note=words.slice(1,-1).trim(),when=note.match(/^(?:if|when)\s+([^:]+?)\s*:?$/i);
   if(/^(?:pause|wait)\b/i.test(note))close();
   else if(when){branch={when:when[1],say:''};step.branches.push(branch);}
   else branch=null;
   continue;
  }
  const say=words.replace(/["“”]/g,'').replace(/\s+/g,' ').trim();if(!say)continue;
  if(branch)branch.say=(branch.say+' '+say).trim();else step.say=(step.say+' '+say).trim();
 }
 close();
 if(steps.length){steps[0].say=withoutSelfIntro(steps[0].say);if(!steps[0].say&&!steps[0].branches.length)steps.shift();}
 for(const s of steps)s.branches=s.branches.filter(b=>b.say);
 return steps.length&&steps[0].say?steps:null;
}
/** Did she really say this step? The last few words of what it ends with have to be there. */
function said(step,transcript){
 const heard=' '+plain(transcript)+' ',ends=line=>{const w=plain(line).split(' ');return heard.includes(' '+w.slice(-4).join(' ')+' ');};
 if(step.say)return ends(step.say);
 return step.branches.some(b=>ends(b.say));
}
const asks=step=>/\?\s*$/.test(String(step?.say||step?.branches.at(-1)?.say||'').trim());
const style='Warm, relaxed, natural phone voice.';
/** What she does with the reply she just got, when there is still script left. */
function turn(step,{cut=false,language='English'}={}){
 const words=line=>line.replace(/down payment\s*\/\s*closing costs/gi,'down payment slash closing costs');
 const branches=step.branches.map(b=>`If their answer means "${b.when}", say exactly: ${JSON.stringify(words(b.say))}`).join('\n');
 return `Speak only ${language}. ${style} You are reading a script Doug approved, one part at a time. Do these in order, in one reply:
1. Only if they asked you something, or said something the words below would ignore, answer it first in ONE short sentence of at most 12 words. Never give advice, opinions, praise, new facts or a new question of your own. If they simply answered or greeted you, skip this.
${branches?`2. ${branches}\nIf none of those fits their answer, skip this.\n3.`:'2.'} ${step.say?`Say these words exactly, every word, changing and adding nothing: ${JSON.stringify(words(step.say))}`:'Then stop.'}
${cut?'They cut you off while you were saying that part. Start that part again from its beginning, naturally.\n':''}Then stop and listen. If you truly could not hear what they said, or it was clearly room noise, still continue with the words above. Never mention a script.`;
}
/** Every part has been said and they answered: one human sentence, then the server says goodbye. */
const wrap=(language='English')=>`Speak only ${language}. ${style} They have heard everything Doug wanted said. In ONE short, warm sentence, respond to what they just said. If they gave an answer, a time or a request, say you'll let Doug know and repeat that detail. Do not ask anything, do not offer more help, do not say goodbye. Then stop.`;
const GOODBYE={English:'Thank you. Goodbye!',Spanish:'Gracias. ¡Adiós!'};
module.exports={parse,said,asks,turn,wrap,withoutSelfIntro,GOODBYE};
