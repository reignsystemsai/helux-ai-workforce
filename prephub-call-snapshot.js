'use strict';

const sections = {
  credit: ['Credit Preparation', 'credit'],
  dti: ['Income & DTI', 'income'],
  job: ['Employment History', 'employment'],
  taxes: ['Taxes', 'taxes'],
  documents: ['My Documents'],
  savings: ['Savings & Fees']
};

async function loadPrephubCallSnapshot({phone, leadId, key, fetcher=fetch}) {
  if (!key || !phone) return null;
  try {
    const response = await fetcher('https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/prephub-call-guide', {
      method: 'POST',
      headers: {'Content-Type':'application/json','x-helux-key':key},
      body: JSON.stringify({action:'outbound_snapshot', phone, lead_id:leadId||null}),
      signal: AbortSignal.timeout(3500)
    });
    if (!response.ok) return null;
    const data = await response.json();
    return {
      logged_in: typeof data.logged_in==='boolean' ? data.logged_in : null,
      last_login_at: typeof data.last_login_at==='string' && Number.isFinite(Date.parse(data.last_login_at)) ? data.last_login_at : null,
      current_score: Number.isInteger(data.current_score) && data.current_score>=0 && data.current_score<=100 ? data.current_score : null,
      ...(data.sms_allowed===true?{sms_allowed:true}:{}),
      ...(data.email_allowed===true?{email_allowed:true}:{}),
      application_started: data.application_started===true,
      doug_connected: data.doug_connected===true,
      next_section: Object.hasOwn(sections,data.next_section) ? data.next_section : null
    };
  } catch {
    return null;
  }
}

function prephubCallStep(snapshot) {
  if (!snapshot || snapshot.logged_in===null) return null;
  if (!snapshot.logged_in) return {line:'I don’t see a PREPHUB sign-in yet.'};
  const score = snapshot.current_score===null ? '' : ' Your saved PREPHUB readiness score is '+snapshot.current_score+'%.';
  const section = sections[snapshot.next_section];
  return section
    ? {line:'I see you’ve signed in to PREPHUB and your next section is '+section[0]+'.'+score, section:section[0], tab:section[1]}
    : {line:'I see you’ve signed in to PREPHUB.'+score};
}

function prephubSnapshotInstructions(snapshot, {canSend=false}={}) {
  if (!snapshot) return '';
  const step=prephubCallStep(snapshot);
  return '\nPREPHUB STATUS VERIFIED BEFORE DIAL: '+JSON.stringify(snapshot)+
    '. Share status only after identity is confirmed. For a PREPHUB follow-up, use this status at the first relevant point and answer the caller’s question first.'+
    (step ? ' Say naturally: '+step.line : '')+
    ' A past sign-in does not mean the caller is signed in now. If a next section is known, name it and offer to pick up there. Never ask where they left off when the section is known. Do not say they started or finished a section unless there is evidence. A readiness score is not a lending decision. Mention last sign-in date only if useful or asked.'+
    (canSend?' A fresh link must be sent and accepted before you ask the caller to check their inbox. Do not resend to a signed-in lead unless they request a new link.':' Do not say that you sent a sign-in email.');
}

module.exports={loadPrephubCallSnapshot,prephubCallStep,prephubSnapshotInstructions};
