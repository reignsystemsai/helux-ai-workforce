import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
]) blocked.addSubnet(network, prefix);

export class BrowserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function address(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new BrowserError("Enter a valid HTTPS URL.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !url.hostname.includes(".") || isIP(url.hostname)) {
    throw new BrowserError("Only public HTTPS pages are supported.");
  }
  url.hash = "";
  return url;
}

export const proofUrl = "https://dpahelpcenter.com/";
const viewer = new URL("https://browser.invalid/");
const publicPages = new Set((process.env.BROWSER_PUBLIC_PAGES ??
  proofUrl + ",https://www.dpahelpcenter.com/").split(",").map(value => address(value.trim()).href));
const origins = new Set([...publicPages].map(value => new URL(value).origin));

export function checkPage(value) {
  const url = address(value);
  if (!publicPages.has(url.href)) throw new BrowserError("This page requires owner review.", 403);
  return url;
}

async function fetchPublic(url, deadline, submission) {
  const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
  const addresses = await lookup(url.hostname, { family: 4, all: true });
  if (!addresses.length || addresses.some(result => blocked.check(result.address))) {
    throw new BrowserError("Destination has no permitted public IPv4 address.", 403);
  }

  // Pin the checked address while retaining the original Host header and TLS identity.
  return new Promise((resolve, reject) => {
    const outgoing = request({
      method: submission?.method ?? "GET",
      host: addresses[0].address,
      servername: url.hostname,
      path: url.pathname + url.search,
      headers: { host: url.hostname, "user-agent": "Mozilla/5.0", accept: "*/*", ...submission?.headers },
      agent: false,
      signal,
    }, response => {
      const { statusCode, headers } = response;
      if (statusCode >= 300 && statusCode < 400) {
        response.destroy();
        resolve({ statusCode, headers });
        return;
      }
      let length = 0;
      const chunks = [];
      response.on("error", reject);
      response.on("data", chunk => {
        length += chunk.length;
        if (length > 3_000_000) {
          response.destroy(new BrowserError("Website response exceeded the size limit.", 413));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({ statusCode, headers, body: Buffer.concat(chunks) }));
    }).on("error", reject);
    outgoing.end(submission?.body);
  });
}

async function loadDocument(value) {
  let url = checkPage(value);
  const deadline = Date.now() + 12_000;
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    const response = await fetchPublic(url, deadline);
    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      url = checkPage(new URL(response.headers.location, url).href);
      continue;
    }
    const mime = response.headers["content-type"];
    if (response.statusCode !== 200 || !/^text\/html(?:;|$)/i.test(mime ?? "")) {
      throw new BrowserError("Website did not return a public HTML page.", 422);
    }
    return { url, mime, body: response.body };
  }
  throw new BrowserError("Website exceeded the redirect limit.", 422);
}

let launch;
export async function startBrowser() {
  launch ??= import("playwright").then(({ chromium }) => chromium.launch({
    chromiumSandbox: true,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: "C.UTF-8",
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
    },
    // Chromium renders brokered responses only. Direct browser connections fail.
    proxy: { server: "http://127.0.0.1:1", bypass: "<-loopback>" },
  })).then(browser => {
    browser.on("disconnected", () => { launch = undefined; });
    return browser;
  }).catch(error => {
    launch = undefined;
    throw error;
  });
  return launch;
}

const intakeUrl = new URL("https://fklchtsxahepzfzgcqdp.supabase.co/functions/v1/prephub-intake");
const proofOrigins = new Set([new URL(proofUrl).origin, "https://www.dpahelpcenter.com"]);
const intakeTypes = new Map([
  ["qualification_final", "POST"],
  ["repeat_buyer_capture", "PUT"],
]);

export function stageIntake(source, url, method, body, headers) {
  if (!source || !proofOrigins.has(new URL(source).origin) || url !== intakeUrl.href ||
      typeof body !== "string" || Buffer.byteLength(body) > 12_000) return;
  let fields;
  try { fields = JSON.parse(body); } catch { return; }
  const key = headers.apikey;
  if (!fields || fields.action || fields.test_cohort ||
      fields.sms_consent?.opted_in === true || fields.voice_consent?.requested === true ||
      intakeTypes.get(fields.submit_type) !== method ||
      !/^DPA-(?:REPEAT-)?[\w-]{1,90}$/.test(fields.lead_id ?? "") ||
      typeof fields.email !== "string" || !fields.email.includes("@") ||
      headers["content-type"] !== "application/json" ||
      !/^sb_publishable_[\w-]+$/.test(key ?? "") || headers.authorization !== "Bearer " + key) return;
  return {
    method, body, leadId: fields.lead_id,
    headers: { "content-type": "application/json", apikey: key, authorization: "Bearer " + key },
  };
}

