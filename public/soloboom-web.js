/* azmeyn.com/soloboom: los premios salen de la tabla de Eventos (un solo lugar para editarlos). */
(function () {
  "use strict";
  var caja = document.getElementById("premios-sb");
  if (!caja) { return; }
  fetch("/eventos").then(function (r) { if (!r.ok) { throw new Error(r.status); } return r.text(); }).then(function (t) {
    var sorteos = new DOMParser().parseFromString(t, "text/html").querySelector("#sorteos");
    var piezas = [];
    [].forEach.call(sorteos.querySelectorAll("h2"), function (h) {
      if (/SoloBoom/i.test(h.textContent) && h.nextElementSibling && h.nextElementSibling.querySelector("table")) {
        piezas.push(h, h.nextElementSibling);
      }
    });
    if (!piezas.length) { return; }
    caja.textContent = "";
    piezas.forEach(function (p) { caja.appendChild(document.importNode(p, true)); });
  }).catch(function () {});
})();
