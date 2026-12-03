'use strict';

async function authorizeLiveOutbound({actionId, phone, key, fetcher=fetch}){
  if(!key)return false;
  try {
    const response=await fetcher('https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/prephub-call-guide',{
      method:'POST',
      headers:{'Content-Type':'application/json','x-helux-key':key},
      body:JSON.stringify({action:'authorize_outbound',action_id:actionId,phone}),
      signal:AbortSignal.timeout(3500),
    });
    return response.ok&&(await response.json()).allowed===true;
  }catch{
    return false;
  }
}

function contradictsPurchaseState(value){
  return /\b(?:don't|do not|doesn't|does not|not|no longer)\s+(?:(?:live|buy|stay|reside|look|interested)(?:ing)?\s+)?(?:in\s+)?(?:florida|georgia)\b|\b(?:another|different) state\b/i.test(String(value||'').replace(/’/g,"'"));
}

module.exports={authorizeLiveOutbound,contradictsPurchaseState};
