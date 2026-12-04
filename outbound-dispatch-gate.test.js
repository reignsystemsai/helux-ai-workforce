'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { authorizeLiveOutbound } = require('./outbound-dispatch-gate');

const actionId = '11111111-1111-4111-8111-111111111111';
const phone = '+15555550101';

test('live authorization sends the exact action and destination and requires explicit approval', async () => {
  const allowed = await authorizeLiveOutbound({
    actionId, phone, key: 'mock-key',
    fetcher: async (url, options) => {
      assert.equal(new URL(url).pathname, '/functions/v1/prephub-call-guide');
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['x-helux-key'], 'mock-key');
      assert.deepEqual(JSON.parse(options.body), { action: 'authorize_outbound', action_id: actionId, phone });
      assert.equal(options.signal.aborted, false);
      return { ok: true, json: async () => ({ allowed: true }) };
    },
  });
  assert.equal(allowed, true);
});

test('live authorization fails closed for a missing key, errors, and non-boolean approvals', async () => {
  const request = { actionId, phone, key: 'mock-key' };
  let networkCalls = 0;
  assert.equal(await authorizeLiveOutbound({
    ...request, key: '', fetcher: async () => { networkCalls += 1; },
  }), false);
  assert.equal(networkCalls, 0);

  const failures = [
    async () => { throw Error('network unavailable'); },
    async () => ({ ok: false, json: async () => ({ allowed: true }) }),
    async () => ({ ok: true, json: async () => { throw Error('malformed response'); } }),
    async () => ({ ok: true, json: async () => ({ allowed: 'true' }) }),
    async () => ({ ok: true, json: async () => ({}) }),
  ];
  for (const fetcher of failures) {
    assert.equal(await authorizeLiveOutbound({ ...request, fetcher }), false);
  }
});
