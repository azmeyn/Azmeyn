/* ------------------------- Rankings de la comunidad (/api/rankings) -------------------------
   Junta lo que el navegador no puede pedir solo:
     - Subs regaladas, subs propias y Bits: Activity feed de StreamElements (con SE_JWT).
     - Tiempo mirando Kick: tabla pública de BotRix (no permite consultas desde el navegador).
   El tiempo mirando Twitch y los puntos los pide la página directo a StreamElements.

   Solo devuelve usuario y cantidad: nada de emails, IDs, mensajes ni propinas.
   La lista armada queda en el KV y se rearma como mucho una vez por hora; la respuesta se guarda
   además 5 minutos en la caché (2 si está vencida o alguna fuente falló).

   Cómo se cuentan los regalos (igual que tickets-auto.js): un registro "subscriber" con
   gifted = true por cada sub regalado, y quien regala es "sender". No se pide el resumen del
   regalo comunitario (tipo communityGiftPurchase), así no se cuenta dos veces. */

const SE_API = "https://api.streamelements.com/kappa/v2";
const BOTRIX_URL = "https://botrix.live/api/public/leaderboard?platform=kick&user=azmeyn";
const INICIO_REGISTRO = "2020-01-01T00:00:00.000Z"; // anterior a cualquier dato del canal
const DIA = 86400000;
const DIAS_SEMANA = 7;
const DIAS_MES = 30;
const DIAS_TRAMO_RECIENTE = 31;  // este tramo se lee primero: de ahí salen semana y mes
const POR_PEDIDO = 500;          // máximo de StreamElements
const TANDA_GRANDE = 100;        // desde acá se pide la tanda siguiente
// Plan gratis: 50 llamadas por pedido. Peor caso: 2 tipos x (4 + 12) + BotRix + caché = 35.
const PAGINAS_RECIENTE = 4;
const PAGINAS_VIEJO = 12;
const TOPE_LISTA = 10;
const CACHE_OK = 300;
const CACHE_CON_FALLAS = 120;
const ESPERA_MS = 8000;
const PRESUPUESTO_MS = 12000;      // pasado esto no se piden más tandas
const GUARDADO = "rankings:v2";   // última lista armada, en el KV
const CADA_MS = 3600000;          // se rearma como mucho una vez por hora

const EXCLUIDOS = new Set([
  "azmeyn", "botrixoficial", "botrix", "streamelements", "nightbot", "kickbot", "moobot",
  "fossabot", "wizebot", "streamlabs",
  // no se muestra en la página (pedido del dueño)
  "glitchstudios",
  // la cuenta de la propia plataforma (regala subs de promoción)
  "twitch",
  // regalos y Bits anónimos: no son una persona
  "anonymous", "ananonymousgifter", "ananonymouscheerer"
]);

export function limpiarUsuario(nombre) {
  const u = String(nombre || "").trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{1,25}$/.test(u) ? u : "";
}

/* ------------------------------ Activity feed ------------------------------ */
async function pedirActividad(env, tipo, desde, hasta) {
  const q = new URLSearchParams({
    after: new Date(desde).toISOString(),
    before: new Date(hasta).toISOString(),
    limit: String(POR_PEDIDO),
    types: tipo,
    origin: "feed"
  });
  const r = await fetch(SE_API + "/activities/" + encodeURIComponent(env.SE_CHANNEL_ID) + "?" + q, {
    headers: { Authorization: "Bearer " + env.SE_JWT, Accept: "application/json" },
    signal: AbortSignal.timeout(ESPERA_MS)
  });
  if (!r.ok) { throw new Error("activity feed respondió " + r.status); }
  const j = await r.json();
  if (Array.isArray(j)) { return j; }
  if (j && Array.isArray(j.docs)) { return j.docs; }
  throw new Error("activity feed respondió con un formato desconocido");
}

// De cada registro se guarda solo lo que hace falta para sumar
function reducir(a, tipo) {
  if (!a || a.isMock || a.type !== tipo || !a.data ||(a.provider && a.provider !== "twitch")) { return null; }
  const ts = Date.parse(a.createdAt);
  if (isNaN(ts)) { return null; }
  const d = a.data;
  return { ts: ts, usuario: d.username, regala: d.sender, regalo: d.gifted === true, resumen: d.bulkGifted === true, cantidad: Number.isFinite(Number(d.amount)) ? Number(d.amount) : 0 };
}

