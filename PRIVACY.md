# Privacy Policy: Event Inspector for Omnisend

_Last updated: 3 December 2026_

Event Inspector for Omnisend is a developer tool. It shows the Omnisend tracking calls and Omnisend network requests made by the web page in your current tab, so you can check that a store's integration works.

## What the extension reads

- Calls the page makes to `window.omnisend` (`push`, `track`, `identifyContact`) and their arguments. These can include contact details the page itself sends to Omnisend, such as an email address or phone number.
- Requests the page sends to Omnisend domains (`omnisend.com`, `omnisendlink.com`, `omnisnippet1.com`, `omnisrc.com`, `soundestlink.com`, `soundest.net`): URL, query parameters, request body and response status.
- The URL of the page, so events can be grouped by page.

## Where that data goes

Nowhere. Captured data is kept in `chrome.storage.session`, which lives only in your browser's memory. It is cleared when you close the tab, press Clear, or close the browser.

The extension makes no network requests of its own. It has no analytics, no tracking, no accounts and no remote servers. Nothing is sold or shared.

## Permissions

- **Content scripts on http/https pages**: stores run on their own domains, so the extension has to be able to watch `window.omnisend` on any site. It reads nothing else on the page.
- **webRequest + host permissions**: Chrome only reports a request to an extension that has access to both the page and the destination, so access covers all sites. The extension only listens for requests to the Omnisend domains above, and it cannot change any request.
- **storage**: keeps captured events in session memory while the panel is open.
- **sidePanel**: shows the inspector next to the page.

## Contact

Questions: felicity.extensions@gmail.com
