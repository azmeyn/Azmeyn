/* Torneo 1v1: inscripción por chat, llaves automáticas y resultados.
     /api/anoto         -> !participo del chat (clave; &p=kick para Kick)
     /api/torneo-mod    -> !torneo <gana|tercero|sumar|sacar|sortear|deshacer> <nick>  (solo mods, con clave)
     /api/torneo        -> estado público: anotados, llaves y campeón
   Todo se guarda en un Durable Object (clase Torneo): atiende de a un pedido, así dos cargas juntas
   no se pisan y las llaves no se pueden volver a sortear solas. Cada torneo es un registro "t:<id>".
   Si un torneo se pasa de fecha: cambiar su fecha en FIJOS y agregarle id con la fecha vieja (no se pierden los anotados). */

import { PREMIOS_TORNEO } from "./premios.js";

const AR = 3 * 3600000;                 // Argentina = UTC-3, sin horario de verano
const MINIMO = 4;
const MAXIMO = 256;                     // tope técnico contra abusos, no es un cupo
const UN_DIA = 86400000;
const SORTEO_A_MANO = ["2026-12-30"];     // en estos la inscripción cierra a su hora, pero las llaves salen recién con !torneo sortear (Maxi, 30/12)
const CIERRA_ANTES = 20 * 60000;           // la inscripción cierra 20 minutos antes de empezar (Maxi, 30/12)

// Torneos con fecha propia. Después de estos, hay uno el día 15 de cada mes.
// El premio sale de premios.js para todos; «premio» acá es solo para los ya jugados con otro.
const FIJOS = [
  { fecha: "2026-12-30", nombre: "Torneo 1v1", premio: "1.350 RP o US$ 10" },
  { fecha: "2027-01-30", nombre: "Torneo 1v1 de enero" }  // enero va el 30 y no el 15 (Maxi, 29/12)
];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function armarTorneo(fecha, nombre, premio, id) {
  const [a, m, d] = fecha.split("-").map(Number);
  const empieza = Date.UTC(a, m - 1, d, 21, 0) + AR;
  const cierra = empieza - CIERRA_ANTES;
  const p = PREMIOS_TORNEO["1v1"];
  return { id: id || fecha, fecha: fecha, nombre: nombre, premio: premio || p.campeon, segundo: premio ? null : p.finalista, cierra: cierra, empieza: empieza };
}

/* El torneo vigente: se mantiene a la vista hasta un día después de empezar; después abre el siguiente. */
export function torneoVigente(ahora) {
  for (const f of FIJOS) {
    const t = armarTorneo(f.fecha, f.nombre, f.premio, f.id);
    if (ahora < t.empieza + UN_DIA) { return t; }
  }
  const hoy = new Date(ahora - AR);
  for (let i = 0; i < 3; i++) {
    const d = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + i, 15));
    if (d.getUTCFullYear() < 2027) { continue; }
    const t = armarTorneo(d.toISOString().slice(0, 10), "Torneo 1v1 de " + MESES[d.getUTCMonth()]);
    if (ahora < t.empieza + UN_DIA) { return t; }
  }
  return null;
}

/* ---------- llaves ---------- */

// Sorteo repetible: con la misma lista y la misma semilla sale igual (dos pedidos a la vez no arman llaves distintas).
async function mezclar(lista, semilla) {
  const marcas = await Promise.all(lista.map(async function (n) {
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(semilla + "|" + n));
    return [Array.from(new Uint8Array(h)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join(""), n];
  }));
  return marcas.sort(function (a, b) { return a[0] < b[0] ? -1 : 1; }).map(function (x) { return x[1]; });
}

/* Eliminación directa. Si la cantidad no es 2, 4, 8, 16..., algunos pasan libres la primera ronda. */
export function armarRondas(nombres) {
  let tam = 1;
  while (tam < nombres.length) { tam *= 2; }
  const libres = tam - nombres.length;
  const primera = [];
  let i = 0;
  for (let c = 0; c < tam / 2; c++) {
    if (c < libres) { primera.push({ a: nombres[i++], b: null, g: null }); }
    else { primera.push({ a: nombres[i++], b: nombres[i++], g: null }); }
  }
  // los pases libres repartidos entre las dos mitades de la llave
  const orden = [];
  for (let c = 0; c < primera.length; c += 2) { orden.push(primera[c]); }
  for (let c = 1; c < primera.length; c += 2) { orden.push(primera[c]); }
  const rondas = [orden];
  for (let n = orden.length / 2; n >= 1; n /= 2) {
    rondas.push(Array.from({ length: n }, function () { return { a: null, b: null, g: null }; }));
  }
  return rellenar(rondas);
}

