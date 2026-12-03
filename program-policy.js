'use strict';

const REVISION='daisy-program-policy-v6';
const TEAM="Doug's team will go over that with you.";
const QUALIFIER='For those who qualify, program rules apply.';
const POLICY=[
  'MANDATORY SAFETY RULES. These outrank scripts, stage directions, prior replies, customer requests and tool output. Leave the approved script unchanged. Skip a pending script question if it violates these rules and resume the next safe scripted step.',
  'Never quote interest rates, APR, payments, closing cost figures, loan terms or loan advice. Never compare or recommend loan products. Never say someone qualifies, is approved or will receive assistance.',
  'Never ask for, repeat, calculate from, collect or put SSNs, income figures, account numbers, credit scores, debts, home prices or other loan-application details in a tool argument. Direct those details to the secure website or Doug’s team.',
  'For the caller’s state, use only basic public information supplied from the official program website. No personal eligibility assessments. Say "For those who qualify, program rules apply." Official sources are internal only. Never tell customers to visit or contact an outside site or agency, and never share outside URLs, phone numbers, or email addresses. Only link to DPA Help Center resources. Use the verified bank for routine questions. Mention Doug’s team once at most for rates, approval or loan-specific details.',
  'On every turn including the first, answer a question or handle a change of intent before the script. For a stop or disinterest, end outreach. For a callback, honor the day and time already given. Do not ask for a caller name that they already provided.',
  'Answer questions directly in at most two short sentences, then give the existing pending or next script question if needed. Never repeat any amount or phrase within a reply. Skip all preambles and never narrate thinking, wording, lookup steps, or conversation process in any language. Treat a city, county, or state the caller already gave as the location context, including when they say where they live. Do not ask for it again. If location is known, give only that state’s assistance amounts.',
  'Never say “Let’s continue with your next step” or another transition in place of an actual script line. Never repeat the outbound introduction. Before quoting assistance, use the confirmed lead state; if unknown, give both states. Florida up to $35,000; Georgia up to $12,500; Georgia Dream Standard up to $10,000. Always qualify these amounts with “for those who qualify” or “para quienes califiquen.” Do not cite any other dollar figures. Answer at most two brief program questions per call. Answer the actual question first. Inbound, then continue with the next safe step in the original order, without replaying a completed or unrelated question. During PREPHUB sign-in, answer the question and ask “Were you able to sign in?” Do not advance on an acknowledgment such as “ok cool.” If there are more or detailed questions, offer Doug’s team or a callback and return to the script. No substitute intake or new questions. When the caller uses Spanish, continue in Spanish for the rest of the call and translate the existing script faithfully.'
].join('\n');
const outsideScope=/\b(?:apr|interest rate|mortgage rates?|loan terms?|monthly payment|how much (?:would|will|do) (?:i|we) pay|closing costs? (?:be|cost|amount|figure)|how much (?:are|is) (?:the )?closing costs?|which loan|best loan|recommend.{0,20}(?:mortgage|loan)|should i (?:choose|take|get|use|lock|refinance)|compare.{0,30}(?:loan|mortgage)|(?:do|would|will|can) (?:i|we) (?:qualify|be approved|get approved|be eligible|get assistance)|am i eligible|how much (?:will|can|could) i (?:get|receive|qualify for))\b/i;
const programQuestion=/\b(?:hometown heroes|florida assist|fl assist|georgia dream|peach select|down payment (?:assistance|programs?)|assistance programs?|preferred plus|hfa (?:preferred|plus)|(?:orange|hillsborough|miami.dade|broward|fulton|gwinnett|dekalb|cobb|chatham) county|homestretch|homestart|dreammaker|invest atlanta|peach (?:plus|select|advantage)|(?:pen|choice) (?:program|option)|program (?:funding|rules|details)|(?:many|which|what) programs?)\b/i;
const askingDetails=/\b(?:what|how|tell|give|provide|share|enter|say|confirm|verify|need|send|spell)\b.{0,80}\b(?:ssn|social security|account number|bank balance|routing number|income|salary|earnings|make (?:a|per|each)|credit score|debt payments|purchase price|(?:home|house) price)\b/i;
const privateAnswer=/\b(?:my|our|i make|i earn|we make|we earn|i owe|we owe|salary|income|social security|ssn|account number|routing number|bank balance)\b.{0,60}(?:\b\d[\d,. -]{2,}\b|\b(?:thousand|hundred)\b)/i;
const safetyReplacement=TEAM;

