// Week page: mounts the wall, runs the countdown, and handles leaderboard votes.
(function () {
  var C = window.CONTEST || {};

  // ── bot check (Cloudflare Turnstile), only when a vote needs it ──
  var tsLoad = null;
  function loadTurnstile() {
    if (!C.turnstileSiteKey) return Promise.resolve(null);
    if (!tsLoad) {
      tsLoad = new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        s.async = true;
        s.onload = function () { resolve(window.turnstile); };
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }
    return tsLoad;
  }
  function getVoteToken() {
    if (!C.turnstileSiteKey) return Promise.resolve("dev");
    return loadTurnstile().then(function (ts) {
      return new Promise(function (resolve) {
        var box = document.createElement("div");
        box.className = "ts-float";
        box.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647";
        document.body.appendChild(box);
        ts.render(box, {
          sitekey: C.turnstileSiteKey,
          appearance: "interaction-only",
          callback: function (token) { resolve(token); setTimeout(function () { box.remove(); }, 300); },
          "error-callback": function () { resolve(null); box.remove(); },
        });
      });
    });
  }

  // ── countdown ──
  function tick() {
    document.querySelectorAll(".countdown[data-until]").forEach(function (el) {
      var left = Number(el.getAttribute("data-until")) - Date.now();
      if (left <= 0) { el.textContent = "Refresh to see results"; return; }
      var d = Math.floor(left / 864e5), h = Math.floor((left % 864e5) / 36e5), m = Math.floor((left % 36e5) / 6e4), s = Math.floor((left % 6e4) / 1e3);
      el.textContent = el.getAttribute("data-label") + " " + (d ? d + "d " : "") + h + "h " + m + "m" + (d ? "" : " " + s + "s");
    });
  }
  tick();
  setInterval(tick, 1000);

  // ── leaderboard votes ──
  var wallEl = document.getElementById("wall");
  function setButton(btn, votes, voted) {
    btn.classList.toggle("vote--on", voted);
    btn.setAttribute("aria-pressed", voted ? "true" : "false");
    btn.querySelector(".vote__n").textContent = votes;
  }
  function syncBoard(id, votes, voted) {
    var li = document.querySelector('.board__item[data-post="' + id + '"] .vote');
    if (li && li.tagName === "BUTTON") setButton(li, votes, voted);
  }
  function send(id, on, token) {
    return fetch("/api/weeks/" + C.week + "/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ postId: id, vote: on, token: token || null }),
    });
  }
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest(".board .vote");
    if (!btn || btn.tagName !== "BUTTON" || btn.disabled) return;
    var id = btn.closest(".board__item").getAttribute("data-post");
    var was = btn.classList.contains("vote--on");
    var n = Number(btn.querySelector(".vote__n").textContent) || 0;
    setButton(btn, Math.max(0, n + (was ? -1 : 1)), !was);
    btn.disabled = true;
    send(id, !was)
      .then(function (res) {
        if (res.status === 428) return getVoteToken().then(function (t) { return send(id, !was, t); });
        return res;
      })
      .then(function (res) { return res.json().then(function (b) { return { ok: res.ok, body: b }; }); })
      .then(function (r) {
        if (!r.ok) throw new Error(r.body && r.body.error);
        setButton(btn, r.body.votes, r.body.voted);
        if (wallEl) wallEl.dispatchEvent(new CustomEvent("ugme:vote", { detail: { id: id, votes: r.body.votes, voted: r.body.voted } }));
      })
      .catch(function (err) {
        setButton(btn, n, was);
        alertSoft((err && err.message) || "Couldn't save your vote.");
      })
      .then(function () { btn.disabled = false; });
  });

  var toastTimer;
  function alertSoft(msg) {
    var t = document.getElementById("toast");
    if (!t) {
      t = document.createElement("div");
      t.id = "toast";
      t.setAttribute("role", "status");
      t.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#141414;color:#fff;padding:12px 18px;border-radius:999px;font:600 14px/1.3 system-ui,sans-serif;z-index:2147483646;max-width:90vw;text-align:center";
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3500);
  }

  // ── the wall ──
  function mount() {
    if (!wallEl || !window.UgmeCanvas) return;
    window.UgmeCanvas.mount(wallEl, {
      getVoteToken: getVoteToken,
      onVoteChange: syncBoard,
    });
  }
  if (window.UgmeCanvas) mount();
  else window.addEventListener("load", mount);
})();
