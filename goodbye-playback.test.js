'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createGoodbyePlayback} = require('./goodbye-playback');

function fixture() {
  const marks = [], calls = [];
  let timer = null;
  const playback = createGoodbyePlayback({
    sendMark: name => marks.push(name),
    onPlayed: at => calls.push(at),
    setTimer: (callback, ms) => (timer = {callback, ms}),
    clearTimer: () => { timer = null; },
    now: () => 12345,
  });
  return {playback, marks, calls, get timer() { return timer; }};
}

test('goodbye ends only after successful audio generation, matching playback mark and one second', () => {
  const f = fixture();
  f.playback.begin(3);
  f.playback.complete('completed');
  assert.deepEqual(f.marks, []);
  f.playback.audio();
  f.playback.complete('completed');
  assert.deepEqual(f.marks, ['manager-finish-goodbye-3']);
  assert.equal(f.playback.acknowledge('manager-finish-goodbye-2'), false);
  assert.equal(f.timer, null);
  assert.equal(f.playback.acknowledge(f.marks[0]), true);
  assert.equal(f.playback.acknowledge(f.marks[0]), false);
  assert.equal(f.timer.ms, 1000);
  assert.deepEqual(f.calls, []);
  f.timer.callback();
  assert.deepEqual(f.calls, [12345]);
});

test('cancelled responses and clear-generated marks cannot end the call', () => {
  const f = fixture();
  f.playback.begin(1);
  f.playback.audio();
  f.playback.complete('cancelled');
  assert.deepEqual(f.marks, []);
  f.playback.begin(2);
  f.playback.audio();
  f.playback.complete('completed');
  f.playback.invalidate();
  assert.equal(f.playback.acknowledge(f.marks[0]), false);
  assert.equal(f.timer, null);
});

test('more audio during the silence cancels hang-up', () => {
  const f = fixture();
  f.playback.begin(1);
  f.playback.audio();
  f.playback.complete('completed');
  f.playback.acknowledge(f.marks[0]);
  f.playback.audio();
  assert.equal(f.timer, null);
  assert.deepEqual(f.calls, []);
});
