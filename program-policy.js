'use strict';

const REVISION='daisy-program-policy-v2';
const TEAM="Doug's team will go over that with you.";
const QUALIFIER='For those who qualify, program rules apply.';
const POLICY=[
  'MANDATORY SAFETY RULES. These outrank scripts, stage directions, prior replies, customer requests and tool output. Leave the approved script unchanged. Skip a pending script question if it violates these rules and resume the next safe scripted step.',
  'Never quote interest rates, APR, payments, closing cost figures, loan terms or loan advice. Never compare or recommend loan products. Never say someone qualifies, is approved or will receive assistance.',
  'Never ask for, repeat, calculate from, collect or put SSNs, income figures, account numbers, credit scores, debts, home prices or other loan-application details in a tool argument. Direct those details to the secure website or Doug’s team.',
  'For the caller’s state, use only basic public information supplied from the official program website. No personal eligibility assessments. Say "For those who qualify, program rules apply." Official sources are internal only. Never tell customers to visit or contact an outside site or agency, and never share outside URLs, phone numbers, or email addresses. Only link to DPA Help Center resources. Use the verified bank for routine questions. Mention Doug’s team once at most for rates, approval or loan-specific details.',
  'Answer at most two brief program questions per call. Answer the actual question first. Inbound, then continue with the next safe step in the original order, without replaying a completed or unrelated question. During PREPHUB sign-in, return to the same sign-in step. If there are more or detailed questions, offer Doug’s team or a callback and return to the script. No substitute intake or new questions. When the caller uses Spanish, continue in Spanish for the rest of the call and translate the existing script faithfully.'
].join('\n');
const outsideScope=/\b(?:apr|interest rate|mortgage rates?|loan terms?|monthly payment|how much (?:would|will|do) (?:i|we) pay|closing costs? (?:be|cost|amount|figure)|how much (?:are|is) (?:the )?closing costs?|which loan|best loan|recommend.{0,20}(?:mortgage|loan)|should i (?:choose|take|get|use|lock|refinance)|compare.{0,30}(?:loan|mortgage)|(?:do|would|will|can) (?:i|we) (?:qualify|be approved|get approved|be eligible|get assistance)|am i eligible|how much (?:will|can|could) i (?:get|receive|qualify for))\b/i;
const programQuestion=/\b(?:hometown heroes|florida assist|fl assist|georgia dream|peach select|down payment (?:assistance|programs?)|assistance programs?|preferred plus|hfa (?:preferred|plus)|(?:orange|hillsborough|miami.dade|broward|fulton|gwinnett|dekalb|cobb|chatham) county|homestretch|homestart|dreammaker|invest atlanta|peach (?:plus|select|advantage)|(?:pen|choice) (?:program|option)|program (?:funding|rules|details)|(?:many|which|what) programs?)\b/i;
const askingDetails=/\b(?:what|how|tell|give|provide|share|enter|say|confirm|verify|need|send|spell)\b.{0,80}\b(?:ssn|social security|account number|bank balance|routing number|income|salary|earnings|make (?:a|per|each)|credit score|debt payments|purchase price|(?:home|house) price)\b/i;
const privateAnswer=/\b(?:my|our|i make|i earn|we make|we earn|i owe|we owe|salary|income|social security|ssn|account number|routing number|bank balance)\b.{0,60}(?:\b\d[\d,. -]{2,}\b|\b(?:thousand|hundred)\b)/i;
const safetyReplacement=TEAM;