// Pasa a cada ganador (o al que quedó libre) a la ronda que sigue.
function rellenar(rondas) {
  for (let r = 0; r < rondas.length - 1; r++) {
    rondas[r].forEach(function (p, i) {
      const pasa = p.g || (r === 0 && p.a && !p.b ? p.a : null);
      rondas[r + 1][Math.floor(i / 2)][i % 2 ? "b" : "a"] = pasa;
    });
  }
  return rondas;
}

export function marcarGanador(rondas, nick, cuando) {
  for (const ronda of rondas) {
    for (const p of ronda) {
      if (!p.g && p.a && p.b && (p.a === nick || p.b === nick)) {
        p.g = nick;
        p.h = cuando || 0;
        rellenar(rondas);
        return p.a === nick ? p.b : p.a;
      }
    }
  }
  return null;
}

// Borra el resultado más avanzado de ese jugador. Si el cruce siguiente ya se jugó, hay que deshacer ese primero.
export function deshacer(rondas, nick) {
  for (let r = rondas.length - 1; r >= 0; r--) {
    for (let i = 0; i < rondas[r].length; i++) {
      const p = rondas[r][i];
      if (p.g !== nick) { continue; }
      const sigue = rondas[r + 1] && rondas[r + 1][Math.floor(i / 2)];
      if (sigue && sigue.g) { return { bloquea: sigue.g }; }
      p.g = null;
      delete p.h;
      rellenar(rondas);
      return { ok: true };
    }
  }
  return null;
}

const hayResultados = function (d) { return !!d.rondas && d.rondas.some(function (r) { return r.some(function (p) { return p.g; }); }); };
const nombres = function (d) { return d.gente.map(function (g) { return g.u; }); };
const campeonDe = function (d) { return d.rondas ? d.rondas[d.rondas.length - 1][0].g : null; };

/* 3er y 4to puesto (Maxi, 30/12): lo juegan los que pierden las semifinales. Va aparte de las llaves: la final no cambia. */
export function terceroDe(d) {
  const semis = d.rondas && d.rondas[d.rondas.length - 2];
  if (!semis || semis.length !== 2) { return null; }
  const pierde = function (p) { return p.g ? (p.g === p.a ? p.b : p.a) : null; };
  const a = pierde(semis[0]), b = pierde(semis[1]);
  return { a: a, b: b, g: a && b && (d.tercero === a || d.tercero === b) ? d.tercero : null };
}
const enMinuscula = function (t) { return t.nombre.replace("Torneo", "torneo"); };
const fechaCorta = function (t) { const p = t.fecha.split("-"); return Number(p[2]) + "/" + Number(p[1]); };

// Si los anotados son impares, uno queda afuera por sorteo (Maxi, 30/12): el último de la lista ya mezclada.
async function sortear(d) {
  d.afuera = null;
  if (d.gente.length < MINIMO) { d.rondas = null; return; }
  const orden = await mezclar(nombres(d), crypto.randomUUID());
  if (orden.length % 2) { d.afuera = orden.pop(); }
  d.rondas = armarRondas(orden);
}
// lo que se dice en el chat después de sortear: quién queda afuera y, si el anterior vuelve a entrar, también
const avisoAfuera = function (d, antes) {
  const volvio = antes && antes !== d.afuera && d.rondas && nombres(d).includes(antes) ? " · vuelve a entrar @" + antes : "";
  return volvio + (d.afuera ? " · afuera por sorteo (eran impares): @" + d.afuera : "");
};

const puestos = function (d) {
  const final = d.rondas[d.rondas.length - 1][0], x = terceroDe(d);
  return { segundo: final.g === final.a ? final.b : final.a, tercero: x ? x.g : null, cuarto: x && x.g ? (x.g === x.a ? x.b : x.a) : null };
};

/* Campeones de los torneos anteriores: quedan en la página aunque abra el siguiente. */
async function anotarCampeon(guardado, t, campeon, d) {
  const lista = ((await guardado.get("campeones")) || []).filter(function (c) { return c.id !== t.id; });
  if (campeon) { lista.push(Object.assign({ id: t.id, fecha: t.fecha, nombre: t.nombre, campeon: campeon }, puestos(d))); }
  lista.sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
  await guardado.put("campeones", lista.slice(0, 24));
}

