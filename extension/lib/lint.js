const PLACEHOLDER_PATTERNS = [
  /_insert_[a-z0-9_]*_/i,
  /\{\{[^}]*\}\}/,
  /\[\[[^\]]*\]\]/,
  /%%[^%]+%%/,
  /\$\{[^}]*\}/,
];
const BROKEN_TEXT = new Set(["undefined", "null", "nan", "infinity", "[object object]"]);
const NUMBER_KEY = /(price|value|amount|total|discount|quantity|qty|count)$/i;
const INTEGER_KEY = /(quantity|qty|count)$/i;
const CURRENCY_KEY = /currency(code)?$/i;
const EMAIL_KEY = /email$/i;
const PHONE_KEY = /phone(number)?$/i;
const URL_KEY = /url$/i;
const BRAND_KEY = /^brand_?id$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+[1-9]\d{6,14}$/;

const CATEGORIES = [
  { kind: "page", label: "Viewed page", test: /page.?view|viewed.?page/ },
  { kind: "product", label: "Viewed product", test: /product.?view|viewed.?product/ },
  { kind: "remove", label: "Removed from cart", test: /remov/ },
  { kind: "cart", label: "Added to cart", test: /add.*cart|cart.*add/ },
  { kind: "checkout", label: "Started checkout", test: /checkout/ },
  { kind: "purchase", label: "Purchase", test: /order|purchase|paid/ },
];

export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function formatTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleTimeString("en-GB", { hour12: false });
}

const humanize = (text) => {
  const clean = String(text ?? "").replace(/^\$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "Unnamed event";
};

const truncate = (text, max = 60) => (text.length > max ? `${text.slice(0, max)}…` : text);

function trackEvent(name, payload) {
  const normalizedName = typeof name === "string" ? name : "";
  const lower = normalizedName.toLowerCase().replace(/^\$/, "");
  const category = CATEGORIES.find((entry) => entry.test.test(lower));
  return {
    type: "track",
    name: normalizedName,
    kind: category?.kind ?? "custom",
    label: category?.label ?? humanize(normalizedName),
    payload,
  };
}

const identifyEvent = (payload) => ({
  type: "identify",
  name: "identifyContact",
  kind: "identify",
  label: "Identify contact",
  payload,
});

export function normalizeCall(call) {
  const args = Array.isArray(call?.args) ? call.args : [call?.args];

  if (call?.method === "identifyContact") return identifyEvent(args[0]);
  if (call?.method === "track") return trackEvent(args[0], args[1]);

  const item = args[0];
  if (Array.isArray(item)) {
    const [command, ...rest] = item;
    if (typeof command === "string" && BRAND_KEY.test(command)) {
      return { type: "config", name: "brandID", kind: "config", label: "Brand ID set", payload: rest[0] };
    }
    if (command === "track") return trackEvent(rest[0], rest[1]);
    if (command === "identifyContact") return identifyEvent(rest[0]);
    return {
      type: "other",
      name: String(command),
      kind: "config",
      label: humanize(command),
      payload: rest.length <= 1 ? rest[0] : rest,
    };
  }

  return { type: "other", name: "push", kind: "config", label: "Unrecognised push", payload: item };
}

function walk(value, path, key, visit) {
  visit(value, path, key);
  if (Array.isArray(value)) {
    value.forEach((child, index) => walk(child, `${path}[${index}]`, key, visit));
  } else if (isObject(value)) {
    for (const [childKey, child] of Object.entries(value)) {
      walk(child, path ? `${path}.${childKey}` : childKey, childKey, visit);
    }
  }
}

function checkFields(payload, add) {
  walk(payload, "", "", (value, path, key) => {
    if (typeof value === "string") {
      const text = value.trim();

      if (value === "[undefined]") return add("info", "Field is undefined, so it is dropped when sent", path);
      if (/^\[(NaN|Infinity|-Infinity)\]$/.test(value)) return add("error", `Field is ${value.slice(1, -1)}`, path);
      if (value === "[function]") return add("warning", "Field is a function, not a value", path);
      if (value === "[circular]") return add("warning", "Field refers back to itself", path);
      if (PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value))) {
        return add("warning", `Unreplaced placeholder "${truncate(text)}"`, path);
      }
      if (BROKEN_TEXT.has(text.toLowerCase())) return add("warning", `Value is the text "${text}"`, path);
      if (text === "") return key === "eventVersion" ? undefined : add("info", "Empty string", path);

      if (NUMBER_KEY.test(key)) add("warning", `${key} should be a number, but it is the string "${truncate(text, 20)}"`, path);
      if (CURRENCY_KEY.test(key) && !/^[A-Z]{3}$/.test(text)) add("warning", `${key} should be a 3-letter ISO code like NGN`, path);
      if (EMAIL_KEY.test(key) && !EMAIL_RE.test(text)) add("warning", `"${truncate(text, 40)}" is not a valid email`, path);
      if (PHONE_KEY.test(key) && !PHONE_RE.test(text.replace(/[\s-]/g, ""))) {
        add("warning", `${key} should be in international format, like +2348012345678`, path);
      }
      if (URL_KEY.test(key) && !/^https?:\/\//i.test(text)) add("warning", `${key} should be an absolute URL`, path);
      return;
    }

    if (typeof value === "number" && key) {
      if (NUMBER_KEY.test(key) && value < 0) add("warning", `${key} is negative`, path);
      if (INTEGER_KEY.test(key) && !Number.isInteger(value)) add("warning", `${key} should be a whole number`, path);
    }
  });
}

