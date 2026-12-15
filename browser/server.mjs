import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { BrowserError, createPage, proofUrl, startBrowser } from "./browser.mjs";
import { operate, required, runAgent } from "./agent.mjs";

const identities = ["helix", "cody", "millie"];
const digest = value => createHash("sha256").update(value).digest();
const keys = new Map();
for (const name of identities) {
  const value = process.env[`BROWSER_KEY_${name.toUpperCase()}`];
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

async function body(request) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new BrowserError("Send application/json.", 415);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 16_384) throw new BrowserError("Request exceeded the size limit.", 413);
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

async function reserve(agent) {
  if (active) throw new BrowserError("Browser is busy. Retry shortly.", 429);
  const session = { agent, id: randomUUID(), busy: true };
  active = session;
  try {
    session.page = await createPage(await startBrowser());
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

const server = createServer(async (request, response) => {
  try {
    if (request.method === "GET" && request.url === "/health") {
      reply(response, ready ? 200 : 503, { ready });
      return;
    }
    const agent = request.headers["x-browser-agent"];
    const expected = keys.get(agent);
    const provided = request.headers.authorization ?? "";
    if (!expected || !provided.startsWith("Bearer ") || !timingSafeEqual(expected, digest(provided.slice(7)))) {
      throw new BrowserError("Unauthorized.", 401);
    }
    if (stopping || !ready) throw new BrowserError("Browser is starting or stopping.", 503);
    if (request.method !== "POST") throw new BrowserError("Use POST.", 405);
    const input = await body(request);

    if (request.url === "/v1/jobs") {
      const goal = required(input.goal, "a browser goal", 2400);
      const session = await reserve(agent);
      try {
        const result = await runAgent(session.page, goal);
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
    if (!session || session.agent !== agent || session.id !== input.sessionId) {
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
      reply(response, 200, await operate(session.page, input));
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
    console.log(JSON.stringify({ event: "browser_ready" }));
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
