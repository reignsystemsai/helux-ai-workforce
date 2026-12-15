import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { BrowserError, createPage, proofUrl, startBrowser } from "./browser.mjs";
import { createControlledAgent, operate, required, runAgent } from "./agent.mjs";
import { checkpointCodec, checkpointLimit } from "./checkpoint.mjs";

const identities = ["helix", "reign", "millie"];
const digest = value => createHash("sha256").update(value).digest();
const keys = new Map();
for (const name of identities) {
  const value = process.env[`BROWSER_KEY_${name.toUpperCase()}`] ||
    (name === "reign" ? process.env.BROWSER_KEY_CODY : undefined);
  if (value?.length >= 32) keys.set(name, digest(value));
}
if (keys.size !== identities.length || new Set([...keys.values()].map(key => key.toString("hex"))).size !== identities.length) {
  throw new Error("Set three distinct browser keys with at least 32 characters each.");
}

let active;
let ready = false;
let stopping = false;

function reply(response, status, data) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(data));
}

async function body(request, limit = 16_384) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new BrowserError("Send application/json.", 415);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new BrowserError("Request exceeded the size limit.", 413);
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // Respond with the same message for malformed or non-object JSON.
  }
  throw new BrowserError("Send a JSON object.");
}

async function release(session) {
  try {
    await session.page?.close();
  } finally {
    if (active === session) active = undefined;
  }
}

async function reserve(agent, interactive = false) {
  if (active) throw new BrowserError("Browser is busy. Retry shortly.", 429);
  const session = { agent, id: randomUUID(), busy: true };
  active = session;
  try {
    session.page = await createPage(await startBrowser(), { interactive });
    return session;
  } catch (error) {
    await release(session);
    throw error;
  }
}

async function prove() {
  const session = await reserve("startup");
  try {
    await session.page.open(proofUrl);
    const { url, headline } = await session.page.read();
    if (!headline) throw new Error("DPA proof page has no visible headline.");
    console.log(JSON.stringify({ event: "browser_proof_passed", url, headline }));
  } finally {
    await release(session);
  }
}

const controlledRoute = "/v1/helix/jobs";
const controlKey = process.env.BROWSER_CONTROL_KEY;
const recentResults = new Map();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const bootId = randomUUID();
const codec = controlKey ? checkpointCodec(controlKey) : null;
const permitUrl = "https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/browser-submission-permit";
const pauses = new Set(["question", "approval", "continue"]);

async function submissionPermit(input, action, result) {
  const response = await fetch(permitUrl, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, jobId: input.jobId, stepId: input.stepId, lease: input.lease, result }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new BrowserError("The durable approval check was unavailable.", 503);
  return response.json();
}

async function approvedSubmission(input, page) {
  const { jobId, stepId } = input;
  const permit = await submissionPermit(input, "claim");
  if (permit.status === "recorded") return permit.result;
  if (permit.status !== "allowed") {
    return {
      status: "blocked",
      result: permit.status === "used"
        ? "The submission was already attempted. Check PrepHub before retrying."
        : "The approved submission lease could not be verified. No new submission was sent.",
    };
  }
  console.log(JSON.stringify({ event: "browser_submission_approved", jobId, stepId, bootId }));
  let result;
  try {
    result = await page.submit();
  } catch {
    result = { status: "blocked", result: "Submission outcome is unknown. Check PrepHub before retrying." };
  }
  console.log(JSON.stringify({ event: "browser_submission_result", jobId, stepId, status: result.status, bootId }));
  const recorded = await submissionPermit(input, "record", result);
  if (recorded.status !== "recorded") {
    throw new BrowserError("The durable submission receipt was unavailable.", 503);
  }
  return result;
}

