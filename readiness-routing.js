'use strict';

const {inDougBusinessHours} = require('./doug-transfer');

const APPLICATION_URL = 'https://www.dpahelpcenter.com/application/';
const completion = /(?<!\d)100\s*(?:%|percent|por ciento)|\b(?:finished everything|completed (?:all|everything)|termin[eé] todo)\b/i;
const nextStep = /\b(?:what(?:'s| is) next|what do i do now|ready to apply|start (?:my |the )?application|qu[eé] sigue)\b/i;
const talked = /\b(?:i(?:'ve)? (?:already )?(?:talked|spoke|spoken) (?:to|with) doug|ya habl[eé] con doug)\b/i;
const notTalked = /\b(?:never|haven't|have not|didn't|did not|not yet|todav[ií]a no)\b/i;
const affirm = /^(?:yes|yep|yeah|s[ií]|correct|speaking)(?:[.! ,]|$)/i;
const negative = /^(?:no|nope|not yet|todav[ií]a no)(?:[.! ,]|$)/i;
const emailWords = /\b(?:e-?mail|correo(?: electr[oó]nico)?)\b/i;
const anyChannel = /\b(?:e-?mail|correo(?: electr[oó]nico)?|text(?: message)?|sms|mensaje(?: de texto)?)\b/gi;
const affirmativeChoice = /^(?:yes[, ]+|yeah[, ]+|sure[, ]+|please[, ]+|s[ií][, ]+|por favor[, ]+)?(?:(?:please |just )?(?:use |send (?:it |me |me the link |the link )?(?:by |via )?|i (?:want|prefer)(?: it)? (?:by )?|(?:by|via|por) |env[ií](?:e|eme|amelo|alo) (?:el enlace )?(?:por )?|(?:prefiero|quiero) (?:por )?))?(?:e-?mail|correo(?: electr[oó]nico)?|text(?: message)?|sms|mensaje(?: de texto)?)(?: (?:me|please|por favor))?[.! ]*$/i;
const refusal = /\b(?:no|not|don['’]?t|do not|never|stop|sin|ni|evite|no quiero|no me)\b/i;

function requestedChannel(text) {
  const voted = new Set(), declined = new Set();
  const clauses = text.replace(/\b(?:instead of|rather than|en lugar de|en vez de)\s+/gi, ', no ')
    .split(/[,;]|\s+(?:but|pero|and|y)\s+/i);
  for (const [index, item] of clauses.entries()) {
    const clause = item.trim();
    const channels = [...clause.matchAll(anyChannel)].map(([word]) => emailWords.test(word) ? 'email' : 'sms');
    if (refusal.test(clause)) {
      for (const channel of channels) declined.add(channel);
      if (!channels.length && !(index > 0 && /^no$/i.test(clause))) return {channel:null, declined, refused:true};
    } else if (channels.length === 1 && affirmativeChoice.test(clause)) {
      voted.add(channels[0]);
    }
  }
  const choices = [...voted].filter(channel => !declined.has(channel));
  const contradictory = [...voted].some(channel => declined.has(channel));
  return {channel:choices.length===1&&!contradictory?choices[0]:null, declined, refused:declined.size>0};
}

function applicationTurn({text, stage, identified, snapshot, name, language, now}) {
  const es = language === 'es';
  const line = (english, spanish) => es ? spanish : english;
  const ready = snapshot?.current_score === 100;
  const started = snapshot?.application_started === true;
  const statedCompletion = completion.test(text);
  const hours = inDougBusinessHours(now);
  const offerDoug = line('Would you like to speak with Doug now?', '¿Quiere hablar con Doug ahora?');

  if (!identified && (statedCompletion || stage === 'application_identity')) {
    return {stage:'application_identity', line: line(
      `Congratulations on finishing your checklist. Before I send a personal application link, am I speaking with ${name || 'the person I called'}?`,
      `Felicidades por completar su lista. Antes de enviar un enlace personal, ¿hablo con ${name || 'la persona que llamé'}?`)};
  }
  if (!identified) return null;

  if (stage === 'application_offer_doug' && affirm.test(text) && !notTalked.test(text)) {
    return {stage:'application_doug_followup', transferDoug:true, line:line(
      'One moment, I’m going to see if Doug is available.', 'Un momento, voy a ver si Doug está disponible.')};
  }
  if (['application_offer_doug','application_doug_followup','application_doug_confirmed'].includes(stage)) return null;
  if (stage === 'application_doug_check' || started && (ready || nextStep.test(text) || statedCompletion)) {
    if (snapshot?.doug_connected === true || talked.test(text) && !notTalked.test(text) ||
        stage === 'application_doug_check' && affirm.test(text) && !notTalked.test(text)) {
      return {stage:'application_doug_confirmed', line:line(
        'Thanks for confirming you’ve spoken with Doug. You can continue your existing application whenever you’re ready.',
        'Gracias por confirmar que ya habló con Doug. Puede continuar con su solicitud cuando guste.')};
    }
    if (notTalked.test(text) || stage === 'application_doug_check' && negative.test(text)) {
      return {stage:hours ? 'application_offer_doug' : 'application_doug_followup', alertDoug:true,
        line:line(hours ? 'Thanks for letting me know. ' + offerDoug :
          'Thanks for letting me know. Doug can follow up during business hours.',
        hours ? 'Gracias por avisarme. ' + offerDoug : 'Gracias por avisarme. Doug puede contactarle en horario de oficina.')};
    }
    if (stage !== 'application_doug_check') return {stage:'application_doug_check',
      line:line('Have you already spoken with Doug about your application?', '¿Ya habló con Doug sobre su solicitud?')};
    return null;
  }

  if (!ready && !statedCompletion && stage !== 'application_identity') return null;
  if (stage === 'application_link_sent') return null;

  if (stage === 'application_channel') {
    const {channel, refused} = requestedChannel(text);
    if (ready && channel) return {stage:'application_link_sent', applicationChannel:channel, line:line(
      'I’ll request your personal application link by ' + (channel === 'sms' ? 'text' : 'email') + '.',
      'Voy a solicitar el enlace de su solicitud por ' + (channel === 'sms' ? 'mensaje' : 'correo') + '.')};
    if (refused) return {stage:'application_link_sent', line:line(
      'Understood. You can open dpahelpcenter.com/application whenever you’re ready.',
      'Entiendo. Puede abrir dpahelpcenter.com/application cuando esté listo.')};
    return {stage:'application_channel', line:line(
      'Which one works for you: a text message or an email?',
      '¿Qué prefiere: un mensaje de texto o un correo electrónico?')};
  }
  if (!ready) return {stage:'application_link_info', line:line(
    'Congratulations. If your dashboard shows 100%, your next step is to start your application at dpahelpcenter.com/application.',
    'Felicidades. Si su panel muestra 100%, puede iniciar su solicitud en dpahelpcenter.com/application.')};
  return {stage:'application_channel', line:line(
    'Congratulations on reaching 100%. Your next step is to start your application. Would you prefer your personal link by text or email?',
    'Felicidades por llegar al 100%. Su próximo paso es iniciar su solicitud. ¿Prefiere recibir su enlace por mensaje o correo?')};
}

function applicationDelivery({accepted, channel, language, now}) {
  const text = channel === 'sms';
  const hours = inDougBusinessHours(now);
  const es = language === 'es';
  const delivery = accepted
    ? es ? (text ? 'Solicité el mensaje con su enlace.' : 'Solicité el correo con su enlace.') :
      (text ? 'I’ve queued a text with your application link.' : 'I’ve queued an email with your application link.')
    : es ? 'No pude confirmar el envío. Puede abrir dpahelpcenter.com/application.' :
      'I couldn’t confirm the send. You can open dpahelpcenter.com/application.';
  const offer = hours ? es ? ' ¿Quiere hablar con Doug ahora?' : ' Would you like to speak with Doug now?' : '';
  return {stage:hours ? 'application_offer_doug' : 'application_link_sent', line:delivery + offer};
}

module.exports = {APPLICATION_URL, applicationTurn, applicationDelivery};
