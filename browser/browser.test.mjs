import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPage, proofUrl } from "./browser.mjs";
import { operate } from "./agent.mjs";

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
});
