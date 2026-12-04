import { analyze } from "./lib/lint.js";

const STORE_PREFIX = "tab:";
const MAX_PAGES = 30;
const MAX_ENTRIES_PER_PAGE = 300;
const MAX_BODY_LENGTH = 5000;
const OMNISEND_URLS = [
  "*://*.omnisend.com/*",
  "*://*.omnisendlink.com/*",
  "*://*.omnisnippet1.com/*",
  "*://*.omnisrc.com/*",
  "*://*.soundestlink.com/*",
  "*://*.soundest.net/*",
];

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

const cache = new Map();
let queue = Promise.resolve();

const serial = (task) => {
  queue = queue.then(task).catch((error) => console.error("[omnisend-inspector]", error));
  return queue;
};

const storageKey = (tabId) => `${STORE_PREFIX}${tabId}`;

const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

async function load(tabId) {
  if (cache.has(tabId)) return cache.get(tabId);
  const key = storageKey(tabId);
  const stored = await chrome.storage.session.get(key);
  const state = stored[key] ?? null;
  cache.set(tabId, state);
  return state;
}

async function save(tabId, state) {
  cache.set(tabId, state);
  if (state) await chrome.storage.session.set({ [storageKey(tabId)]: state });
  else await chrome.storage.session.remove(storageKey(tabId));
  updateBadge(tabId, state);
}

function updateBadge(tabId, state) {
  const page = analyze(state).pages.at(-1);
  const count = page?.eventCount ?? 0;
  chrome.action.setBadgeText({ tabId, text: count ? String(count) : "" }).catch(() => {});
  chrome.action
    .setBadgeBackgroundColor({ tabId, color: page?.problemCount ? "#B45309" : "#15803D" })
    .catch(() => {});
}

const createState = (url, ts) => ({ origin: originOf(url), startedAt: ts, pages: [] });

function addPage(state, url, ts, spa) {
  state.pages.push({ id: crypto.randomUUID(), url, ts, spa: Boolean(spa), calls: [], requests: [] });
  if (state.pages.length > MAX_PAGES) state.pages.splice(0, state.pages.length - MAX_PAGES);
}

function currentPage(state, url, ts) {
  if (!state.pages.length) addPage(state, url, ts, false);
  return state.pages.at(-1);
}

function pushCapped(list, item) {
  list.push(item);
  if (list.length > MAX_ENTRIES_PER_PAGE) list.splice(0, list.length - MAX_ENTRIES_PER_PAGE);
}

function parseText(text) {
  try {
    return JSON.parse(text);
  } catch {}
  if (/^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(text)) return Object.fromEntries(new URLSearchParams(text));
  return text.length > MAX_BODY_LENGTH ? `${text.slice(0, MAX_BODY_LENGTH)}…` : text;
}

function decodeBody(requestBody) {
  if (!requestBody) return null;
  if (requestBody.error) return { error: requestBody.error };
  if (requestBody.formData) return requestBody.formData;
  if (requestBody.raw?.length) {
    const decoder = new TextDecoder();
    const text = requestBody.raw.map((part) => (part.bytes ? decoder.decode(part.bytes, { stream: true }) : "")).join("");
    return text ? parseText(text) : null;
  }
  return null;
}

function queryParams(url) {
  try {
    const params = Object.fromEntries(new URL(url).searchParams);
    return Object.keys(params).length ? params : null;
  } catch {
    return null;
  }
}

function findRequest(state, requestId) {
  for (let index = state.pages.length - 1; index >= 0; index -= 1) {
    const match = state.pages[index].requests.find((request) => request.id === requestId);
    if (match) return match;
  }
  return null;
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id) return;

  if (sender.tab) {
    const tabId = sender.tab.id;
    if (sender.frameId !== 0) return;

    if (message.type === "page") {
      serial(async () => {
        let state = await load(tabId);
        if (!state || state.origin !== originOf(message.url)) state = createState(message.url, message.ts);
        addPage(state, message.url, message.ts, message.spa);
        await save(tabId, state);
      });
    }

    if (message.type === "call") {
      serial(async () => {
        const url = sender.url ?? sender.tab.url ?? "";
        const state = (await load(tabId)) ?? createState(url, message.call.ts);
        const page = currentPage(state, url, message.call.ts);
        pushCapped(page.calls, {
          id: crypto.randomUUID(),
          ts: message.call.ts,
          method: message.call.method,
          args: message.call.args,
          queued: Boolean(message.call.queued),
        });
        await save(tabId, state);
      });
    }
    return;
  }

  if (message.type === "clear" && typeof message.tabId === "number") {
    serial(async () => {
      const state = await load(message.tabId);
      const lastPage = state?.pages.at(-1);
      if (!state || !lastPage) return save(message.tabId, null);
      const fresh = createState(lastPage.url, Date.now());
      fresh.carriedBrandIds = analyze(state).brandIds;
      addPage(fresh, lastPage.url, Date.now(), true);
      await save(message.tabId, fresh);
    });
  }
});

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0 || details.type === "main_frame") return;
    const entry = {
      id: details.requestId,
      ts: Math.round(details.timeStamp),
      method: details.method,
      url: details.url,
      type: details.type,
      params: queryParams(details.url),
      body: decodeBody(details.requestBody),
      statusCode: null,
      error: null,
    };
    serial(async () => {
      const pageUrl = details.documentUrl ?? details.initiator ?? "";
      const state = (await load(details.tabId)) ?? createState(pageUrl, entry.ts);
      pushCapped(currentPage(state, pageUrl, entry.ts).requests, entry);
      await save(details.tabId, state);
    });
  },
  { urls: OMNISEND_URLS },
  ["requestBody"]
);

const finishRequest = (details, patch) => {
  if (details.tabId < 0) return;
  serial(async () => {
    const state = await load(details.tabId);
    const entry = state && findRequest(state, details.requestId);
    if (!entry) return;
    Object.assign(entry, patch);
    await save(details.tabId, state);
  });
};

chrome.webRequest.onCompleted.addListener(
  (details) => finishRequest(details, { statusCode: details.statusCode, fromCache: details.fromCache }),
  { urls: OMNISEND_URLS }
);

chrome.webRequest.onErrorOccurred.addListener((details) => finishRequest(details, { error: details.error }), {
  urls: OMNISEND_URLS,
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(async () => {
    cache.delete(tabId);
    await chrome.storage.session.remove(storageKey(tabId));
  });
});
