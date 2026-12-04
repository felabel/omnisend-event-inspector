import { analyze, formatTime, isObject } from "../lib/lint.js";

const STORE_PREFIX = "tab:";
const app = document.getElementById("app");
const toast = document.getElementById("toast");

const ui = {
  tab: "events",
  expanded: new Set(),
  tabId: null,
  windowId: null,
  state: null,
  analysis: null,
  frame: null,
};

const ICONS = {
  page: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  product: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.6l2.4 12.2a1.5 1.5 0 0 0 1.5 1.2h8.7a1.5 1.5 0 0 0 1.5-1.1L21 8H6.2"/>',
  remove: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.6l2.4 12.2a1.5 1.5 0 0 0 1.5 1.2h8.7a1.5 1.5 0 0 0 1.5-1.1L21 8H6.2"/><path d="M11 11.5h6"/>',
  checkout: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19M6.5 15h4"/>',
  purchase: '<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="m9 11 2 2 4-4"/>',
  identify: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  config: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
  custom: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  network: '<path d="M4 12h4l3 7 3-14 3 7h3"/>',
};

const svg = (body, className = "") =>
  `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const CHEVRON = svg('<path d="m6 9 6 6 6-6"/>', "chevron");
const COPY = svg('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>');

const escText = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (value) => escText(value).replace(/"/g, "&quot;");

function highlightJson(value) {
  const json = JSON.stringify(value, null, 2) ?? "undefined";
  const pattern = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let html = "";
  let last = 0;
  for (const match of json.matchAll(pattern)) {
    html += escText(json.slice(last, match.index));
    const [token, string, colon, literal] = match;
    if (string) html += colon ? `<span class="j-key">${escText(string)}</span>${colon}` : `<span class="j-str">${escText(string)}</span>`;
    else if (literal) html += `<span class="j-lit">${token}</span>`;
    else html += `<span class="j-num">${token}</span>`;
    last = match.index + token.length;
  }
  return html + escText(json.slice(last));
}

function pathOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.pathname + parsed.search;
  } catch {
    return url ?? "";
  }
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url ?? "";
  }
}

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function formatMoney(value, currency) {
  if (typeof value !== "number") return null;
  try {
    return currency ? new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value) : String(value);
  } catch {
    return `${currency ?? ""} ${value}`.trim();
  }
}

function summarize(event) {
  const payload = event.payload;
  if (event.type === "identify" && isObject(payload)) return [payload.email, payload.phone].filter(Boolean).join(" · ");
  if (event.type === "config") return typeof payload === "string" ? payload : "";
  const props = payload?.properties;
  if (!isObject(props)) return "";
  if (event.kind === "product" && isObject(props.product)) return props.product.title ?? props.product.id ?? "";
  const parts = [];
  const money = formatMoney(props.value, props.currency);
  if (money) parts.push(money);
  if (Array.isArray(props.lineItems)) parts.push(plural(props.lineItems.length, "item"));
  if (props.orderID) parts.push(`Order ${props.orderID}`);
  return parts.join(" · ");
}

const worstSeverity = (issues) =>
  issues.some((issue) => issue.severity === "error")
    ? "error"
    : issues.some((issue) => issue.severity === "warning")
      ? "warning"
      : issues.length
        ? "info"
        : null;

function renderIssueList(issues) {
  if (!issues.length) return "";
  return `<ul class="issue-list">${issues
    .map(
      (issue) =>
        `<li class="sev-${issue.severity}"><span class="sev-dot"></span><span>${escText(issue.message)}${
          issue.path ? ` <code>${escText(issue.path)}</code>` : ""
        }</span></li>`
    )
    .join("")}</ul>`;
}

function renderEvent(event) {
  const open = ui.expanded.has(event.id);
  const severity = worstSeverity(event.issues);
  const problems = event.issues.filter((issue) => issue.severity !== "info");
  const headline = problems[0];
  const extra = problems.length - 1;
  const subline = headline
    ? `<span class="event-note sev-${headline.severity}">${escText(headline.message)}${extra > 0 ? ` <span class="more">+${extra} more</span>` : ""}</span>`
    : summarize(event)
      ? `<span class="event-note">${escText(summarize(event))}</span>`
      : "";

  return `<article class="card event${open ? " open" : ""}${severity ? ` has-${severity}` : ""}" id="event-${escAttr(event.id)}">
    <button class="event-head" data-toggle="${escAttr(event.id)}" aria-expanded="${open}">
      <span class="event-icon kind-${event.kind}">${svg(ICONS[event.kind] ?? ICONS.custom)}</span>
      <span class="event-text">
        <span class="event-label">${escText(event.label)}</span>
        <span class="event-name">${escText(event.name || "(no name)")}${event.queued ? " · queued" : ""}</span>
        ${subline}
      </span>
      <span class="event-time">${formatTime(event.ts)}</span>
      ${CHEVRON}
    </button>
    ${
      open
        ? `<div class="event-body">
            ${renderIssueList(event.issues)}
            <div class="body-head"><span class="eyebrow">Payload</span><button class="text-btn" data-copy-event="${escAttr(event.id)}">${COPY}Copy</button></div>
            <pre class="json">${highlightJson(event.payload)}</pre>
          </div>`
        : ""
    }
  </article>`;
}

function renderRequest(request) {
  const open = ui.expanded.has(request.id);
  const status = request.error ? "Failed" : request.statusCode ?? "…";
  const statusClass = request.error || request.statusCode >= 400 ? "bad" : request.statusCode ? "ok" : "pending";
  let url;
  try {
    url = new URL(request.url);
  } catch {
    url = null;
  }

  return `<article class="card event${open ? " open" : ""}${request.issues.length ? " has-error" : ""}" id="request-${escAttr(request.id)}">
    <button class="event-head" data-toggle="${escAttr(request.id)}" aria-expanded="${open}">
      <span class="event-icon kind-network">${svg(ICONS.network)}</span>
      <span class="event-text">
        <span class="event-label">${escText(url ? url.pathname : request.url)}</span>
        <span class="event-name">${escText(request.method)} · ${escText(url ? url.host : "")} · ${escText(request.type ?? "")}</span>
        ${request.issues[0] ? `<span class="event-note sev-error">${escText(request.issues[0].message)}</span>` : ""}
      </span>
      <span class="status-chip ${statusClass}">${escText(status)}</span>
      ${CHEVRON}
    </button>
    ${
      open
        ? `<div class="event-body">
            <div class="body-head"><span class="eyebrow">URL</span></div>
            <pre class="json wrap">${escText(request.url)}</pre>
            ${request.params ? `<div class="body-head"><span class="eyebrow">Query</span></div><pre class="json">${highlightJson(request.params)}</pre>` : ""}
            ${request.body ? `<div class="body-head"><span class="eyebrow">Body</span></div><pre class="json">${highlightJson(request.body)}</pre>` : ""}
            <p class="muted small">${formatTime(request.ts)}${request.fromCache ? " · from cache" : ""}</p>
          </div>`
        : ""
    }
  </article>`;
}

function pageDivider(page, isCurrent) {
  return `<div class="page-divider">${isCurrent ? "Current page" : "Earlier page"} · ${escText(pathOf(page.url))} · ${formatTime(page.ts)}${
    page.spa ? ' <span class="pill">in-app</span>' : ""
  }</div>`;
}

function renderEvents(analysis) {
  const pages = [...analysis.pages].reverse();
  return pages
    .map((page, index) => {
      const events = [...page.events].reverse();
      const body = events.length
        ? events.map(renderEvent).join("")
        : `<p class="empty-line">No Omnisend calls on this page.</p>`;
      return pageDivider(page, index === 0) + body;
    })
    .join("");
}

function renderNetwork(analysis) {
  const pages = [...analysis.pages].reverse();
  const total = pages.reduce((sum, page) => sum + page.requests.length, 0);
  if (!total) {
    return `<p class="empty-line">No requests to Omnisend yet. If events show up but no requests do, the Omnisend script may not be loading, or something is blocking it.</p>`;
  }
  return pages
    .filter((page) => page.requests.length)
    .map((page, index) => pageDivider(page, index === 0 && page === analysis.pages.at(-1)) + [...page.requests].reverse().map(renderRequest).join(""))
    .join("");
}

function renderIssues(analysis) {
  const issues = [...analysis.issues].filter((issue) => issue.severity !== "info" || issue.eventId).reverse();
  if (!issues.length) return `<p class="empty-line">No issues found.</p>`;
  const order = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity] || b.ts - a.ts);
  return issues
    .map(
      (issue) => `<button class="card issue sev-${issue.severity}" ${
        issue.eventId ? `data-goto-event="${escAttr(issue.eventId)}"` : issue.requestId ? `data-goto-request="${escAttr(issue.requestId)}"` : ""
      }>
        <span class="sev-dot"></span>
        <span class="issue-text">
          <span>${escText(issue.message)}</span>
          ${issue.path ? `<code>${escText(issue.path)}</code>` : ""}
          <span class="muted small">${escText(issue.eventLabel ?? "Page")} · ${escText(pathOf(issue.pageUrl))} · ${formatTime(issue.ts)}</span>
        </span>
      </button>`
    )
    .join("");
}

function renderEmpty() {
  return `<section class="empty">
    <div class="empty-icon">${svg(ICONS.network)}</div>
    <h2>Nothing captured on this tab yet</h2>
    <p>Reload the page with this panel open. Pages that were already open when the extension was installed or updated need a reload before events can be captured.</p>
  </section>`;
}

function statusLine(page) {
  if (!page?.detected) return `<p class="status none"><span class="dot"></span>Omnisend not detected on this page</p>`;
  if (page.problemCount) return `<p class="status warn"><span class="dot"></span>${plural(page.problemCount, "issue")} on this page</p>`;
  return `<p class="status ok"><span class="dot"></span>No issues on this page</p>`;
}

function render() {
  ui.frame = null;
  const analysis = analyze(ui.state);
  ui.analysis = analysis;
  const current = analysis.pages.at(-1);
  const detectedAnywhere = analysis.pages.some((page) => page.detected);
  const networkCount = analysis.pages.reduce((sum, page) => sum + page.requests.length, 0);

  const header = `<header class="top">
    <div class="brand">
      <img src="../icons/icon-48.png" alt="" width="28" height="28" />
      <h1>Event Inspector</h1>
    </div>
    <div class="actions">
      <button class="icon-btn" data-action="export" title="Copy everything captured on this tab as JSON" aria-label="Copy all as JSON">{ }</button>
      <button class="icon-btn" data-action="clear" title="Clear history for this tab" aria-label="Clear history">${svg('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>')}</button>
    </div>
  </header>`;

  if (!current) {
    app.innerHTML = header + renderEmpty();
    return;
  }

  const tabs = [
    { id: "events", label: "Events", count: analysis.eventCount, accent: true },
    { id: "issues", label: "Issues", count: analysis.problemCount },
    { id: "network", label: "Network", count: networkCount },
  ];

  const content =
    ui.tab === "issues" ? renderIssues(analysis) : ui.tab === "network" ? renderNetwork(analysis) : renderEvents(analysis);

  app.innerHTML = `${header}
    <section class="site">
      <span class="site-dot${detectedAnywhere ? " on" : ""}"></span>
      <div>
        <div class="host">${escText(hostOf(analysis.origin ?? current.url))}</div>
        <div class="muted">History on this site · ${plural(analysis.pages.length, "page")} · since ${formatTime(analysis.startedAt)}</div>
      </div>
    </section>
    <main class="content">
      ${statusLine(current)}
      <div class="card brand-card">
        <div class="brand-row">
          <span class="eyebrow">Omnisend brand</span>
          <span class="muted">${analysis.brandIds.length ? `${plural(analysis.brandIds.length, "brand")} detected` : "None detected"}</span>
        </div>
        ${
          analysis.brandIds.length
            ? analysis.brandIds
                .map(
                  (id) => `<div class="brand-row"><code class="brand-id">${escText(id)}</code>
                    <button class="icon-btn" data-copy="${escAttr(id)}" title="Copy brand ID" aria-label="Copy brand ID">${COPY}</button></div>`
                )
                .join("")
            : `<p class="muted small">No brandID push or brand parameter seen yet.</p>`
        }
      </div>
      <nav class="tabs" role="tablist">
        ${tabs
          .map(
            (tab) => `<button role="tab" class="tab${ui.tab === tab.id ? " active" : ""}" data-tab="${tab.id}" aria-selected="${ui.tab === tab.id}">
              ${tab.label}<span class="count${tab.accent && tab.count ? " accent" : ""}">${tab.count}</span>
            </button>`
          )
          .join("")}
      </nav>
      <div class="list">${content}</div>
    </main>`;
}

const scheduleRender = () => {
  if (ui.frame) return;
  ui.frame = requestAnimationFrame(render);
};

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 1400);
}

async function copy(text, message = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(message);
  } catch {
    showToast("Couldn't copy");
  }
}

function findEvent(id) {
  for (const page of ui.analysis?.pages ?? []) {
    const event = page.events.find((entry) => entry.id === id);
    if (event) return event;
  }
  return null;
}

function goTo(tab, id, prefix) {
  ui.tab = tab;
  ui.expanded.add(id);
  render();
  document.getElementById(`${prefix}-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
}

