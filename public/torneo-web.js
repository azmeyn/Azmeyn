/* azmeyn.com/torneo: anotados, llaves y campeón (datos de /api/torneo, se actualiza cada minuto). */
(function () {
  "use strict";
  var doc = document;
  var $ = function (id) { return doc.getElementById(id); };
  function crear(tag, clase, texto) {
    var e = doc.createElement(tag);
    if (clase) { e.className = clase; }
    if (texto !== undefined) { e.textContent = texto; }
    return e;
  }
  var enArg = function (ms) { var d = new Date(ms - 3 * 3600000); return d.getUTCDate() + "/" + (d.getUTCMonth() + 1); };
  var horaArg = function (ms) { var d = new Date(ms - 3 * 3600000); return d.getUTCHours() + ":" + ("0" + d.getUTCMinutes()).slice(-2); };
  var NOMBRES = ["Final", "Semifinal", "Cuartos", "Octavos", "16avos", "32avos"];
  var TEXTOS = { abierto: "inscripción abierta", cerrado: "inscripción cerrada", llaves: "llaves sorteadas", terminado: "torneo terminado" };

  function jugador(nombre, cruce, primera) {
    if (!nombre) { return crear("p", "libre", primera ? "pasa libre" : "a definir"); }
    var e = crear("p", cruce.g ? (cruce.g === nombre ? "gano" : "perdio") : "", nombre);
    e.title = nombre;
    return e;
  }

  function anteriores(lista) {
    var ul = $("t-anteriores");
    $("t-anteriores-caja").hidden = !lista.length;
    ul.textContent = "";
    lista.forEach(function (c) { 
      var puestos = [["2.º", c.segundo], ["3.º", c.tercero], ["4.º", c.cuarto]].filter(function (p) { return p[1]; }).map(function (p) { return " · " + p[0] + " " + p[1]; }).join("");
      ul.appendChild(crear("li", "", "🏆 " + c.campeon + " · " + enArg(Date.parse(c.fecha + "T12:00:00-03:00")) + puestos));
    });
  }

  function pintar(d) {
    anteriores(d.anteriores || []);
    if (d.estado === "sin-torneo") {
      $("t-fecha").textContent = "Pronto"; $("t-cuantos").textContent = "0"; $("t-estado").textContent = "todavía no hay fecha";
      $("t-vacio").textContent = "Todavía no hay un torneo abierto."; return;
    }
    var gente = d.anotados || [];
    if (d.nombre !== "Torneo 1v1") { $("t-nombre").textContent = d.nombre; }
    $("t-premio").textContent = d.premio || "A confirmar";
    $("t-premio-nota").textContent = d.premio ? "" : "se anuncia antes del torneo";
    $("t-fecha").textContent = enArg(d.empieza);
    $("t-cierre").textContent = enArg(d.cierra) + " a las " + horaArg(d.cierra);
    $("t-cuantos").textContent = gente.length;
    $("t-estado").textContent = TEXTOS[d.estado] || "";
    $("t-anotarse").hidden = d.estado !== "abierto";
    var campeon = $("t-campeon");
    campeon.hidden = !d.campeon;
    if (d.campeon) { campeon.querySelector("b").textContent = d.campeon; }

    var lista = $("t-gente");
    lista.textContent = "";
    gente.forEach(function (n) { lista.appendChild(crear("li", "", n === d.afuera ? n + " · afuera por sorteo" : n)); });
    var vacio = $("t-vacio");
    vacio.hidden = gente.length > 0 && !(d.estado === "cerrado" && gente.length < d.minimo);
    vacio.textContent = d.estado === "cerrado" && gente.length < d.minimo
      ? "Cerró con menos de " + d.minimo + " anotados: se pasa de fecha."
      : "Todavía no hay anotados.";

    var caja = $("t-llaves-caja"), llaves = $("t-llaves");
    caja.hidden = !d.rondas;
    llaves.textContent = "";
    $("t-afuera").hidden = !d.afuera;
    $("t-afuera").textContent = d.afuera ? "Eran impares: " + d.afuera + " quedó afuera por sorteo." : "";
    (d.rondas || []).forEach(function (ronda, r) {
      var col = crear("div", "ronda");
      col.appendChild(crear("h3", "", NOMBRES[d.rondas.length - 1 - r] || "Ronda " + (r + 1)));
      ronda.forEach(function (c) {
        var cruce = crear("div", "cruce");
        cruce.appendChild(jugador(c.a, c, r === 0));
        cruce.appendChild(jugador(c.b, c, r === 0));
        col.appendChild(cruce);
      });
      if (d.tercero && r === d.rondas.length - 1) {
        var t = d.tercero, otro = crear("div", "cruce"), grupo = crear("div"), juega = [jugador(t.a, t), jugador(t.b, t)];
        grupo.appendChild(crear("h3", "t-tercero", "3er y 4to puesto"));
        if (t.g) { juega.forEach(function (e) { e.classList.add("puesto"); e.dataset.puesto = e.title === t.g ? "3.º" : "4.º"; }); }
        juega.forEach(function (e) { otro.appendChild(e); });
        grupo.appendChild(otro);
        col.appendChild(grupo);
      }
      llaves.appendChild(col);
    });
  }

  function cargar() {
    fetch("/api/torneo", { cache: "no-store" }).then(function (r) { if (!r.ok) { throw new Error(r.status); } return r.json(); })
      .then(pintar)
      .catch(function () {
        $("t-estado").textContent = "no se pudo cargar";
        if (!$("t-gente").children.length) { $("t-vacio").hidden = false; $("t-vacio").textContent = "No se pudo cargar. Probá de nuevo en un rato."; }
      });
  }
  cargar();
  setInterval(function () { if (!doc.hidden) { cargar(); } }, 60000);
})();
