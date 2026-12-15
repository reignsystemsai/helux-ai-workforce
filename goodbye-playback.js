'use strict';

function createGoodbyePlayback({ sendMark, onPlayed, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  let turn = null;
  let sentAudio = false;
  let pendingMark = null;
  let silenceTimer = null;

  function invalidate() {
    if (silenceTimer !== null) clearTimer(silenceTimer);
    silenceTimer = null;
    pendingMark = null;
    sentAudio = false;
    turn = null;
  }

  return {
    begin(responseNumber) {
      invalidate();
      turn = responseNumber;
    },
    audio() {
      if (pendingMark || silenceTimer !== null) invalidate();
      if (turn !== null) sentAudio = true;
    },
    complete(status) {
      if (turn === null || !sentAudio || status !== 'completed' || pendingMark || silenceTimer !== null) return;
      pendingMark = 'manager-finish-goodbye-' + turn;
      sendMark(pendingMark);
    },
    acknowledge(name) {
      if (!pendingMark || name !== pendingMark) return false;
      pendingMark = null;
      const playedAt = now();
      silenceTimer = setTimer(() => {
        invalidate();
        void onPlayed(playedAt);
      }, 1000);
      return true;
    },
    invalidate,
  };
}

module.exports = { createGoodbyePlayback };