export async function createPage(browser, { interactive = false, load = loadDocument, send = fetchPublic } = {}) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    acceptDownloads: false,
    viewport: { width: 1280, height: 800 },
  });
  context.setDefaultTimeout(4_000);
  try {
    const page = await context.newPage();
    let document;
    let pendingNavigation;
    let capture;
    let staged;
    let journal = [];
    let assets = 0;
    await context.route(/.*/, async route => {
      const request = route.request();
      try {
        if (request.isNavigationRequest() && request.url() === pendingNavigation) {
          pendingNavigation = undefined;
          await route.fulfill({
            contentType: document.mime,
            body: document.body,
            headers: {
              "content-security-policy": (interactive ? "connect-src " + intakeUrl.origin + "; " : "") + "default-src 'none'; script-src 'unsafe-inline'; style-src https: 'unsafe-inline'; img-src https: data:; font-src https: data:; base-uri 'none'; form-action 'none'; frame-src 'none'; sandbox allow-scripts",
            },
          });
          return;
        }
        if (capture && request.url() === intakeUrl.href && request.frame() === page.mainFrame()) {
          if (request.method() === "OPTIONS") {
            await route.fulfill({
              status: 204,
              headers: {
                "access-control-allow-origin": "null",
                "access-control-allow-methods": "POST, PUT",
                "access-control-allow-headers": "apikey, authorization, content-type",
              },
            });
            return;
          }
          const attempt = capture;
          attempt.attempts += 1;
          attempt.submission = stageIntake(document?.url.href, request.url(), request.method(),
            request.postData(), request.headers());
          await route.abort();
          attempt.observed();
          return;
        }
        const url = new URL(request.url());
        if (url.origin === viewer.origin && document) {
          url.hostname = document.url.hostname;
        }
        if (request.method() === "GET" && !request.isNavigationRequest() &&
            ["stylesheet", "image", "font"].includes(request.resourceType()) &&
            origins.has(url.origin) && (!url.search || /^\?v=[\w.-]+$/.test(url.search)) &&
            /\.(?:css|png|jpe?g|webp|avif|gif|ico|svg|woff2?)$/i.test(url.pathname) && assets < 30) {
          assets += 1;
          const response = await fetchPublic(address(url), Date.now() + 4_000);
          if (response.statusCode === 200) {
            await route.fulfill({ contentType: response.headers["content-type"], body: response.body });
            return;
          }
        }
      } catch {
        // Page assets can fail independently of the document.
      }
      await route.abort().catch(() => {});
    });

    async function open(url, expectedDigest) {
      const loaded = await load(url);
      const pageDigest = interactive ? createHash("sha256").update(loaded.body).digest("hex") : undefined;
      if (expectedDigest && pageDigest !== expectedDigest) {
        throw new BrowserError("The website changed while the job was paused. The draft needs review.", 410);
      }
      staged = undefined;
      // Resolve relative links and assets as if the snapshot were at the source path.
      const snapshot = new URL(viewer);
      snapshot.pathname = loaded.url.pathname;
      snapshot.search = loaded.url.search;
      document = loaded;
      pendingNavigation = snapshot.href;
      assets = 0;
      try {
        await page.goto(snapshot.href, { waitUntil: "domcontentloaded", timeout: 10_000 });
      } finally {
        pendingNavigation = undefined;
      }
      if (interactive) journal = [{ action: "open", url: document.url.href, digest: pageDigest }];
      return { url: document.url.href, title: await page.title() };
    }

    async function read() {
      if (!document) throw new BrowserError("Open a page first.");
      const headline = await page.locator("h1:visible").first().innerText({ timeout: 1000 }).catch(() => "");
      const links = await page.locator("a[href]:visible").evaluateAll(anchors =>
        anchors.slice(0, 60).map(anchor => ({ text: anchor.innerText.trim(), url: anchor.getAttribute("href") })));
      const controls = interactive ? await page.locator("button:visible, input:visible, select:visible, textarea:visible")
        .evaluateAll(elements => elements.slice(0, 70).map((element, index) => {
          const id = String(index);
          element.setAttribute("data-helix-control", id);
          return {
            id, label: (element.labels?.[0]?.innerText || element.getAttribute("aria-label") ||
              element.placeholder || element.innerText || element.name || "").trim().slice(0, 150),
            type: element.type, disabled: element.disabled,
            options: element.tagName === "SELECT" ? Array.from(element.options).slice(0, 30).map(option => ({
              value: option.value, label: option.label,
            })) : undefined,
          };
        })) : undefined;
      return {
        url: document.url.href,
        controls,
        headline: headline.trim().slice(0, 500),
        text: (await page.locator("body").innerText()).slice(0, 12_000),
        links: links.map(link => {
          try {
            const url = checkPage(new URL(link.url, document.url).href);
            return { text: link.text.slice(0, 120), url: url.href };
          } catch {
            return null;
          }
        }).filter(Boolean),
      };
    }

    const tools = {
      open,
      read,
      async click(selector) {
        if (!document) throw new BrowserError("Open a page first.");
        const link = page.locator(selector);
        if (!await link.isVisible()) throw new BrowserError("Select one visible link.");
        const href = await link.evaluate(element => element.closest("a[href]")?.getAttribute("href"));
        if (!href) throw new BrowserError("Only reviewed public links can be followed.", 403);
        return open(new URL(href, document.url).href);
      },
      async type(selector, text) {
        if (!document) throw new BrowserError("Open a page first.");
        const field = page.locator(selector);
        const allowed = await field.evaluate(element =>
          element.matches("input[type=search], textarea[data-browser-draft]"));
        if (!allowed) throw new BrowserError("Only search fields and local draft fields can be edited.", 403);
        await field.fill(text);
        if (interactive) journal.push({ action: "type", selector, text });
        return { edited: true };
      },
      async interact(id, value, expectedIdentity) {
        if (!interactive || !document || !/^\d{1,2}$/.test(id) || staged) {
          throw new BrowserError("Choose a visible control from the latest page observation.");
        }
        const control = page.locator(`[data-helix-control="${id}"]`);
        if (!await control.isVisible() || !await control.isEnabled()) throw new BrowserError("Control is unavailable.");
        const identity = await control.evaluate(element => [
          element.tagName, element.type, element.id, element.name, element.getAttribute("aria-label"),
          element.getAttribute("placeholder"), element.getAttribute("onclick"), element.innerText?.trim().slice(0, 150),
        ]);
        if (expectedIdentity && JSON.stringify(identity) !== JSON.stringify(expectedIdentity)) {
          throw new BrowserError("A form field changed while the job was paused.", 410);
        }
        const type = identity[1];
        if (["password", "file", "hidden"].includes(type)) return { blocked: "This field requires manual entry." };
        let observed;
        const requested = new Promise(resolve => { observed = resolve; });
        capture = { attempts: 0, observed };
        try {
          if (type === "select-one") await control.selectOption(value);
          else if (["button", "submit", "radio"].includes(type)) await control.click();
          else if (type === "checkbox") throw new BrowserError("Optional consent must stay unchecked.");
          else await control.fill(value);
          await Promise.race([requested, new Promise(resolve => setTimeout(resolve, 350))]);
          if (capture.attempts !== 0) {
            if (capture.attempts !== 1 || !capture.submission) {
              return { blocked: "This website action does not have a reviewed submission route." };
            }
            staged = { ...capture.submission, source: document.url.href };
            return { approval: "Submit the DPA Help Center eligibility form to PrepHub. This may trigger a follow-up email." };
          }
          const data = await read();
          journal.push({ action: "interact", id, value, identity });
          return data;
        } finally {
          capture = undefined;
        }
      },
      checkpoint() {
        return staged ? { submission: staged } : { journal };
      },
      async restore(checkpoint) {
        if (!interactive || !checkpoint) throw new BrowserError("Missing browser recovery state.", 410);
        if (checkpoint.submission) {
          const { source, method, body, headers } = checkpoint.submission;
          staged = stageIntake(source, intakeUrl.href, method, body, headers);
          if (!staged) throw new BrowserError("The approved request could not be restored.", 410);
          staged.source = source;
          return;
        }
        for (const step of checkpoint.journal) {
          if (step.action === "open") await open(step.url, step.digest);
          else if (step.action === "type") await tools.type(step.selector, step.text);
          else if (step.action === "interact") {
            await read();
            const result = await tools.interact(step.id, step.value, step.identity);
            if (result.blocked || result.approval) {
              throw new BrowserError("A draft action changed while the job was paused.", 410);
            }
          }
        }
        return document ? read() : undefined;
      },
      async submit() {
        if (!interactive || !staged) throw new BrowserError("No browser submission is waiting.", 409);
        const submission = staged;
        staged = undefined;
        const response = await send(intakeUrl, Date.now() + 25_000, submission);
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return { status: "blocked", result: "DPA Help Center returned HTTP " + response.statusCode + " after the submission attempt." };
        }
        let result;
        try { result = JSON.parse(response.body); } catch { /* Require an application receipt. */ }
        const accepted = submission.method === "PUT"
          ? result?.route === "repeat_buyer_review"
          : result?.ok === true;
        if (!accepted || result.lead_id !== submission.leadId) {
          return { status: "blocked", result: "DPA Help Center did not confirm the submission. Check PrepHub before retrying." };
        }
        return { status: "complete", result: "DPA Help Center confirmed the eligibility form submission." };
      },
      async screenshot() {
        if (!document) throw new BrowserError("Open a page first.");
        return { mime: "image/jpeg", base64: (await page.screenshot({ type: "jpeg", quality: 75 })).toString("base64") };
      },
      close: () => context.close(),
    };
    return tools;
  } catch (error) {
    await context.close();
    throw error;
  }
}