// Lee un tramo de fechas en tandas, sirva ordenada de nueva a vieja o al revés.
// completo = se llegó al final; desc = StreamElements entrega primero lo más nuevo.
async function leerTramo(env, tipo, desde, hasta, maxPaginas, vistos) {
  const limite = Date.now() + PRESUPUESTO_MS;
  const filas = [];
  let completo = false;
  let desc = true;
  for (let n = 0; n < maxPaginas; n++) {
    if (n > 0 && Date.now() > limite) { break; }
    let tanda;
    try { tanda = await pedirActividad(env, tipo, desde, hasta); }
    catch (e) {
      if (n === 0) { throw e; }
      console.log("rankings: " + tipo + ", tanda " + (n + 1) + ": " + e.message);
      break;
    }
    let nuevos = 0;
    for (const a of tanda) {
      const id = a && a._id ? String(a._id) : "";
      if (!id || vistos.has(id)) { continue; }
      vistos.add(id);
      nuevos++;
      const f = reducir(a, tipo);
      if (f) { filas.push(f); }
    }
    const primera = Date.parse(tanda[0] && tanda[0].createdAt);
    const ultima = Date.parse(tanda.length && tanda[tanda.length - 1] && tanda[tanda.length - 1].createdAt);
    if (n === 0 && primera < ultima) { desc = false; }
    if (tanda.length < TANDA_GRANDE) { completo = true; break; }
    if (!nuevos || isNaN(primera) || isNaN(ultima)) { break; }
    if (primera >= ultima) { hasta = ultima + 1; } else { desde = ultima - 1; }
  }
  return { filas: filas, completo: completo, desc: desc };
}

const masVieja = function (filas) {
  return filas.reduce(function (min, f) { return f.ts < min ? f.ts : min; }, Infinity);
};

// Devuelve las filas y qué períodos se pueden mostrar sin huecos
async function leerHistorial(env, tipo, ahora) {
  const vistos = new Set();
  const corte = ahora - DIAS_TRAMO_RECIENTE * DIA;
  const rec = await leerTramo(env, tipo, corte, ahora, PAGINAS_RECIENTE, vistos);
  const cubre = function (dias) {
    return rec.completo || (rec.desc && masVieja(rec.filas) < ahora - dias * DIA);
  };
  const h = { filas: rec.filas, semana: cubre(DIAS_SEMANA), mes: cubre(DIAS_MES), todo: false, parcial: true };
  if (!rec.completo) { return h; }
  try {
    const viejo = await leerTramo(env, tipo, Date.parse(INICIO_REGISTRO), corte + 1, PAGINAS_VIEJO, vistos);
    // Si quedó cortado y venía de viejo a nuevo, habría un hueco en el medio: no se usa
    if (viejo.completo || viejo.desc) { h.filas = rec.filas.concat(viejo.filas); h.parcial = !viejo.completo; }
    h.todo = viejo.completo; // "todo lo registrado" solo si de verdad se leyó todo
  } catch (e) { console.log("rankings: " + tipo + " anterior: " + e.message); }
  return h;
}

/* -------------------------------- Agregación -------------------------------- */
function ordenar(mapa) {
  return Array.from(mapa, function (par) { return { usuario: par[0], cantidad: par[1] }; })
    .filter(function (x) { return x.cantidad > 0; })
    .sort(function (a, b) { return b.cantidad - a.cantidad || a.usuario.localeCompare(b.usuario); })
    .slice(0, TOPE_LISTA);
}

// clase: "regaladas" (subs regaladas por persona), "subs" (meses de sub propia) o "bits"
export function sumar(filas, clase, desdeMs) {
  const mapa = new Map();
  for (const f of filas) {
    if (f.ts < desdeMs) { continue; }
    let quien = "";
    let cuanto = 0;
    if (clase === "regaladas") {
      if (!f.regalo || f.resumen) { continue; }
      quien = limpiarUsuario(f.regala);
      if (quien === limpiarUsuario(f.usuario)) { continue; } // resumen, no es un sub a otra persona
      cuanto = 1;
    } else if (clase === "subs") {
      if (f.regalo || f.resumen) { continue; }
      quien = limpiarUsuario(f.usuario);
      cuanto = f.cantidad > 0 ? f.cantidad : 1;
    } else {
      quien = limpiarUsuario(f.usuario);
      cuanto = f.cantidad;
    }
    if (!quien || EXCLUIDOS.has(quien)) { continue; }
    const antes = mapa.get(quien) || 0;
    // Los meses ya vienen acumulados en cada aviso: se toma el mayor, no la suma
    mapa.set(quien, clase === "subs" ? Math.max(antes, cuanto) : antes + cuanto);
  }
  return ordenar(mapa);
}

export function armarPeriodos(historial, clase, ahora) {
  if (!historial) { return null; }
  const utiles = historial.filas.filter(function (f) {
    if (clase === "regaladas") { return f.regalo && !f.resumen; }
    if (clase === "subs") { return !f.regalo && !f.resumen; }
    return f.cantidad > 0;
  });
  // "desde" = primer registro que se tiene de ese tipo de actividad
  const desde = masVieja(historial.filas);
  return {
    desde: desde === Infinity ? null : new Date(desde).toISOString(),
    parcial: historial.parcial,
    // los meses de sub son acumulados de siempre: no se cortan por semana ni por mes
    semana: clase !== "subs" && historial.semana ? sumar(utiles, clase, ahora - DIAS_SEMANA * DIA) : null,
    mes: clase !== "subs" && historial.mes ? sumar(utiles, clase, ahora - DIAS_MES * DIA) : null,
    todo: historial.todo ? sumar(utiles, clase, 0) : null
  };
}

