'use strict';
const ACCESS=new Set(['identity','identity_confirm','identity_introduced','identity_callback','identity_after_amount','recovery_identity','identity_availability','identity_holding','screening_wait']);
const WAITING=new Set(['identity_holding','screening_wait']);
function automatedPrompt(words){return /record (?:your|the) name|name and (?:the )?reason|screening (?:this |your )?call|please (?:stay|hold|wait) (?:on (?:the )?line|while)|automated (?:voice|voicemail)|forwarded to.{0,30}(?:voice|messag)|(?:at|after) the (?:tone|beep)|leave (?:a |your )?message|mailbox is|not available.{0,50}(?:tone|message)/i.test(words);}
function voicemailLine(payload){
 const name=String(payload.first_name||'there').replace(/[\r\n]/g,' ').trim().slice(0,100)||'there';
 return "Hi "+name+", this is Daisy with Doug's team at the DPA Help Center, following up on your PREPHUB plan for down payment help. Call or text us back at 1-833-302-8953. Talk soon.";
}
function isVoicemailGreeting(words){
 return /voice(?:mail| messaging)|(?:at|after) the (?:tone|beep)|leave (?:a |your )?message|mailbox/i.test(words);
}
const introduction='This is Daisy with the DPA Help Center. I’m calling to follow up. Is now a good time?';
function identityFlow(stage,words,payload){
 if(!ACCESS.has(stage))return null;
 const text=String(words||'').trim(),name=String(payload.first_name||'the person I’m calling').replace(/[\r\n]/g,' ').slice(0,100);
 const instructions='Read only the supplied line, then wait. Do not ask for the name again or disclose form, financial or preparation details before confirmation.';
 const turn=(stage,scriptLine)=>({stage,scriptLine,instructions,identityFlow:true});
 const end=(outcome,line,reason,next)=>({...turn('wrapup',line),finishLine:line,finishOutcome:outcome,finishReason:reason,finishNextAction:next});
 if(/wrong number|you have the wrong|n[uú]mero equivocado/i.test(text))return end('wrong_number','Thank you for letting me know. Have a good day.','Recipient reported wrong number','Review the customer phone number before calling again');
 if(stage==='identity_callback'){
  const goodbye='Thank you for your time. Have a good day.';
  return end('completed',goodbye,'Lead was unavailable','Review the better contact time reported by the person answering. No callback was booked.');
 }
 if(automatedPrompt(text)){
  if(isVoicemailGreeting(text))return end('voicemail',voicemailLine(payload),'Reached automated voicemail','Customer not reached; no immediate redial');
  if(/record (?:your|the) name|name and (?:the )?reason|screening/i.test(text))return turn('screening_wait','Daisy with the Down Payment Assistance Help Center, returning '+name+'’s inquiry.');
  return {...turn('screening_wait',null),hold:true};
 }
 const no=/^(?:oh[, ]+)?(?:no(?! problem)|nope|nah|not me|not speaking|not here|not available|they(?:’re| are) not|he(?:’s| is) not|she(?:’s| is) not|no soy|no est[aá])\b/i.test(text);
 if(no||/(?:doesn.t|does not|don.t|do not) (?:live|work) here|no one by that name/i.test(text))
  return turn('identity_callback','This is Daisy with the DPA Help Center. When would be a better time to reach '+name+'?');
 if(/(?:let me|i.ll|i will).{0,15}(?:get|find|grab)|one (?:moment|second)|hold (?:on|please)|getting (?:him|her|them)|get (?:him|her|them)/i.test(text))
  return WAITING.has(stage)?{...turn(stage,null),hold:true}:turn('identity_holding','Thank you. I’ll hold.');
 if(/\bwho(?:’s|'s| is| am i| are you)|may i ask who|who.{0,20}(?:speaking|calling)|what.{0,8}(?:is )?this about|qui[eé]n (?:habla|llama|es)/i.test(text))
  return turn('identity_introduced',introduction);
 return null;
}
module.exports={identityFlow,automatedPrompt,isVoicemailGreeting,voicemailLine,WAITING,introduction};
