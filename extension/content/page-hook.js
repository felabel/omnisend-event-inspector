(() => {
  if (window.__omnisendInspectorInstalled) return;
  Object.defineProperty(window, "__omnisendInspectorInstalled", { value: true });

  const SOURCE = "omnisend-inspector";
  const HOOKED = Symbol("omnisendInspectorHooked");
  const METHODS = ["push", "identifyContact", "track"];
  const reportedItems = new WeakSet();
  let depth = 0;

  const replacer = (seen) => (_key, value) => {
    if (value === undefined) return "[undefined]";
    if (typeof value === "function") return "[function]";
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "number" && !Number.isFinite(value)) return `[${value}]`;
    if (seen && value && typeof value === "object") {
      if (seen.has(value)) return "[circular]";
      seen.add(value);
    }
    return value;
  };

  const safeClone = (value) => {
    try {
      return JSON.parse(JSON.stringify(value, replacer(null)));
    } catch {
      try {
        return JSON.parse(JSON.stringify(value, replacer(new WeakSet())));
      } catch {
        return String(value);
      }
    }
  };

  const post = (data) => window.postMessage({ source: SOURCE, ...data }, "*");

  const report = (method, args, extra = {}) =>
    post({ kind: "call", method, args: safeClone(args), ts: Date.now(), ...extra });

  const reportPushItem = (item, extra) => {
    if (item && typeof item === "object") {
      if (reportedItems.has(item)) return;
      reportedItems.add(item);
    }
    report("push", [item], extra);
  };

  const wrap = (name, fn) => {
    if (typeof fn !== "function" || fn[HOOKED]) return fn;
    const wrapped = function (...args) {
      if (depth === 0) {
        if (name === "push") args.forEach((item) => reportPushItem(item));
        else report(name, args);
      }
      depth += 1;
      try {
        return fn.apply(this, args);
      } finally {
        depth -= 1;
      }
    };
    wrapped[HOOKED] = true;
    return wrapped;
  };

  const hookObject = (target) => {
    if (!target || (typeof target !== "object" && typeof target !== "function")) return;
    if (target[HOOKED]) return;
    try {
      Object.defineProperty(target, HOOKED, { value: true });
    } catch {
      return;
    }

    for (const name of METHODS) {
      const enumerable = Object.prototype.propertyIsEnumerable.call(target, name);
      let wrapped = wrap(name, target[name]);
      try {
        Object.defineProperty(target, name, {
          configurable: true,
          enumerable,
          get: () => wrapped,
          set: (fn) => {
            wrapped = wrap(name, fn);
          },
        });
      } catch {}
    }
  };

  let current = window.omnisend;
  if (current !== undefined) {
    hookObject(current);
    if (Array.isArray(current)) current.forEach((item) => reportPushItem(item, { queued: true }));
  }

  try {
    Object.defineProperty(window, "omnisend", {
      configurable: true,
      enumerable: true,
      get: () => current,
      set: (value) => {
        current = value;
        hookObject(value);
      },
    });
  } catch {}

  let lastPathname = location.pathname;
  const notifyNavigation = () => {
    if (location.pathname === lastPathname) return;
    lastPathname = location.pathname;
    post({ kind: "navigate", url: location.href, ts: Date.now() });
  };

  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      notifyNavigation();
      return result;
    };
  }
  window.addEventListener("popstate", notifyNavigation);
})();
