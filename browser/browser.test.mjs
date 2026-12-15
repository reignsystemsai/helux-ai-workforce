import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPage, proofUrl } from "./browser.mjs";
import { operate, runAgent } from "./agent.mjs";

test("restricts the default URL and redirects to explicitly reviewed HTTPS pages", () => {
  assert.equal(checkPage(proofUrl).href, proofUrl);
  assert.equal(checkPage("https://www.dpahelpcenter.com/#overview").pathname, "/");
  for (const url of [
    "https://www.dpahelpcenter.com/manager",
    "https://www.dpahelpcenter.com/?logout=1",
    "http://dpahelpcenter.com/",
    "https://dpahelpcenter.com@localhost/",
    "https://169.254.169.254/",
    "https://other.example/",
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

test("encrypts a recovery checkpoint and binds it to one job", async () => {
  const { checkpointCodec } = await import("./checkpoint.mjs");
  const codec = checkpointCodec("a-long-test-key");
  const state = { version: 1, status: "question", agent: { replies: ["private reply"] } };
  const token = codec.seal("job-one", state);
  assert.ok(!token.includes("private reply"));
  assert.deepEqual(codec.open("job-one", token), state);
  assert.throws(() => codec.open("job-two", token), /verified/);
  const corrupted = (token[0] === "A" ? "B" : "A") + token.slice(1);
  assert.throws(() => codec.open("job-one", corrupted), /verified/);
});

test("a fresh agent resumes an unanswered question without asking twice", async () => {
  const { createControlledAgent } = await import("./agent.mjs");
  const first = createControlledAgent({}, "Fill the form", { proof: true, decide: async () => ({
    action: "ask_owner", target: "", text: "Which city?",
  }) });
  assert.equal((await first({})).status, "question");
  const saved = structuredClone(first.checkpoint());
  const second = createControlledAgent({}, "Fill the form", {
    proof: true, saved, data: { url: proofUrl },
    decide: async (_goal, _history, observation, _signal, replies) => {
      assert.equal(observation.data.url, proofUrl);
      assert.deepEqual(replies, ["Miami"]);
      return { action: "ask_owner", target: "", text: "Which ZIP?" };
    },
  });
  assert.equal((await second({ answer: "Miami" })).status, "blocked");
});
