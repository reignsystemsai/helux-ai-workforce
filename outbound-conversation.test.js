'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {outboundTurn}=require('./outbound-conversation');

const payload={first_name:'Doug',state:'FL',script_sources:[{script_number:63,version:4}],
 script:{opening:'Hi Doug, this is Daisy. Are you still thinking about buying?'},
 prephub_snapshot:{logged_in:false,next_section:'credit'}};
const turn=(words,extras={})=>outboundTurn({words,payload,history:[{role:'assistant',text:'Did you find the welcome email?'},{role:'user',text:words}],stage:'email_search',identified:true,...extras});

test('the selected re-engagement opener wins over the orientation',()=>{
 assert.equal(turn('Yes, speaking.',{identified:false,stage:'identity'}).line,payload.script.opening);
});
test('state correction asks once, follows the corrected state, and handles Texas without a decline',()=>{
 assert.match(turn("I don't live in Florida").line,/Which state are you looking to buy in/);
 assert.match(turn('Georgia',{stage:'purchase_state'}).line,/helping home buyers in Florida/);
 const texas=turn('Texas',{stage:'purchase_state'});
 assert.match(texas.line,/PREPHUB can still help you get ready anywhere/);
 assert.equal(texas.close,undefined);
 const again=turn('another state',{stage:'purchase_state',history:[{role:'daisy',text:'Which state are you looking to buy in?'}]});
 assert.doesNotMatch(again.line,/which state|email/i);
});
test('work, confusion, and household changes preempt the inbox step',()=>{
 for(const [words,expected] of [
  ["I already did the PREPHUB thing, I'm at like 75%. I just got married so my income changed.",/75%.*Income and DTI/],
  ["I'm at work, make it quick.",/quick callback/],
  ["I don't know what you're asking.",/You asked about down payment help/],
  ["I started a new job.",/Employment History/],
  ["I just moved.",/purchase location/]
 ]){
  const result=turn(words);
  assert.match(result.line,expected);
  assert.doesNotMatch(result.line,/inbox|welcome email|Excellent/);
 }
});

test('a bare no at inbox check clarifies once without a decline',()=>{
 const result=turn('No');
 assert.equal(result.stage,'access_clarify');
 assert.equal(result.line,"No, you didn't get it — or no, now's not a good time?");
 const again=turn('No',{stage:'access_clarify'});
 assert.equal(again.close,true);
 assert.doesNotMatch(again.line,/not interested|declin|opt out/i);
});
test('an email that did not arrive offers a fresh copy or an authorized text',()=>{
 assert.equal(turn("I didn't get it.").line,'Would you like me to resend the PREPHUB sign-in email?');
 const consented={...payload,prephub_snapshot:{sms_allowed:true}};
 assert.match(turn("I didn't get the email.",{payload:consented}).line,/resend.*text/);
 assert.equal(turn('Text me the link',{payload:consented,stage:'access_offer'}).textLink,true);
 assert.equal(turn('Text me the link',{stage:'access_offer'}).textLink,undefined);
 assert.equal(turn('Yes please',{stage:'access_offer'}).resend,true);
 assert.equal(turn('Please resend it',{stage:'access_offer'}).resend,true);
});
test('automated voicemail uses the reason and callback number',()=>{
 const {identityFlow}=require('./identity-flow');
 const message=identityFlow('identity','Please leave a message after the tone',payload);
 assert.equal(message.finishOutcome,'voicemail');
 assert.match(message.scriptLine,/following up on your PREPHUB plan for down payment help/);
 assert.match(message.scriptLine,/1-833-302-8953/);
});
