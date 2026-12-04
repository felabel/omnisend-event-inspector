(() => {
  const SOURCE = "omnisend-inspector";

  const send = (message) => {
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch {}
  };

  send({ type: "page", url: location.href, ts: Date.now(), spa: false });

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data?.source !== SOURCE) return;
    const { kind, source, ...data } = event.data;

    if (kind === "navigate") send({ type: "page", url: data.url, ts: data.ts, spa: true });
    else if (kind === "call") send({ type: "call", call: data });
  });
})();