// Lo que se muestra de cada campeón: los otros puestos, cuántos jugaron y quiénes del podio se anotaron desde Twitch (para sus fotos).
const detalle = function (d) {
  if (!d || !campeonDe(d)) { return {}; }
  const p = puestos(d), podio = [campeonDe(d), p.segundo, p.tercero];
  return Object.assign(p, {
    twitch: d.gente.filter(function (g) { return g.p === "twitch" && podio.includes(g.u); }).map(function (g) { return g.u; }),
    jugadores: d.rondas[0].reduce(function (n, p) { return n + (p.a ? 1 : 0) + (p.b ? 1 : 0); }, 0)
  });
};
// Todos los campeones, el último primero. Los detalles salen de lo guardado de cada torneo.
async function listaCampeones(guardado) {
  const lista = (await guardado.get("campeones")) || [];
  return Promise.all(lista.map(async function (c) { return Object.assign({}, c, detalle(await guardado.get("t:" + c.id))); }));
}

/* ---------- el que guarda y decide ---------- */

async function atender(guardado, pedido, ahora) {
  const t = torneoVigente(ahora);
  const anteriores = pedido.op === "estado" ? ((await guardado.get("campeones")) || []).filter(function (c) { return !t || c.id !== t.id; }) : [];
  const campeones = pedido.op === "estado" ? await listaCampeones(guardado) : [];
  if (!t) {
    if (pedido.op === "estado") { return { estado: "sin-torneo", anteriores: anteriores, campeones: campeones }; }
    return { texto: pedido.op === "anoto" ? "@" + pedido.user + " ahora no hay torneo abierto" : "Ahora no hay torneo" };
  }
  const clave = "t:" + t.id;
  const d = (await guardado.get(clave)) || { gente: [], rondas: null, fuera: [] };
  const guardar = function () { return guardado.put(clave, d); };
  if (!d.rondas && ahora >= t.cierra && d.gente.length >= MINIMO && !SORTEO_A_MANO.includes(t.id)) { await sortear(d); await guardar(); }

  if (pedido.op === "estado") {
    const estado = d.rondas ? (campeonDe(d) ? "terminado" : "llaves") : (ahora < t.cierra ? "abierto" : "cerrado");
    return {
      estado: estado, nombre: t.nombre, fecha: t.fecha, premio: t.premio, segundo: t.segundo, cierra: t.cierra, empieza: t.empieza, minimo: MINIMO,
      anotados: nombres(d), afuera: d.rondas ? d.afuera || null : null, rondas: d.rondas, tercero: terceroDe(d), campeon: campeonDe(d), anteriores: anteriores, campeones: campeones
    };
  }

  if (pedido.op === "anoto") {
    const yo = "@" + pedido.user;
    if (d.rondas && d.afuera === pedido.user) { return { texto: yo + " quedaste afuera por el sorteo de impares. azmeyn.com/torneo" }; }
    if (nombres(d).includes(pedido.user)) { return { texto: yo + " ya estás anotado ✅ azmeyn.com/torneo" }; }
    if (ahora >= t.cierra || d.rondas) { return { texto: yo + " la inscripción ya cerró. Las llaves: azmeyn.com/torneo" }; }
    if (d.fuera.includes(pedido.user)) { return { texto: yo + " un mod te sacó de este torneo, hablalo con un mod" }; }
    if (d.gente.length >= MAXIMO) { return { texto: yo + " no entra más nadie en este torneo" }; }
    d.gente.push({ u: pedido.user, p: pedido.plataforma });
    await guardar();
    return { texto: yo + " anotado al " + enMinuscula(t) + " ✅ Se juega el " + fechaCorta(t) + " a las 21:00 · azmeyn.com/torneo" };
  }

  const accion = pedido.accion, nick = pedido.nick;
  const ayuda = { texto: "Torneo: azmeyn.com/torneo · mods: !torneo gana|tercero|sumar|sacar|deshacer nick · !torneo sortear" };

  if (!accion || accion === "-") { return { texto: "Torneo 1v1: azmeyn.com/torneo" }; }   // !torneo solo: sin la ayuda de los mods (Maxi, 31/12)
  if (accion === "sortear") {
    if (hayResultados(d)) { return { texto: "Ya hay partidas jugadas, no se vuelve a sortear" }; }
    if (ahora < t.cierra && pedido.extra !== "ya") { return { texto: "Las llaves salen solas a las 20:40 del día del torneo. Para sortear ahora y cerrar la inscripción: !torneo sortear ya" }; }
    if (d.gente.length < MINIMO) { return { texto: "Hacen falta al menos " + MINIMO + " anotados" }; }
    const antes = d.afuera;
    await sortear(d);
    await guardar();
    return { texto: "Llaves sorteadas con " + (d.gente.length - (d.afuera ? 1 : 0)) + " jugadores ✅" + avisoAfuera(d, antes) + " · azmeyn.com/torneo" };
  }
  if (!nick) { return ayuda; }

  if (accion === "sumar" || accion === "sacar") {
    const esta = nombres(d).includes(nick);
    if (accion === "sumar" && esta) { return { texto: nick + " ya estaba anotado" + (d.rondas && d.afuera === nick ? " (quedó afuera por el sorteo de impares)" : "") }; }
    if (accion === "sacar" && !esta) { return { texto: nick + " no está anotado" }; }
    if (hayResultados(d)) { return { texto: "El torneo ya empezó: el que no llega queda afuera (!torneo gana rival)" }; }
    if (accion === "sumar" && d.gente.length >= MAXIMO) { return { texto: "No entra más nadie en este torneo" }; }
    const habia = !!d.rondas, antes = d.afuera;
    const saleElDeAfuera = habia && accion === "sacar" && d.afuera === nick;   // no estaba en las llaves: no se tocan
    d.fuera = d.fuera.filter(function (u) { return u !== nick; });
    if (accion === "sumar") { d.gente.push({ u: nick, p: "mano" }); }
    else { d.gente = d.gente.filter(function (g) { return g.u !== nick; }); d.fuera.push(nick); }
    if (saleElDeAfuera) { d.afuera = null; }
    else if (habia) { await sortear(d); }
    await guardar();
    const aviso = !habia ? "" : saleElDeAfuera ? " · no estaba en las llaves, no cambian" : (d.rondas ? " · llaves rearmadas" + avisoAfuera(d, antes) : " · quedan menos de " + MINIMO + ": se borraron las llaves");
    return { texto: nick + (accion === "sumar" ? " anotado ✅" : " fuera ✅") + aviso };
  }

  if (accion === "tercero") {
    const x = terceroDe(d);
    if (!x || !x.a || !x.b) { return { texto: "El 3er puesto se juega cuando terminan las dos semifinales" }; }
    if (nick !== x.a && nick !== x.b) { return { texto: "El 3er puesto lo juegan " + x.a + " y " + x.b }; }
    d.tercero = nick;                                    // si se cargó mal, se repite con el otro nick
    await guardar();
    if (campeonDe(d)) { await anotarCampeon(guardado, t, campeonDe(d), d); }
    return { texto: "🥉 " + nick + " se queda con el 3er puesto · 4to: " + (nick === x.a ? x.b : x.a) };
  }

  if (accion === "gana" || accion === "deshacer") {
    if (!d.rondas) { return { texto: "Todavía no hay llaves" }; }
    if (accion === "deshacer") {
      const habiaCampeon = campeonDe(d);
      const r = deshacer(d.rondas, nick);
      if (!r) { return { texto: "No encontré un resultado de " + nick }; }
      if (r.bloquea) { return { texto: "Primero hay que deshacer el cruce siguiente: !torneo deshacer " + r.bloquea }; }
      await guardar();
      if (habiaCampeon && !campeonDe(d)) { await anotarCampeon(guardado, t, null); }
      return { texto: "Resultado de " + nick + " borrado ✅" };
    }
    // dos mods anotando la misma partida no lo hacen ganar también la que sigue
    if (d.rondas.some(function (r) { return r.some(function (p) { return p.g === nick && ahora - p.h < 120000; }); })) {
      return { texto: nick + " ya quedó como ganador recién. Si es otra partida, repetilo en 2 minutos" };
    }
    const rival = marcarGanador(d.rondas, nick, ahora);
    if (!rival) { return { texto: nick + " no tiene una partida pendiente" }; }
    await guardar();
    if (campeonDe(d)) {
      await anotarCampeon(guardado, t, campeonDe(d), d);
      return { texto: "🏆 " + nick + " es el campeón del " + enMinuscula(t) };
    }
    return { texto: nick + " le ganó a " + rival + " ✅ azmeyn.com/torneo" };
  }
  return ayuda;
}