async function controlledJob(input) {
  const { jobId, stepId, action } = input;
  if (!uuid.test(jobId ?? "") || !uuid.test(stepId ?? "") || !uuid.test(input.lease ?? "") ||
      !["start", "answer", "next", "approve", "cancel"].includes(action)) {
    throw new BrowserError("Invalid browser job step.");
  }
  if (action === "cancel") return { status: "cancelled", result: "Browser job cancelled." };
  const cacheKey = jobId + ":" + stepId;
  const cached = recentResults.get(cacheKey);
  if (cached) return cached.result;

  const goal = required(input.goal, "a browser goal", 2400);
  const saved = action === "start" ? undefined : codec.open(jobId, input.checkpoint);
  const expected = { answer: "question", next: "continue", approve: "approval" };
  if (saved && saved.status !== expected[action]) throw new BrowserError("Browser checkpoint is out of order.", 410);

  const session = await reserve("helix", true);
  session.jobId = jobId;
  try {
    let data;
    if (saved) {
      try {
        data = await session.page.restore(saved.page);
      } catch (error) {
        if (error instanceof BrowserError && error.status === 410) throw error;
        throw new BrowserError("The browser could not reconstruct its paused draft.", 410);
      }
      console.log(JSON.stringify({
        event: "browser_checkpoint_restored", jobId, stepId, action, bootId,
        previousBootId: saved.bootId, afterRestart: saved.bootId !== bootId,
      }));
    }

    let result;
    if (action === "approve") {
      result = await approvedSubmission(input, session.page);
    } else {
      const advance = createControlledAgent(session.page, goal, { proof: input.proof === true, saved: saved?.agent, data });
      result = await advance(input);
      if (pauses.has(result.status)) {
        result.checkpoint = codec.seal(jobId, {
          version: 1, status: result.status, bootId, page: session.page.checkpoint(), agent: advance.checkpoint(),
        });
      }
    }
    recentResults.set(cacheKey, { result, expires: Date.now() + 180_000 });
    return result;
  } finally {
    await release(session);
  }
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === "GET" && request.url === "/health") {
      reply(response, ready ? 200 : 503, { ready });
      return;
    }
    const identity = request.headers["x-browser-agent"];
    const agent = identity === "cody" ? "reign" : identity;
    const expected = keys.get(agent);
    const provided = request.headers.authorization ?? "";
    if (!expected || !provided.startsWith("Bearer ") || !timingSafeEqual(expected, digest(provided.slice(7)))) {
      throw new BrowserError("Unauthorized.", 401);
    }
    if (stopping || !ready) throw new BrowserError("Browser is starting or stopping.", 503);
    if (request.method !== "POST") throw new BrowserError("Use POST.", 405);
    if (request.url === controlledRoute) {
      if (agent !== "helix" || !controlKey || controlKey.length < 32 ||
          !timingSafeEqual(digest(request.headers["x-browser-control-key"] ?? ""), digest(controlKey))) {
        throw new BrowserError("Unauthorized.", 401);
      }
      reply(response, 200, await controlledJob(await body(request, checkpointLimit + 8_000)));
      return;
    }

    const input = await body(request);
    if (request.url === "/v1/jobs") {
      const goal = required(input.goal, "a browser goal", 2400);
      const session = await reserve(agent);
      try {
        const result = await runAgent(session.page, goal, { readOnly: agent === "reign" });
        console.log(JSON.stringify({ event: "browser_job_finished", agent, status: result.status, steps: result.steps }));
        reply(response, 200, result);
      } finally {
        await release(session);
      }
      return;
    }
    if (request.url === "/v1/sessions") {
      const session = await reserve(agent);
      session.busy = false;
      session.expires = Date.now() + 45_000;
      reply(response, 201, { sessionId: session.id });
      return;
    }

    if (request.url !== "/v1/actions") throw new BrowserError("Unknown browser route.", 404);
    const session = active;
    if (!session || session.jobId || session.agent !== agent || session.id !== input.sessionId) {
      throw new BrowserError("Browser session not found.", 404);
    }
    if (session.busy) throw new BrowserError("Session is busy. Retry shortly.", 429);
    session.busy = true;
    try {
      if (input.action === "close") {
        await release(session);
        reply(response, 200, { closed: true });
        return;
      }
      reply(response, 200, await operate(session.page, input, { readOnly: agent === "reign" }));
    } finally {
      session.busy = false;
      session.expires = Date.now() + 45_000;
    }
  } catch (error) {
    if (!(error instanceof BrowserError)) {
      console.error(JSON.stringify({ event: "browser_request_failed", kind: error.name }));
    }
    if (!response.destroyed) {
      reply(response, error.status || 502, {
        error: error instanceof BrowserError ? error.message : "Browser operation failed.",
      });
    }
  }
});
server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
setInterval(() => {
  for (const [key, item] of recentResults) if (item.expires <= Date.now()) recentResults.delete(key);
  if (active && !active.busy && active.expires <= Date.now()) {
    active.busy = true;
    release(active).catch(() => {});
  }
}, 5_000).unref();

server.listen(Number(process.env.PORT || 10000), "0.0.0.0", async () => {
  try {
    await startBrowser();
    if (process.env.BROWSER_PROOF_ON_START === "true") {
      try {
        await prove();
      } catch (error) {
        console.error(JSON.stringify({ event: "browser_proof_failed", error: error.message }));
      }
    }
    ready = true;
    console.log(JSON.stringify({ event: "browser_ready", bootId }));
  } catch (error) {
    console.error("Chromium startup failed:", error.message);
    server.close(() => { process.exitCode = 1; });
  }
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    stopping = true;
    ready = false;
    server.close();
    if (active) release(active).catch(() => {});
    startBrowser().then(browser => browser.close()).catch(() => {});
  });
}
