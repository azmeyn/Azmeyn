/* !presente 2027: solo asistencia al directo (días, racha y total del mes). Sin puntos ni tickets.
     /api/presente   -> comando del chat (clave; &p=kick para Kick)
     /api/presentes  -> tablas públicas: presentes del mes, históricos y racha más larga
   Los presentes del SoloBoom 6 (soloboom-presentes.js) se suman al mostrar, sin tocar lo guardado.
   KV CHECKINS: "as:t:<usuario>" / "as:k:<usuario>" (todo va también en la metadata, para listar sin leer uno por uno),
   "as-directos" (días en que hubo alguien presente: con eso se arma la racha) y "as-tabla" (tabla ya armada). */

import { SOLOBOOM, MES_SOLOBOOM } from "./soloboom-presentes.js";

const DIRECTOS = "as-directos";
const TABLA = "as-tabla";
const CADA_MS = 5 * 60000;   // la tabla se rearma como mucho cada 5 minutos (el plan gratis tiene tope de listados)
const TOPE = 10;
const NO_PARTICIPAN = new Set([
  "azmeyn", "streamelements", "nightbot", "moobot", "fossabot", "botrix", "botrixoficial",
  "kickbot", "wizebot", "streamlabs", "kofistreambot", "sery_bot", "soundalerts", "glitchstudios"
]);

export function noParticipa(user) { return NO_PARTICIPAN.has(user); }

export async function rutaPresente(url, env, ay) {
  if (!env.CHECKINS || !env.PRESENTE_KEY) { return ay.plain("!presente todavía no está configurado"); }
  const kick = url.searchParams.get("p") === "kick";
  const clave = url.searchParams.get("key");
  if (!ay.same(clave, env.PRESENTE_KEY) && !(kick && ay.same(clave, env.PRESENTE_KEY_KICK))) { return ay.plain("No autorizado", 401); }
  const user = ay.cleanUser(url.searchParams.get("user"));
  if (!user) { return ay.plain("No pude leer tu usuario, probá de nuevo"); }
  if (NO_PARTICIPAN.has(user)) { return ay.plain("@" + user + " no participa"); }
  if (!(await ay.twitchLive(env))) { return ay.plain("@" + user + " el !presente cuenta solo con el directo prendido"); }

  const hoy = ay.diaDeJuego(Date.now());
  const mes = hoy.slice(0, 7);
  const donde = "as:" + (kick ? "k:" : "t:") + user;
  const antes = (await env.CHECKINS.get(donde, "json")) || { d: "", s: 0, t: 0, m: "", n: 0 };
  // lo que este usuario traía del SoloBoom en este mes (fue solo por Twitch)
  const traia = !kick && mes === MES_SOLOBOOM && Object.hasOwn(SOLOBOOM, user) ? SOLOBOOM[user][1] : 0;
  if (antes.d === hoy) { return ay.plain("@" + user + " ya diste el presente hoy ✅ · este mes: " + (antes.n + traia)); }

  const directos = (await env.CHECKINS.get(DIRECTOS, "json")) || [];
  const anterior = directos.filter(function (d) { return d < hoy; }).pop();
  if (directos.indexOf(hoy) < 0) {
    // si falla es porque otro presente del mismo momento ya lo está anotando
    try { await ay.kvPut(env, DIRECTOS, JSON.stringify(directos.concat(hoy).slice(-60))); } catch (e) { console.log("presentes: " + (e && e.message)); }
  }
  const nuevo = {
    d: hoy,
    s: antes.d && antes.d === anterior ? antes.s + 1 : 1,   // racha de directos seguidos, no de días del almanaque
    t: antes.t + 1,
    m: mes,
    n: antes.m === mes ? antes.n + 1 : 1
  };
  nuevo.r = Math.max(antes.r || antes.s || 0, nuevo.s);   // récord: la racha más larga que tuvo, aunque después se corte
  await ay.kvPut(env, donde, JSON.stringify(nuevo), { metadata: nuevo });
  return ay.plain("@" + user + " presente ✅ · este mes: " + (nuevo.n + traia) + (nuevo.s > 1 ? " · " + nuevo.s + " directos seguidos" : ""));
}