function findContact(payload) {
  let found = false;
  walk(payload, "", "", (value, _path, key) => {
    if (typeof value !== "string" || !value.trim()) return;
    if ((EMAIL_KEY.test(key) && EMAIL_RE.test(value.trim())) || PHONE_KEY.test(key)) found = true;
  });
  return found;
}

function findBrandIds(value) {
  const ids = [];
  walk(value, "", "", (child, _path, key) => {
    if (BRAND_KEY.test(key) && (typeof child === "string" || typeof child === "number") && String(child).trim()) {
      ids.push(String(child).trim());
    }
  });
  return ids;
}

function checkLineItems(items, add) {
  if (!Array.isArray(items) || !items.length) {
    add("warning", "No lineItems, so Omnisend can't show the products", "properties.lineItems");
    return;
  }
  items.forEach((item, index) => {
    for (const field of ["productID", "productPrice", "productQuantity"]) {
      if (item?.[field] === undefined || item?.[field] === "" || item?.[field] === "[undefined]") {
        add("warning", `Line item is missing ${field}`, `properties.lineItems[${index}].${field}`);
      }
    }
  });
}

function requireField(object, field, path, add, severity = "warning") {
  const value = object?.[field];
  if (value === undefined || value === null || value === "" || value === "[undefined]") {
    add(severity, `Missing ${field}`, path);
  }
}

