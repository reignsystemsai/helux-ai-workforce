# Browser service

Render private Docker service in Virginia. Use `browser/render.yaml` for a standalone Blueprint with automatic sync disabled, or create a Private Service named `browser` with the `browser` root directory, Docker runtime, and the settings in that file. The image and npm package use the same pinned Playwright version.

Use the owner-approved Standard 2 GB instance. Run one browser session or job at a time and check memory and sandbox startup on Render before expanding usage. Use the service's internal address with the matching per-agent key. Supply the existing OpenAI key as a Render secret and distribute each browser key only to its matching Render agent. Helix, Reign, and Millie run from the DPAHelpCenter repository. Reign accepts the existing `BROWSER_KEY_CODY` binding or `BROWSER_KEY_REIGN` when configured.

## API

Send `X-Browser-Agent: helix` (or `reign` or `millie`), `Authorization: Bearer <that agent's key>`, and `Content-Type: application/json` on POST requests. `cody` remains a compatibility alias for `reign`. Reign can read pages, follow approved links, and take screenshots.

| Endpoint | Body | Result |
| --- | --- | --- |
| `POST /v1/sessions` | `{}` | `sessionId`, which expires after 45 seconds idle |
| `POST /v1/actions` | `{"sessionId":"…","action":"open","target":"https://dpahelpcenter.com/"}` | The final URL and page title |
| `POST /v1/actions` | Session ID, action `click`, and a CSS selector as `target` | Opens a reviewed public link |
| `POST /v1/actions` | Session ID, action `type`, a CSS selector as `target`, and `text` | Fills a search field or local draft field |
| `POST /v1/actions` | Session ID and action `read`, `screenshot`, or `close` | Visible text and headline, a base64 JPEG, or session closure |
| `POST /v1/jobs` | `{"goal":"Open https://dpahelpcenter.com/ and report its headline."}` | OpenAI-driven job with a ten-step limit and a completion, owner review, or limit status |
| `GET /health` | Empty | Readiness after Chromium startup |

Retry a 429 with backoff. Close direct sessions when finished. Jobs close their session automatically.

## Site access and owner review

`BROWSER_PUBLIC_PAGES` contains the comma-separated HTTPS URLs Doug has authorized for read-only browsing. The default covers the two homepage addresses for DPA Help Center. Include targets for any permitted redirects. Chromium renders isolated snapshots. Inline JavaScript can render page content. Browser networking, external scripts, and form submissions are blocked. A restricted broker can load static assets from reviewed site origins. Click follows reviewed links and type edits a field in the snapshot. Forms, sign-in, purchases, messaging, publishing, and deleting are disabled.

The model returns an English `owner_review` result to the requesting agent for work that needs Doug. This service does not send approval texts or execute restricted actions after a reply. A caller can take the proposed action to the existing owner workflow for independent review.

## Render proof

On startup with `BROWSER_PROOF_ON_START=true`, Chromium opens DPA Help Center. Look for a `browser_proof_passed` entry containing the final URL and visible H1 in Render Logs. Check `browser_ready` separately. Confirm the job route from an authorized agent after its key and OpenAI configuration are in place.

### Helix browser jobs

Helix runs owner BROWSE jobs through `POST /v1/helix/jobs`. Configure the existing
private service and Helix with the same dedicated `BROWSER_CONTROL_KEY` (at least
32 random characters) and the existing `BROWSER_KEY_HELIX`. Set
`BROWSER_PRIVATE_URL` on Helix to the service's Render internal HTTP address.
The existing per-agent endpoint and browser credentials still work independently.

Helix waits in Supabase for an owner reply or approval. Chromium keeps the job
page isolated while it waits. The DPA intake traffic is captured as a single
prepared request. Only Helix's approval continuation can release it. The
browser records the approved submission attempt and its result with the job ID.
A Render restart discards any unsubmitted draft. A submission with an uncertain
receipt requires checking PrepHub before retrying.

The initial write integration covers the DPA Help Center eligibility form. Other
pages use the reviewed public-page allowlist. Unreviewed destinations or write
routes require manual handling.