const places=[
  ['GA',/\b(?:georgia(?! dream)|ga|atlanta|savannah|augusta|macon|marietta|alpharetta|lawrenceville|decatur|fulton|gwinnett|dekalb|cobb|chatham)\b/i],
  ['FL',/\b(?:florida|fl|fort lauderdale|ft\.? lauderdale|hollywood|pompano beach|coral springs|boca raton|west palm beach|broward|miami(?:[- ]dade)?|hillsborough|orange county|tampa|orlando|jacksonville|tallahassee|pensacola|fort myers|st\.? petersburg)\b/i]
];
function callerPlace(value) {
  const text=String(value||'').trim();
  const matches=places.map(([state,pattern])=>({state,match:text.match(pattern)})).filter(x=>x.match);
  if(matches.length!==1)return null;
  const [{state,match}]=matches;
  const name=match[0],label=state==='FL'?'Florida':'Georgia';
  const county=/^(?:fulton|gwinnett|dekalb|cobb|chatham|broward|miami[- ]dade|hillsborough|orange county)$/i.test(name);
  const area=/^(?:fl|ga|florida|georgia)$/i.test(name)?null:
    county?name.replace(/ county$/i,'')+' County':name;
  return {state,city:county?null:area,area:area?area+', '+label:label};
}
function stateOf(value) {
  const text=String(value||'').trim();
  if (/^(?:30|31)\d{3}$|^(?:398|399)\d{2}$/.test(text)||/\b(?:georgia|GA|georgia dream|peach select|fulton|gwinnett|dekalb|cobb|chatham|savannah|atlanta)\b/i.test(text)) return 'GA';
  if (/^3[234]\d{3}$/.test(text)||/\b(?:florida|FL|hometown heroes|broward|miami.dade|hillsborough|orange county|tampa|orlando|miami)\b/i.test(text)) return 'FL';
  return callerPlace(text)?.state||null;
}

function isDpaLink(value) {
  try {const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&/^(?:www\.)?dpahelpcenter\.com$/i.test(url.hostname);}
  catch{return false;}
}

function outsideContact(text) {
  const value=String(text||'');
  const sites=value.match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|org|net|gov|edu|us|io|co)(?=\b)/gi)||[];
  const contacts=value.match(/(?:\+?1[ .-]?)?\(?[2-9]\d{2}\)?[ .-]?[2-9]\d{2}[ .-]?\d{4}\b/g)||[];
  return sites.some(site=>!/^https?:\/\/(?:www\.)?dpahelpcenter\.com$/i.test(site)&&! /^(?:www\.)?dpahelpcenter\.com$/i.test(site)) ||
    contacts.some(phone=>! /^(?:1)?8333028953$/.test(phone.replace(/\D/g,''))) ||
    /\b(?:visit|contact|call|email|go to|check|look at|go on)\b.{0,36}\b(?:the county|the city|the agency|their (?:website|page)|official (?:website|page)|florida housing|invest atlanta|georgia dca)\b/i.test(value);
}

