/* Lo que hay ahora: el destacado de la portada y de Eventos, el comando !anoto y «Lo último».
   Todo sale de /api/torneo, /api/presentes y la tabla de Eventos: nadie tiene que editar la web.
   /eventos-estado.json es la única mano: {"cambios":[{"fecha":"AAAA-MM-DD","estado":"cancelado"|"pospuesto","texto":"..."}],
   "proximos":[{"cuando":"texto","que":"texto","url":"/..."}]} */
(function () {
  "use strict";
  var doc = document;
  var $ = function (s, c) { return (c || doc).querySelector(s); };
  var $$ = function (s, c) { return [].slice.call((c || doc).querySelectorAll(s)); };
  function crear(tag, clase, texto) {
    var e = doc.createElement(tag);
    if (clase) { e.className = clase; }
    if (texto !== undefined && texto !== null) { e.textContent = texto; }
    return e;
  }
  var ICONOS = {
    copa: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
    regalo: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
    tilde: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'
  };
  function icono(n) {
    var s = doc.createElement("span");
    s.className = "ic-caja";
    s.innerHTML = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONOS[n] + "</svg>";
    return s;
  }

  /* fechas en hora de Argentina (UTC-3, sin horario de verano) */
  var AR = 3 * 3600000, MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  var enAr = function (ms) { return new Date(ms - AR); };
  var diaDe = function (ms) { return Math.floor((ms - AR) / 86400000); };
  var dosCifras = function (n) { return ("0" + n).slice(-2); };
  var hora = function (ms) { var d = enAr(ms); return dosCifras(d.getUTCHours()) + ":" + dosCifras(d.getUTCMinutes()); };
  function cuando(ms) {
    var dif = diaDe(ms) - diaDe(Date.now()), d = enAr(ms);
    var dia = dif === 0 ? "hoy" : dif === 1 ? "mañana" : "el " + d.getUTCDate() + "/" + (d.getUTCMonth() + 1);
    return dia + " a las " + hora(ms);
  }

  var torneo = null, cambios = { cambios: [], proximos: [] }, falla = false, viejo = false;

  function boton(texto, href, clase) {
    var a = crear("a", clase || "btn", texto);
    a.href = href;
    if (/^https:/.test(href)) { a.target = "_blank"; a.rel = "noopener"; }
    return a;
  }
  var DISCORD = "https://discord.gg/wr52zNaXzr";

  function cambioDe(t) { return t && (cambios.cambios || []).filter(function (c) { return c.fecha === t.fecha; })[0]; }

  /* arma la tarjeta según el estado; devuelve el nombre del estado para el estilo */
  function armar(caja) {
    caja.textContent = "";
    var t = torneo, cambio = cambioDe(t);
    var cab = crear("div", "ahora-cab"), pastilla = crear("span", "pastilla"), nota = crear("span", "ahora-nota");
    pastilla.appendChild(crear("i"));
    var rotulo = crear("b"); pastilla.appendChild(rotulo);
    cab.appendChild(pastilla); cab.appendChild(nota);
    caja.appendChild(cab);
    var acciones = crear("div", "ahora-acc");

    if (!t || t.estado === "sin-torneo") {
      rotulo.textContent = falla ? "Sin datos" : "Entre eventos";
      caja.appendChild(crear("h2", "ahora-t", falla ? "No pude cargar los eventos" : "No hay nada abierto ahora"));
      caja.appendChild(crear("p", "ahora-texto", falla ? "Confirmalo en el Discord." : "Los torneos y sorteos se avisan en el Discord."));
      acciones.appendChild(boton("Ir al Discord", DISCORD));
      acciones.appendChild(boton("Ver quién ganó", "/eventos#sorteos", "btn sec"));
      caja.appendChild(acciones);
      return "nada";
    }

    var e = enAr(t.empieza), gente = (t.anotados || []).length, faltan = t.minimo - gente;
    var cuerpo = crear("div", "ahora-cuerpo"), fecha = crear("div", "fecha"), datos = crear("div", "ahora-datos");
    fecha.appendChild(crear("b", "", String(e.getUTCDate())));
    fecha.appendChild(crear("span", "", MESES[e.getUTCMonth()]));
    fecha.appendChild(crear("em", "", hora(t.empieza)));
    datos.appendChild(crear("h2", "ahora-t", t.nombre));
    var premio = crear("p", "ahora-premio");
    premio.appendChild(icono("copa"));
    premio.appendChild(crear("span", "", t.premio ? t.premio : "Premio a confirmar"));
    datos.appendChild(premio);
    cuerpo.appendChild(fecha); cuerpo.appendChild(datos);
    caja.appendChild(cuerpo);

    var estado = t.estado;
    if (cambio) {
      rotulo.textContent = cambio.estado === "cancelado" ? "Se canceló" : "Cambia de fecha";
      datos.appendChild(crear("p", "ahora-texto", cambio.texto || "El detalle está en el Discord."));
      acciones.appendChild(boton("Ver en el Discord", DISCORD));
      estado = "aviso";
    } else if (falla || viejo) {
      rotulo.textContent = "Fecha anunciada";
      datos.appendChild(crear("p", "ahora-texto", "No pude actualizar: confirmalo en el Discord."));
      acciones.appendChild(boton("Ir al Discord", DISCORD));
      estado = "aviso";
    } else if (t.estado === "abierto") {
      rotulo.textContent = "Inscripción abierta";
      nota.textContent = "Cierra " + cuando(t.cierra);
      var linea = crear("p", "ahora-gente", faltan > 0
        ? gente + " de " + t.minimo + " anotados para que se juegue"
        : gente + (gente === 1 ? " anotado" : " anotados"));
      datos.appendChild(linea);
      if (faltan > 0) {
        var barra = crear("div", "barra"), lleno = crear("i");
        lleno.style.width = Math.round(gente / t.minimo * 100) + "%";
        barra.appendChild(lleno); datos.appendChild(barra);
      }
      var cmd = crear("button", "cmd");
      cmd.type = "button"; cmd.setAttribute("data-copiar", "!anoto");
      cmd.appendChild(crear("code", "", "!anoto")); cmd.appendChild(crear("span", "", "Copiar"));
      acciones.appendChild(cmd);
      acciones.appendChild(boton("Cómo anotarme", "/torneo"));
    } else if (t.estado === "cerrado") {
      rotulo.textContent = "Inscripción cerrada";
      datos.appendChild(crear("p", "ahora-texto", faltan > 0 ? "Cerró con menos de " + t.minimo + " anotados: se pasa de fecha." : "Se juega " + cuando(t.empieza) + "."));
      acciones.appendChild(boton("Ver el torneo", "/torneo"));
      estado = "aviso";
    } else if (t.estado === "llaves") {
      var jugando = Date.now() >= t.empieza;
      rotulo.textContent = jugando ? "Se está jugando" : "Llaves listas";
      nota.textContent = jugando ? "" : "Empieza " + cuando(t.empieza);
      datos.appendChild(crear("p", "ahora-gente", gente + " jugadores"));
      acciones.appendChild(boton("Ver las llaves", "/torneo"));
      acciones.appendChild(boton("Ver en vivo", "https://www.twitch.tv/azmeyn", "btn sec"));
    } else {
      rotulo.textContent = "Terminado";
      datos.appendChild(crear("p", "ahora-texto", "Campeón: " + t.campeon));
      acciones.appendChild(boton("Ver las llaves", "/torneo"));
    }
    caja.appendChild(acciones);
    return estado;
  }

  var firma = "";
  function pintar() {
    /* solo se rearma si cambió algo: así no se pierde el foco ni parpadea cada minuto */
    var f = JSON.stringify([torneo, cambios, falla, viejo, diaDe(Date.now()), torneo && Date.now() >= torneo.empieza]);
    if (f === firma) { return; }
    firma = f;
    $$("[data-ahora]").forEach(function (caja) { caja.setAttribute("data-estado", armar(caja)); });
    var abierto = !!torneo && torneo.estado === "abierto" && !falla && !viejo && !cambioDe(torneo);
    var cmd = $('[data-cmd="anoto"]');
    if (cmd) { cmd.hidden = !abierto; }
    /* en /torneo, un torneo cancelado o pospuesto no ofrece anotarse */
    var cambio = cambioDe(torneo), pagina = $("#t-anotarse");
    if (pagina && cambio) {
      doc.body.setAttribute("data-aviso", cambio.estado);
      if (!$(".aviso-cambio")) {
        var aviso = crear("p", "aviso-cambio", (cambio.estado === "cancelado" ? "Este torneo se canceló. " : "Este torneo cambia de fecha. ") + (cambio.texto || ""));
        pagina.parentNode.insertBefore(aviso, pagina);
      }
    }
    campeones();
    logros();
    proximos();
  }

  /* campeones del 1v1: el último en grande, con su foto de Twitch, y los anteriores abajo */
  function losCampeones() {
    if (!torneo) { return []; }
    var lista = Array.isArray(torneo.campeones) ? torneo.campeones : (torneo.campeon ? [{ fecha: torneo.fecha, campeon: torneo.campeon }] : []).concat(torneo.anteriores || []);
    return lista.filter(function (c) { return c && typeof c.campeon === "string" && c.campeon && /^\d{4}-\d\d-\d\d$/.test(c.fecha); });
  }
  function foto(c, chica) {
    var s = crear("span", "camp-foto"), inicial = c.campeon.replace(/^_+/, "").charAt(0) || "?";
    s.setAttribute("aria-hidden", "true");
    if (!c.foto) { s.textContent = inicial; return s; }
    var i = crear("img");
    i.alt = ""; i.width = i.height = 176; i.decoding = "async";
    if (chica) { i.loading = "lazy"; }
    i.onerror = function () { s.textContent = inicial; };
    i.src = c.foto; s.appendChild(i);
    return s;
  }
  function puestos(c) { return [["2.º", c.segundo], ["3.º", c.tercero], ["4.º", c.cuarto]].filter(function (p) { return p[1]; }); }
  var bajado = false;
  function campeones() {
    var lista = losCampeones(), firma = JSON.stringify(lista), anio = String(enAr(Date.now()).getUTCFullYear());
    var dia = function (c) { var p = c.fecha.split("-"); return Number(p[2]) + "/" + Number(p[1]) + (p[0] === anio ? "" : "/" + p[0].slice(2)); };
    $$("[data-campeones]").forEach(function (caja) {
      caja.parentNode.hidden = !lista.length;
      if (caja.dataset.firma === firma) { return; }
      caja.dataset.firma = firma; caja.className = "camp"; caja.textContent = "";
      if (!lista.length) { return; }
      var c = lista[0], hoy = crear("div", "camp-hoy"), datos = crear("div", "camp-lado"), nick = crear("p", "camp-nick", c.campeon), d = crear("p", "camp-datos");
      if (c.foto) { var f = crear("img", "camp-fondo"); f.alt = ""; f.onerror = function () { f.remove(); }; f.src = c.foto; hoy.appendChild(f); }
      nick.style.setProperty("--n", c.campeon.length);
      var veces = lista.filter(function (x) { return x.campeon === c.campeon; }).length;
      if (veces > 1) { d.appendChild(crear("span", "camp-tit", veces + " títulos")); }
      d.appendChild(crear("span", "", dia(c)));
      if (c.jugadores) { d.appendChild(crear("span", "", c.jugadores + " jugadores")); }
      datos.appendChild(crear("p", "camp-rot", "Último campeón")); datos.appendChild(nick); datos.appendChild(d);
      var otros = puestos(c), podio = crear("ul", "camp-podio");
      otros.forEach(function (p) { var li = crear("li"); li.appendChild(crear("b", "", p[0])); li.appendChild(crear("span", "", p[1])); podio.appendChild(li); });
      if (otros.length) { datos.appendChild(podio); }
      hoy.appendChild(foto(c)); hoy.appendChild(datos); caja.appendChild(hoy);
      if (lista.length < 2) { return; }
      var ul = crear("ul", "camp-antes");
      lista.slice(1).forEach(function (x) {
        var li = crear("li"), t = crear("div");
        t.appendChild(crear("b", "", x.campeon)); t.appendChild(crear("small", "", [dia(x)].concat(puestos(x).map(function (p) { return p.join("\u00a0"); })).join(" · ")));
        li.appendChild(foto(x, true)); li.appendChild(t); ul.appendChild(li);
      });
      caja.appendChild(ul);
    });
    /* el enlace a #campeones llega antes que los datos: se baja recién cuando está pintado */
    var destino = !bajado && lista.length && location.hash === "#campeones" && doc.getElementById("campeones");
    if (destino) {
      bajado = true;
      setTimeout(function () {
        destino.scrollIntoView();
        /* las llaves y los anotados se pintan aparte: si movieron la página y nadie la tocó, se acomoda */
        var quedo = window.scrollY;
        setTimeout(function () { if (Math.abs(window.scrollY - quedo) < 3) { destino.scrollIntoView(); } }, 1200);
      }, 60);
    }
  }

  function proximos() {
    var parte = $("#proximo");
    if (!parte) { return; }
    var ul = $(".proximos", parte), lista = cambios.proximos || [];
    ul.textContent = "";
    lista.forEach(function (p) {
      var li = crear("li", "tarjeta");
      li.appendChild(crear("small", "", p.cuando));
      li.appendChild(p.url ? boton(p.que, p.url, "") : crear("b", "", p.que));
      ul.appendChild(li);
    });
    parte.hidden = !lista.length;
  }

  /* último ganador de sorteo (tabla de Eventos), campeón del torneo y quién lidera los presentes del mes */
  var sorteo = null, lider = null;
  function logros() {
    var caja = $("#ultimo .logros");
    if (!caja) { return; }
    var campeon = losCampeones()[0];
    var lista = [
      sorteo && ["regalo", "Último sorteo · " + sorteo.fecha, sorteo.quien, sorteo.premio, "/eventos#sorteos"],
      campeon && [foto(campeon), "Campeón 1v1", campeon.campeon, "Torneo del canal", "/torneo#campeones"],
      lider && ["tilde", "Más presente del mes", lider.usuario, lider.presentes + (lider.presentes === 1 ? " presente" : " presentes"), "/comunidad"]
    ].filter(Boolean);
    caja.textContent = "";
    $("#ultimo").hidden = !lista.length;
    lista.forEach(function (x) {
      var a = crear("a", "tarjeta logro"), d = crear("div");
      a.href = x[4];
      a.appendChild(typeof x[0] === "string" ? icono(x[0]) : x[0]);
      d.appendChild(crear("small", "", x[1])); d.appendChild(crear("b", "", x[2])); d.appendChild(crear("span", "", x[3]));
      a.appendChild(d); caja.appendChild(a);
    });
  }

  function json(url) {
    var corte = window.AbortSignal && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined;
    return fetch(url, { cache: "no-store", signal: corte }).then(function (r) { if (!r.ok) { throw new Error(r.status); } return r.json(); });
  }
  /* una respuesta que no tiene la forma esperada vale lo mismo que no tener respuesta */
  function sirve(d) {
    if (!d || typeof d !== "object") { return false; }
    if (d.estado === "sin-torneo") { return true; }
    return ["abierto", "cerrado", "llaves", "terminado"].indexOf(d.estado) >= 0 && typeof d.nombre === "string" && d.nombre !== "" &&
      isFinite(d.empieza) && d.empieza > 0 && isFinite(d.cierra) && d.cierra > 0 && typeof d.fecha === "string" && isFinite(d.minimo) && Array.isArray(d.anotados) && (d.estado !== "terminado" || !!d.campeon);
  }

  var pidiendo = false;
  function cargar() {
    if (pidiendo) { return; }
    pidiendo = true;
    return json("/api/torneo").then(function (d) {
      if (!sirve(d)) { throw new Error("respuesta incompleta"); }
      torneo = d; falla = false; viejo = false;
      try { localStorage.setItem("torneo", JSON.stringify(d)); } catch (e) { /* sin memoria local, sigue igual */ }
    }).catch(function () {
      /* sin datos: solo la última fecha conocida que siga vigente (hasta un día después de empezar), sin comando ni contador */
      falla = true;
      try { torneo = JSON.parse(localStorage.getItem("torneo")); } catch (e) { torneo = null; }
      if (torneo && !(sirve(torneo) && torneo.empieza + 86400000 > Date.now() && torneo.estado !== "terminado")) { torneo = null; }
      if (torneo && torneo.estado !== "sin-torneo") { viejo = true; }
    }).then(function () { pidiendo = false; pintar(); });
  }

  json("/eventos-estado.json").then(function (d) { cambios = { cambios: Array.isArray(d.cambios) ? d.cambios : [], proximos: Array.isArray(d.proximos) ? d.proximos : [] }; }).catch(function () {}).then(cargar);
  setInterval(function () { if (!doc.hidden) { cargar(); } }, 60000);
  /* al volver a la pestaña se actualiza en el momento, sin esperar el minuto */
  doc.addEventListener("visibilitychange", function () { if (!doc.hidden) { cargar(); } });

  if ($("#ultimo")) {
    fetch("/eventos").then(function (r) { return r.text(); }).then(function (t) {
      var fila = new DOMParser().parseFromString(t, "text/html").querySelector("#sorteos table.premios tbody tr");
      var c = fila ? [].map.call(fila.children, function (td) { return td.textContent.trim(); }) : [];
      if (c.length >= 4) { sorteo = { fecha: c[0], quien: c[2], premio: c[1] + " · " + c[3] }; logros(); }
    }).catch(function () {});
    json("/api/presentes").then(function (d) { lider = d.tabla && d.tabla[0]; logros(); }).catch(function () {});
  }
})();
