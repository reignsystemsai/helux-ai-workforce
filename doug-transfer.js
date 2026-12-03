"use strict";

function requestsDougTransfer(transcript) {
  if(/\b(?:hablar con|p[aá]seme con|ponga a|transfi[eé]rame con|comun[ií]queme con)\s+(?:doug|douglas|una persona|un humano)\b/i.test(String(transcript||'')))return true;
  const words = String(transcript || "").toLowerCase().replace(/[’']/g, "")
    .replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  const name = "(?:doug|douglas)(?: thompson)?";
  const person = "(?:a (?:real |live )?person|a human(?: being)?|someone else|somebody else)";
  const polite = "(?:(?:uh|um|hey daisy|please|hi|hello) )*";
  const directRequest = new RegExp(
    "^" + polite + "(?:"
    + name + "|(?:real person|human|someone else)|"
    + "(?:(?:(?:can|could|may|would) (?:i|you) |(?:i (?:want|need|would like) to |i wanna |id like to ))?"
    + "(?:speak (?:to|with) |talk (?:to|with) |connect me (?:to|with) |transfer me (?:to|over to) |put me through to |get me )"
    + "(?:" + name + "|" + person + ")"
    + "|(?:can you |could you |would you )?put " + name + " on the (?:phone|line)))"
    + "(?: now)?(?: please)?$"
  );
  if (directRequest.test(words)) return true;
  const clauses = String(transcript || "").toLowerCase().replace(/[’']/g, "")
    .split(/[.!?;]+|,|\b(?:but|and|then)\b/);
  return clauses.some(clause => {
    const request = clause.replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
    // In a compound utterance require an explicit request, rather than just the name.
    return /\b(?:speak|talk|connect|transfer|put|get)\b/.test(request) && directRequest.test(request);
  });
}

function inDougBusinessHours(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23"
  }).formatToParts(date);
  const weekday = parts.find(part => part.type === "weekday").value;
  const hour = Number(parts.find(part => part.type === "hour").value);
  return weekday !== "Sun" && hour >= 8 && hour < 20;
}

function dougTransferNumber(configured, businessLine, caller) {
  const normalize = value => {
    const digits = String(value || "").replace(/\D/g, "");
    return digits.length === 10 ? "1" + digits : digits;
  };
  const target = normalize(configured);
  if (!/^1[2-9]\d{2}[2-9]\d{6}$/.test(target) ||
      target === normalize(businessLine) || target === normalize(caller)) return "";
  return "+" + target;
}


const TRANSFER_LINE = "One moment, I'm going to see if Doug is available.";
const CALLBACK_LINE = "Doug's out of the office right now — what's a good time tomorrow for him to call you?";
const CALLBACK_LINE_ES = "Doug no está en la oficina ahora. ¿A qué hora le conviene que le llame mañana?";
const UNAVAILABLE_LINE = "I couldn't reach Doug. What day and time works for him to call you?";

function transferStatus(body) {
  const status = String(body.DialCallStatus || "").toLowerCase();
  const bridged = String(body.DialBridged).toLowerCase() === "true";
  return {
    status: bridged ? "bridged" : ["busy", "no-answer", "failed", "canceled"].includes(status) ? status : "not_bridged",
    provider_status: status,
    leg_sid: /^CA[0-9a-f]{32}$/i.test(body.DialCallSid || "") ? body.DialCallSid : null,
    duration_seconds: Math.max(0, Number.parseInt(body.DialCallDuration, 10) || 0)
  };
}

function transferAnswered(body, parentSid) {
  if (!parentSid || body.ParentCallSid !== parentSid || body.CallStatus !== "in-progress" ||
      !/^CA[0-9a-f]{32}$/i.test(body.CallSid || "") || body.CallSid === parentSid) return null;
  const timestamp = Date.parse(body.Timestamp);
  return {at: new Date(Number.isFinite(timestamp) ? timestamp : Date.now()).toISOString(), leg: body.CallSid};
}

function dialDoug(response, {target, callerId, action, answerCallback,language}) {
  if(language==='es')response.say({language:'es-US'},'Un momento, voy a ver si Doug está disponible.');
  else response.say(TRANSFER_LINE);
  const dial = response.dial({callerId, answerOnBridge: true, timeout: 20, action, method: "POST"});
  if (answerCallback) dial.number({statusCallback:answerCallback,statusCallbackMethod:"POST",statusCallbackEvent:["answered"]},target);
  else dial.number(target);
  return response.toString();
}

function finishTransfer(response, result, fallbackNumber) {
  if (result.status !== "bridged") {
    response.say("I couldn't reach Doug. Please call the DPA Help Center" +
      (fallbackNumber ? " at " + fallbackNumber : "") + " to arrange a callback.");
  }
  response.hangup();
  return response.toString();
}

module.exports = {
  requestsDougTransfer, dougTransferNumber, inDougBusinessHours,
  transferStatus, transferAnswered, dialDoug, finishTransfer, TRANSFER_LINE, CALLBACK_LINE, CALLBACK_LINE_ES, UNAVAILABLE_LINE
};