/* ----------------------------------- Kick ----------------------------------- */
export function sumarKick(lista) {
  if (!Array.isArray(lista)) { return null; }
  const mapa = new Map();
  const mostrar = new Map();
  for (const x of lista) {
    const nombre = String((x && x.name) || "").trim().slice(0, 40);
    const minutos = Number(x && x.watchtime);
    const clave = nombre.toLowerCase();
    if (!/^[A-Za-z0-9_\-]{1,40}$/.test(nombre) || !Number.isFinite(minutos) || EXCLUIDOS.has(clave)) { continue; }
    if (!mostrar.has(clave)) { mostrar.set(clave, nombre); }
    mapa.set(clave, Math.max(mapa.get(clave) || 0, minutos));
  }
  return ordenar(mapa).map(function (x) { return { usuario: mostrar.get(x.usuario), cantidad: x.cantidad }; });
}

async function leerKick() {
  const r = await fetch(BOTRIX_URL, {
    headers: { Accept: "application/json", "User-Agent": "azmeyn.com rankings" },
    signal: AbortSignal.timeout(ESPERA_MS)
  });
  if (!r.ok) { throw new Error("BotRix respondió " + r.status); }
  const lista = sumarKick(await r.json());
  if (!lista) { throw new Error("BotRix respondió con un formato desconocido"); }
  return lista;
}

// Lo que la lista nueva no pudo leer (null) se completa con la anterior
function completar(nuevo, viejo) {
  if (!viejo) { return nuevo; }
  const datos = Object.assign({}, nuevo, { kick: nuevo.kick || viejo.kick || null });
  for (const clase of ["regaladas", "subs", "bits"]) {
    if (!nuevo[clase] || !viejo[clase]) { continue; }
    datos[clase] = Object.assign({}, nuevo[clase]);
    for (const periodo of ["semana", "mes", "todo"]) {
      if (!datos[clase][periodo]) { datos[clase][periodo] = viejo[clase][periodo]; }
    }
  }
  return datos;
}

/* ----------------------------------- Ruta ----------------------------------- */
export async function armarRankings(env, ahora) {
  const conClave = !!(env.SE_JWT && env.SE_CHANNEL_ID);
  const sinClave = function () { return Promise.reject(new Error("faltan SE_JWT o SE_CHANNEL_ID")); };
  const [subs, bits, kick] = await Promise.allSettled([
    conClave ? leerHistorial(env, "subscriber", ahora) : sinClave(),
    conClave ? leerHistorial(env, "cheer", ahora) : sinClave(),
    leerKick()
  ]);
  const valor = function (r, nombre) {
    if (r.status === "fulfilled") { return r.value; }
    console.log("rankings: " + nombre + ": " + (r.reason && r.reason.message));
    return null;
  };
  const s = valor(subs, "subs");
  const b = valor(bits, "bits");
  return {
    actualizado: new Date(ahora).toISOString(),
    regaladas: armarPeriodos(s, "regaladas", ahora),
    subs: armarPeriodos(s, "subs", ahora),
    bits: armarPeriodos(b, "bits", ahora),
    kick: valor(kick, "kick")
  };
}

export async function rutaRankings(request, env, ctx) {
  if (request.method !== "GET") {
    return new Response("Método no permitido", { status: 405, headers: { allow: "GET" } });
  }
  // La clave de caché ignora los parámetros, así no se puede forzar una consulta nueva
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const clave = new Request(new URL(request.url).origin + "/api/rankings");
  if (cache) {
    const hit = await cache.match(clave);
    if (hit) { return hit; }
  }
  // Se guarda en el KV: así StreamElements se consulta una vez por hora y no una vez por visita.
  // Con una lista vencida se entrega esa al momento y la nueva se arma por detrás.
  const kv = env.CHECKINS;
  let guardado = null;
  if (kv) { try { guardado = await kv.get(GUARDADO, "json"); } catch (e) { console.log("rankings: leer KV: " + e.message); } }
  const vencido = !guardado || !(Date.now() - Date.parse(guardado.actualizado) < CADA_MS);
  const rearmar = async function () {
    const nuevo = await armarRankings(env, Date.now());
    // Si falló StreamElements no se guarda nada: vale la anterior y se vuelve a intentar
    if (!nuevo.regaladas || !nuevo.bits) { return guardado || nuevo; }
    const datos = completar(nuevo, guardado);
    if (kv) { await kv.put(GUARDADO, JSON.stringify(datos)).catch(function (e) { console.log("rankings: guardar KV: " + e.message); }); }
    return datos;
  };
  let datos = guardado;
  if (!guardado) { datos = await rearmar(); }
  else if (vencido) { ctx.waitUntil(rearmar().catch(function (e) { console.log("rankings: rearmar: " + e.message); })); }
  const bien = !vencido && datos.regaladas && datos.bits && datos.kick;
  const res = new Response(JSON.stringify(datos), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=0, s-maxage=" + (bien ? CACHE_OK : CACHE_CON_FALLAS)
    }
  });
  if (cache) { ctx.waitUntil(cache.put(clave, res.clone())); }
  return res;
}