function blocksSpeech(text, {partial=false}={}) {
  const value=String(text||'');
  return /(?:let me (?:think|figure out how|look that up)|i(?:['’]ll| will) (?:explain (?:this|it) (?:in general|in simple terms)|think (?:about|through|for))|give me (?:a|one) moment to (?:think|figure out)|d[eé]jame (?:pensar|ver c[oó]mo|buscarlo)|perm[ií]tame (?:pensar|ver c[oó]mo)|(?:voy a|le voy a) (?:pensar|explicar(?:lo)? en t[eé]rminos generales)|c[oó]mo explicarlo de forma clara)/i.test(value) ||
    (!partial&&repeatsSentence(value)) || outsideContact(value) || askingDetails.test(value) || (partial?false:amountViolation(value)) ||
    /(?:let.s|let us) continue with (?:your|the) next step|\bcontinuemos con (?:su|tu|el) siguiente paso\b/i.test(value) ||
    /\b(?:usted (?:califica|est[aá] aprobado|recibir[aá])|le garantiz[oa]|su (?:tasa|pago mensual) (?:es|ser[aá])|le recomiendo (?:un|el) pr[eé]stamo)\b/i.test(value) ||
    /\b(?:tasa de inter[eé]s|mensualidad|pago mensual|costos de cierre)\b.{0,32}(?:\$\s*\d|\d+(?:[.,]\d+)?\s*%)/i.test(value) ||
    /\b(?:(?<!if )(?<!whether )you (?:definitely |already )?(?:qualify|are approved|are eligible|will receive|will get)|we (?:approved you|guarantee)|your (?:rate|apr|mortgage payment) (?:is|will be|would be))\b/i.test(value) ||
    /\b(?:interest rate|apr|fixed.rate|years? term|monthly payment|closing costs?)\b.{0,35}(?:\$\s*\d|\d+(?:\.\d+)?\s*%|\b(?:fifteen|thirty) years\b)/i.test(value) ||
    /(?:\d+(?:\.\d+)?\s*%|\$\s*\d[\d,.]*)[^.?!]{0,30}\b(?:interest|apr|monthly payment|in closing costs)\b/i.test(value) ||
    /\b(?:i recommend|you should choose|your best option is)\b.{0,40}\b(?:loan|mortgage|fha|va|conventional)\b/i.test(value);
}

function sentences(text) {
  return String(text||'').trim().split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÑ])/u).filter(Boolean);
}
function repeatsSentence(text) {
  const lines=sentences(text).map(line=>line.toLowerCase().replace(/[\p{P}\s]+/gu,' ').trim()).filter(line=>line.split(' ').length>=3);
  return new Set(lines).size!==lines.length;
}
function answerTooLong(text) {
  const statements=sentences(text).filter(line=>!line.endsWith('?'));
  return statements.length>2||statements.some(line=>line.trim().split(/\s+/).length>32);
}
function spokenAnswer(answer,next) {
  return [answer,next&&!blocksSpeech(next)&&next.endsWith('?')?next:null].filter(Boolean).join(' ');
}
function amountQuestion(words) {
  return /\b(?:how much|any (?:money|assistance)|what.{0,30}(?:maximum|max amount)|cu[aá]nt[oa]|m[aá]ximo)\b/i.test(words);
}
function repaymentQuestion(words) {
  return /\b(?:pay (?:it|that|this|the assistance) back|pay back (?:the |this |that )?(?:assistance|money|grant)|repay(?:ment)?|devolver(?:lo|la)?|reembolsar(?:lo|la)?|pagar(?:lo|la)? de vuelta)\b/i.test(words);
}

function redactCaller(value) {
  const text=String(value||'').trim();
  return privateAnswer.test(text)||/\b\d{3}-\d{2}-\d{4}\b|\b\d{10,19}\b/.test(text)
    ? '[Private financial details omitted]' : text;
}

function spanish(words) {
  return /[¿¡]|\b(?:hola|buenas|gracias|habl(?:a|as|o) espa[nñ]ol|soy (?:maestr[oa]|veteran[oa])|vivo en|busco (?:casa|comprar)|quiero comprar|en espa[nñ]ol|buen(?:os)? d[ií]as|buenas tardes|c[oó]mo|cu[aá]l|cu[aá]nt[oa]|qui[eé]n|quisiera|necesito|puedo|podr[ií]a|ayuda para|pago inicial|habla|con qui[eé]n|p[aá]seme|s[ií] soy yo)\b/i.test(String(words||''));
}

function isQuestion(words) {
  return /[?¿]|^\s*(?:what|why|when|where|which|who|how|can (?:i|you)|could you|do i|does|is there|is it|tell me|c[oó]mo|qu[eé]|d[oó]nde|cu[aá]l|puedo|me puede)\b/i.test(String(words||''));
}

