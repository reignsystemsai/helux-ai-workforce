import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPage, proofUrl } from "./browser.mjs";
import { operate, runAgent } from "./agent.mjs";

test("opens any public HTTPS site and blocks unsafe addresses", () => {
  assert.equal(checkPage(proofUrl).href, proofUrl);
  assert.equal(checkPage("https://www.dpahelpcenter.com/#overview").pathname, "/");
  assert.equal(checkPage("https://other.example/page?x=1").hostname, "other.example");
  assert.equal(checkPage("https://www.dpahelpcenter.com/manager").pathname, "/manager");
  for (const url of [
    "http://dpahelpcenter.com/",
    "https://dpahelpcenter.com@localhost/",
    "https://169.254.169.254/",
    "https://localhost/",
    "https://example.com:8443/",
  ]) assert.throws(() => checkPage(url));
});

test("read-only research records the pages the browser actually read", async t => {
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  t.after(() => {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
  });
  const steps = [
    { action: "open", target: proofUrl, text: "" },
    { action: "read", target: "", text: "" },
    { action: "complete", target: "", text: "DPA homepage findings" },
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(steps.shift()) } }],
  }));
  const result = await runAgent({ open: async () => ({ url: proofUrl }), read: async () => ({ url: proofUrl }) },
    "Research the DPA homepage", { readOnly: true });
  assert.deepEqual(result.sources, [proofUrl]);
  assert.equal(result.status, "complete");
});

test("routes supported browser actions without an arbitrary execution operation", async () => {
  const page = {
    open: async url => ({ url }),
    type: async (selector, text) => ({ selector, text }),
  };
  assert.deepEqual(await operate(page, { action: "open", target: proofUrl }), { url: proofUrl });
  assert.deepEqual(await operate(page, { action: "type", target: "#search", text: "assistance" }), {
    selector: "#search", text: "assistance",
  });
  for (const action of ["submit", "send", "delete", "purchase", "login", "publish", "evaluate"]) {
    await assert.rejects(operate(page, { action }), /Unknown browser action/);
  }
  await assert.rejects(operate(page, { action: "type", target: "#search", text: "draft" }, { readOnly: true }), /read-only/);
  assert.deepEqual(await operate(page, { action: "open", target: proofUrl }, { readOnly: true }), { url: proofUrl });
});

test("stages only the reviewed DPA intake and rejects alternate actions and consent", async () => {
  const { stageIntake } = await import("./browser.mjs");
  const url = "https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/prephub-intake";
  const fields = { submit_type: "qualification_final", lead_id: "DPA-example", email: "owner@example.test" };
  const headers = {
    apikey: "sb_publishable_test", authorization: "Bearer sb_publishable_test", "content-type": "application/json",
  };
  const stage = (patch = {}, method = "POST", destination = url, source = proofUrl) =>
    stageIntake(source, destination, method, JSON.stringify({ ...fields, ...patch }), headers);
  assert.equal(stage().leadId, "DPA-example");
  assert.equal(stage({ action: "send_login" }), undefined);
  assert.equal(stage({ sms_consent: { opted_in: true } }), undefined);
  assert.equal(stage({ voice_consent: { requested: true } }), undefined);
  assert.equal(stage({}, "PUT"), undefined);
  assert.equal(stage({}, "POST", url + "?alternate=1"), undefined);
  assert.equal(stage({}, "POST", url, "https://unreviewed.example/"), undefined);
});

test("the model loop pauses for a reply and never calls submit", async () => {
  const { createControlledAgent } = await import("./agent.mjs");
  let turns = 0;
  const page = {
    interact: async () => ({ approval: "Submit DPA Help Center eligibility form." }),
    submit: async () => assert.fail("The model cannot approve its own action."),
  };
  const decide = async (_goal, _history, _observation, _signal, replies) => {
    if (turns++ === 0) return { action: "ask_owner", target: "", text: "Which city?" };
    assert.deepEqual(replies, ["Miami"]);
    return { action: "interact", target: "1", text: "Miami" };
  };
  const advance = createControlledAgent(page, "Fill the form", { proof: true, decide });
  assert.deepEqual(await advance({}), { status: "question", result: "Which city?" });
  assert.equal((await advance({ answer: "Miami" })).status, "approval");
  await assert.rejects(advance({ answer: "YES" }), /no longer waiting/);
});
