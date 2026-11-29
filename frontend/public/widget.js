/*! Pulse widget — embed the statement assistant into any web page with one line:
 *  <script src="https://YOUR-PULSE-HOST/widget.js" async></script>
 *  The page's origin must be listed in PULSE_EMBED_ORIGINS on the Pulse server. */
(function () {
  if (window.__pulseWidget) return;
  window.__pulseWidget = true;
  var script = document.currentScript;
  var origin = script ? new URL(script.src, location.href).origin : location.origin;
  var a = script && script.dataset.accent;
  var accent = a && /^#[0-9a-fA-F]{3,8}$/.test(a) ? a : "#1B2230"; // only plain hex colours are accepted

  var btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-label", "Відкрити Pulse — асистента виписки");
  btn.innerHTML = '<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M5 17h5l3-7 5 13 3-6h6" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  css(btn, { position: "fixed", right: "22px", bottom: "22px", width: "60px", height: "60px", borderRadius: "18px", border: "0",
    background: accent, cursor: "pointer", zIndex: 2147483646, boxShadow: "0 12px 30px -10px rgba(0,0,0,.45)",
    display: "grid", placeItems: "center" });

  var panel = document.createElement("div");
  css(panel, { position: "fixed", right: "22px", bottom: "94px", width: "min(400px, calc(100vw - 32px))",
    height: "min(680px, calc(100vh - 120px))", borderRadius: "24px", overflow: "hidden", zIndex: 2147483647,
    boxShadow: "0 30px 70px -20px rgba(0,0,0,.5)", display: "none", background: "#E9EDF2" });
  var frame = document.createElement("iframe");
  frame.title = "Pulse";
  frame.src = "about:blank";
  css(frame, { width: "100%", height: "100%", border: "0" });
  panel.appendChild(frame);

  var open = false;
  btn.addEventListener("click", function () {
    open = !open;
    if (open && frame.src === "about:blank") frame.src = origin + "/?embed=1#/agent";
    panel.style.display = open ? "block" : "none";
    btn.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && open) btn.click(); });

  function css(el, s) { for (var k in s) el.style[k] = s[k]; }
  function mount() { document.body.appendChild(panel); document.body.appendChild(btn); }
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
})();
