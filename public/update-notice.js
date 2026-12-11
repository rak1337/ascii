// update-notice.js: keeps open pages on the latest deploy.
// Each build stamps <meta name="app-build"> into its HTML and writes /version.json.
// On load, on return to the tab and every 5 minutes this compares the two:
// - a page that is already stale when it loads (cache, back/forward) refreshes itself once;
// - a page that goes stale while open shows a small bar with "Refresh".
// Refresh clears the browser's Cache Storage and service workers for this site and reloads
// from the network. No dependencies, no cookies, nothing sent anywhere.
(() => {
  const EVERY = 5 * 60 * 1000;
  const meta = document.querySelector('meta[name="app-build"]');
  const mine = meta ? meta.content : null;
  let shown = false;

  const latest = () =>
    fetch("/version.json?t=" + Date.now(), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);

  const hardRefresh = async (build) => {
    try {
      if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
      if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      await fetch(location.href, { cache: "reload" });
    } catch {}
    const u = new URL(location.href);
    u.searchParams.set("v", build || Date.now());
    location.replace(u.toString());
  };

  const bar = (v) => {
    if (shown) return;
    shown = true;
    const el = document.createElement("div");
    el.setAttribute("role", "status");
    el.style.cssText =
      "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483647;" +
      "display:flex;gap:14px;align-items:center;padding:10px 12px 10px 16px;border-radius:999px;" +
      "background:#111;color:#f3f3f3;border:1px solid #2c2c2c;font:14px/1.3 system-ui,sans-serif;" +
      "box-shadow:0 8px 30px rgba(0,0,0,.35);max-width:calc(100vw - 32px)";
    const t = document.createElement("span");
    t.textContent = (v && v.version ? "Version " + v.version : "A new version") + " is live.";
    const go = document.createElement("button");
    go.type = "button";
    go.textContent = "Refresh";
    go.style.cssText = "font:inherit;font-weight:600;padding:7px 14px;border-radius:999px;border:0;background:#f3f3f3;color:#111;cursor:pointer";
    go.onclick = () => hardRefresh(v && v.build);
    const x = document.createElement("button");
    x.type = "button";
    x.setAttribute("aria-label", "Dismiss");
    x.textContent = "×";
    x.style.cssText = "font:18px/1 system-ui;background:none;border:0;color:#999;cursor:pointer;padding:0 4px";
    x.onclick = () => el.remove();
    el.append(t, go, x);
    document.body.appendChild(el);
  };

  let base = mine;
  const check = async (onLoad) => {
    const v = await latest();
    if (!v || !v.build) return;
    if (!base) { base = v.build; return; }
    if (v.build === base) return;
    const key = "update-notice:" + v.build;
    if (onLoad && !sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, "1");
      hardRefresh(v.build);
    } else bar(v);
  };

  check(true);
  addEventListener("pageshow", (e) => { if (e.persisted) check(true); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(false); });
  setInterval(() => check(false), EVERY);
})();