function checkShape(event, add) {
  const payload = event.payload;
  if (event.name.startsWith("$")) return;

  if (payload === undefined || payload === null) {
    if (event.kind !== "page") add("info", "No payload was sent with this event");
    return;
  }
  if (!isObject(payload)) {
    add("warning", "Payload should be an object");
    return;
  }

  const props = payload.properties;
  if (!isObject(props)) {
    add("warning", "Payload has no properties object", "properties");
    return;
  }

  if (event.kind === "product") {
    const product = props.product;
    if (!isObject(product)) {
      add("warning", "Missing properties.product", "properties.product");
      return;
    }
    requireField(product, "id", "properties.product.id", add);
    requireField(product, "currency", "properties.product.currency", add);
    requireField(product, "price", "properties.product.price", add);
    requireField(product, "url", "properties.product.url", add, "info");
    if (payload.eventVersion === "v4") {
      for (const field of ["price", "oldPrice"]) {
        if (typeof product[field] === "number" && !Number.isInteger(product[field])) {
          add("warning", `eventVersion v4 expects ${field} in cents as a whole number`, `properties.product.${field}`);
        }
      }
    }
  }

  if (event.kind === "cart" || event.kind === "checkout") {
    checkLineItems(props.lineItems, add);
    requireField(props, "currency", "properties.currency", add);
    requireField(props, "value", "properties.value", add);
  }

  if (event.kind === "cart" && !isObject(props.addedItem)) {
    add("warning", "Missing addedItem, so Omnisend can't tell which product was added", "properties.addedItem");
  }

  if (event.kind === "purchase") {
    requireField(props, "orderID", "properties.orderID", add, "error");
    requireField(props, "currency", "properties.currency", add);
    requireField(props, "value", "properties.value", add);
  }
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function analyzeRequest(request, brandIds) {
  const issues = [];
  if (request.error) {
    const blocked = /BLOCKED_BY_CLIENT/i.test(request.error);
    issues.push({
      severity: "error",
      message: `Request failed: ${request.error}${blocked ? " (usually an ad blocker)" : ""}`,
    });
  } else if (request.statusCode >= 400) {
    issues.push({ severity: "error", message: `Omnisend responded with ${request.statusCode}` });
  }

  const ids = [...findBrandIds(request.params ?? {}), ...findBrandIds(request.body ?? {})];
  ids.forEach((id) => brandIds.add(id));
  return { ...request, issues, brandIds: ids };
}

const isProblem = (issue) => issue.severity === "error" || issue.severity === "warning";

export function analyze(state) {
  const result = {
    origin: state?.origin ?? null,
    startedAt: state?.startedAt ?? null,
    pages: [],
    issues: [],
    brandIds: [],
    eventCount: 0,
    problemCount: 0,
  };
  if (!state?.pages?.length) return result;

  const brandIds = new Set(state.carriedBrandIds ?? []);
  const seenPayloads = new Map();
  const seenOrders = new Map();
  let identified = false;
  let documentHasBrand = brandIds.size > 0;

  for (const page of state.pages) {
    if (!page.spa) documentHasBrand = false;

    const requests = (page.requests ?? []).map((request) => analyzeRequest(request, brandIds));
    if (requests.some((request) => request.brandIds.length)) documentHasBrand = true;

    const events = (page.calls ?? []).map((call) => {
      const event = {
        ...normalizeCall(call),
        id: call.id,
        ts: call.ts,
        queued: Boolean(call.queued),
        pageId: page.id,
        issues: [],
      };
      const add = (severity, message, path = "") => event.issues.push({ severity, message, path });

      if (event.type === "config" && event.name === "brandID") {
        const id = typeof event.payload === "number" ? String(event.payload) : event.payload;
        if (typeof id === "string" && id.trim()) {
          brandIds.add(id.trim());
          documentHasBrand = true;
        } else {
          add("error", "brandID is empty or not a string");
        }
      }

      if (event.type === "identify") {
        if (!isObject(event.payload)) {
          add("error", "identifyContact needs an object with an email or phone");
        } else {
          checkFields(event.payload, add);
          if (!event.payload.email && !event.payload.phone) add("error", "identifyContact needs an email or phone");
          if (findContact(event.payload)) identified = true;
        }
      }

      if (event.type === "track") {
        if (!event.name) add("error", "track was called without an event name");
        if (!documentHasBrand) add("warning", "Sent before any brandID was set on this page");
        checkFields(event.payload, add);
        checkShape(event, add);

        if ((event.kind === "checkout" || event.kind === "purchase") && !identified && !findContact(event.payload)) {
          add(
            "warning",
            "No identifyContact before this event. Unless Omnisend already knows this shopper, it can't link the event to a contact."
          );
        }

        const orderID = event.kind === "purchase" ? event.payload?.properties?.orderID : undefined;
        if (orderID !== undefined && orderID !== null && orderID !== "") {
          const previous = seenOrders.get(String(orderID));
          if (previous) add("error", `Purchase for order ${orderID} was already sent at ${formatTime(previous.ts)}`);
          else seenOrders.set(String(orderID), event);
        } else if (event.kind !== "page") {
          const key = `${event.name}|${stableStringify(event.payload)}`;
          const previous = seenPayloads.get(key);
          if (previous) add("warning", `Same event with the same payload was already sent at ${formatTime(previous.ts)}`);
          else seenPayloads.set(key, event);
        }
      }

      if (event.type === "other" && event.label === "Unrecognised push") {
        add("info", "This push isn't a [command, ...args] array, so Omnisend will probably ignore it");
      }

      return event;
    });

    const pageIssues = [];
    if (!page.calls?.length && !requests.length) {
      pageIssues.push({ severity: "info", message: "No Omnisend activity on this page" });
    }

    const pageResult = { ...page, events, requests, issues: pageIssues };
    const allIssues = [
      ...pageIssues.map((issue) => ({ ...issue, ts: page.ts })),
      ...events.flatMap((event) =>
        event.issues.map((issue) => ({ ...issue, eventId: event.id, eventLabel: event.label, ts: event.ts }))
      ),
      ...requests.flatMap((request) =>
        request.issues.map((issue) => ({ ...issue, requestId: request.id, eventLabel: "Network request", ts: request.ts }))
      ),
    ].map((issue) => ({ ...issue, pageId: page.id, pageUrl: page.url }));

    pageResult.problemCount = allIssues.filter(isProblem).length;
    pageResult.eventCount = events.filter((event) => event.type === "track" || event.type === "identify").length;
    pageResult.detected = events.length > 0 || requests.length > 0;

    result.pages.push(pageResult);
    result.issues.push(...allIssues);
    result.eventCount += pageResult.eventCount;
  }

  result.brandIds = [...brandIds];
  result.problemCount = result.issues.filter(isProblem).length;
  return result;
}