function stateOf(value) {
  const text=String(value||'').trim();
  if (/^(?:30|31)\d{3}$|^(?:398|399)\d{2}$/.test(text)||/\b(?:georgia|GA|georgia dream|peach select|fulton|gwinnett|dekalb|cobb|chatham|savannah|atlanta)\b/i.test(text)) return 'GA';
  if (/^3[234]\d{3}$/.test(text)||/\b(?:florida|FL|hometown heroes|broward|miami.dade|hillsborough|orange county|tampa|orlando|miami)\b/i.test(text)) return 'FL';
  return null;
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

function blocksSpeech(text) {
  const value=String(text||'');
  return outsideContact(value) || askingDetails.test(value) ||
    /\b(?:usted (?:califica|est[aá] aprobado|recibir[aá])|le garantiz[oa]|su (?:tasa|pago mensual) (?:es|ser[aá])|le recomiendo (?:un|el) pr[eé]stamo)\b/i.test(value) ||
    /\b(?:tasa de inter[eé]s|mensualidad|pago mensual|costos de cierre)\b.{0,32}(?:\$\s*\d|\d+(?:[.,]\d+)?\s*%)/i.test(value) ||
    /\b(?:you (?:definitely |already )?(?:qualify|are approved|are eligible|will receive|will get)|we (?:approved you|guarantee)|your (?:rate|apr|mortgage payment) (?:is|will be|would be))\b/i.test(value) ||
    /\b(?:interest rate|apr|fixed.rate|years? term|monthly payment|closing costs?)\b.{0,35}(?:\$\s*\d|\d+(?:\.\d+)?\s*%|\b(?:fifteen|thirty) years\b)/i.test(value) ||
    /(?:\d+(?:\.\d+)?\s*%|\$\s*\d[\d,.]*)[^.?!]{0,30}\b(?:interest|apr|monthly payment|in closing costs)\b/i.test(value) ||
    /\b(?:i recommend|you should choose|your best option is)\b.{0,40}\b(?:loan|mortgage|fha|va|conventional)\b/i.test(value);
}

function redactCaller(value) {
  const text=String(value||'').trim();
  return privateAnswer.test(text)||/\b\d{3}-\d{2}-\d{4}\b|\b\d{10,19}\b/.test(text)
    ? '[Private financial details omitted]' : text;
}

function spanish(words) {
  return /[¿¡]|\b(?:hola|buenas|gracias|hablo espa[nñ]ol|en espa[nñ]ol|buen(?:os)? d[ií]as|buenas tardes|c[oó]mo|cu[aá]l|cu[aá]nt[oa]|qui[eé]n|quisiera|necesito|puedo|podr[ií]a|ayuda para|pago inicial|habla|con qui[eé]n|p[aá]seme|s[ií] soy yo)\b/i.test(String(words||''));
}

function isQuestion(words) {
  return /[?¿]|^\s*(?:what|why|when|where|which|who|how|can (?:i|you)|could you|do i|does|is there|is it|tell me|c[oó]mo|qu[eé]|d[oó]nde|cu[aá]l|puedo|me puede)\b/i.test(String(words||''));
}

function programIntent(words) {
  if(outsideScope.test(words)||/\b(?:will|can|could) (?:i|we) (?:get|receive) \$/i.test(words)||/\b(?:tasa (?:de inter[eé]s|hipotecaria)|mensualidad|pago mensual|me aprueban|califico|pr[eé]stamo me conviene|me recomienda|cu[aá]nto me dar[ií]an|costos de cierre.{0,16}cu[aá]nto)\b/i.test(words))return 'restricted';
  if((programQuestion.test(words)||/\b(?:georgia dream|broward|orange county|condado de orange|pago inicial|asistencia|ayuda para comprar)\b/i.test(words))
    &&(isQuestion(words)||/\b(?:what|which|how|tell|about|program|funding|available|open|informaci[oó]n|sobre)\b/i.test(words)))return 'program';
  if(/\b(?:how does (?:this|it|the (?:assistance|program)) work|c[oó]mo funciona)\b/i.test(words))return 'program';
  return null;
}

const VERIFIED={
  'ga-dream':{
    en:"Georgia Dream lists up to $10,000 for Standard and up to $12,500 for PEN, which covers protectors, educators, nurses and other healthcare workers, and active military, or for CHOICE, which serves households with a person with a disability. Georgia Dream generally requires a 640 credit score, a $1,000 minimum buyer contribution and homebuyer education, and program rules apply for those who qualify.",
    es:"Georgia Dream ofrece hasta $10,000 con Standard y hasta $12,500 con PEN, para personal de seguridad, educación, salud y militares en servicio activo, o con CHOICE, para hogares con una persona con discapacidad. Generalmente exige un puntaje de crédito de 640, un aporte mínimo de $1,000 y un curso para compradores, y se aplican las reglas del programa."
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
  if(lang==='es')return amount&&/^\$[\d,]+$/.test(amount)
    ? 'El programa '+program.name+' publica un máximo de '+amount+' de asistencia. Se aplican las reglas del programa.'
    : siteAnswer;
  return fact+(amount&&/^\$[\d,]+$/.test(amount)?' The listed assistance maximum is '+amount+' for those who qualify, and program rules apply.':' '+QUALIFIER);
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
  return lookupProgram(words,stateOf(words)||context.state,key,fetcher,lang);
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

module.exports={REVISION,TEAM,POLICY,blocksSpeech,redactCaller,programIntent,programTurn,stateOf,createAudioGate,isDpaLink,spanish,isQuestion,LOGIN_ANSWER};
