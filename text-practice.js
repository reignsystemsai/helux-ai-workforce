'use strict';
const WebSocket=require('ws');
const {REVISION,TEAM,POLICY,blocksSpeech,redactCaller,programIntent,programTurn,stateOf}=require('./program-policy');
const {requestsDougTransfer,inDougBusinessHours,CALLBACK_LINE}=require('./doug-transfer');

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

function realtimeText({model,key,instructions,tools,history,simulate,connect=(url,options)=>new WebSocket(url,options)}) {
  return new Promise((resolve,reject)=>{
    const ws=connect('wss://api.openai.com/v1/realtime?model='+encodeURIComponent(model),{headers:{Authorization:'Bearer '+key}});
    const actions=[];
    let settled=false,configured=false,turns=0;
    const finish=(error,result)=>{
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      ws.close();
      if(error)reject(error);else resolve(result);
    };
    const timer=setTimeout(()=>finish(Error('Daisy text response timed out')),20000);
    const send=event=>ws.send(JSON.stringify(event));
    const respond=()=>send({type:'response.create',response:{output_modalities:['text']}});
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
          if(++turns>3)return finish(null,{text:TEAM,actions});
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
        finish(null,{text:blocksSpeech(text)?TEAM:text,actions});
      }catch(error){finish(error);}
    });
    ws.on('error',()=>finish(Error('Daisy text model is unavailable')));
    ws.on('close',()=>finish(Error('Daisy text session closed early')));
  });
}

function registerTextPractice({app,authenticateHelux,mode,key,heluxKey,model,instructions,opening,tools,stageTurn}) {
  app.post('/api/v1/manager/text-practice',authenticateHelux,async(req,res)=>{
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
    const base={ok:true,test_only:true,revision:REVISION,mode,model,stage};
    const reply=(text,extras={})=>res.json({...base,text,actions:[],...extras});
    if(!history.length)return reply(opening(payload));
    if(last?.role!=='user')return res.status(422).json({error:'Send a test caller message'});
    if(requestsDougTransfer(last.text)){
      const transfer=inDougBusinessHours();
      return reply(transfer?'One moment, I’m going to see if Doug is available.':CALLBACK_LINE,
        {actions:[transfer?'would transfer to Doug':'would offer a callback for Doug'],ended:transfer});
    }
    if(/\b(?:stop calling|do not call|wrong number|take me off)\b/i.test(last.text))
      return reply('Understood. Goodbye.',{actions:['would record the contact stop','would close the call'],ended:true});
    try{
      const words=last.text;
      const state=stateOf(words)||stateOf(payload.state)||stateOf(payload.preparation_context?.intake?.state);
      const pending=previous.match(/[^.!?]*\?\s*$/)?.[0]?.trim();
      if(programIntent(words)){
        const context={state,questions:Math.max(0,Math.min(2,Number(body.program_questions)||0))};
        const answer=await programTurn(words,context,heluxKey);
        if(answer)return reply(answer+(pending&&!blocksSpeech(pending)&&!answer.endsWith('?')?' '+pending:''),{program_questions:context.questions});
      }
      if(last.text==='[Private financial details omitted]')return reply(TEAM+(pending&&!blocksSpeech(pending)?' '+pending:''));
      const turn=stageTurn?.(stage,words,payload);
      if(turn?.scriptLine&&!blocksSpeech(turn.scriptLine)){
        const actions=turn.resendWelcome||turn.autoWelcome?['would send the PREPHUB welcome email']:[];
        return reply(turn.scriptLine,{stage:turn.stage,actions});
      }
      const prompt=instructions(payload)+'\n'+POLICY+
        '\nThis is a TEST. Render the same caller-facing dialogue as text. Tool results are simulations. Do not say a real action ran. Return to the current script. '+
        (turn?.instructions||'');
      const result=await realtimeText({model,key,instructions:prompt,tools,history,simulate:name=>({
        action:examples[name]||('would run '+name.replaceAll('_',' ').slice(0,80)),
        result:name==='get_prephub_status'?{ok:true,simulated:true,progress:payload.preparation_context?.intake||{}}:
          {ok:true,success:true,simulated:true,message:'Practice only'}
      })});
      return reply(result.text,{actions:result.actions,stage:turn?.stage||stage,ended:result.actions.includes('would close and save the call')});
    }catch(error){
      console.error('Daisy text practice failed',mode,error.message);
      return res.status(503).json({error:'Daisy’s practice response was unavailable. Try that turn again.'});
    }
  });
}
module.exports={registerTextPractice,realtimeText};