app.addEventListener("click", (event) => {
  const target = event.target.closest("button");
  if (!target) return;
  const { dataset } = target;

  if (dataset.toggle) {
    if (ui.expanded.has(dataset.toggle)) ui.expanded.delete(dataset.toggle);
    else ui.expanded.add(dataset.toggle);
    render();
  } else if (dataset.tab) {
    ui.tab = dataset.tab;
    render();
  } else if (dataset.copy) {
    copy(dataset.copy, "Brand ID copied");
  } else if (dataset.copyEvent) {
    copy(JSON.stringify(findEvent(dataset.copyEvent)?.payload ?? null, null, 2), "Payload copied");
  } else if (dataset.gotoEvent) {
    goTo("events", dataset.gotoEvent, "event");
  } else if (dataset.gotoRequest) {
    goTo("network", dataset.gotoRequest, "request");
  } else if (dataset.action === "export") {
    copy(JSON.stringify(ui.state ?? {}, null, 2), "All data copied as JSON");
  } else if (dataset.action === "clear" && ui.tabId != null) {
    ui.expanded.clear();
    chrome.runtime.sendMessage({ type: "clear", tabId: ui.tabId }).catch(() => {});
  }
});

async function loadState() {
  if (ui.tabId == null) {
    ui.state = null;
    return scheduleRender();
  }
  const key = STORE_PREFIX + ui.tabId;
  const stored = await chrome.storage.session.get(key);
  ui.state = stored[key] ?? null;
  scheduleRender();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "session" || ui.tabId == null) return;
  const change = changes[STORE_PREFIX + ui.tabId];
  if (!change) return;
  ui.state = change.newValue ?? null;
  scheduleRender();
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (ui.windowId != null && windowId !== ui.windowId) return;
  ui.tabId = tabId;
  ui.expanded.clear();
  loadState();
});

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  ui.tabId = tab?.id ?? null;
  ui.windowId = tab?.windowId ?? null;
  await loadState();
})();