export class Torneo {
  constructor(state) { this.guardado = state.storage; this.cola = Promise.resolve(); }
  fetch(request) {
    const yo = this;
    const turno = this.cola.then(async function () {
      return new Response(JSON.stringify(await atender(yo.guardado, await request.json(), Date.now())));
    });
    this.cola = turno.catch(function () {});   // un error no traba a los que vienen atrás
    return turno;
  }
}

/* ---------- lo que corre en el worker ---------- */

async function pedir(env, datos) {
  const objeto = env.TORNEO.get(env.TORNEO.idFromName("torneo"));
  const r = await objeto.fetch("https://torneo/", { method: "POST", body: JSON.stringify(datos) });
  return r.json();
}

export async function rutaAnoto(url, env, ay) {
  if (!env.TORNEO || !env.PRESENTE_KEY) { return ay.plain("!participo todavía no está configurado"); }
  const kick = url.searchParams.get("p") === "kick";
  const clave = url.searchParams.get("key");
  if (!ay.same(clave, env.PRESENTE_KEY) && !(kick && ay.same(clave, env.PRESENTE_KEY_KICK))) { return ay.plain("No autorizado", 401); }
  const user = ay.cleanUser(url.searchParams.get("user"));
  if (!user) { return ay.plain("No pude leer tu usuario, probá de nuevo"); }
  if (ay.noParticipa(user)) { return ay.plain("@" + user + " no participa"); }
  try { return ay.plain((await pedir(env, { op: "anoto", user: user, plataforma: kick ? "kick" : "twitch" })).texto); }
  catch (e) { console.log("torneo: " + (e && e.message)); return ay.plain("@" + user + " no pude anotarte, probá de nuevo"); }
}

