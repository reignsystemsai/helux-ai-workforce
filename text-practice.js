'use strict';
const {isVoicemailGreeting,voicemailLine}=require('./identity-flow');
const {GUIDANCE,isReengagement,outboundTurn,unrepeatedLine}=require('./outbound-conversation');
const {contradictsPurchaseState}=require('./outbound-dispatch-gate');
const {APPLICATION_URL,applicationDelivery}=require('./readiness-routing');
const {callbackRequest}=require('./callback-request');
const WebSocket=require('ws');
const {REVISION,TEAM,POLICY,blocksSpeech,redactCaller,programIntent,programTurn,stateOf,spanish,isQuestion,LOGIN_CHECK,loginQuestion,signedIn,inboundNext,callerPlace,answerTooLong,spokenAnswer,directAnswer,stopRequest,callerName,nameQuestion,drivingCallback,signedInTaxes,availabilityAsked}=require('./program-policy');
const {requestsDougTransfer,inDougBusinessHours,TRANSFER_LINE,CALLBACK_LINE,CALLBACK_LINE_ES}=require('./doug-transfer');

const examples={
  get_prephub_status:'would check the caller’s PREPHUB status',
  propose_callback:'would book a confirmed callback',
  recording_consent:'would update recording permission',
  complete_call:'would close and save the call',
  finish_call:'would close and save the call',
  save_inbound_caller_context:'would save caller context',
  send_resource_link:'would send the approved link',
  send_prephub_link:'would send the PREPHUB link',
  create_confirmed_appointment:'would book a confirmed callback',
  finish_website_help:'would return to the pending script step'
};

function realtimeText({model,key,instructions,tools,history,simulate,fallback,brief=false,language='en',connect=(url,options)=>new WebSocket(url,options)}) {
  return new Promise((resolve,reject)=>{
    const ws=connect('wss://api.openai.com/v1/realtime?model='+encodeURIComponent(model),{headers:{Authorization:'Bearer '+key}});
    const actions=[];
    let settled=false,configured=false,turns=0,retried=false;
    const finish=(error,result)=>{
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      ws.close();
      if(error)reject(error);else resolve(result);
    };
    const timer=setTimeout(()=>finish(Error('Daisy text response timed out')),20000);
    const send=event=>ws.send(JSON.stringify(event));
    const respond=(instructions)=>send({type:'response.create',response:{output_modalities:['text'],...(instructions?{instructions}:{})}});
    ws.on('open',()=>send({type:'session.update',session:{type:'realtime',model,output_modalities:['text'],instructions,tools,tool_choice:'auto'}}));
    ws.on('message',raw=>{
      try {
        const event=JSON.parse(String(raw));
        if(event.type==='error')return finish(Error('Daisy text model did not accept the session'));
        if(event.type==='session.updated'&&!configured){
          configured=true;
          for(const item of history)send({type:'conversation.item.create',item:{type:'message',role:item.role,
            content:[{type:item.role==='user'?'input_text':'output_text',text:item.text}]}});
          respond();
        }
        if(event.type!=='response.done')return;
        if(event.response?.status!=='completed')return finish(Error('Daisy text response did not complete'));
        const output=event.response?.output||[];
        const calls=output.filter(item=>item.type==='function_call');
        if(calls.length){
          if(++turns>3)return fallback?finish(null,{text:fallback,actions}):finish(Error('Too many simulated actions'));
          for(const call of calls){
            // Model arguments are deliberately discarded. No live dispatcher is imported.
            const simulation=simulate(call.name);
            actions.push(simulation.action);
            send({type:'conversation.item.create',item:{type:'function_call_output',call_id:call.call_id,
              output:JSON.stringify(simulation.result)}});
          }
          respond();
          return;
        }
        const text=output.flatMap(item=>item.content||[]).filter(item=>item.type==='output_text')
          .map(item=>item.text||'').join(' ').trim();
        if(!text)return finish(Error('Daisy returned an empty practice turn'));
        if(blocksSpeech(text)||brief&&answerTooLong(text)||language==='es'&&/^(?:yes|sure|thank you|you can|were you|what|before we|let.s|the|we |i |goodbye)\b/i.test(text)){
          if(fallback)return finish(null,{text:fallback,actions});
          if(!retried){
            retried=true;
            return respond(instructions+'\nRetry with the actual answer in at most two short sentences, without preamble, repeat, or thinking aloud. Then give the existing next script question if needed.'+
              (language==='es'?' Write the entire reply in Spanish.':''));
          }
          return finish(Error('Daisy could not give a safe scripted response'));
        }
        finish(null,{text,actions});
      }catch(error){finish(error);}
    });
    ws.on('error',()=>finish(Error('Daisy text model is unavailable')));
    ws.on('close',()=>finish(Error('Daisy text session closed early')));
  });
}

