import { lookup } from "node:dns/promises";
import { get } from "node:https";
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

async function getPublic(url, deadline) {
  const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
  const addresses = await lookup(url.hostname, { family: 4, all: true });
  if (!addresses.length || addresses.some(result => blocked.check(result.address))) {
    throw new BrowserError("Destination has no permitted public IPv4 address.", 403);
  }

  // Pin the checked address while retaining the original Host header and TLS identity.
  return new Promise((resolve, reject) => {
    get({
      host: addresses[0].address,
      servername: url.hostname,
      path: url.pathname + url.search,
      headers: { host: url.hostname, "user-agent": "Mozilla/5.0", accept: "*/*" },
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
  });
}

async function loadDocument(value) {
  let url = checkPage(value);
  const deadline = Date.now() + 12_000;
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    const response = await getPublic(url, deadline);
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

export async function createPage(browser) {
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
              "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src https: 'unsafe-inline'; img-src https: data:; font-src https: data:; base-uri 'none'; form-action 'none'; frame-src 'none'; sandbox allow-scripts",
            },
          });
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
          const response = await getPublic(address(url), Date.now() + 4_000);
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

    async function open(url) {
      const loaded = await loadDocument(url);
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
      return { url: document.url.href, title: await page.title() };
    }

    async function read() {
      if (!document) throw new BrowserError("Open a page first.");
      const headline = await page.locator("h1:visible").first().innerText({ timeout: 1000 }).catch(() => "");
      const links = await page.locator("a[href]:visible").evaluateAll(anchors =>
        anchors.slice(0, 60).map(anchor => ({ text: anchor.innerText.trim(), url: anchor.getAttribute("href") })));
      return {
        url: document.url.href,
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

    return {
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
        return { edited: true };
      },
      async screenshot() {
        if (!document) throw new BrowserError("Open a page first.");
        return { mime: "image/jpeg", base64: (await page.screenshot({ type: "jpeg", quality: 75 })).toString("base64") };
      },
      close: () => context.close(),
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}
