/* azmeyn.com/contenido: videos de YouTube y TikTok (datos de /api/videos). Sin videos, la sección no aparece. */
(function () {
  "use strict";
  var doc = document, caja = doc.getElementById("videos-lista");
  if (!caja) { return; }
  var RED = { youtube: "YouTube", tiktok: "TikTok" };
  var SEGURO = /^https:\/\/(www\.)?(youtube\.com|tiktok\.com)\//;
  function crear(tag, clase, texto) {
    var e = doc.createElement(tag);
    if (clase) { e.className = clase; }
    if (texto !== undefined) { e.textContent = texto; }
    return e;
  }
  function esconder() {
    doc.getElementById("videos").hidden = true;
    var b = doc.querySelector('.subnav a[href="#videos"]');
    if (b) { b.hidden = true; }
  }
  fetch("/api/videos").then(function (r) { if (!r.ok) { throw new Error(r.status); } return r.json(); }).then(function (d) {
    var lista = (d.videos || []).filter(function (v) { return SEGURO.test(v.url); });
    if (!lista.length) { esconder(); return; }
    caja.textContent = "";
    lista.forEach(function (v) {
      var a = crear("a", "vid" + (v.vertical ? "" : " ancho"));
      a.href = v.url; a.target = "_blank"; a.rel = "noopener";
      var marco = crear("span", "vid-img");
      if (/^https:\/\//.test(v.portada || "")) {
        var img = crear("img"); img.src = v.portada; img.alt = ""; img.loading = "lazy";
        img.addEventListener("error", function () { img.remove(); });
        marco.appendChild(img);
      }
      marco.appendChild(crear("i", "", "▶"));
      a.appendChild(marco);
      var f = new Date(v.fecha || "");
      a.appendChild(crear("small", "", (RED[v.red] || "") + (isNaN(f) ? "" : " · " + f.toLocaleDateString("es-AR", { day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" }))));
      a.appendChild(crear("span", "vid-t", v.titulo));
      caja.appendChild(a);
    });
    /* los accesos a las redes completan la fila: con pocos videos no queda un hueco */
    var mas = crear("div", "vid-mas");
    [["YouTube", "@azmeyn", "youtube.com", "https://www.youtube.com/@azmeyn"],
     ["TikTok", "@azmeyn", "tiktok.com", "https://www.tiktok.com/@azmeyn"],
     ["Instagram", "az.meyn", "instagram.com", "https://www.instagram.com/az.meyn/"]].forEach(function (x) {
      var a = crear("a"); a.href = x[3]; a.target = "_blank"; a.rel = "noopener";
      var logo = doc.querySelector('footer .soc[href*="' + x[2] + '"] svg');
      if (logo) { a.appendChild(logo.cloneNode(true)); }
      a.appendChild(crear("b", "", "Más en " + x[0]));
      a.appendChild(crear("span", "", x[1] + " ↗"));
      mas.appendChild(a);
    });
    caja.appendChild(mas);
  }).catch(esconder);
})();
