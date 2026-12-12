// Upload page: converts iPhone photos, shrinks them in the browser, then uploads.
(function () {
  var C = window.CONTEST || {};
  var form = document.getElementById("entry");
  if (!form) return;
  var input = document.getElementById("photo");
  var drop = document.getElementById("drop");
  var preview = document.getElementById("preview");
  var errorEl = document.getElementById("error");
  var submit = document.getElementById("submit");
  var prepared = null; // { full: Blob, thumb: Blob, width, height }
  var preparing = null;

  var FULL_MAX = 2048;
  var THUMB_MAX = 640;
  var HEIC_TO = "https://cdn.jsdelivr.net/npm/heic-to@1.6.6/dist/iife/heic-to.js";

  function showError(msg, field) {
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
    form.querySelectorAll("[aria-invalid]").forEach(function (el) { el.removeAttribute("aria-invalid"); });
    if (field) {
      var el = document.getElementById(field);
      if (el) { el.setAttribute("aria-invalid", "true"); el.focus(); }
    }
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error("Couldn't load the iPhone photo converter.")); };
      document.head.appendChild(s);
    });
  }
  function isHeic(file) {
    return /image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
  }
  function toJpegIfHeic(file) {
    if (!isHeic(file)) return Promise.resolve(file);
    return (window.HeicTo ? Promise.resolve() : loadScript(HEIC_TO)).then(function () {
      var fn = window.HeicTo && (window.HeicTo.heicTo || window.HeicTo);
      return fn({ blob: file, type: "image/jpeg", quality: 0.92 });
    });
  }
  function decode(blob) {
    if (window.createImageBitmap) {
      return createImageBitmap(blob, { imageOrientation: "from-image" }).catch(function () { return decodeImg(blob); });
    }
    return decodeImg(blob);
  }
  function decodeImg(blob) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("We couldn't read that photo. Try a JPG or PNG.")); };
      img.src = URL.createObjectURL(blob);
    });
  }
  function resize(src, max, quality) {
    var w = src.width, h = src.height;
    var scale = Math.min(1, max / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    var canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    var ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, cw, ch);
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { b ? resolve({ blob: b, width: cw, height: ch }) : reject(new Error("Couldn't prepare that photo.")); }, "image/jpeg", quality);
    });
  }

  function prepare(file) {
    showError("");
    prepared = null;
    if (!/^image\//i.test(file.type) && !isHeic(file)) {
      showError("That isn't a photo. Choose a JPG, PNG or iPhone photo.", "photo");
      return null;
    }
    if (file.size > 40 * 1024 * 1024) {
      showError("That photo is over 40 MB. Choose a smaller one.", "photo");
      return null;
    }
    submit.disabled = true;
    submit.textContent = "Preparing photo…";
    return toJpegIfHeic(file)
      .then(decode)
      .then(function (bmp) {
        return Promise.all([resize(bmp, FULL_MAX, 0.86), resize(bmp, THUMB_MAX, 0.8)]);
      })
      .then(function (out) {
        prepared = { full: out[0].blob, thumb: out[1].blob, width: out[0].width, height: out[0].height };
        preview.src = URL.createObjectURL(out[1].blob);
        preview.hidden = false;
        drop.classList.add("drop--has");
      })
      .catch(function (err) {
        showError((err && err.message) || "We couldn't read that photo. Try another.", "photo");
      })
      .then(function () {
        submit.disabled = false;
        submit.textContent = "Upload";
      });
  }

  // The @ is already shown in front of the field
  var handleInput = document.getElementById("handle");
  handleInput.addEventListener("input", function () {
    var v = handleInput.value.replace(/^\s*@+/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/[/?#].*$/, "");
    if (v !== handleInput.value) handleInput.value = v;
  });

  input.addEventListener("change", function () {
    if (input.files && input.files[0]) preparing = prepare(input.files[0]);
  });
  ["dragenter", "dragover"].forEach(function (t) { drop.addEventListener(t, function () { drop.classList.add("drop--over"); }); });
  ["dragleave", "drop"].forEach(function (t) { drop.addEventListener(t, function () { drop.classList.remove("drop--over"); }); });

  // Bot check widget (Cloudflare Turnstile), shown only if Cloudflare asks
  var tokenPromise = null;
  function turnstileToken() {
    if (!C.turnstileSiteKey) return Promise.resolve("dev");
    if (tokenPromise) return tokenPromise;
    tokenPromise = new Promise(function (resolve) {
      function render() {
        window.turnstile.render("#turnstile", {
          sitekey: C.turnstileSiteKey,
          appearance: "interaction-only",
          callback: resolve,
          "error-callback": function () { resolve(null); },
          "expired-callback": function () { tokenPromise = null; },
        });
      }
      if (window.turnstile) return render();
      var s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.onload = render;
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return tokenPromise;
  }
  if (C.turnstileSiteKey) turnstileToken(); // start it early; usually passes invisibly

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var username = document.getElementById("username").value.trim();
    var handle = document.getElementById("handle").value.trim().replace(/^@+/, "");
    if (!prepared && !preparing) return showError("Choose a photo to upload.", "photo");
    if (username.length < 2) return showError("Pick a username: 2 to 24 letters or numbers.", "username");
    if (!/^[A-Za-z0-9._]{1,30}$/.test(handle)) return showError("Enter your Instagram handle, like @yourname.", "handle");
    if (!document.getElementById("agree").checked) return showError("Please agree to the rules to enter.", "agree");
    showError("");
    submit.disabled = true;
    submit.textContent = "Uploading…";
    Promise.resolve(preparing)
      .then(function () {
        if (!prepared) throw { message: errorEl.textContent || "Choose a photo to upload.", field: "photo" };
        return turnstileToken();
      })
      .then(function (token) {
        var fd = new FormData();
        fd.append("photo", prepared.full, "photo.jpg");
        fd.append("thumb", prepared.thumb, "thumb.jpg");
        fd.append("width", prepared.width);
        fd.append("height", prepared.height);
        fd.append("username", username);
        fd.append("handle", handle);
        fd.append("caption", document.getElementById("caption").value.trim());
        fd.append("agree", "yes");
        fd.append("token", token || "");
        return fetch("/api/weeks/" + C.week + "/entries", { method: "POST", body: fd, credentials: "same-origin" });
      })
      .then(function (res) {
        return res.json().then(function (b) { return { ok: res.ok, body: b }; });
      })
      .then(function (r) {
        if (!r.ok) throw { message: r.body && r.body.error, field: r.body && r.body.field };
        form.hidden = true;
        var done = document.getElementById("done");
        if (r.body.status === "approved") document.getElementById("done-text").textContent = "Your photo is on the wall. Share the link to get votes!";
        done.hidden = false;
        window.scrollTo({ top: 0, behavior: "smooth" });
      })
      .catch(function (err) {
        tokenPromise = null; // tokens are single use
        if (window.turnstile && C.turnstileSiteKey) try { window.turnstile.reset("#turnstile"); } catch (_) {}
        showError((err && err.message) || "Upload failed. Check your connection and try again.", err && err.field);
        submit.disabled = false;
        submit.textContent = "Upload";
      });
  });
})();
