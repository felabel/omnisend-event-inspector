# Event Inspector for Omnisend

A Chrome extension that shows the Omnisend events a store sends as they fire, in a side panel next to the page. It works like the Meta, TikTok and Snap pixel helpers. As of December 2026 there is no Omnisend equivalent on the Chrome Web Store.

## Install locally

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `extension/` folder.
4. Pin the extension, open a store, and click the icon to open the side panel.
5. Reload the store page. Tabs that were already open before installing need a reload.

After changing code, click the reload icon on the extension card, then reload the store tab.

## What it shows

- **Site and brand**: the store, how many pages are in this tab's history, and the Omnisend brand ID taken from `["brandID", …]` pushes or request parameters.
- **Events**: every `omnisend.push(...)`, `omnisend.track(...)` and `omnisend.identifyContact(...)` call, grouped by page, newest first. Next.js-style in-app navigation starts a new group, marked "in-app".
- **Issues**: everything the checks below found, errors first. Click one to jump to its event.
- **Network**: requests to Omnisend domains with status, query and body. Failed requests are flagged, including ad-blocker blocks.
- **{ }** copies everything captured on the tab as JSON, which is useful for bug reports. The bin icon clears the tab's history.

The icon badge shows how many events fired on the current page. It's green when the page has no issues and amber when it does.

## Checks

| Check | Severity |
|---|---|
| Unreplaced placeholders such as `_insert_user_email_`, `{{email}}`, `${value}` | warning |
| The text `"undefined"`, `"null"`, `"NaN"` sent as a value | warning |
| `NaN` / `Infinity` numbers | error |
| Prices, values and quantities sent as strings, negative amounts, fractional quantities | warning |
| Currency not a 3-letter ISO code | warning |
| Invalid email, or a phone number not in `+234…` format | warning |
| Relative URLs in `*URL` fields | warning |
| `viewed product` with `eventVersion: "v4"` where the price isn't in whole cents | warning |
| Cart and checkout events missing `lineItems`, `currency` or `value`, or line items missing `productID`, `productPrice` or `productQuantity` | warning |
| `added product to cart` without `addedItem` | warning |
| Purchase without `orderID` | error |
| Same purchase `orderID` sent twice | error |
| Same event with an identical payload sent twice | warning |
| Checkout or purchase with no `identifyContact` before it and no contact in the payload | warning |
| `track` sent before any `brandID` on the page | warning |
| `identifyContact` without an email or phone | error |
| Omnisend request failed or returned 4xx/5xx | error |

The field checks are tuned to the payloads that `bumpa-themes/storefront/utils/omnisend.ts` sends. Adjust them in `extension/lib/lint.js`.

## How it works

- `content/page-hook.js` runs in the page's own JavaScript world at `document_start`, before any store script. It puts a getter/setter on `window.omnisend`, so the queue array and any object the Omnisend launcher later swaps in both get their `push`, `track` and `identifyContact` wrapped. It also wraps `history.pushState`/`replaceState` to detect in-app navigation.
- `content/bridge.js` relays those calls to the background worker with `postMessage` → `chrome.runtime.sendMessage`.
- `background.js` keeps per-tab history in `chrome.storage.session`, watches Omnisend requests through `webRequest`, and sets the badge.
- `sidepanel/` renders the state and runs the checks in `lib/lint.js`.

## Develop

```bash
npm test          # lint rule tests (Node 18+)
npm run icons     # regenerate icons
npm run zip       # build dist/omnisend-event-inspector.zip for the Web Store
```

`test/demo.html` is a page with a fake Omnisend snippet. Open it in Chrome with the extension loaded to try the panel without a real store.

## Not verified yet

- **Omnisend's network endpoints.** On blaze.bumpa.xyz (December 2026) the snippet loads from `omnisnippet1.com` and talks to `wt.omnisendlink.com` and `forms.soundestlink.com`. `OMNISEND_URLS` in `background.js` also includes `omnisend.com`, `omnisrc.com` and `soundest.net` in case they're used. If the Network tab misses something, add the domain there. `host_permissions` covers all sites because Chrome only shows a request to an extension that also has access to the page that made it.
- **How the launcher replaces `window.omnisend`.** The hook handles both a kept queue and a swapped object, but it needs checking against the live snippet.

## Publishing to the Chrome Web Store

1. Register a developer account at https://chrome.google.com/webstore/devconsole. It costs a one-off $5. Use a company account if Bumpa will own it.
2. `npm run zip` and upload `dist/omnisend-event-inspector.zip`.
3. Listing assets: a 128×128 icon (already in `extension/icons`), at least one 1280×800 screenshot, and optionally a 440×280 promo tile.
4. Privacy: host `PRIVACY.md` at a public URL. In the privacy form, declare that the extension handles "personally identifiable information" (emails and phones in payloads), and that it is not sold, not transferred, and used only for the extension's single purpose.
5. Permission justifications to paste:
   - **Host access to all sites (content scripts)**: "Stores run on their own domains. The extension must observe `window.omnisend` calls on whatever store the developer is testing. It reads nothing else on the page."
   - **webRequest + Omnisend hosts**: "Shows requests sent to Omnisend so developers can confirm events were delivered. Limited to Omnisend domains."
   - **storage**: "Keeps captured events for the current browser session only."
   - **sidePanel**: "Shows the inspector next to the page."
6. Single purpose: "Debug Omnisend tracking events on web pages."

Review usually takes 1–7 days. Broad host access can make it slower.

**Naming.** "Event Inspector *for Omnisend*" describes compatibility without implying it's an official Omnisend product. Don't use Omnisend's logo unless they approve it.
