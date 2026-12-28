/* Diseño provisorio (27/12): logos en las redes, entrada suave al bajar, cifras que suben y el último
   ganador destacado en Eventos. No cambia enlaces ni datos: todo lo que muestra ya está en la página. */
(function () {
  "use strict";
  var quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var P = {
    tw: "M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0 1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714z",
    kk: "M2 1h7v5h2V4h2V1h7v7h-2v2h-2v4h2v2h2v7h-7v-3h-2v-2H9v5H2z",
    yt: "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12z",
    tt: "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z",
    ig: "M12 2.2c3.2 0 3.6 0 4.85.07 3.25.15 4.77 1.69 4.92 4.92.06 1.27.07 1.65.07 4.85s0 3.58-.07 4.85c-.15 3.23-1.66 4.77-4.92 4.92-1.26.06-1.64.07-4.85.07s-3.58 0-4.85-.07c-3.26-.15-4.77-1.7-4.92-4.92C2.17 15.62 2.16 15.24 2.16 12s0-3.58.07-4.85C2.38 3.92 3.9 2.38 7.15 2.23 8.42 2.18 8.8 2.2 12 2.2zm0 3.64a6.16 6.16 0 1 0 0 12.32 6.16 6.16 0 0 0 0-12.32zm0 10.16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.4-11.85a1.44 1.44 0 1 0 0 2.88 1.44 1.44 0 0 0 0-2.88z",
    xx: "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932zM17.61 20.644h2.039L6.486 3.24H4.298z"
  };
  var REDES = { "twitch.tv": "tw", "kick.com": "kk", "youtube.com": "yt", "tiktok.com": "tt", "instagram.com": "ig", "x.com": "xx" };
  function svg(k) { return '<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="' + P[k] + '"/></svg>'; }
  function $(s, d) { return (d || document).querySelector(s); }
  function $$(s, d) { return [].slice.call((d || document).querySelectorAll(s)); }
  function el(tag, clase, texto) { var e = document.createElement(tag); if (clase) e.className = clase; if (texto != null) e.textContent = texto; return e; }

  function logos() {
    $$("#quien a.red").forEach(function (a) {
      var k = REDES[a.hostname.replace(/^www\./, "")];
      if (!k) return;
      var texto = el("div"); while (a.firstChild) texto.appendChild(a.firstChild);
      var icono = el("span", "ic-red"), marca = el("span", "marca-red");
      icono.innerHTML = marca.innerHTML = svg(k);
      a.classList.add("con-logo", k);
      a.appendChild(icono); a.appendChild(texto); a.appendChild(marca);
    });
  }

  /* solo anima lo que estaba fuera de la pantalla y nunca deja nada escondido */
  function entradas() {
    if (quieto || !("IntersectionObserver" in window)) return;
    var turno = 0, espera = null;
    var ojo = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        ojo.unobserve(e.target);
        if (!e.target.animate) return;
        e.target.animate([{ opacity: 0, translate: "0 30px" }, { opacity: 1, translate: "0 0" }], { duration: 600, delay: Math.min(turno++, 4) * 45, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" });
        clearTimeout(espera); espera = setTimeout(function () { turno = 0; }, 200);
      });
    }, { threshold: 0 });
    $$(".vista h2, .vista .cabeza h1, .vista .tarjeta, .vista .video, .vista .sb-top, .vista .sb-cifras > div, .vista .sb-puestos > div").forEach(function (e) {
      if (e.getBoundingClientRect().top > innerHeight * .92) ojo.observe(e);
    });
  }

  /* las cifras suben hasta el número real; al final queda el texto original tal cual */
  function contadores() {
    if (quieto || !("IntersectionObserver" in window)) return;
    var ojo = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        ojo.unobserve(e.target);
        var b = e.target, texto = b.textContent, m = texto.match(/\d[\d.]*/);
        if (!m) return;
        var fin = Number(m[0].replace(/\./g, "")), ini = null;
        requestAnimationFrame(function paso(n) {
          if (ini === null) ini = n;
          var v = Math.min(1, (n - ini) / 1100), x = Math.round(fin * (1 - Math.pow(1 - v, 3)));
          b.textContent = v < 1 ? texto.replace(m[0], x.toLocaleString("es-AR")) : texto;
          if (v < 1) requestAnimationFrame(paso);
        });
      });
    });
    $$(".cifra b").forEach(function (b) { ojo.observe(b); });
  }

  function fiesta(caja) {
    var c = document.createElement("canvas"), x = c.getContext("2d");
    if (!x) return;
    var viejo = $("canvas", caja); if (viejo) viejo.remove();
    caja.appendChild(c); c.width = caja.clientWidth; c.height = caja.clientHeight;
    var col = ["#ff3d81", "#ffd23f", "#53fc18", "#ffffff"], p = [], i, ini = null;
    for (i = 0; i < 90; i++) p.push({ x: c.width / 2, y: c.height * .6, vx: (Math.random() - .5) * 13, vy: -Math.random() * 10 - 3, c: col[i % col.length], t: 3 + Math.random() * 6 });
    requestAnimationFrame(function paso(n) {
      if (ini === null) ini = n;
      x.clearRect(0, 0, c.width, c.height);
      var v = (n - ini) / 1800; if (v >= 1) { c.remove(); return; }
      p.forEach(function (o) { o.x += o.vx; o.y += o.vy; o.vy += .35; o.vx *= .985; x.globalAlpha = 1 - v * v; x.fillStyle = o.c; x.fillRect(o.x, o.y, o.t, o.t * .6); });
      requestAnimationFrame(paso);
    });
  }

  /* las letras bailan y se van fijando en el nombre verdadero */
  function revelar(donde, nombre, caja) {
    clearInterval(donde._reloj);
    if (quieto || !nombre) { donde.textContent = nombre; return; }
    donde.parentNode.style.minHeight = donde.parentNode.offsetHeight + "px";
    var letras = "abcdefghijklmnopqrstuvwxyz_0123456789", i = 0;
    var reloj = donde._reloj = setInterval(function () {
      i++; var fijas = Math.floor(i / 3);
      donde.textContent = Array.from(nombre).map(function (c, j) { return j < fijas ? c : letras[Math.random() * letras.length | 0]; }).join("");
      if (fijas >= nombre.length) { clearInterval(reloj); donde.textContent = nombre; fiesta(caja); }
    }, 60);
  }

  /* el último ganador sale de la primera fila de la tabla de Eventos */
  function ganador() {
    var parte = $("#sorteos"), cifras = parte && $(".cifra-caja", parte), fila = parte && $("table.premios tbody tr", parte);
    if (!cifras || !fila) return;
    var c = $$("td", fila).map(function (td) { return td.textContent.trim(); });
    if (c.length < 4 || !c[2]) return;
    var caja = el("div", "az-sorteo"), renglon = el("p", "az-grande"), nombre = el("span", "", c[2]), boton = el("button", "btn", "Ver de nuevo");
    boton.type = "button";
    /* el lector de pantalla lee siempre el nombre real, no las letras que bailan */
    nombre.setAttribute("aria-hidden", "true");
    renglon.appendChild(nombre); renglon.appendChild(el("span", "az-solo-voz", c[2]));
    caja.appendChild(el("span", "az-pastilla", "Último ganador · " + c[0] + " · " + c[1]));
    caja.appendChild(renglon); caja.appendChild(el("p", "", c[3])); if (!quieto) caja.appendChild(boton);
    parte.insertBefore(caja, cifras);
    boton.addEventListener("click", function () { revelar(nombre, c[2], caja); });
    if (quieto || !("IntersectionObserver" in window)) return;
    var visto = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { visto.disconnect(); revelar(nombre, c[2], caja); } }, { threshold: .6 });
    visto.observe(caja);
  }

  logos(); ganador(); contadores();
  requestAnimationFrame(entradas);
})();
