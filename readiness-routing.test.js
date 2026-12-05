'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {registerTextPractice}=require('./text-practice');
const {outboundTurn}=require('./outbound-conversation');
const {applicationTurn, applicationDelivery}=require('./readiness-routing');
const {callbackRequest}=require('./callback-request');

const businessDay=new Date('2026-12-05T16:00:00Z');
const closedDay=new Date('2026-12-06T16:00:00Z');
const opening={role:'assistant',text:'Hi, is Doug available?'};
const answered={role:'user',text:'Speaking.'};
const payload={first_name:'Doug',state:'FL',test_only:true,script:{script_text:'Test #63'},script_sources:[{script_number:63}],
  prephub_snapshot:{current_score:100,application_started:false,sms_allowed:true,email_allowed:true,logged_in:true}};
function practice(profile={}) {
  let handle;
  const context={...payload,prephub_snapshot:{...payload.prephub_snapshot,...profile}};
  registerTextPractice({app:{post(path,auth,handler){handle=handler;}},authenticateHelux(){},mode:'outbound',
    key:'mock',model:'mock',opening:()=>opening.text,instructions:()=>'',tools:[]});
  return async (words,stage='identity',previous=[opening])=>{
    const out={status:200};
    const response={status(code){out.status=code;return this;},json(value){return Object.assign(out,value);}};
    return handle({body:{mode:'outbound',test_only:true,payload:context,stage,
      history:[...previous,{role:'user',text:words}]}},response);
  };
}
test('100% caller goes to application, confirms identity and chooses the one-tap email',async()=>{
  const turn=practice();
  const prompt=await turn("I just finished everything, it says I'm at 100%, what do I do now?");
  assert.equal(prompt.stage,'application_identity');
  assert.match(prompt.text,/congratulations.*application.*speaking/i);
  assert.deepEqual(prompt.actions,[]);
  const route=await turn('Yes, speaking.',prompt.stage,[opening,{role:'user',text:'I am at 100 percent'},{role:'assistant',text:prompt.text}]);
  assert.equal(route.stage,'application_channel');
  assert.match(route.text,/start your application/i);
  const send=await turn('Email please.',route.stage,[opening,answered,{role:'assistant',text:route.text}]);
  assert.match(send.actions.join(' '),/email.*dpahelpcenter\.com\/application\//i);
  assert.doesNotMatch(send.text,/checklist/i);
});
test('100% SMS selection is mocked and permission failures do not claim delivery',async()=>{
  const yes=await practice()('Text please.','application_channel',[opening,answered]);
  assert.match(yes.actions[0],/sms.*application/i);
  const no=await practice({sms_allowed:false})('Text please.','application_channel',[opening,answered]);
  assert.deepEqual(no.actions,[]);
  assert.match(no.text,/couldn’t confirm/i);
});
test('75% with a known Taxes step resumes Taxes without an application push',async()=>{
  const result=await practice({current_score:75,next_section:'taxes'})("I'm at 75 percent and stuck on Taxes.");
  assert.match(result.text,/Taxes/);
  assert.doesNotMatch(result.text,/start your application/i);
});
test('application started checks Doug and simulates one owner alert after the caller confirms no',async()=>{
  const turn=practice({application_started:true});
  const first=await turn('Speaking.');
  assert.equal(first.stage,'application_doug_check');
  const answer=await turn("No, I haven't.",first.stage,[opening,answered,{role:'assistant',text:first.text}]);
  assert.match(answer.actions.join(' '),/would alert Doug/);
});
test('verified Doug connection avoids a duplicate handoff',async()=>{
  const result=await practice({application_started:true,doug_connected:true})('Speaking.');
  assert.match(result.text,/you’ve spoken with Doug/);
  assert.deepEqual(result.actions,[]);
});
test('answers AI identity question ahead of readiness routing',async()=>{
  const result=await practice()('Is this a robot?','reengagement_followup',[opening,answered]);
  assert.match(result.text,/AI assistant/i);
  assert.deepEqual(result.actions,[]);
});
test('stop request ends the rehearsal and records the simulated opt-out',async()=>{
  const result=await practice()('Stop calling me.');
  assert.ok(result.ended);
  assert.match(result.actions.join(' '),/contact stop/);
});
test('wrong recipient never sees application or readiness information',async()=>{
  const result=await practice()("I'm his sister.");
  assert.ok(result.ended);
  assert.doesNotMatch(result.text,/Doug|application|100%/i);
  assert.deepEqual(result.actions,[]);
});
test('busy caller’s 2 o’clock is clarified and an explicit 2 PM is parsed',async()=>{
  const result=await practice()("I'm busy, call me tomorrow at 2.");
  assert.match(result.text,/morning or the evening/i);
  const scheduled=callbackRequest("I'm busy, call me tomorrow at 2 PM Eastern.",payload,businessDay.getTime());
  assert.equal(scheduled.callback_at,'2026-12-06T19:00:00.000Z');
});
test('put Doug on the phone uses the practice transfer or after-hours callback',async()=>{
  const result=await practice()('Put Doug on the phone.');
  assert.match(result.actions.join(' '),/would (?:transfer to Doug|offer a callback for Doug)/);
  const during=applicationDelivery({accepted:true,channel:'email',now:businessDay});
  assert.match(during.line,/speak with Doug now/i);
  const after=applicationDelivery({accepted:true,channel:'email',now:closedDay});
  assert.doesNotMatch(after.line,/speak with Doug now/i);
  assert.ok(applicationTurn({text:'Yes.',stage:during.stage,identified:true,snapshot:payload.prephub_snapshot,now:businessDay}).transferDoug);
});
test('Spanish caller gets a direct answer in Spanish',async()=>{
  const result=await practice()('Hola, ¿hablas español?');
  assert.match(result.text,/podemos hablar en español/i);
});
test('moved to Texas gets a location response without a decline or a 100% pitch',async()=>{
  const result=await practice()('I moved to Texas.');
  assert.match(result.text,/Florida and Georgia/i);
  assert.deepEqual(result.actions,['would note the caller’s update']);
  assert.doesNotMatch(result.text,/application|not interested/i);
});

test('the application link is never sent on a refusal or an ambiguous channel reply',async()=>{
  for(const phrase of ['No email.', 'Do not text me.', 'Please do not send it.',
    'No me envíe correo.', 'No quiero mensaje.', 'Email or text, I am not sure.', 'Yes.',
    'Use text but do not use text.']){
    const result=await practice()(phrase,'application_channel',[opening,answered]);
    assert.deepEqual(result.actions,[],phrase);
  }
});

test('honors affirmative and declined channel choices in English and Spanish',async()=>{
  for(const [phrase,channel] of [
    ['Please use text instead of email.','sms'],
    ['Please use email instead of text.','email'],
    ['Text please, no email.','sms'],
    ['No text, email please.','email'],
    ['Por mensaje en lugar de correo.','sms'],
    ['Por correo en vez de mensaje.','email'],
  ]){
    const result=await practice()(phrase,'application_channel',[opening,answered]);
    assert.match(result.actions[0]||'',new RegExp('by '+channel+'\\b'),phrase);
  }
});
