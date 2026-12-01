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
