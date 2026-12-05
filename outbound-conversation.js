'use strict';

const {assistanceLine,callerPlace,signedIn,directAnswer,isQuestion}=require('./program-policy');
const {contradictsPurchaseState}=require('./outbound-dispatch-gate');
const {applicationTurn}=require('./readiness-routing');

const GUIDANCE='Treat the selected script as a goal and a source of approved wording. On every turn, address what the caller just said before offering one relevant next step. Acknowledge new information briefly. Use the saved PREPHUB status after identity confirmation. Do not ask them to check email if they have signed in or are busy. Ask one question at a time and never repeat a question verbatim. If they did not understand, rephrase once in plain language and then move on. Use the purchase state the caller confirmed. A location correction or an unrelated no never means decline. Use the verified send and callback tools before claiming those actions succeeded.';
const isReengagement=payload=>payload?.script_sources?.[0]?.script_number===63||
  String(payload?.script?.script_text||'').includes('[PREPHUB:reengagement_login');
const introWasSpoken=history=>history.some(t=>['daisy','assistant'].includes(t.role)&&/(?:this is|i['’]?m|soy) Daisy\b/i.test(t.text));
const identityYes=(words,name)=>/^(?:yes|yeah|yep|speaking|this is (?:he|she|they)|sí)\b/i.test(words.trim())||
  !!name&&words.toLowerCase().includes(name.toLowerCase().split(/\s+/)[0])&&/\b(?:this is|speaking|soy)\b/i.test(words);
const identityQuestion=/\b(?:am i speaking (?:with|to)|is .{1,45} (?:available|speaking|there)|did i reach|hablo con)\b/i;
function confirmedIdentity(history,words,name){
  const prior=history.filter(t=>['daisy','assistant','client','user'].includes(t.role));
  const reply=String(words||'').trim();
  for(let i=0;i<prior.length;i++){
    if(!['daisy','assistant'].includes(prior[i].role)||!identityQuestion.test(prior[i].text))continue;
    const next=prior[i+1];
    if(!next) return identityYes(reply,name);
    if(['client','user'].includes(next.role)&&identityYes(next.text,name))return true;
  }
  return false;
}
const said=(history,regex)=>history.some(t=>['daisy','assistant'].includes(t.role)&&regex.test(t.text));
const statePrompt=/which state are you (?:looking|planning) to buy in/i;
const supportedPrompt=/would florida or georgia still be possible/i;
const sectionNames={credit:'Credit Preparation',dti:'Income and DTI',job:'Employment History',taxes:'Taxes',documents:'My Documents',savings:'Savings and Fees'};
const unsupported=/\b(?:texas|alabama|tennessee|carolina|california|new york|virginia|kentucky|mississippi|louisiana|ohio|indiana|michigan|nevada|arizona|pennsylvania|illinois|new jersey|maryland|colorado|washington|oregon|arkansas|wisconsin|missouri|oklahoma|iowa|kansas|utah|idaho|montana|wyoming|north dakota|south dakota|minnesota|nebraska|new mexico|rhode island|massachusetts|connecticut|vermont|maine|new hampshire|alaska|hawaii|delaware|west virginia|another state|different state)\b/i;

function unrepeatedLine(line,history){
  const questions=value=>(String(value||'').match(/[^.!?]+\?/g)||[]).map(question=>question.trim());
  const canonical=value=>value.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const known=new Set(history.filter(t=>['daisy','assistant'].includes(t.role)).flatMap(t=>questions(t.text).map(canonical)));
  let fresh=String(line||'');
  for(const question of questions(line)){
    if(known.has(canonical(question)))fresh=fresh.replace(question,'');
  }
  return fresh.trim();
}

const unclearNo=/^(?:oh[, ]+)?(?:no|nope|nah|not yet)[.!? ]*$/i;
const accessQuestion=/find|receive|get|see|check|arriv|inbox|welcome email|login link/i;
const emailMissing=/\b(?:didn['’]?t (?:get|receive|see|find)|never (?:got|received)|haven['’]?t (?:got|received)|(?:no|missing) (?:welcome )?email|email (?:didn['’]?t|never) (?:come|arrive|show up))\b/i;
const resendRequest=/\b(?:resend|send (?:it|that|the (?:welcome )?email|the link) again|email (?:me|it|the (?:login |sign-in )?link))\b/i;
const textRequest=/\b(?:text (?:it|me|the link)|send (?:it|(?:the |a )?link) (?:in a text|by text))\b/i;
const clarification="No, you didn't get it — or no, now's not a good time?";
function accessTurn(text,history,payload,stage){
  const lastQuestion=history.filter(t=>['assistant','daisy'].includes(t.role)).at(-1)?.text||'';
  const discussingAccess=['email','email_search','email_login','access_help','access_clarify','access_offer'].includes(stage)
    ||accessQuestion.test(lastQuestion)&&/email|inbox|link/i.test(lastQuestion);
  const mayText=payload.prephub_snapshot?.sms_allowed===true;
  if(discussingAccess&&unclearNo.test(text)&&stage!=='access_offer'){
    return stage==='access_clarify'||said(history,/no, you didn.t get it/i)
      ? {stage:'reengagement_followup',line:'I’ll let you go for now. Thanks for your time.',close:true}
      : {stage:'access_clarify',line:clarification};
  }
  if(resendRequest.test(text)||stage==='access_offer'&&!mayText&&/^(?:yes(?: please)?|yeah|please do|sure)[.! ]*$/i.test(text)){
    return {stage:'access_help',resend:true,line:'I can send you a fresh PREPHUB sign-in email.',action:'would resend the PREPHUB sign-in email'};
  }
  if(textRequest.test(text)){
    return mayText
      ? {stage:'access_help',textLink:true,line:'I’ll request a text with your PREPHUB link.',action:'would queue the PREPHUB link by text'}
      : {stage:'access_offer',line:'I can resend your PREPHUB sign-in email. Would that work?'};
  }
  if((discussingAccess||/\b(?:email|link|inbox)\b/i.test(text))&&emailMissing.test(text)){
    const previous=said(history,/would you like me to resend|resend it or text you|resend your prephub sign-in email/i);
    if(previous)return {stage:'access_help',line:'You can open PREPHUB directly at dpahelpcenter.com when you have a moment.'};
    return {stage:'access_offer',line:mayText
      ? 'I can resend it or text you the PREPHUB link. Which works better?'
      : 'Would you like me to resend the PREPHUB sign-in email?'};
  }
  return null;
}

function outboundTurn({words,history,payload,stage,identified,language='en',now}){
  const text=String(words||'').replace(/’/g,"'");
  const reengagement=isReengagement(payload),introduced=introWasSpoken(history);
  const spanish=language==='es';
  const interestAlreadyAsked=said(history,/are you still thinking about buying|is that still something you want/i);
  const identity=(!identified&&!interestAlreadyAsked&&identityYes(text,payload.first_name));
  const intro=spanish?'Soy Daisy, la asistente de IA de Doug en el Centro de Ayuda DPA. ':'This is Daisy, Doug’s AI assistant with the DPA Help Center. ';
  const withIntro=line=>(introduced?'':intro)+line;
  const snapshot=payload.prephub_snapshot;
  const nextSection=sectionNames[snapshot?.next_section];
  if(stage!=='callback_time'&&/\b(?:at work|on the clock|make it quick|i'm busy|call me later|short on time|in a meeting|working right now|estoy trabajando|tengo prisa)\b/i.test(text)){
    if(/\bcall me (?:back )?(?:tomorrow|today|on|at)\b/i.test(text))return null;
    const asked=said(history,/what time works for a quick callback|a qu[eé] hora le puedo devolver/i);
    return {stage:'callback_time',line:withIntro(spanish
      ? asked?'Entiendo. Podemos hablar en otro momento.':'Le llamo para dar seguimiento. ¿A qué hora le puedo devolver la llamada?'
      : asked?'I’ll let you get back to work. Thanks for your time.':'I’m following up on your homebuyer preparation. What time works for a quick callback?'),close:asked};
  }
  if(/\b(?:don't (?:know what you're asking|understand what|know what you mean)|what (?:is this (?:about|for)|are you asking)|i'm confused|no entiendo)\b/i.test(text)){
    return {stage:'reengagement_interest',line:withIntro(spanish
      ? 'Pidió ayuda con el pago inicial en nuestro sitio. Le llamo para ayudarle a prepararse. ¿Todavía le interesa?'
      : 'You asked about down payment help on our site. I’m following up to help you get ready to buy. Is that still something you want?')};
  }
  const afterStateQuestion=stage==='purchase_state' || statePrompt.test(history.at(-2)?.text||'');
  const correction=contradictsPurchaseState(text);
  const place=callerPlace(text.replace(/\b(?:don't|do not|not|no longer)\s+(?:(?:live|buy|stay|reside|look|interested)(?:ing)?\s+)?(?:in\s+)?(?:florida|georgia)\b/gi,''));
  if((afterStateQuestion||correction)&&place){
    return {stage:'reengagement_followup',state:place.state,line:assistanceLine(place.state,language),
      note:'Caller confirmed '+place.state+' as the purchase state'};
  }
  const named=text.match(unsupported)?.[0];
  const minimalPlace=named&&text.trim().replace(/[.!?]+$/,'').toLowerCase()===named.toLowerCase();
  if((afterStateQuestion||correction||minimalPlace||/\b(?:i live|i moved|i am|i'm|i want to buy|buying|looking in)\b/i.test(text))&&named&&!place){
    if(named&&!/another|different/i.test(named))return {stage:'outside_service_area',state:null,
      line:said(history,supportedPrompt)?'PREPHUB can still help you get organized for your purchase.':
        'Our assistance programs focus on Florida and Georgia, but PREPHUB can still help you get ready anywhere. Would Florida or Georgia still be possible?',
      note:'Caller reported a purchase location outside Florida and Georgia'};
  }
  if(correction)return {stage:'purchase_state',state:null,line:said(history,statePrompt)?
    'We serve Florida and Georgia. You can still use PREPHUB to work through your checklist.':
    'Thanks for clarifying. Which state are you looking to buy in?'};

  const wrongPerson=/\b(?:wrong (?:number|person)|you have the wrong|(?:i'm|i am) (?:his|her|their) (?:spouse|wife|husband|sister|brother)|soy (?:su|la|el) (?:esposa|esposo|hermana|hermano))\b/i;
  if(wrongPerson.test(text))return {stage:'wrong_recipient',wrongRecipient:true,wrongNumber:/\bwrong number\b/i.test(text),line:spanish?'Entiendo. Gracias por avisar.':'Understood. Thanks for letting me know.',close:true};
  const direct=directAnswer(text,{language,state:payload.state,websiteRequest:true});
  const asksSpanish=spanish&&/\bhabl(?:a|as) espa[nñ]ol\b/i.test(text);
  if(asksSpanish)return {stage,line:withIntro('Sí, podemos hablar en español. ¿En qué le puedo ayudar?')};
  if(direct&&isQuestion(text))return {stage,line:direct};
  const app=applicationTurn({text,stage,identified:confirmedIdentity(history,text,payload.first_name),snapshot,name:payload.first_name,language,now});
  if(app)return {...app,line:withIntro(app.line)};
  if(identified||identity){
    const access=accessTurn(text,history,payload,stage);
    if(access)return access;
  }
  const income=/\b(?:income (?:changed|went|is different)|(?:got|just|now) married|got divorced|pay (?:changed|cut|went)|cambi[oó] mi ingreso|me cas[eé])\b/i.test(text);
  const employment=/\b(?:new job|changed jobs|started a job|lost my job|new employer|cambi[eé] de trabajo)\b/i.test(text);
  const moved=/\b(?:i(?:'ve)? (?:just |recently )?moved|new address|me mud[eé])\b/i.test(text);
  const score=text.match(/(?<!\d)(100|[0-9]{1,2})\s*(?:%|percent|por ciento)/i)?.[1];
  const reportedProgress=signedIn(text)||/\balready (?:did|completed|finished).{0,24}prep\s*hub\b/i.test(text)||
    !!score&&/\b(?:i['’]?m (?:at|about)|i got to)\b/i.test(text);
  if(income||employment||moved||reportedProgress){
    const section=income?'Income and DTI':employment?'Employment History':moved?'profile and purchase location':nextSection;
    const acknowledge=reportedProgress&&score?'You’re at '+score+'%—nice progress. ':
      income&&/\bmarried\b/i.test(text)?'Congratulations on getting married. ':income||employment||moved?'Thanks for letting me know. ':'Nice work getting into PREPHUB. ';
    const help=said(history,/would you like help with that/i)?'':' Would you like help with that?';
    const line=spanish?'Gracias por la actualización. Podemos revisar su próximo paso en PREPHUB.':
      acknowledge+(section?'Let’s '+(income||employment||moved?'update your ':'pick up in ')+section+' in PREPHUB.':'Let’s open your PREPHUB checklist.')+help;
    return {stage:'reengagement_followup',line:identified?line:withIntro(line),skipEmail:true,
      note:income?'Caller reported changes to income or household':employment?'Caller reported employment change':moved?'Caller reported a move':null};
  }
  if(reengagement&&stage==='reengagement_interest'&&interestAlreadyAsked&&identityYes(text,payload.first_name)&&payload.test_only){
    if(snapshot?.logged_in===true)return {stage:'reengagement_followup',line:nextSection
      ? 'You’re already signed in to PREPHUB. Let’s pick up in '+nextSection+'.'
      : 'You’re already signed in to PREPHUB. Let’s open your checklist.',skipEmail:true};
    const state=place?.state||payload.state;
    return {stage:'reengagement_followup',line:assistanceLine(state,language)+' We can send you a fresh PREPHUB sign-in link.',
      action:'would send the PREPHUB sign-in email'};
  }
  if(reengagement&&identity){
    if(!introduced)return {stage:'reengagement_interest',line:payload.script.opening};
    return {stage:'reengagement_interest',line:'Are you still thinking about buying?'};
  }
  return null;
}

module.exports={GUIDANCE,isReengagement,identityYes,confirmedIdentity,introWasSpoken,outboundTurn,unrepeatedLine};
