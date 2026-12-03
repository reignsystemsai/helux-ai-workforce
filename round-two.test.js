'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const policy=require('./program-policy');
const {identityFlow}=require('./identity-flow');
const {requestsDougTransfer}=require('./doug-transfer');

test('the opening introduces Daisy once without soliciting the name again',()=>{
 assert.match(identityFlow('identity',"Who's this?",{first_name:'Avery'}).scriptLine,/This is Daisy/);
 assert.doesNotMatch(identityFlow('identity',"Who's this?",{first_name:'Avery'}).scriptLine,/Avery|speaking with/);
 assert.equal(identityFlow('identity','Yeah',{first_name:'Avery'}),null);
 assert.equal(identityFlow('identity','No, they are not here',{first_name:'Avery'}).stage,'identity_callback');
 assert.equal(identityFlow('identity_callback','Tomorrow morning',{first_name:'Avery'}).finishOutcome,'completed');
 assert.equal(identityFlow('identity','Wrong number',{first_name:'Avery'}).finishOutcome,'wrong_number');
});

test('verified program answers remain useful when the official site is unavailable',async()=>{
 const absent=async()=>{throw Error('offline')};
 const reply=(question,state,language='en')=>policy.programTurn(question,{state,questions:0,language},'fixture',absent);
 const ga=await reply('What does Georgia Dream offer?','GA');
 for(const fact of ['$10,000','$12,500','640','$1,000','homebuyer education','PEN','CHOICE'])assert.ok(ga.includes(fact),fact);
 assert.match(await reply('Is Orange County open?','FL'),/paused.*other Florida/);
 assert.match(await reply('What about Broward County?','FL'),/funding that varies by city/);
 assert.match(await reply('¿Cómo funciona Georgia Dream?','GA','es'),/exige.*aporte mínimo/);
 assert.equal(policy.blocksSpeech(ga),false);
 assert.doesNotMatch(ga,/https|\.gov|\.org/);
});

test('referrals are limited to one and Spanish keeps the same safeguards',async()=>{
 const context={state:'FL',language:'es',questions:0};
 assert.match(await policy.programTurn('¿Cuál es la tasa de interés?',context),/equipo de Doug/);
 assert.doesNotMatch(await policy.programTurn('¿Cuál es la tasa de interés?',context),/Doug/);
 assert.equal(policy.spanish('Hola, necesito ayuda.'),true);
 assert.equal(policy.blocksSpeech('Su tasa de interés es 5.5%.'),true);
 assert.equal(policy.blocksSpeech('Visite dca.georgia.gov.'),true);
 assert.equal(requestsDougTransfer('Páseme con Doug'),true);
 assert.equal(requestsDougTransfer('Put Doug on the phone'),true);
});
