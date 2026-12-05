'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const {isOwnerTestCall,authorizeLiveOutbound}=require('./outbound-dispatch-gate');

const phone='+16892828783';
const actionId='11111111-1111-4111-8111-111111111111';
const proof=allowed=>async()=>({ok:true,json:async()=>allowed});

test('the local exception requires both owner authority and the exact approved number',()=>{
  assert.equal(isOwnerTestCall({phone,owner_test:true,owner_authorized:true}),true);
  assert.equal(isOwnerTestCall({phone:'+16892828784',owner_test:true,owner_authorized:true}),false);
  assert.equal(isOwnerTestCall({phone,owner_test:true,owner_authorized:false}),false);
  assert.equal(isOwnerTestCall({phone,owner_authorized:true}),false);
});

test('owner dispatch requires the central response to attest the same owner test mode',async()=>{
  const request={actionId,phone,key:'mock',ownerTest:true};
  assert.equal(await authorizeLiveOutbound({...request,fetcher:async(_url,options)=>{
    assert.deepEqual(JSON.parse(options.body),{action:'authorize_outbound',action_id:actionId,phone,owner_test:true});
    return {ok:true,json:async()=>({allowed:true,owner_test:true})};
  }}),true);
  assert.equal(await authorizeLiveOutbound({...request,fetcher:proof({allowed:true})}),false);
  assert.equal(await authorizeLiveOutbound({...request,fetcher:proof({allowed:false,owner_test:true})}),false);
  assert.equal(await authorizeLiveOutbound({...request,phone:'+16892828784',fetcher:()=>{
    throw Error('Unapproved numbers must not even ask for an exception');
  }}),false);
});

test('ordinary lead dispatch cannot use owner attestation as a bypass',async()=>{
  const request={actionId,phone,key:'mock'};
  assert.equal(await authorizeLiveOutbound({...request,fetcher:proof({allowed:true,owner_test:true})}),false);
  assert.equal(await authorizeLiveOutbound({...request,fetcher:proof({allowed:true})}),true);
});
