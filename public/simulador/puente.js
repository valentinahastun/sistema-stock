// Puente: el simulador está hecho para Google Apps Script (google.script.run).
// En la plataforma, cada llamada va a /api/simulador con la sesión de quien entró.
(function () {
  function ejecutar(fn, args, ok, mal) {
    fetch("/api/simulador", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fn: fn, args: args }),
    })
      .then(function (r) {
        if (r.redirected && /\/login/.test(r.url)) throw new Error("Tu sesión venció. Volvé a entrar a la plataforma.");
        return r.json().then(
          function (j) {
            if (!r.ok || j.error) throw new Error(j.error || "Error " + r.status);
            return j.result;
          },
          function () {
            throw new Error("No se pudo conectar con la plataforma.");
          }
        );
      })
      .then(function (res) { if (ok) ok(res); })
      .catch(function (e) { if (mal) mal(e); });
  }
  function corredor(ok, mal) {
    return new Proxy({}, {
      get: function (_, k) {
        if (k === "withSuccessHandler") return function (f) { return corredor(f, mal); };
        if (k === "withFailureHandler") return function (f) { return corredor(ok, f); };
        return function () { ejecutar(k, Array.prototype.slice.call(arguments), ok, mal); };
      },
    });
  }
  window.google = window.google || {};
  window.google.script = { run: corredor(null, null) };
})();

// En la plataforma: el logo y un link "← Plataforma" vuelven al inicio
document.addEventListener("DOMContentLoaded", function () {
  var logo = document.getElementById("logo");
  if (logo && logo.parentNode) {
    var a = document.createElement("a");
    a.href = "/";
    a.title = "Volver a la plataforma";
    logo.parentNode.insertBefore(a, logo);
    a.appendChild(logo);
  }
  var who = document.getElementById("who");
  if (who && who.parentNode) {
    var v = document.createElement("a");
    v.href = "/";
    v.textContent = "← Plataforma";
    v.style.cssText = "color:#fff;opacity:.85;font-size:13px;text-decoration:none;white-space:nowrap;margin-right:14px";
    who.parentNode.insertBefore(v, who);
  }
});
