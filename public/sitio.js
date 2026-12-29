/* azmeyn.com: menú, estado en vivo, reproductor, rankings, gráfico, sonidos y rutina. */
(function () {
  "use strict";
  var doc = document, cat = doc.body.getAttribute("data-cat");
  var $ = function (s, c) { return (c || doc).querySelector(s); };
  var $$ = function (s, c) { return [].slice.call((c || doc).querySelectorAll(s)); };

  /* enlaces viejos del tipo azmeyn.com/#contacto */
  if (cat === "inicio") {
    var VIEJOS = { pickem: "/eventos#pickem", ganadores: "/eventos#sorteos" };
    var ir = function () { var k = location.hash.slice(1); if (Object.prototype.hasOwnProperty.call(VIEJOS, k)) { location.replace(VIEJOS[k]); } };
    ir();
    window.addEventListener("hashchange", ir);
  }

  function crear(tag, clase, texto) {
    var e = doc.createElement(tag);
    if (clase) { e.className = clase; }
    if (texto !== undefined) { e.textContent = texto; }
    return e;
  }

  /* ---------- menú ---------- */
  var menu = $(".m-menu"), velo = $(".m-velo"), boton = $(".m-boton");
  var foco = 0;
  function cajon(abrir) {
    if (!abrir && !menu.classList.contains("abierto")) { return; }
    clearTimeout(foco);
    menu.classList.toggle("abierto", abrir);
    $(".m-main").inert = abrir;
    velo.hidden = !abrir;
    boton.setAttribute("aria-expanded", String(abrir));
    if (abrir) { foco = setTimeout(function () { $("a, button", menu).focus(); }, 220); } else if (menu.contains(doc.activeElement)) { boton.focus(); }
  }
  boton.addEventListener("click", function () { cajon(!menu.classList.contains("abierto")); });
  velo.addEventListener("click", function () { cajon(false); });
  doc.addEventListener("keydown", function (e) { if (e.key === "Escape") { cajon(false); } });
  menu.addEventListener("click", function (e) {
    var c = e.target.closest(".cat");
    if (c) {
      var g = c.parentNode;
      if (g.getAttribute("data-c") === cat) {
        c.setAttribute("aria-expanded", String(g.classList.toggle("abierto")));
      } else { location.href = c.getAttribute("data-href"); }
      return;
    }
    if (e.target.closest("a")) { cajon(false); }
  });
  /* al bajar, el menú marca por qué parte vas */
  var partes = $$(".parte, [data-spy]");
  function marcar() {
    var grupo = $('.grupo[data-c="' + cat + '"]', menu);
    if (!grupo || !partes.length) { return; }
    var cual = partes[0];
    partes.forEach(function (p) { if (p.getBoundingClientRect().top < Math.min(window.innerHeight * 0.4, 200)) { cual = p; } });
    if (window.scrollY > 0 && window.scrollY + window.innerHeight >= doc.documentElement.scrollHeight - 4) { cual = partes[partes.length - 1]; }
    if (window.scrollY < 8) { cual = partes.filter(function (p) { return p.id === location.hash.slice(1); })[0] || partes[0]; }
    $$("a", grupo).concat($$("a.solo[data-r]", menu)).forEach(function (a) {
      if (a.getAttribute("data-r") === cual.getAttribute("data-r")) { a.setAttribute("aria-current", "page"); } else { a.removeAttribute("aria-current"); }
    });
  }
  window.addEventListener("scroll", marcar, { passive: true });
  window.addEventListener("hashchange", function () { setTimeout(marcar, 50); });
  marcar();

  $$("[data-anio]").forEach(function (e) { e.textContent = new Date().getFullYear(); });

  /* ---------- estado en vivo, directos y reproductor ---------- */
  var URLS = { twitch: "https://www.twitch.tv/azmeyn", kick: "https://kick.com/azmeyn" };
  var NOMBRES = { twitch: "Twitch", kick: "Kick" };
  var vivo = { twitch: null, kick: null }, info = {}, directos = [], plataforma = "twitch", elegida = false, cargado = false;
  var titulo = doc.title, reproductor = $("#directo");
  var imagen = function (u) { return typeof u === "string" && /^https:\/\//.test(u) ? u : ""; };
  var enlace = function (u) { return typeof u === "string" && /^https:\/\/(www\.)?(twitch\.tv|kick\.com)\//.test(u) ? u : URLS.twitch; };

  function tarjetaVideo(v, clase) {
    var a = crear("a", clase), img = crear("img"), t = crear("span", "", v.title || "Directo");
    a.href = enlace(v.url); a.target = "_blank"; a.rel = "noopener";
    if (imagen(v.thumbnail)) { img.src = v.thumbnail; } img.alt = ""; img.loading = "lazy";
    a.appendChild(img);
    var f = new Date(v.date || "");
    if (clase === "video" && !isNaN(f)) { a.appendChild(crear("small", "", f.toLocaleDateString("es-AR", { day: "numeric", month: "long" }))); }
    a.appendChild(t);
    return a;
  }
  function llenar(id, cuantos, clase) {
    var caja = doc.getElementById(id);
    if (!caja) { return; }
    caja.textContent = "";
    if (!directos.length) { caja.appendChild(crear("p", "vacio", "Ahora no se pueden traer los directos. Miralos en Twitch.")); return; }
    directos.slice(0, cuantos).forEach(function (v) { caja.appendChild(tarjetaVideo(v, clase)); });
  }
  function vistaPrevia() {
    if (!reproductor || cargado) { return; }
    var img = $(".pv", reproductor), cartel = $(".pv-cartel", reproductor), d = info[plataforma] || {}, url = "", texto = "";
    if (vivo[plataforma] === true) {
      url = imagen(d.thumbnail);
      texto = "En vivo" + (typeof d.viewers === "number" ? " · " + d.viewers + " viendo" : "");
    } else if (vivo[plataforma] === false) {
      if (plataforma === "twitch" && directos.length) { url = imagen(directos[0].preview || directos[0].thumbnail); }
      texto = url ? "Offline · último directo" : "Offline";
    }
    cartel.textContent = texto; cartel.hidden = !texto;
    img.hidden = !url;
    if (url && img.getAttribute("src") !== url) { img.src = url; }
  }
  function elegir(p) {
    plataforma = p;
    if (!reproductor) { return; }
    $$(".pl-cab button", reproductor).forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-pf") === p)); });
    var a = $(".pl-pie a", reproductor);
    a.href = URLS[p]; a.textContent = "Abrir en " + NOMBRES[p] + " ↗";
    var marco = $("iframe", reproductor);
    if (marco) { marco.remove(); }
    cargado = false;
    $(".play", reproductor).hidden = false;
    vistaPrevia();
  }
  if (reproductor) {
    $(".pl-cab", reproductor).addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (b) { elegida = true; elegir(b.getAttribute("data-pf")); }
    });
    $(".play", reproductor).addEventListener("click", function () {
      var src;
      if (plataforma === "twitch") {
        var ultimo = vivo.twitch === false && directos[0] && String(directos[0].url || "").match(/\/videos\/(\d+)/);
        src = "https://player.twitch.tv/?" + (ultimo ? "video=" + ultimo[1] : "channel=azmeyn") + "&parent=" + encodeURIComponent(location.hostname) + "&muted=true";
      } else { src = "https://player.kick.com/azmeyn"; }
      var marco = crear("iframe");
      marco.src = src; marco.title = "Directo de " + NOMBRES[plataforma];
      marco.allow = "autoplay; fullscreen; picture-in-picture"; marco.allowFullscreen = true;
      $(".pantalla", reproductor).appendChild(marco);
      $(".play", reproductor).hidden = true;
      $(".pv", reproductor).hidden = true;
      $(".pv-cartel", reproductor).hidden = true;
      cargado = true;
    });
  }
  function ponerEstado() {
    ["twitch", "kick"].forEach(function (p) {
      var a = $('.m-estado .dir[data-pf="' + p + '"]');
      a.classList.toggle("on", vivo[p] === true);
      $("em", a).textContent = vivo[p] === true ? "en vivo" : "offline";
      a.setAttribute("aria-label", vivo[p] === true ? NOMBRES[p] + ": en vivo" : "Ver canal de " + NOMBRES[p]);
    });
    doc.title = (vivo.twitch === true || vivo.kick === true ? "● " : "") + titulo;
    if (!elegida && !cargado && vivo.twitch !== true && vivo.kick === true && plataforma !== "kick") { elegir("kick"); }
    vistaPrevia();
  }
  function consultar() {
    fetch("/api/live", { cache: "no-store" }).then(function (r) { if (!r.ok) { throw new Error(r.status); } return r.json(); }).then(function (d) {
      ["twitch", "kick"].forEach(function (p) {
        info[p] = d[p] || {};
        vivo[p] = typeof info[p].live === "boolean" ? info[p].live : null;
      });
      directos = (info.twitch && info.twitch.videos) || [];
      llenar("ultimos", 6, "fila");
      llenar("grabados", 8, "video");
      ponerEstado();
    }).catch(function () {
      if (!directos.length) { llenar("ultimos", 6, "fila"); llenar("grabados", 8, "video"); }
    });
  }
  consultar();
  setInterval(function () { if (!doc.hidden) { consultar(); } }, 60000);

  /* ---------- rankings ---------- */
  if ($("[data-tabla]")) { rankings(); }
  function rankings() {
    var SE = "https://api.streamelements.com/kappa/v2/points/60a58088408816f551193505/";
    var BOTS = /^(streamelements|nightbot|moobot|fossabot|botrix|botrixoficial|kickbot|kofistreambot|sery_bot|soundalerts|wizebot|streamlabs|glitchstudios|azmeyn)$/i;
    var UNIDAD = { regaladas: "Subs", bits: "Bits", watchtime: "Tiempo", alltime: "Puntos", kick: "Tiempo", subs: "Meses" };
    var datos = {}, periodo = "todo";
    var horas = function (m) { m = Math.round(m); return Math.floor(m / 60) + " h " + ("0" + (m % 60)).slice(-2) + " min"; };
    var miles = function (n) { return Math.round(n).toLocaleString("es-AR"); };
    function filas(clave) {
      var d = datos[clave];
      if (d === undefined) { return undefined; }
      if (d === null) { return null; }
      if (clave === "regaladas" || clave === "bits" || clave === "subs") { return d[periodo] || (clave === "subs" ? d.todo : null); }
      return d;
    }
    function pintar() {
      $$("[data-tabla]").forEach(function (caja) {
        var clave = caja.getAttribute("data-tabla"), cuerpo = $(".cuerpo", caja), l = filas(clave);
        var fija = clave !== "regaladas" && clave !== "bits";
        var nota = caja.getAttribute("data-nota");
        if (fija && periodo !== "todo" && nota.indexOf("total histórico") < 0) { nota += " · total histórico"; }
        $(".nota", caja).textContent = nota;
        cuerpo.textContent = "";
        if (l === undefined) { cuerpo.appendChild(crear("p", "vacio", "Cargando…")); return; }
        if (!l || !l.length) { cuerpo.appendChild(crear("p", "vacio", l ? "Todavía no hay nadie en este período." : "Ahora no se puede traer esta tabla.")); return; }
        var t = crear("table"), cab = crear("thead"), tr = crear("tr"), tb = crear("tbody");
        ["Puesto", "Usuario", UNIDAD[clave]].forEach(function (x) { tr.appendChild(crear("th", "", x)); });
        cab.appendChild(tr); t.appendChild(cab);
        l.slice(0, 8).forEach(function (f, i) {
          var r = crear("tr");
          r.appendChild(crear("td", "", String(i + 1)));
          r.appendChild(crear("td", "", f.usuario));
          r.appendChild(crear("td", "", clave === "watchtime" || clave === "kick" ? horas(f.cantidad) : miles(f.cantidad)));
          tb.appendChild(r);
        });
        t.appendChild(tb); cuerpo.appendChild(t);
      });
    }
    function pedir(url) { return fetch(url).then(function (r) { if (!r.ok) { throw new Error(r.status); } return r.json(); }); }
    var listas = pedir("/api/rankings");
    listas.then(function (d) {
      ["regaladas", "subs", "bits", "kick"].forEach(function (k) { datos[k] = d[k] || null; });
    }).catch(function () { datos.regaladas = datos.subs = datos.bits = datos.kick = null; }).then(pintar);
    mes(listas);
    ["watchtime", "alltime"].forEach(function (k) {
      pedir(SE + k + "?limit=20").then(function (d) {
        datos[k] = (d.users || []).map(function (u) { return { usuario: u.username, cantidad: u.minutes !== undefined ? u.minutes : u.points }; })
          .filter(function (u) { return !BOTS.test(u.usuario); });
      }).catch(function () { datos[k] = null; }).then(pintar);
    });
    $$("[data-periodo]").forEach(function (b) {
      b.addEventListener("click", function () {
        periodo = b.getAttribute("data-periodo");
        $$("[data-periodo]").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
        pintar();
      });
    });
  }

  /* ---------- presentes y cuadro del mes (solo datos reales; lo que no hay, no se muestra) ---------- */
  function mes(listas) {
    var cuadro = $("[data-cuadro] .cuerpo"), caja = $("[data-presentes] .cuerpo"), record = $("[data-rachas] .cuerpo"), siempre = $("[data-historicos] .cuerpo");
    if (!cuadro || !caja) { return; }   // las otras dos son aparte: una página guardada de antes no las tiene
    var presentes = fetch("/api/presentes", { cache: "no-store" }).then(function (r) { if (!r.ok) { throw new Error(r.status); } return r.json(); });
    var ranking = function (donde, filas, columna, dato, vacio) {
      donde.textContent = "";
      if (!filas.length) { donde.appendChild(crear("p", "vacio", vacio)); return; }
      var t = crear("table"), cab = crear("thead"), tr = crear("tr"), tb = crear("tbody");
      ["Puesto", "Usuario", columna].forEach(function (x) { tr.appendChild(crear("th", "", x)); });
      cab.appendChild(tr); t.appendChild(cab);
      filas.forEach(function (f, i) {
        var r = crear("tr");
        r.appendChild(crear("td", "", String(i + 1)));
        r.appendChild(crear("td", "", f.usuario + (f.plataforma === "kick" ? " (Kick)" : "")));
        r.appendChild(crear("td", "", String(f[dato])));
        tb.appendChild(r);
      });
      t.appendChild(tb); donde.appendChild(t);
    };
    presentes.then(function (d) {
      ranking(caja, d.tabla, "Presentes", "presentes", "Todavía no hay presentes este mes.");
      if (d.tabla.length) { caja.appendChild(crear("p", "nota", d.total === 1 ? "1 persona este mes" : d.total + " personas este mes")); }
      if (siempre) {
        ranking(siempre, d.historico || [], "Presentes", "presentes", "Todavía no hay presentes.");
        if (d.totalHistorico) { siempre.appendChild(crear("p", "nota", d.totalHistorico === 1 ? "1 persona en total" : d.totalHistorico + " personas en total")); }
      }
      if (record) { ranking(record, d.rachas || [], "Racha", "racha", "Todavía no hay rachas anotadas."); }
    }).catch(function () {
      [caja, siempre, record].filter(Boolean).forEach(function (c) { c.textContent = ""; c.appendChild(crear("p", "vacio", "Ahora no se puede traer esta tabla.")); });
    });

    var nada = function () { return null; };
    Promise.all([presentes.catch(nada), listas.catch(nada)]).then(function (x) {
      var p = x[0], r = x[1] || {};
      var primero = function (l) { return l && l.length ? l[0].usuario : ""; };
      var menciones = [
        ["Más presente", p && primero(p.tabla)],
        ["Regaló subs", primero(r.regaladas && r.regaladas.mes)],
        ["Bits", primero(r.bits && r.bits.mes)],
        ["Más antigüedad de sub", primero(r.subs && r.subs.todo)]
      ].filter(function (m) { return m[1]; });
      cuadro.textContent = "";
      if (!menciones.length) { cuadro.appendChild(crear("p", "vacio", "Todavía no hay menciones este mes.")); return; }
      var ul = crear("ul", "cuadro");
      menciones.forEach(function (m) {
        var li = crear("li");
        li.appendChild(crear("small", "", m[0])); li.appendChild(crear("b", "", m[1]));
        ul.appendChild(li);
      });
      cuadro.appendChild(ul);
    });
  }

  /* ---------- gráfico del LP ---------- */
  grafico();
  function grafico() {
    var datos = document.getElementById("lp-datos"), caja = document.querySelector(".curva");
    if (!datos || !caja) { return; }
    var P = JSON.parse(datos.textContent), sel = P.length - 1, ancho = 0, X, Y, guia, marca;
    var pico = 0;
    P.forEach(function (q, i) { if (q[3] > P[pico][3]) { pico = i; } });
    var tope = (Math.floor(P[pico][3] / 200) + 1) * 200;
    var dia = function (f) { return Number(f.slice(8)) + "/" + Number(f.slice(5, 7)); };
    caja.innerHTML = '<div class="lp-ficha"><button type="button" aria-label="Partida anterior">‹</button><img alt="" width="40" height="40">' +
      '<div aria-live="polite"><b></b><small></small></div><div class="lp-rango" aria-live="polite"><b></b><small></small></div><button type="button" aria-label="Partida siguiente">›</button></div>' +
      '<svg class="lp" tabindex="0" role="img" aria-label="LP partida por partida, del 6 al 20 de diciembre. Con las flechas se recorre."></svg>';
    var ficha = caja.querySelector(".lp-ficha"), svg = caja.querySelector("svg"), botones = ficha.querySelectorAll("button");
    var textos = ficha.querySelectorAll("b, small"), foto = ficha.querySelector("img");
    function elegir(i) {
      sel = Math.max(0, Math.min(P.length - 1, i));
      var q = P[sel], gano = q[6] === "W", dif = sel ? q[3] - P[sel - 1][3] : null;
      foto.src = "https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/" + q[5] + ".png";
      textos[0].textContent = q[4];
      textos[1].innerHTML = '<span class="' + (gano ? "gano" : "perdio") + '">' + (gano ? "Victoria" : "Derrota") + "</span> · " + q[7];
      textos[2].textContent = q[2];
      textos[3].innerHTML = dia(q[0]) + " · " + q[1] + (dif ? ' · <span class="' + (dif > 0 ? "gano" : "perdio") + '">' + (dif > 0 ? "+" : "−") + Math.abs(dif) + "</span>" : "");
      botones[0].disabled = sel === 0;
      botones[1].disabled = sel === P.length - 1;
      if (guia) {
        guia.setAttribute("x1", X(sel)); guia.setAttribute("x2", X(sel));
        marca.setAttribute("cx", X(sel)); marca.setAttribute("cy", Y(q[3]));
        marca.setAttribute("class", "marca " + (gano ? "gano" : "perdio"));
      }
    }
    function dibujar() {
      var w = Math.round(svg.getBoundingClientRect().width);
      if (!w || w === ancho) { return; }
      ancho = w;
      var h = w < 560 ? 230 : 300, iz = 34, de = 10, ar = 12, ab = 24, s = "";
      X = function (i) { return +(iz + (w - iz - de) * i / (P.length - 1)).toFixed(1); };
      Y = function (v) { return +(ar + (h - ar - ab) * (1 - v / tope)).toFixed(1); };
      for (var v = 0; v <= tope; v += 200) {
        s += '<line class="g" x1="' + iz + '" x2="' + (w - de) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text x="' + (iz - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + v + "</text>";
      }
      var antes = "", ult = -100;
      P.forEach(function (q, i) {
        if (q[0] !== antes) {
          antes = q[0];
          if (X(i) - ult > 44) { s += '<text x="' + X(i) + '" y="' + (h - 6) + '" text-anchor="middle">' + dia(q[0]) + "</text>"; ult = X(i); }
        }
      });
      s += '<polyline class="l" points="' + P.map(function (q, i) { return X(i) + "," + Y(q[3]); }).join(" ") + '"/>';
      [pico, P.length - 1].forEach(function (i) { s += '<circle class="p" r="4" cx="' + X(i) + '" cy="' + Y(P[i][3]) + '"/>'; });
      s += '<line class="guia" y1="' + ar + '" y2="' + (h - ab) + '"/><circle class="marca" r="6"/>';
      svg.setAttribute("viewBox", "0 0 " + w + " " + h);
      svg.innerHTML = s;
      guia = svg.querySelector(".guia"); marca = svg.querySelector(".marca");
      elegir(sel);
    }
    function apuntar(e) {
      if (ancho <= 44) { return; }
      var r = svg.getBoundingClientRect(), x = e.clientX - r.left;
      elegir(Math.round((x - 34) / (ancho - 44) * (P.length - 1)));
    }
    svg.addEventListener("pointermove", apuntar);
    svg.addEventListener("pointerdown", apuntar);
    svg.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { elegir(sel - 1); } else if (e.key === "ArrowRight") { elegir(sel + 1); } else { return; }
      e.preventDefault();
    });
    botones[0].addEventListener("click", function () { elegir(sel - 1); });
    botones[1].addEventListener("click", function () { elegir(sel + 1); });
    elegir(sel);
    new ResizeObserver(function () { requestAnimationFrame(dibujar); }).observe(svg);
  }

  /* ---------- sonidos ---------- */
  var audio = null, activo = null;
  doc.addEventListener("click", function (e) {
    var b = e.target.closest(".sonido");
    if (!b) { return; }
    var era = activo === b;
    if (audio) { audio.pause(); audio = null; }
    if (activo) { activo.classList.remove("suena"); activo = null; }
    if (era) { return; }
    audio = new Audio("/audios/" + b.getAttribute("data-audio") + ".mp3");
    activo = b;
    b.classList.add("suena");
    var este = audio;
    var fin = function () { b.classList.remove("suena"); if (audio === este) { audio = null; activo = null; } };
    audio.addEventListener("ended", fin);
    audio.play().catch(fin);
  });

  /* ---------- rutina: marca hoy (hora de Argentina) y salta a cada día ---------- */
  var DIAS = { Monday: "lunes", Tuesday: "martes", Wednesday: "miercoles", Thursday: "jueves", Friday: "viernes", Saturday: "sabado", Sunday: "domingo" };
  var hoy = DIAS[new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date())];
  $$('[data-dia="' + hoy + '"], [data-ir="' + hoy + '"]').forEach(function (e) { e.classList.add("hoy"); });
  $$("[data-ir]").forEach(function (b) {
    b.addEventListener("click", function () { $('[data-dia="' + b.getAttribute("data-ir") + '"]').scrollIntoView({ behavior: "smooth", block: "center" }); });
  });

  /* ---------- copiar el mail ---------- */
  $$("[data-copiar]").forEach(function (b) {
    var texto = b.textContent, vuelve = 0;
    b.addEventListener("click", function () {
      var avisar = function (t) { b.textContent = t; clearTimeout(vuelve); vuelve = setTimeout(function () { b.textContent = texto; }, 2000); };
      if (!navigator.clipboard) { avisar(b.getAttribute("data-copiar")); return; }
      navigator.clipboard.writeText(b.getAttribute("data-copiar")).then(function () { avisar("Copiado ✓"); }, function () { avisar(b.getAttribute("data-copiar")); });
    });
  });

  /* si se llegó con #sección, se vuelve a acomodar cuando terminó de cargar */
  if (location.hash && partes.length) {
    var destino = doc.getElementById(location.hash.slice(1));
    if (destino) {
      var tocado = false;
      ["wheel", "touchstart", "keydown", "mousedown"].forEach(function (t) { window.addEventListener(t, function () { tocado = true; }, { once: true, passive: true }); });
      var acomodar = function () { if (!tocado) { destino.scrollIntoView(); marcar(); } };
      window.addEventListener("load", acomodar);
      if (window.ResizeObserver) { var ojo = new ResizeObserver(acomodar); ojo.observe($(".m-main")); setTimeout(function () { ojo.disconnect(); }, 4000); }
    }
  }
})();
