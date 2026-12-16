'use strict';

function repeatBack(phrase, language='English') {
  const clause=String(phrase||'').trim().replace(/[\s.!?…]+$/u,'').trim();
  if(!clause)return '';
  const spoken=clause.replace(/^(You|Your|Tú|Tu|Te|Usted|Su)\b/u,word=>word.toLowerCase());
  return (language==='Spanish'?'Entendido, ':'Got it, ')+spoken+'.';
}
module.exports={repeatBack};