async function armar(env, hoy) {
  const mes = hoy.slice(0, 7);
  const ocultos = new Set(String(env.PRESENTES_OCULTOS || "").toLowerCase().split(/[\s,]+/));
  const gente = new Map();   // "t:usuario" o "k:usuario"
  for (const [usuario, v] of Object.entries(SOLOBOOM)) {   // [presentes en total, presentes de diciembre, racha]
    gente.set("t:" + usuario, { usuario: usuario, plataforma: "twitch", total: v[0], mes: mes === MES_SOLOBOOM ? v[1] : 0, racha: v[2] });
  }
  let cursor;
  do {
    const tanda = await env.CHECKINS.list({ prefix: "as:", cursor: cursor });
    for (const k of tanda.keys) {
      const r = k.metadata;
      if (!r) { continue; }
      const id = k.name.slice(3);
      const g = gente.get(id) || { usuario: k.name.slice(5), plataforma: k.name[3] === "k" ? "kick" : "twitch", total: 0, mes: 0, racha: 0 };
      g.total += r.t;
      if (r.m === mes) { g.mes += r.n; }
      g.racha = Math.max(g.racha, r.r || r.s);
      gente.set(id, g);
    }
    cursor = tanda.list_complete ? undefined : tanda.cursor;
  } while (cursor);
  const todos = Array.from(gente.values()).filter(function (g) { return !ocultos.has(g.usuario) && !NO_PARTICIPAN.has(g.usuario); });
  const ordenar = function (campo, nombre) {
    return todos.filter(function (g) { return g[campo] > 0; })
      .sort(function (a, b) { return b[campo] - a[campo] || a.usuario.localeCompare(b.usuario); })
      .map(function (g) { const f = { usuario: g.usuario, plataforma: g.plataforma }; f[nombre] = g[campo]; return f; });
  };
  const delMes = ordenar("mes", "presentes"), historico = ordenar("total", "presentes"), rachas = ordenar("racha", "racha");
  return {
    mes: mes, hecho: Date.now(), total: delMes.length, totalHistorico: historico.length,
    tabla: delMes.slice(0, TOPE), historico: historico.slice(0, TOPE), rachas: rachas.slice(0, TOPE)
  };
}

export async function rutaPresentes(request, env, ctx, ay) {
  // la copia de 5 minutos en la caché evita que muchas visitas gasten los listados y escrituras del plan gratis
  const cache = typeof caches !== "undefined" && caches.default;
  const llave = new Request(new URL("/api/presentes?v=2", request.url).toString());   // cambiar v si cambia lo que devuelve
  if (cache) { const guardada = await cache.match(llave); if (guardada) { return guardada; } }
  let datos = null;
  const hoy = ay.diaDeJuego(Date.now());
  const sirve = function (d) { return !!d && !!d.historico && d.mes === hoy.slice(0, 7); };
  try {
    datos = await env.CHECKINS.get(TABLA, "json");
    if (!sirve(datos) || Date.now() - datos.hecho > CADA_MS) {
      datos = await armar(env, hoy);
      try { await env.CHECKINS.put(TABLA, JSON.stringify(datos)); } catch (e) { }
    }
  } catch (e) {
    console.log("presentes: " + (e && e.message));
    if (!sirve(datos)) { datos = null; }   // una tabla de otro mes o incompleta es peor que avisar que no se puede
  }
  const res = new Response(JSON.stringify(datos ? { mes: datos.mes, total: datos.total, totalHistorico: datos.totalHistorico, tabla: datos.tabla, historico: datos.historico, rachas: datos.rachas } : { error: true }), {
    status: datos ? 200 : 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": datos ? "public, max-age=60, s-maxage=300" : "no-store" }
  });
  if (cache && datos) { ctx.waitUntil(cache.put(llave, res.clone())); }
  return res;
}