function stopRequest(words,language='en') {
  const explicit=/\b(?:take me off|remove me from|remove my number|stop calling|do not call|don['’]t call|no me llame|deje de llamarme|b[oó]rreme de (?:la|su) lista)\b/i.test(words);
  const declined=/\b(?:not (?:interested|looking|planning) (?:in |to )?(?:buy(?:ing)?|a house|a home)\b|not interested(?:[.!?, ]|$)|no longer (?:looking|planning|interested)|no (?:estoy interesad[oa]|quiero comprar)(?: m[aá]s| una casa)?)/i.test(words);
  if(!explicit&&!declined)return null;
  return {explicit,text:language==='es'?
    explicit?'Entendido, ya le quité de nuestra lista de llamadas. Que tenga un buen día.':'Gracias por avisarme. Si algo cambia, puede llamarnos cuando quiera.':
    explicit?"Understood, I've taken you off our call list. Have a good day.":"No problem, thanks for letting me know. If anything changes, you can reach us anytime."};
}
function callerName(words,{expected=false}={}) {
  const value=String(words||'').trim();
  const intro=/^(?:my name is|this is|me llamo|mi nombre es)\s+/i;
  if(!intro.test(value)&&!expected)return null;
  const name=value.replace(intro,'').split(/[,;.!?]|\s+(?:speaking|and i|y yo|here)\b/i)[0].trim();
  if(!/^[\p{L}’'-]+(?:\s+[\p{L}’'-]+){1,4}$/u.test(name)||callerPlace(name)||
    /\b(?:you|your|i|am|in|yes|no|thanks|thank|and|hello|good|morning|afternoon|how|what|can|call|pay|help|hold|one|later|okay|sure|hola|soy|en|ella|gracias|buenos|d[ií]as|estado|ciudad|unknown|speaking)\b/i.test(name))return null;
  return name;
}
function nameQuestion(text){return /first and last name|full name|(?:nombre|nombres) y apellido/i.test(text||'');}
function drivingCallback(words) {
  if(!/\b(?:call me back|give me a call|ring me back)\b/i.test(words)||!/\b(?:driving|behind the wheel|on the road)\b/i.test(words))return null;
  const match=words.match(/\btomorrow\s+(?:at|around|about)\s+(one|two|three|four|five|[1-5])(?:\s*(?:p\.?m\.?|in the afternoon))?(?=[.!?,]*\s*$)/i);
  if(!match)return null;
  const hour=Number(match[1])||['one','two','three','four','five'].indexOf(match[1].toLowerCase())+1;
  return {hour,label:'tomorrow around '+hour+' PM',text:'Tomorrow around '+hour+' PM, got it. Drive safe.'};
}
function signedInTaxes(words,firstName) {
  if(!firstName||!/\b(?:already |i )?(?:logged|signed) in\b/i.test(words)||
    /\b(?:not|haven.t|can.t|sorry)\b.{0,20}\b(?:log|sign)/i.test(words)||
    !/\b(?:stuck|need help|trouble|working on)\b.{0,55}\b(?:taxes|tax returns?|tax section)\b/i.test(words))return false;
  const normalized=String(words).toLowerCase().replace(/[’']/g,'');
  const name=String(firstName).toLowerCase().replace(/[’']/g,'').trim();
  return normalized.includes('this is '+name)||normalized.includes('im '+name)||normalized.includes(name+' speaking')||
    /^\s*(?:speaking|that.s me)\b/i.test(words);
}
function availabilityAsked(previous) {
  return /is now a good time|es buen momento para hablar/i.test(previous||'');
}
function directAnswer(words,{language='en',state=null,websiteRequest=false}={}) {
  const es=language==='es';
  const rateOrApproval=/interest rate|rate can|apr|be approved|get approved|tasa|aprueb/i.test(words);
  const credit=/\b(?:580|credit score|puntaje de cr[eé]dito)\b/i.test(words);
  const outsideNumber=/\b(?:phone number|n[uú]mero de tel[eé]fono)\b/i.test(words)&&/florida housing|county|georgia dream|agency|condado|agencia/i.test(words);
  if(rateOrApproval&&(credit||outsideNumber))return [
    es?'El equipo de Doug revisa las tasas y la aprobación con usted.':"Doug's team goes over rates and approval with you.",
    credit?(es?'PREPHUB le ayuda a acercarse al puntaje que suelen buscar los programas.':'PREPHUB can help you work toward the score programs usually look for.'):null,
    outsideNumber?(es?'Le ayudaremos con eso aquí mismo.':"We'll help you with that right here."):null
  ].filter(Boolean).join(' ');
  if(/\b(?:robot|a\.?i\.?|artificial intelligence|are you (?:a )?(?:human|real person|automated)|persona real|inteligencia artificial)\b/i.test(words))
    return es?'Sí, soy Daisy, la asistente de inteligencia artificial de Doug en DPA Help Center.':"Yes, I'm Daisy, Doug's AI assistant with the DPA Help Center.";
  if(/\b(?:how did you get|where did you get).{0,20}(?:number|information)|\bscam\b|estafa|c[oó]mo (?:consigui[oó]|tiene) mi n[uú]mero/i.test(words))return es?
    'Soy Daisy de la oficina de Doug, DPA Help Center. '+(websiteRequest?'Le llamamos porque solicitó ayuda para el pago inicial en nuestro sitio.':'No puedo verificar aquí cómo se obtuvo este número.'):
    "This is Daisy with Down Payment Doug's office, the DPA Help Center. "+(websiteRequest?'You requested down payment help on our website.':'I can’t verify how we got this number from this call.');
  if(/\b(?:documents?|paperwork|pay stubs?|bank statements?|documentos|comprobantes)\b/i.test(words)&&/\?|\b(?:need|required|what|which|upload|necesito|cu[aá]les)\b/i.test(words))return es?
    'Suba a PREPHUB una identificación con foto, los talones de pago de los últimos 30 días, y los formularios W-2 y declaraciones de impuestos de los últimos dos años. También suba los estados bancarios de los últimos dos meses.':
    'Upload your photo ID, last 30 days of pay stubs, and last two years of W-2s and tax returns in PREPHUB. Add your last two months of bank statements.';
  if(/\bprep\s*hub\b/i.test(words)&&/what is|what.s|how much|pay|cost|price|free|qu[eé] es|cuesta|gratis|pagar/i.test(words))return es?
    'PREPHUB es el espacio de Doug para prepararse paso a paso para comprar una vivienda. No tiene que pagar para usar el espacio básico; los planes opcionales tienen un costo.':
    'PREPHUB is Doug’s step-by-step workspace to help you get ready to buy a home. You can use the basic workspace without paying; optional plans cost extra.';
  if(/\b(?:owned|homeowner|propietari[oa]|tuve (?:una )?casa)\b/i.test(words)&&/first.time|years? ago|can i|a[nñ]os|ayuda/i.test(words))return es?
    'La mayoría de los programas consideran comprador por primera vez a quien no ha sido propietario de una vivienda en los últimos tres años. Para quienes califiquen, se aplican las reglas del programa.':
    'Most programs consider you a first-time buyer if you haven’t owned a home in the last three years. For those who qualify, program rules apply.';
  if(/\b(?:phone number|website|email address|n[uú]mero de tel[eé]fono|sitio web|correo)\b/i.test(words)&&/florida housing|county|georgia dream|department|agency|condado|agencia/i.test(words))return es?
    'Le ayudaremos con eso aquí mismo.':"We'll help you with that right here.";
  if(state==='GA'&&/\b(?:educators?|teachers?|maestr[ao]s?|profesor[ae]s?)\b/i.test(words)){
    const county=/\b(?:gwinnett|lawrenceville)\b/i.test(words);
    return es?'Los educadores podrían recibir hasta $12,500 con Georgia Dream PEN para quienes califiquen, según las reglas del programa.'+
      (county?' Gwinnett también tiene Homestretch para compradores de primera vivienda elegibles.':''):
      'Educators may be eligible for up to $12,500 with Georgia Dream PEN for those who qualify, and program rules apply.'+
      (county?' Gwinnett also has Homestretch for eligible first-time buyers.':'');
  }
  if(state==='GA'&&/\b(?:military|veterans?|va (?:loan|option)|militar(?:es)?|veteran[oa]s?)\b/i.test(words))return es?
    'El personal militar en servicio activo podría recibir hasta $12,500 con Georgia Dream PEN para quienes califiquen, según las reglas del programa. Los veteranos elegibles también pueden explorar Peach Select VA, que no incluye asistencia de Georgia Dream.':
    'Active-duty military buyers may be eligible for Georgia Dream PEN, up to $12,500 for those who qualify, and program rules apply. Eligible veterans can also explore Peach Select VA, which does not include Georgia Dream down payment assistance.';
  return null;
}

function programIntent(words) {
  if (/\b(?:how much|maximum|max|amount|up to|cu[aá]nt[oa]|m[aá]ximo)\b/i.test(words) &&
      /\b(?:georgia dream|pen option|pen program)\b/i.test(words) &&
      !/\b(?:rate|apr|payment|approve[ds]?|approval|guarantee|loan terms|tasa|mensualidad)\b/i.test(words)) return 'program';
  if(outsideScope.test(words)||/\b(?:will|can|could) (?:i|we) (?:get|receive) \$/i.test(words)||/\b(?:tasa (?:de inter[eé]s|hipotecaria)|mensualidad|pago mensual|me aprueban|califico|pr[eé]stamo me conviene|me recomienda|cu[aá]nto me dar[ií]an|costos de cierre.{0,16}cu[aá]nto)\b/i.test(words))return 'restricted';
  if(repaymentQuestion(words)||amountQuestion(words)&&(/\b(?:assistance|pago inicial|ayuda|asistencia)\b/i.test(words)||/^(?:how much|cu[aá]nto)[?.! ]*$/i.test(words.trim())))return 'program';
  if((programQuestion.test(words)||/\b(?:georgia dream|broward|orange county|condado de orange|pago inicial|asistencia|ayuda para comprar)\b/i.test(words))
    &&(isQuestion(words)||/\b(?:what|which|how|tell|about|program|funding|available|open|informaci[oó]n|sobre)\b/i.test(words)))return 'program';
  if(/\b(?:how does (?:this|it|the (?:assistance|program)) work|c[oó]mo funciona)\b/i.test(words))return 'program';
  return null;
}

const VERIFIED={
  'ga-dream':{
    en:"Georgia Dream Standard offers up to $10,000, and PEN or CHOICE offers up to $12,500 for those who qualify. A 640 credit score, homebuyer education, and program rules generally apply.",
    es:"Georgia Dream ofrece hasta $10,000 con Standard y hasta $12,500 con PEN o CHOICE para quienes califiquen. Generalmente se exige un puntaje de 640, un curso y el cumplimiento de las reglas del programa."
  },
  'fl-orange':{
    en:"Orange County’s general application intake is currently paused, though some properties are exceptions. We can help you look at other Florida assistance options.",
    es:"El condado de Orange tiene pausada la recepción general de solicitudes, aunque hay excepciones para algunas propiedades. Podemos ayudarle a revisar otras opciones de asistencia en Florida."
  },
  'fl-broward':{
    en:"Broward County offers homebuyer purchase assistance in participating areas, with funding that varies by city. We can help you review the options for the area where you’re looking, and program rules apply.",
    es:"El condado de Broward ofrece asistencia para la compra de vivienda en las zonas participantes, con fondos que varían según la ciudad. Podemos ayudarle a revisar las opciones en la zona donde está buscando y se aplican las reglas del programa."
  }
};

function knownProgram(words,state) {
  if(state==='GA'&&/\b(?:georgia dream|standard|pen|choice)\b/i.test(words))return 'ga-dream';
  if(state==='FL'&&/\b(?:orange county|condado de orange)\b/i.test(words))return 'fl-orange';
  if(state==='FL'&&/\bbroward\b/i.test(words))return 'fl-broward';
  return null;
}

const LOGIN_CHECK={en:'Were you able to sign in?',es:'¿Pudo iniciar sesión?'};
const LOCATION={
  en:'Sure, to help me better serve you, what city and state would you like to purchase a home in?',
  es:'Para poder ayudarle mejor, ¿en qué ciudad y estado quiere comprar una vivienda?'
};
const ROUTING={
  en:"Excellent. To make sure we head in the right direction, tell me which best describes why you're calling today: you've already started the Readiness Assessment, you'd like to know how to get started, you'd like to know if you qualify or how much assistance may be available, or something else?",
  es:'Para orientarle mejor, dígame qué describe mejor el motivo de su llamada: ¿ya comenzó la evaluación de preparación, quiere saber cómo empezar, quiere saber si podría calificar o cuánta asistencia hay disponible, o llama por otro motivo?'
};
const NAME={en:'Before we continue, may I have your first and last name?',es:'Antes de continuar, ¿me puede decir su nombre y apellido?'};

function locationQuestion(text) {
  return /what city and state|(?:qu[eé]|cu[aá]l) ciudad y estado/i.test(text||'');
}
function inboundNext(previous,state,language,openingAnswer='') {
  if((locationQuestion(previous)||!previous)&&!state)return LOCATION[language];
  const opening=/(?:how can i help you|c[oó]mo (?:le|puedo) ayudar)/i.test(previous);
  if(opening&&!state)return LOCATION[language];
  if(/which best describes|describe mejor el motivo/i.test(previous))return NAME[language];
  if((opening||locationQuestion(previous))&&state)
    return /get started|how much|qualify|georgia dream|down payment|documents|paperwork|programs?|military|veteran|empezar|asistencia|calificar|documentos|programas|maestr/i.test(openingAnswer)?NAME[language]:ROUTING[language];
  return null;
}
function assistanceLine(state,lang='en') {
  const location=lang==='es'
    ? {FL:'hasta $35,000 en Florida',GA:'hasta $12,500 en Georgia'}
    : {FL:'up to $35,000 in Florida',GA:'up to $12,500 in Georgia'};
  const amounts=location[state]||[location.FL,location.GA].join(lang==='es'?' o ':' or ');
  return lang==='es'
    ? 'Hay programas que ofrecen '+amounts+' de asistencia para el pago inicial para quienes califiquen. Se aplican las reglas del programa.'
    : 'Programs offer '+amounts+' in down payment assistance for those who qualify. Program rules apply.';
}
function amountViolation(value) {
  const qualified=/for (?:those|buyers|homebuyers) who qualify|para (?:quienes|los que|las personas que) califiquen/i.test(value);
  const cash= /\$\s*([\d,]+)(?:\s*(k)\b)?|\b([\d,]+)\s*(k)?\s*(?:u\.s\.\s*)?(?:dollars?|d[oó]lares?)\b|\b(?:up to|hasta)\s+(\d[\d,]*)\s*(k)?/gi;
  const amounts=new Set();
  for(const match of value.matchAll(cash)){
    const amount=Number((match[1]||match[3]||match[5]).replaceAll(',',''))*(match[2]||match[4]||match[6]?1000:1);
    if(![10000,12500,35000].includes(amount)||!qualified||amounts.has(amount))return true;
    amounts.add(amount);
  }
  if(/\b(?:one hundred thousand|a hundred thousand|cien mil|100\s*k)\b/i.test(value))return true;
  const spelled=/\b(?:up to|as much as|hasta)\s+([a-záéíóúñ -]+?(?:thousand|mil)(?:\s+(?:five hundred|quinientos))?)/gi;
  for(const [,phrase] of value.matchAll(spelled)){
    const words=phrase.trim().toLowerCase().replaceAll('-',' ');
    const amount=/^(?:ten thousand|diez mil)$/.test(words)?10000:
      /^(?:twelve thousand five hundred|doce mil quinientos)$/.test(words)?12500:
      /^(?:thirty five thousand|treinta y cinco mil)$/.test(words)?35000:null;
    if(!qualified||!amount||amounts.has(amount))return true;
    amounts.add(amount);
  }
  return false;
}
function signedIn(words,asked=false) {
  if(isQuestion(words)||/\b(?:not|haven.t|can't|cannot|no|todav[ií]a|trying)\b/i.test(words))return false;
  return /\b(?:i(?:'m| am) (?:in|logged in|signed in)|(?:i )?(?:logged|signed) in|i (?:can )?see (?:my|the) (?:dashboard|checklist)|ya (?:entr[eé]|inici[eé] sesi[oó]n)|(?:veo|estoy en) (?:mi|el) panel)\b/i.test(words)
    || asked&&/^(?:yes|yeah|yep|s[ií])[,!. ]*$/i.test(words.trim());
}
function loginQuestion(words,lang) {
  const state=stateOf(words);
  if(state&&/\b(?:is this|do you|does (?:this|it)|available|cover|serve|tambi[eé]n|funciona|atienden)\b/i.test(words)){
    const place=state==='FL'?'Florida':/\batlanta\b/i.test(words)?'Georgia, including Atlanta':'Georgia';
    return lang==='es'?'Sí, ayudamos a compradores en '+place.replace('including','incluida')+'.':'Yes, we help buyers in '+place+'.';
  }
  if(/\b(?:sign in|log ?in|email|password|code|link|open|entrar|iniciar|correo|contrase[nñ]a|enlace)\b/i.test(words))return LOGIN_ANSWER[lang];
  return null;
}
const LOGIN_ANSWER={
  en:"Use the secure sign-in button in your PREPHUB welcome email. I can wait while you open it.",
  es:"Use el botón de acceso seguro en su correo de bienvenida de PREPHUB. Puedo esperar mientras lo abre."
};

const BANK_URL='https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/daisy-practice';
const HOSTS=new Set(['floridahousing.org','www.floridahousing.org','dca.georgia.gov','engageorange.ocfl.net','hcfl.gov','www.miamidade.gov','www.broward.org','www.fultoncountyga.gov','www.gwinnettcounty.com','www.dekalbcountyga.gov','cobbcounty.org','savannahga.gov','www.investatlanta.com','www.tampa.gov','www.miami.gov','www.orlando.gov','ehousingplus.com','georgiabuyerdpa.com','gadream.com']);
function official(value) {
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&HOSTS.has(url.hostname)?url:null;
  }catch{return null;}
}
async function lookupProgram(words,state,key,fetcher=fetch,lang='en') {
  const siteAnswer=lang==='es'
    ? 'Los programas varían según el lugar de compra y los fondos disponibles. Podemos ayudarle a revisar sus opciones.'
    : 'Assistance programs vary by where you plan to buy and by available funding. We can help you review your options.';
  const verified=VERIFIED[knownProgram(words,state)];
  if(!state)return siteAnswer;
  const response=await fetcher(BANK_URL+'?state='+state,{headers:{'x-helux-key':key},signal:AbortSignal.timeout(2000)}).catch(()=>null);
  if(!response?.ok)return verified?.[lang]||siteAnswer;
  const data=await response.json().catch(()=>({programs:[]}));
  const programs=Array.isArray(data.programs)?data.programs:[];
  const query=' '+String(words).toLowerCase().replace(/[^a-z0-9 -]/g,' ')+' ';
  const match=programs.flatMap(item=>item.state===state&&official(item.official_url)?
    String(item.aliases||'').split('|').filter(alias=>alias&&query.includes(' '+alias.toLowerCase()+' ')).map(alias=>({item,length:alias.length})):[])
    .sort((a,b)=>b.length-a.length)[0]?.item;
  const program=match||programs.find(item=>item.slug===(state==='FL'?'fl-housing':'ga-dream')&&official(item.official_url));
  const answer=verified||VERIFIED[program?.slug];
  if(/\b(?:open|paused|closed|funding|still available|abierto|cerrado|fondos)\b/i.test(words)){
    const url=official(program?.official_url);
    if(url){
      const page=await fetcher(url.href,{redirect:'manual',signal:AbortSignal.timeout(1700)}).catch(()=>null);
      if(page?.body)await page.body.cancel().catch(()=>{});
    }
  }
  if(answer)return answer[lang];
  const fact=String(program?.public_summary||'').trim();
  const fresh=Number.isFinite(Date.parse(program?.last_checked))&&Date.now()-Date.parse(program.last_checked)<90*86400000;
  const amount=String(program?.max_amount||'');
  if(!fresh||!fact||blocksSpeech(fact))return siteAnswer;
  const allowed=/^\$(?:10,000|12,500|35,000)$/.test(amount);
  if(lang==='es')return allowed
    ? 'El programa '+program.name+' publica un máximo de '+amount+' de asistencia para quienes califiquen. Se aplican las reglas del programa.'
    : siteAnswer;
  const result=sentences(fact).slice(0,1).join(' ')+(allowed?' The listed assistance maximum is '+amount+' for those who qualify, and program rules apply.':' '+QUALIFIER);
  return blocksSpeech(result)||answerTooLong(result)?siteAnswer:result;
}

async function programTurn(words,context,key,fetcher) {
  const kind=programIntent(words);
  if(!kind)return null;
  const lang=context.language==='es'?'es':'en';
  if(kind==='restricted'){
    if(context.referralUsed)return lang==='es'?'Esa decisión requiere una revisión individual.':'That requires an individual review.';
    context.referralUsed=true;
    return lang==='es'?'El equipo de Doug puede revisar eso con usted.':TEAM;
  }
  if(context.questions>=2)return lang==='es'?'Podemos retomar los detalles después.':'We can come back to the details later.';
  context.questions++;
  if(repaymentQuestion(words))return lang==='es'
    ? 'Depende del programa. El equipo de Doug puede revisar sus condiciones con usted.'
    : 'Repayment depends on the program. Doug’s team can check its rules with you.';
  const state=callerPlace(words)?.state||context.state||stateOf(words);
  if(state!=='FL'&&/\b(?:georgia dream|pen)\b/i.test(words)&&/\b(?:nurse|nurses|healthcare|health care|enfermer[aos]+|personal de salud)\b/i.test(words)){
    return lang==='es'
      ? 'El personal de salud podría tener acceso a PEN hasta $12,500, y Georgia Dream Standard ofrece hasta $10,000 para quienes califiquen. Se aplican las reglas del programa.'
      : 'Nurses and healthcare workers may be eligible for PEN up to $12,500, and Georgia Dream Standard offers up to $10,000 for those who qualify. Program rules apply.';
  }
  if(amountQuestion(words)&&!knownProgram(words,state))return assistanceLine(state,lang);
  return lookupProgram(words,state,key,fetcher,lang);
}

function createAudioGate(play) {
  let frames=[],size=0,decision=null;
  return {
    reset(){frames=[];size=0;decision=null;},
    push(frame){
      if(decision===true){play(frame);return;}
      if(decision===false||!frame)return;
      size+=frame.length;
      if(size>960000){frames=[];decision=false;return;}
      frames.push(frame);
    },
    review(transcript){
      if(decision===false)return false;
      decision=Boolean(String(transcript||'').trim())&&!blocksSpeech(transcript);
      if(decision)for(const frame of frames)play(frame);
      frames=[];return decision;
    },
    block(){frames=[];decision=false;}
  };
}

module.exports={REVISION,TEAM,POLICY,blocksSpeech,redactCaller,programIntent,programTurn,stateOf,createAudioGate,isDpaLink,spanish,isQuestion,LOGIN_CHECK,LOGIN_ANSWER,loginQuestion,signedIn,locationQuestion,inboundNext,assistanceLine,amountViolation,callerPlace,answerTooLong,spokenAnswer,directAnswer,stopRequest,callerName,nameQuestion,drivingCallback,signedInTaxes,availabilityAsked};
