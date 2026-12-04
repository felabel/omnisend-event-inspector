import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, normalizeCall } from "../extension/lib/lint.js";

let clock = 1_700_000_000_000;
let ids = 0;
const call = (method, args, extra = {}) => ({ id: `c${++ids}`, ts: (clock += 1000), method, args, ...extra });
const push = (item) => call("push", [item]);
const page = (calls, extra = {}) => ({ id: `p${++ids}`, url: "https://blaze.bumpa.xyz/", ts: clock, spa: false, calls, requests: [], ...extra });
const state = (pages) => ({ origin: "https://blaze.bumpa.xyz", startedAt: clock, pages });

const lineItem = {
  productID: "42",
  productTitle: "Red Dress",
  productPrice: 15000,
  productQuantity: 1,
  productURL: "https://blaze.bumpa.xyz/product/red-dress/42",
};

const cartProps = (extra = {}) => ({
  abandonedCheckoutURL: "https://blaze.bumpa.xyz/checkout",
  currency: "NGN",
  lineItems: [lineItem],
  value: 15000,
  ...extra,
});

const messages = (event) => event.issues.map((issue) => `${issue.severity}: ${issue.message}`);
const problems = (event) => event.issues.filter((issue) => issue.severity !== "info");

test("a clean bumpa-themes flow produces no problems", () => {
  const result = analyze(
    state([
      page([
        push(["brandID", "abc123"]),
        push(["track", "viewed product", {
          origin: "api",
          eventVersion: "v4",
          properties: { product: { id: "42", currency: "NGN", price: 1500000, title: "Red Dress", url: "https://blaze.bumpa.xyz/product/red-dress/42", status: "inStock" } },
        }]),
        push(["track", "added product to cart", { origin: "api", eventVersion: "", properties: { ...cartProps(), addedItem: lineItem } }]),
        call("identifyContact", [{ email: "ada@example.com", phone: "+2348012345678" }]),
        push(["track", "started checkout", { origin: "api", eventVersion: "", properties: cartProps() }]),
        push(["track", "purchase successful", { origin: "api", eventVersion: "", properties: { orderID: "9001", currency: "NGN", value: 15000, itemCount: 1 } }]),
      ]),
    ])
  );

  for (const event of result.pages[0].events) assert.deepEqual(problems(event), [], `${event.label}: ${messages(event)}`);
  assert.deepEqual(result.brandIds, ["abc123"]);
  assert.equal(result.eventCount, 5);
  assert.equal(result.problemCount, 0);
});

test("flags the Snap-style unreplaced email placeholder", () => {
  const result = analyze(state([page([push(["brandID", "b"]), call("identifyContact", [{ email: "_insert_user_email_" }])])]));
  const event = result.pages[0].events[1];
  assert.ok(messages(event).some((m) => m.includes('Unreplaced placeholder "_insert_user_email_"')), messages(event));
});

test("flags string prices, bad currency and missing line item fields", () => {
  const result = analyze(
    state([
      page([
        push(["brandID", "b"]),
        push(["track", "added product to cart", {
          properties: { currency: "naira", value: "15000", lineItems: [{ productID: "1" }], addedItem: { productID: "1" } },
        }]),
      ]),
    ])
  );
  const found = messages(result.pages[0].events[1]).join("\n");
  assert.match(found, /value should be a number/);
  assert.match(found, /currency should be a 3-letter ISO code/);
  assert.match(found, /missing productPrice/);
  assert.match(found, /missing productQuantity/);
});

test("v4 viewed product prices must be whole cents", () => {
  const result = analyze(
    state([page([push(["brandID", "b"]), push(["track", "viewed product", { eventVersion: "v4", properties: { product: { id: "1", currency: "NGN", price: 150.5 } } }])])])
  );
  assert.match(messages(result.pages[0].events[1]).join("\n"), /v4 expects price in cents/);
});

test("a purchase sent twice for the same order is an error", () => {
  const purchase = () => push(["track", "purchase successful", { properties: { orderID: "77", currency: "NGN", value: 10 } }]);
  const result = analyze(state([page([push(["brandID", "b"]), call("identifyContact", [{ email: "a@b.co" }]), purchase(), purchase()])]));
  const second = result.pages[0].events[3];
  assert.ok(second.issues.some((issue) => issue.severity === "error" && issue.message.includes("order 77")));
  assert.deepEqual(problems(result.pages[0].events[2]), []);
});

test("checkout without identifyContact is warned", () => {
  const result = analyze(state([page([push(["brandID", "b"]), push(["track", "started checkout", { properties: cartProps() }])])]));
  assert.match(messages(result.pages[0].events[1]).join("\n"), /No identifyContact/);
});

test("brandID carries across in-app navigation but not across full page loads", () => {
  const track = () => push(["track", "viewed product", { properties: { product: { id: "1", currency: "NGN", price: 1 } } }]);
  const result = analyze(state([page([push(["brandID", "b"])]), page([track()], { spa: true }), page([track()])]));
  assert.ok(!messages(result.pages[1].events[0]).some((m) => m.includes("brandID")));
  assert.ok(messages(result.pages[2].events[0]).some((m) => m.includes("brandID")));
});

test("brand IDs in request params count, and blocked requests are errors", () => {
  const result = analyze(
    state([
      page([push(["track", "$pageViewed"])], {
        requests: [{ id: "r1", ts: clock, url: "https://wt.omnisend.com/e?brandID=xyz", params: { brandID: "xyz" }, error: "net::ERR_BLOCKED_BY_CLIENT" }],
      }),
    ])
  );
  assert.deepEqual(result.brandIds, ["xyz"]);
  assert.match(result.pages[0].requests[0].issues[0].message, /ad blocker/);
  assert.deepEqual(problems(result.pages[0].events[0]), []);
});

test("NaN, undefined markers and the text 'undefined' are reported", () => {
  const result = analyze(
    state([page([push(["brandID", "b"]), push(["track", "custom thing", { properties: { a: "[NaN]", b: "[undefined]", c: "undefined" } }])])])
  );
  const issues = result.pages[0].events[1].issues;
  assert.ok(issues.some((i) => i.severity === "error" && i.path === "properties.a"));
  assert.ok(issues.some((i) => i.severity === "info" && i.path === "properties.b"));
  assert.ok(issues.some((i) => i.severity === "warning" && i.path === "properties.c"));
});

test("normalizes the different call shapes", () => {
  assert.equal(normalizeCall({ method: "track", args: ["started checkout", {}] }).kind, "checkout");
  assert.equal(normalizeCall({ method: "push", args: [["track", "$productViewed", {}]] }).kind, "product");
  assert.equal(normalizeCall({ method: "push", args: [["identifyContact", { email: "a@b.co" }]] }).type, "identify");
  assert.equal(normalizeCall({ method: "push", args: [["brandID", "x"]] }).type, "config");
  assert.equal(normalizeCall({ method: "push", args: [{ not: "array" }] }).label, "Unrecognised push");
});

test("empty state analyzes cleanly", () => {
  assert.deepEqual(analyze(null).pages, []);
});