function registerTextPractice({app,authenticateHelux,mode,key,heluxKey,model,instructions,opening,tools,stageTurn}) {
  const handle=async(req,res)=>{
    const body=req.body||{};
    if(body.mode!==mode||body.test_only!==true||!key)return res.status(422).json({error:'Choose a test-only practice mode'});
    const payload=body.payload||{},outbound=mode==='outbound';
    if(outbound&&(!payload.script?.script_text||payload.script.script_text.length>12000))return res.status(422).json({error:'Choose an approved outbound script'});
    const history=(Array.isArray(body.history)?body.history:[]).slice(-40)
      .filter(item=>['assistant','user'].includes(item.role)&&typeof item.text==='string')
      .map(item=>({role:item.role,text:(item.role==='user'?redactCaller(item.text):item.text).slice(0,2400)}));
    const last=history.at(-1);
    const previous=history.filter(item=>item.role==='assistant').at(-1)?.text||'';
    const stage=body.stage||'identity';
    const language=(Array.isArray(body.history)?body.history:[]).some(turn=>turn?.role==='user'&&spanish(turn.text))?'es':'en';
    const base={ok:true,test_only:true,revision:REVISION,mode,model,stage};
    const reply=(text,extras={})=>res.json({...base,text:outbound?(unrepeatedLine(text,history)||'I can help with the next step whenever you’re ready.'):text,actions:[],...extras});
    if(!history.length)return reply(opening(payload));
    if(last?.role!=='user')return res.status(422).json({error:'Send a test caller message'});
    const stop=stopRequest(last.text,language);
    if(stop&&(!outbound||stop.explicit||!contradictsPurchaseState(last.text)))return reply(stop.text,{actions:['would record the contact stop','would close the call'],ended:true});
    if(requestsDougTransfer(last.text)){
      const transfer=inDougBusinessHours();
      return reply(language==='es'?(transfer?'Un momento, voy a ver si Doug está disponible.':CALLBACK_LINE_ES):(transfer?TRANSFER_LINE:CALLBACK_LINE),
        {actions:[transfer?'would transfer to Doug':'would offer a callback for Doug'],stage:transfer?stage:'doug_callback',ended:transfer});
    }
    if(stage==='doug_callback'){
      if(/\b(?:no thanks|no thank you|never mind|no gracias)\b/i.test(last.text))
        return reply(language==='es'?'Entendido. Que tenga un buen día.':'No problem. Have a good day.',{ended:true});
      if(/\b(?:[0-9]{1,2}(?::[0-9]{2})?\s*[ap]\.?m\.?|noon|mediodía)\b/i.test(last.text))
        return reply(language==='es'?'Anoté la hora para que Doug le llame. Gracias.':"I've noted that time for Doug to call. Thank you.",
          {actions:['would validate business hours and book the selected time for Doug'],ended:true});
      return reply(language==='es'?'¿A qué hora le conviene que Doug le llame?':'What time works for Doug to call? Please include AM or PM.');
    }
    const driving=outbound&&drivingCallback(last.text);
    if(driving)return reply(driving.text,{actions:['would book a callback '+driving.label,'would close the call'],ended:true});
    if(outbound&&(stage==='callback_time'||/\bcall me (?:back )?(?:tomorrow|today|on|at)\b/i.test(last.text))){
      const proposal=callbackRequest(last.text,payload,Date.now(),stage==='callback_time');
      if(proposal?.missing)return reply(proposal.question,{stage:'callback_time'});
      if(proposal)return reply('I can note '+proposal.label+' '+proposal.timezone+' for a callback. Thank you.',
        {actions:['would request a callback at '+proposal.callback_at],ended:true});
    }
    if(/\bwrong number\b/i.test(last.text))
      return reply(language==='es'?'Entendido. Hasta luego.':'Understood. Goodbye.',{actions:['would record the contact stop','would close the call'],ended:true});
    try{
      const words=last.text;
      if(outbound){
        if(isVoicemailGreeting(words)&&['identity','identity_confirm','opening_wait','screening_wait'].includes(stage))return reply(voicemailLine(payload),{actions:['would leave voicemail and end the call'],ended:true});
        const turn=outboundTurn({words,history,payload,stage,identified:!['identity','identity_confirm','opening_wait','identity_introduced','identity_availability','opening_explained','application_identity'].includes(stage),language});
        if(turn?.applicationChannel){
          const allowed=turn.applicationChannel==='email'?payload.prephub_snapshot?.email_allowed===true:payload.prephub_snapshot?.sms_allowed===true;
          const delivery=applicationDelivery({accepted:allowed,channel:turn.applicationChannel,language});
          return reply(delivery.line,{stage:delivery.stage,actions:allowed?['would send the personal application link by '+turn.applicationChannel+' to '+APPLICATION_URL]:[]});
        }
        if(turn?.transferDoug)return reply(turn.line,{stage:turn.stage,actions:['would transfer to Doug'],ended:true});
        if(turn)return reply(turn.line,{stage:turn.stage,actions:[...(turn.note?['would note the caller’s update']:[]),
          ...(turn.alertDoug?['would alert Doug about the started application']:[]),...(turn.action?[turn.action]:[])],ended:!!turn.close});
      }
      const callerHistory=history.filter(item=>item.role==='user');
      const state=[...callerHistory].reverse().map(item=>callerPlace(item.text)?.state).find(Boolean)||
        stateOf(payload.state)||stateOf(payload.preparation_context?.intake?.state)||stateOf(payload.preparation_context?.intake?.zip)||stateOf(words);
      const pending=previous.match(/[^.!?]*\?\s*$/)?.[0]?.trim();
      const context={state,language,questions:Math.max(0,Math.min(2,Number(body.program_questions)||0)),
        referralUsed:history.some(item=>item.role==='assistant'&&/Doug.s team will go over that|equipo de Doug puede revisar/i.test(item.text))};
      const program=programIntent(words);
      const login=['login','email_login'].includes(stage)||!outbound&&(
        Object.values(LOGIN_CHECK).some(line=>previous.endsWith(line))||
        /\b(?:sign.in|log.in|inicio de sesi[oó]n|iniciar sesi[oó]n)\b/i.test(previous)&&/\b(?:email|correo|link|enlace)\b/i.test(previous));
      const loginConfirmed=login&&signedIn(words,Object.values(LOGIN_CHECK).some(line=>previous.endsWith(line)));
      const latestName=!outbound&&callerName(words,{expected:callerHistory.length===1||nameQuestion(previous)});
      const answeredName=!outbound&&(latestName||history.some((item,i)=>item.role==='user'&&callerName(item.text,{expected:i===1||nameQuestion(history[i-1]?.text)})));
      const phoneCheck=language==='es'?'¿Es correcto el número desde el que llama?':'Is the number you’re calling from correct?';
      let next=!outbound&&inboundNext(previous,state,language,callerHistory[0]?.text);
      if(latestName&&nameQuestion(previous)||answeredName&&nameQuestion(next))next=phoneCheck;
      const nameAction=latestName?['would save the caller’s name']:[];
      const direct=directAnswer(words,{language,state,websiteRequest:outbound});
      const outboundOpening=outbound&&['identity','identity_confirm','opening_wait','identity_introduced','identity_availability','opening_explained'].includes(stage);
      const asksSpanish=language==='es'&&/\b(?:habl(?:a|as) espa[nñ]ol|podemos hablar en espa[nñ]ol)\b/i.test(words);
      const answer=direct||(program?await programTurn(words,context,heluxKey):login&&isQuestion(words)?loginQuestion(words,language):null);
      if(outboundOpening&&signedInTaxes(words,payload.first_name)){
        const intro=stage==='identity_introduced'?'':language==='es'?'Soy Daisy de DPA Help Center. ':'This is Daisy with the DPA Help Center. ';
        const next=language==='es'?'Abra la pestaña Taxes en PREPHUB. ¿Ve el encabezado?':'Open the Taxes tab in PREPHUB. Do you see the heading?';
        return reply(intro+next,{stage:'section_navigation',actions:['would continue in Taxes']});
      }
      if(direct&&outboundOpening){
        return reply(spokenAnswer(direct,availabilityAsked(previous)?null:language==='es'?'¿Es buen momento para hablar?':'Is now a good time?'),{stage:'identity_introduced'});
      }
      if(direct&&!outbound&&!next&&nameQuestion(previous)&&!answeredName)next=pending;
      if(login&&!loginConfirmed&&(!outbound||!isReengagement(payload))){
        if(answer||!isQuestion(words))return reply([answer,LOGIN_CHECK[language]].filter(Boolean).join(' '),{program_questions:context.questions});
      }else if(next&&(!isQuestion(words)||answer||asksSpanish||latestName)){
        return reply([answer||(asksSpanish?'Sí, podemos hablar en español.':null),next].filter(Boolean).join(' '),{program_questions:context.questions,actions:nameAction});
      }
      const turn=answer?null:stageTurn?.(stage,loginConfirmed&&/^(?:yes|yeah|yep|s[ií])[,!. ]*$/i.test(words.trim())?'I signed in':words,{...payload,state:state||payload.state});
      const actions=turn?.resendWelcome||turn?.autoWelcome?['would send the PREPHUB welcome email']:[];
      if(turn?.finishOutcome)actions.push('would close and save the call');
      if(turn?.scriptLine&&!blocksSpeech(turn.scriptLine)&&language==='en'&&!isQuestion(words))
        return reply(turn.scriptLine,{stage:turn.stage,actions,ended:!!turn.finishOutcome});
      let directive=turn?.instructions||(outbound?GUIDANCE:'Continue with the next approved step.');
      if(answer){
        if(outbound||login){
          if(language==='en'||!pending||blocksSpeech(pending))
            return reply(spokenAnswer(answer,language==='en'&&!isReengagement(payload)?pending:null),{program_questions:context.questions});
          directive='Say this answer, then translate and return to the same pending script question: '+JSON.stringify({answer,pending});
        }else directive='Start with this verified answer exactly: '+JSON.stringify(answer)+
          '. Then continue the next safe line in the existing inbound script, using the state already stated. Do not repeat the prior question or add a new question.';
      }else if(turn?.scriptLine&&!blocksSpeech(turn.scriptLine)){
        directive=(isQuestion(words)?'Answer the caller’s actual question first in at most two short sentences, then continue with this script line only if applicable: ':
          'Translate this approved spoken line faithfully into Spanish, then stop: ')+JSON.stringify(turn.scriptLine);
      }else if(login&&isQuestion(words)){
        directive='Answer the actual question briefly using verified PREPHUB facts, then end with this exact confirmation question: '+JSON.stringify(LOGIN_CHECK[language])+'. Never ask for a password or one-time code.';
      }
      const prompt=instructions(payload)+'\n'+POLICY+(answeredName?'\nThe caller already gave their name. Never ask for it again.':'')+
        '\nThis is a TEST. Render the same caller-facing dialogue as text. Tool results are simulations. Do not say a real action ran. '+
        (language==='es'?'Use only Spanish for every remaining turn. ':'')+
        (state?'The caller has indicated this state: '+state+'. Do not ask again. ':'')+directive;
      const fallback=login&&!loginConfirmed?spokenAnswer(answer,LOGIN_CHECK[language]):next&&spokenAnswer(answer,next);
      const result=await realtimeText({model,key,instructions:prompt,tools,history,language,fallback,brief:!turn?.scriptLine&&isQuestion(words),simulate:name=>({
        action:examples[name]||('would run '+name.replaceAll('_',' ').slice(0,80)),
        result:name==='get_prephub_status'?{ok:true,simulated:true,progress:payload.preparation_context?.intake||{}}:
          {ok:true,success:true,simulated:true,message:'Practice only'}
      })}).catch(error=>{if(answer)return {text:answer,actions:[]};throw error;});
      return reply(result.text,{actions:[...actions,...result.actions],stage:turn?.stage||stage,program_questions:context.questions,ended:!!turn?.finishOutcome||result.actions.includes('would close and save the call')});
    }catch(error){
      console.error('Daisy text practice failed',mode,error.message);
      return res.status(503).json({error:'Daisy’s practice response was unavailable. Try that turn again.'});
    }
  };
  app.post('/api/v1/manager/text-practice',authenticateHelux,handle);
  return async body=>{
    let status=200;
    const result={status(code){status=code;return this;},json(value){return {status,...value};}};
    return await handle({body},result);
  };
}
module.exports={registerTextPractice,realtimeText};
