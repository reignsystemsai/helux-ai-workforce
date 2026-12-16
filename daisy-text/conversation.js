'use strict';

const SILENCE_MS = 6000;
const RECEIPT_WAIT_MS = 20000;
const digitsByWord = ['zero','one','two','three','four','five','six','seven','eight','nine'];

function correctedUsNumber(text) {
  const tokenized = text.toLowerCase().replace(/\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g,
    word => String(word === 'oh' ? 0 : digitsByWord.indexOf(word)));
  const candidates = [...tokenized.matchAll(/(?<!\d)(?:\+?1[ .()-]*)?(?:[2-9]\d{2}|[2-9] [0-9] [0-9])[ .()-]*(?:\d{3}|\d \d \d)[ .()-]*(?:\d{4}|\d \d \d \d)(?!\d)/g)];
  if (candidates.length !== 1) return null;
  const digits = candidates[0][0].replace(/\D/g, '');
  return '+' + (digits.length === 10 ? '1' + digits : digits);
}

function createConversation({ interpret, say, send, receipt, note, finish, prepareNumber, confirmMessage=async()=>null,runSend=operation=>operation(), listen = () => true }) {
  let stage = 'confirm';
  let clarifying = false;
  let afterPresence = false;
  let corrected, readback;
  const clips = { confirm:'confirm', readback:'readback', receipt:'receipt', closing:'closing', message:'tell', sending:'working', number:'askNumber' };

  function enter(next, clip, source) {
    stage = next;
    clarifying = false;
    say([clip], source);
  }

  function unclear(source) {
    if (!clarifying) {
      clarifying = true;
      say([stage === 'readback' ? readback : clips[stage]], source);
      return;
    }
    note('Could not confirm ' + ({confirm:'permission to text', readback:'the corrected phone number', number:'the corrected phone number', receipt:'whether the text arrived', closing:'whether anything else was needed', message:'the message'}[stage] || 'the response') + '.');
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
    if (stage === 'confirm' || stage === 'readback' || stage === 'number') {
      const number=correctedUsNumber(text);
      if (number) {
        try {
          const clip=await prepareNumber(number);
          if (!listen()) return {ignored:true};
          corrected=number;
          readback=clip;
          enter('readback', clip, source);
        } catch {
          note('I could not verify eligibility for the corrected number.');
          enter('closing','destination',source);
        }
        return {different_number:true};
      }
    }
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
    if (present && !(stage === 'receipt' && answer.explicit_receipt)) {
      say([stage === 'readback' ? readback : clips[stage]], source);
      return answer;
    }
    if (answer.connection_check) {
      say([stage === 'readback' ? readback : clips[stage]], source);
      return answer;
    }
    if (stage === 'confirm' && answer.different_number) {
      enter('number', 'askNumber', source);
      return answer;
    }
    if ((stage === 'closing' || stage === 'message') && answer.message_for_doug) {
      note(text);
      stage = 'done';
      const confirmation = {
        CALL_BACK:'noteCallBack', DOCUMENTS:'noteDocuments', APPOINTMENT:'noteAppointment',
        QUESTION:'noteQuestion', THANKS:'noteThanks',
      }[answer.note_kind] || 'messageGoodbye';
      const spoken=await confirmMessage(answer).catch(()=>null);
      if(listen())finish('Additional message recorded',source,spoken||confirmation);
      return answer;
    }
    if (answer.answer === 'OTHER-QUESTION' || answer.answer === 'UNCLEAR') {
      unclear(source);
      return answer;
    }

    if (stage === 'confirm' || stage === 'readback') {
      if (answer.answer === 'NO') {
        note('Caller declined permission to text this number.');
        enter('closing', 'declined', source);
        return answer;
      }
      if (answer.answer === 'YES') {
        enter('sending', 'working', source);
        await runSend(async()=>{
          try { await send(corrected); if (listen()) enter('receipt','sent',source); }
          catch { if (listen()) enter('closing','failed',source); }
        });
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

  return {heard, askPresence, stage:()=>stage, silenceDelay:()=>stage==='receipt'?RECEIPT_WAIT_MS:SILENCE_MS};
}

function silenceCheck({ speak, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer;
  function cancel() {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }
  function arm(delay = SILENCE_MS) {
    cancel();
    timer = setTimer(() => { timer = undefined; speak(); }, delay);
  }
  return {cancel, arm};
}

module.exports = {createConversation, silenceCheck, SILENCE_MS, RECEIPT_WAIT_MS, correctedUsNumber};
