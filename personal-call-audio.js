'use strict';
const sampleRate = 8000;
const VAD_SILENCE_MS = 550;
const GOODBYE_FALLBACK_MS = 8000;

function linearToMulaw(pcm) {
  const samples = Math.floor(pcm.length / 6);
  const audio = Buffer.alloc(samples);
  let firstVoice = -1;
  for (let i = 0; i < samples; i++) {
    const offset = i * 6;
    const sample = Math.round((pcm.readInt16LE(offset) + pcm.readInt16LE(offset + 2) + pcm.readInt16LE(offset + 4)) / 3);
    if (firstVoice < 0 && Math.abs(sample) > 240) firstVoice = i;
    const biased = Math.min(Math.abs(sample), 32635) + 132;
    let exponent = 7;
    for (let mask = 0x4000; exponent > 0 && !(biased & mask); mask >>= 1) exponent--;
    const mantissa = (biased >> (exponent + 3)) & 15;
    audio[i] = (~((sample < 0 ? 128 : 0) | (exponent << 4) | mantissa)) & 255;
  }
  if (firstVoice < 0) throw new Error('Prepared audio was silent');
  return audio.subarray(Math.max(0, firstVoice - sampleRate / 100));
}

async function prepareSpeech(text, { key, voice, language, fetcher = fetch }) {
  // Stay below the speech endpoint's input limit while preserving the approved words.
  const chunks = text.match(/.{1,2400}(?:\s|$)|.{1,2400}/gu) || [];
  const frames = [];
  for (const input of chunks) {
    const response = await fetcher('https://api.openai.com/v1/audio/speech', {
      method:'POST',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({
        model:'gpt-4o-mini-tts',voice,input,response_format:'pcm',
        instructions:'Read the input exactly, with warm, upbeat energy and natural vocal inflection. Speak '+language+'.',
      }),
      signal:AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Could not prepare approved call audio');
    frames.push(linearToMulaw(Buffer.from(await response.arrayBuffer())));
  }
  const result = Buffer.concat(frames);
  if (!result.length) throw new Error('Approved call audio is missing');
  return result.toString('base64');
}

function words(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
    .replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
}

function filler(text) {
  return /^(?:(?:um+|uh+|erm|eh|hmm+|mm+|yeah|si|ok(?:ay)?)(?:\s+|$))+$/.test(words(text));
}

function confirmsAddress(text) {
  return /^(?:yes(?: it(?: is| s) correct| that s (?:right|correct|it)| it is)?|correct|that s (?:right|correct)|it is|i agree(?: with (?:that|it))?|absolutely|that is (?:right|correct))$/.test(words(text));
}

function closingAnswer(text) {
  return /^(?:no(?: thanks| thank you| nothing else| that s all| that is all| that s it| that is it| gracias| nada mas| eso es todo| eso es todo gracias)?|nothing else|that s all|that s it|nada mas|no mas|eso es todo|que no|nope|all set)$/.test(words(text));
}

function emailFromSpeech(text) {
  const literal = String(text).match(/[\w.!#$%&'*+/=?^_{}|~-]+@[\w.-]+\.[a-z]{2,}/i);
  if (literal) return literal[0].toLowerCase();
  const spoken = String(text).toLowerCase().trim().replace(/^.*?(?:is|it's|es)\s+/i,'')
    .replace(/\s+at\s+/g,'@').replace(/\s+dot\s+/g,'.').replace(/\s+/g,'').replace(/[.,!?]+$/,'');
  return /^[^@]+@[^@]+\.[a-z]{2,}$/.test(spoken) ? spoken : '';
}

function spellEmail(email) {
  const marks = {'@':'at','.':'dot','-':'dash','_':'underscore','+':'plus'};
  return Array.from(email, char => marks[char] || char.toUpperCase()).join(', ');
}

module.exports = {prepareSpeech,linearToMulaw,VAD_SILENCE_MS,GOODBYE_FALLBACK_MS,filler,confirmsAddress,closingAnswer,words,emailFromSpeech,spellEmail};
