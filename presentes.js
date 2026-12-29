/* !presente 2027: solo asistencia al directo (días, racha y total del mes). Sin puntos ni tickets.
     /api/presente   -> comando del chat (clave; &p=kick para Kick)
     /api/presentes  -> tabla pública del mes (usuario y presentes)
   KV CHECKINS: "as:t:<usuario>" / "as:k:<usuario>" (todo va también en la metadata, para listar sin leer uno por uno),
   "as-directos" (días en que hubo alguien presente: con eso se arma la racha) y "as-tabla" (tabla ya armada). */

const DIRECTOS = "as-directos";
const TABLA = "as-tabla";
const CADA_MS = 5 * 60000;   // la tabla se rearma como mucho cada 5 minutos (el plan gratis tiene tope de listados)
const TOPE = 10;
const NO_PARTICIPAN = new Set([
  "azmeyn", "streamelements", "nightbot", "moobot", "fossabot", "botrix", "botrixoficial",
  "kickbot", "wizebot", "streamlabs", "kofistreambot", "sery_bot", "soundalerts", "glitchstudios"
]);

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
  if (antes.d === hoy) { return ay.plain("@" + user + " ya diste el presente hoy ✅ · este mes: " + antes.n); }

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
  return ay.plain("@" + user + " presente ✅ · este mes: " + nuevo.n + (nuevo.s > 1 ? " · " + nuevo.s + " directos seguidos" : ""));
}

async function armar(env, hoy) {
  const mes = hoy.slice(0, 7);
  const ocultos = new Set(String(env.PRESENTES_OCULTOS || "").toLowerCase().split(/[\s,]+/));
  const filas = [];    // presentes del mes
  const rachas = [];   // récord de cada uno, de cualquier mes
  let cursor;
  do {
    const tanda = await env.CHECKINS.list({ prefix: "as:", cursor: cursor });
    for (const k of tanda.keys) {
      const r = k.metadata;
      const usuario = k.name.slice(5);
      if (!r || ocultos.has(usuario) || NO_PARTICIPAN.has(usuario)) { continue; }
      const plataforma = k.name[3] === "k" ? "kick" : "twitch";
      rachas.push({ usuario: usuario, plataforma: plataforma, racha: r.r || r.s });
      if (r.m === mes) { filas.push({ usuario: usuario, plataforma: plataforma, presentes: r.n }); }
    }
    cursor = tanda.list_complete ? undefined : tanda.cursor;
  } while (cursor);
  filas.sort(function (a, b) { return b.presentes - a.presentes || a.usuario.localeCompare(b.usuario); });
  rachas.sort(function (a, b) { return b.racha - a.racha || a.usuario.localeCompare(b.usuario); });
  return { mes: mes, hecho: Date.now(), total: filas.length, tabla: filas.slice(0, TOPE), rachas: rachas.slice(0, TOPE) };
}

export async function rutaPresentes(request, env, ctx, ay) {
  // la copia de 5 minutos en la caché evita que muchas visitas gasten los listados y escrituras del plan gratis
  const cache = typeof caches !== "undefined" && caches.default;
  const llave = new Request(new URL("/api/presentes", request.url).toString());
  if (cache) { const guardada = await cache.match(llave); if (guardada) { return guardada; } }
  let datos = null;
  try {
    const hoy = ay.diaDeJuego(Date.now());
    datos = await env.CHECKINS.get(TABLA, "json");
    if (!datos || !datos.rachas || datos.mes !== hoy.slice(0, 7) || Date.now() - datos.hecho > CADA_MS) {
      datos = await armar(env, hoy);
      try { await env.CHECKINS.put(TABLA, JSON.stringify(datos)); } catch (e) { }
    }
  } catch (e) {
    console.log("presentes: " + (e && e.message));
  }
  const res = new Response(JSON.stringify(datos ? { mes: datos.mes, total: datos.total, tabla: datos.tabla, rachas: datos.rachas } : { error: true }), {
    status: datos ? 200 : 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": datos ? "public, max-age=60, s-maxage=300" : "no-store" }
  });
  if (cache && datos) { ctx.waitUntil(cache.put(llave, res.clone())); }
  return res;
}
