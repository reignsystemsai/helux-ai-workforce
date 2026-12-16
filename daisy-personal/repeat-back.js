'use strict';

function personalRepeatBack(phrase,language='English'){
  const clause=String(phrase||'').trim().replace(/[\s.!?…]+$/u,'');
  if(!clause)return '';
  const spoken=clause.replace(/^(You|Your|He|His|She|Her|They|Their|Lo|La|Le|Tú|Tu|Te|Usted|Su)\b/u,word=>word.toLowerCase());
  return (language==='Spanish'?'Entendido, le diré a Doug que ':"Got it, I'll tell Doug ")+spoken+'.';
}

module.exports={personalRepeatBack};
