'use strict';

const SILENCE_MS = 6000;

function createConversation({ interpret, say, send, receipt, note, finish, listen = () => true }) {
  let stage = 'confirm';
  let clarifying = false;
  let afterPresence = false;
  const clips = { confirm:'confirm', receipt:'receipt', closing:'closing', message:'tell', sending:'working' };

  function enter(next, clip, source) {
    stage = next;
    clarifying = false;
    say([clip], source);
  }

  function unclear(source) {
    if (!clarifying) {
      clarifying = true;
      say([clips[stage]], source);
      return;
    }
    note('Could not confirm ' + ({confirm:'permission to text', receipt:'whether the text arrived', closing:'whether anything else was needed', message:'the message'}[stage] || 'the response') + '.');
    if (stage === 'closing' || stage === 'message') {
      stage = 'done';
      finish('Unable to clarify the closing response', source);
    } else {
      enter('closing', 'closing', source);
    }
  }

  function askPresence(source) {
    if (stage === 'done' || stage === 'sending' || afterPresence || !listen()) return;
    afterPresence = true;
    say(['silence'], source);
  }

  async function heard(value, source) {
    const text = String(value || '').trim();
    if (!text || stage === 'done' || !listen()) return { ignored:true };
    const pending = stage;
    let answer;
    try { answer = await interpret({stage, text}); }
    catch { return { ignored:true }; }
    if (!listen() || stage !== pending || (answer.noise && !answer.connection_check)) return { ignored:true };

    // The presence prompt never changes what a yes or no authorizes.
    const present = afterPresence;
    afterPresence = false;
    if (answer.terminate) {
      stage = 'done';
      finish('Caller ended the conversation', source);
      return answer;
    }
    if (stage === 'sending') return answer;
    if (present) {
      say([clips[stage]], source);
      return answer;
    }
    if (answer.connection_check) {
      say([clips[stage]], source);
      return answer;
    }
    if (stage === 'confirm' && answer.different_number) {
      note('Caller asked about a different destination. No text was sent.');
      enter('closing', 'destination', source);
      return answer;
    }
    if ((stage === 'closing' || stage === 'message') && answer.message_for_doug) {
      note(text);
      stage = 'done';
      finish('Additional message recorded', source);
      return answer;
    }
    if (answer.answer === 'OTHER-QUESTION' || answer.answer === 'UNCLEAR') {
      unclear(source);
      return answer;
    }

    if (stage === 'confirm') {
      if (answer.answer === 'NO') {
        note('Caller declined permission to text this number.');
        enter('closing', 'declined', source);
        return answer;
      }
      if (answer.answer === 'YES') {
        enter('sending', 'working', source);
        try { await send(); if (listen()) enter('receipt', 'sent', source); }
        catch { if (listen()) enter('closing', 'failed', source); }
        return answer;
      }
    }
    if (stage === 'receipt') {
      if (answer.answer === 'YES') {
        receipt(true);
        enter('closing', 'got', source);
        return answer;
      }
      if (answer.answer === 'NO') {
        receipt(false);
        enter('closing', 'notReceived', source);
        return answer;
      }
    }
    if (stage === 'closing') {
      if (answer.answer === 'NO') {
        stage = 'done';
        finish('Caller had nothing else to add', source);
        return answer;
      }
      if (answer.answer === 'YES') {
        enter('message', 'tell', source);
        return answer;
      }
    }
    unclear(source);
    return answer;
  }

  return {heard, askPresence, stage:()=>stage};
}

function silenceCheck({ speak, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer;
  function cancel() {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }
  function arm() {
    cancel();
    timer = setTimer(() => { timer = undefined; speak(); }, SILENCE_MS);
  }
  return {cancel, arm};
}

module.exports = {createConversation, silenceCheck, SILENCE_MS};
