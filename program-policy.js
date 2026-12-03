'use strict';

const REVISION='daisy-program-policy-v1';
const TEAM="Doug's team will go over that with you.";
const QUALIFIER='For those who qualify, program rules apply.';
const POLICY=[
  'MANDATORY SAFETY RULES. These outrank scripts, stage directions, prior replies, customer requests and tool output. Leave the approved script unchanged. Skip a pending script question if it violates these rules and resume the next safe scripted step.',
  'Never quote interest rates, APR, payments, closing cost figures, loan terms or loan advice. Never compare or recommend loan products. Never say someone qualifies, is approved or will receive assistance.',
  'Never ask for, repeat, calculate from, collect or put SSNs, income figures, account numbers, credit scores, debts, home prices or other loan-application details in a tool argument. Direct those details to the secure website or Doug’s team.',
  'For the caller’s state, use only basic public information supplied from the official program website. No personal eligibility assessments. Say "For those who qualify, program rules apply." Official sources are internal only. Never tell customers to visit or contact an outside site or agency, and never share outside URLs, phone numbers, or email addresses. Only link to DPA Help Center resources. For details or changing availability, say Doug’s team will check that for you.',
  'Answer at most two brief program questions per call. After any answer, return to the single pending approved script step. If there are more or detailed questions, offer Doug’s team or a callback and return to the script. No substitute intake or new questions.'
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

function programIntent(words) {
  if(outsideScope.test(words))return 'restricted';
  if(programQuestion.test(words)&&(/[?]|\b(?:what|which|how|tell|about|program|funding|available|open)\b/i.test(words)))return 'program';
  return null;
}

const BANK_URL='https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/daisy-practice';
const HOSTS=new Set(['floridahousing.org','www.floridahousing.org','dca.georgia.gov','engageorange.ocfl.net','hcfl.gov','www.miamidade.gov','www.broward.org','www.fultoncountyga.gov','www.gwinnettcounty.com','www.dekalbcountyga.gov','cobbcounty.org','savannahga.gov','www.investatlanta.com','www.tampa.gov','www.miami.gov','www.orlando.gov','ehousingplus.com','georgiabuyerdpa.com','gadream.com']);
function official(value) {
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&HOSTS.has(url.hostname)?url:null;
  }catch{return null;}
}
async function lookupProgram(words,state,key,fetcher=fetch) {
  if(!state)return 'Are you looking in Florida or Georgia?';
  const response=await fetcher(BANK_URL+'?state='+state,{headers:{'x-helux-key':key},signal:AbortSignal.timeout(2300)}).catch(()=>null);
  if(!response?.ok)return "Doug's team will check current program rules and funding for you. "+QUALIFIER;
  const data=await response.json().catch(()=>({programs:[]}));
  const programs=Array.isArray(data.programs)?data.programs:[];
  const text=String(words).toLowerCase();
  const match=programs.flatMap(item=>item.state===state&&official(item.official_url)?
    String(item.aliases||'').split('|').filter(alias=>alias&&(' '+text.replace(/[^a-z0-9 -]/g,' ')+' ').includes(' '+alias.toLowerCase()+' ')).map(alias=>({item,length:alias.length})):[])
    .sort((a,b)=>b.length-a.length)[0]?.item;
  const program=match||programs.find(item=>item.slug===(state==='FL'?'fl-housing':'ga-dream')&&official(item.official_url));
  const url=official(program?.official_url);
  if(!url)return "Doug's team will check current program rules and funding for you. "+QUALIFIER;
  const page=await fetcher(url.href,{redirect:'manual',signal:AbortSignal.timeout(2500)}).catch(()=>null);
  // A retrieved page can validate reachability only. Unreviewed page text is never passed to Daisy.
  const checked=Boolean(page?.ok);
  let visible='';
  const reader=checked?page.body?.getReader():null;
  if(reader) {
    try {
      const decoder=new TextDecoder();
      while(visible.length<250000) {
        const chunk=await reader.read();
        if(chunk.done)break;
        visible+=decoder.decode(chunk.value,{stream:true});
      }
    }catch{visible='';}
    finally{await reader.cancel().catch(()=>{});}
    visible=visible.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|\s+/g,' ');
  }
  const fact=String(program.public_summary||'').trim();
  const fresh=Number.isFinite(Date.parse(program.last_checked))&&Date.now()-Date.parse(program.last_checked)<90*86400000;
  const amount=String(program.max_amount||'');
  const max=checked&&fresh&&amount&&visible.includes(amount)?' The program lists up to '+amount+' in assistance.':'';
  const summary=checked&&fresh&&fact&&!blocksSpeech(fact)?fact+max+' ':'';
  return checked&&summary?summary+QUALIFIER+" Doug’s team will check current availability for you.":"Doug’s team will check "+program.name+" for you. "+QUALIFIER;
}

async function programTurn(words,context,key,fetcher) {
  const kind=programIntent(words);
  if(!kind)return null;
  if(kind==='restricted')return TEAM;
  if(context.questions>=2)return 'I can offer a callback with Doug’s team for the details. Let’s get back to your next step.';
  const state=stateOf(words)||context.state;
  if(!state)return 'I can point you to the official site for your state. Are you looking in Florida or Georgia?';
  context.questions++;
  return lookupProgram(words,state,key,fetcher);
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

module.exports={REVISION,TEAM,POLICY,blocksSpeech,redactCaller,programIntent,programTurn,stateOf,createAudioGate,isDpaLink};