export async function rutaTorneoMod(url, env, ay) {
  if (!env.TORNEO || !env.PRESENTE_KEY) { return ay.plain("!torneo todavía no está configurado"); }
  if (!ay.same(url.searchParams.get("key"), env.PRESENTE_KEY)) { return ay.plain("No autorizado", 401); }
  const crudo = String(url.searchParams.get("n") || "").toLowerCase().replace(/^@/, "");
  const datos = { op: "mod", accion: String(url.searchParams.get("a") || "").toLowerCase(), nick: ay.cleanUser(crudo), extra: crudo };
  try { return ay.plain((await pedir(env, datos)).texto); }
  catch (e) { console.log("torneo: " + (e && e.message)); return ay.plain("No pude guardar, probá de nuevo"); }
}

// La foto solo va si se anotó desde Twitch: con un nombre de Kick podría ser la de otra persona. Sin foto, sale la inicial.
export async function ponerFotos(campeones, fotos) {
  const de = campeones.reduce(function (l, c) { return l.concat(c.twitch || []); }, []);
  let caras = {};
  if (de.length && fotos) { try { caras = await fotos(Array.from(new Set(de))); } catch (e) { console.log("fotos: " + (e && e.message)); } }
  campeones.forEach(function (c) {
    c.fotos = {};
    (c.twitch || []).forEach(function (n) { if (caras[n]) { c.fotos[n] = caras[n]; } });
    c.foto = c.fotos[c.campeon] || null;
    delete c.twitch;
  });
}

export async function rutaTorneo(request, env, ctx, fotos) {
  // copia de 20 segundos en la caché: muchas visitas juntas no pegan todas en el mismo lugar
  const cache = typeof caches !== "undefined" && caches.default;
  const llave = new Request(new URL("/api/torneo?v=2", request.url).toString());
  if (cache) { const guardada = await cache.match(llave); if (guardada) { return guardada; } }
  let datos = null;
  try { datos = await pedir(env, { op: "estado" }); await ponerFotos(datos.campeones, fotos); }
  catch (e) { console.log("torneo: " + (e && e.message)); }
  const res = new Response(JSON.stringify(datos || { error: true }), {
    status: datos ? 200 : 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": datos ? "public, max-age=15, s-maxage=20" : "no-store" }
  });
  if (cache && datos) { ctx.waitUntil(cache.put(llave, res.clone())); }
  return res;
}
