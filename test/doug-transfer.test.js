const test = require('node:test');
const assert = require('node:assert/strict');
const { requestsDougTransfer, dougTransferNumber, inDougBusinessHours, dialDoug, transferStatus, TRANSFER_LINE } = require('../doug-transfer');
test('recognizes a human handoff and ignores a name mention or opt-out', () => {
  for (const words of ['uh, put Doug on the phone','I want to talk to a real person','Doug Thompson','Connect me to Douglas, please']) assert.equal(requestsDougTransfer(words),true,words);
  for (const words of ["Doug called me","I don't want to talk to Doug","please stop calling me"]) assert.equal(requestsDougTransfer(words),false,words);
});
test('enforces Eastern hours, both DST offsets, and no Sundays', () => {
  for (const [value, expected] of Object.entries({
    '2026-12-02T12:59:00Z':false,'2026-12-02T13:00:00Z':true,'2026-12-03T01:00:00Z':false,
    '2026-07-11T12:00:00Z':true,'2026-07-12T12:00:00Z':false,'2026-07-11T23:59:00Z':true
  })) assert.equal(inDougBusinessHours(new Date(value)),expected,value);
});
test('normalizes the destination and rejects loops', () => {
  assert.equal(dougTransferNumber('(202) 555-0123','+18335550123','+12025550124'),'+12025550123');
  assert.equal(dougTransferNumber('2025550123','','+12025550123'),'');
  assert.equal(dougTransferNumber('8335550123','+18335550123',''),'');
});
test('announces before dialing and records a bridge only when Twilio confirms it', () => {
  const calls=[];
  const response={say:words=>calls.push(words),dial:options=>{calls.push(options);return {number:target=>calls.push(target)};},toString:()=>'twiml'};
  assert.equal(dialDoug(response,{target:'+12025550123',callerId:'+18335550123',action:'https://example.invalid/transfer'}),'twiml');
  assert.equal(calls[0],TRANSFER_LINE);
  assert.equal(calls[1].answerOnBridge,true);
  assert.equal(calls[2],'+12025550123');
  assert.equal(transferStatus({DialCallStatus:'completed'}).status,'not_bridged');
  assert.equal(transferStatus({DialCallStatus:'completed',DialBridged:'true',DialCallDuration:'34'}).duration_seconds,34);
  assert.equal(transferStatus({DialCallStatus:'no-answer',DialBridged:'false'}).status,'no-answer');
});
