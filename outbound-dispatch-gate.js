'use strict';

const OWNER_TEST_NUMBER = '+16892828783';

function isOwnerTestCall(payload) {
  return payload?.owner_test === true && payload?.owner_authorized === true
    && payload?.phone === OWNER_TEST_NUMBER;
}

async function authorizeLiveOutbound({actionId, phone, key, ownerTest=false, fetcher=fetch}){
  if(!key || ownerTest && phone!==OWNER_TEST_NUMBER)return false;
  try {
    const response=await fetcher('https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/prephub-call-guide',{
      method:'POST',
      headers:{'Content-Type':'application/json','x-helux-key':key},
      body:JSON.stringify({action:'authorize_outbound',action_id:actionId,phone,
        ...(ownerTest?{owner_test:true}:{})}),
      signal:AbortSignal.timeout(3500),
    });
    if(!response.ok)return false;
    const result=await response.json();
    return result.allowed===true&&(ownerTest?result.owner_test===true:result.owner_test!==true);
  }catch{
    return false;
  }
}

function contradictsPurchaseState(value){
  return /\b(?:don't|do not|doesn't|does not|not|no longer)\s+(?:(?:live|buy|stay|reside|look|interested)(?:ing)?\s+)?(?:in\s+)?(?:florida|georgia)\b|\b(?:another|different) state\b/i.test(String(value||'').replace(/’/g,"'"));
}

module.exports={authorizeLiveOutbound,contradictsPurchaseState,isOwnerTestCall};
