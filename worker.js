// Worker de Cloudflare: responde GET /api/live
// Dice si Azmeyn está en vivo en Twitch y/o Kick y devuelve sus últimos directos de Twitch.
// El resto de las rutas (index.html, soloboom.html) las sirve Cloudflare directamente desde /public.
//
// Variables que hay que cargar en Cloudflare (Settings > Variables and Secrets, tipo "Secret"):
//   TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET   (https://dev.twitch.tv/console)
//   KICK_CLIENT_ID,   KICK_CLIENT_SECRET     (Kick > Configuración > Developer)
// Opcionales: TWITCH_LOGIN (por defecto "azmeyn") y KICK_SLUG (por defecto "azmeyn")
//
// Si falta alguna credencial, esa plataforma devuelve null y la página
// muestra "ver canal" en lugar de online/offline. Nunca se rompe la página.

import { handleAvisos } from "./avisos.js";
import { rutaVideos } from "./videos.js";
import { rutaRankings } from "./rankings.js";
import { rutaPresente, rutaPresentes, noParticipa } from "./presentes.js";
import { ticketsAuto, ticketsAutoRuta } from "./tickets-auto.js";
import { armarTablaTickets, tablaTickets, misTickets } from "./tickets-tabla.js";
import { pickem, pickemLista } from "./pickem.js";
import { rutaAnoto, rutaTorneoMod, rutaTorneo } from "./torneo.js";
export { Torneo } from "./torneo.js";
import { pickemVuelta, pickemTabla, pickemDatos, pickemPrueba, pickemEstado, pickemCuenta } from "./pickem-resolver.js";

let twitchTokenCache = null; // { value, exp }
let kickTokenCache = null;   // { value, exp }

async function getJson(res, what) {
  if (!res.ok) { throw new Error(what + " respondió " + res.status); }
  return res.json();
}

/* ------------------------------ Twitch ------------------------------ */
async function twitchToken(env) {
  if (twitchTokenCache && twitchTokenCache.exp > Date.now() + 60000) { return twitchTokenCache.value; }
  const body = new URLSearchParams({
    client_id: env.TWITCH_CLIENT_ID,
    client_secret: env.TWITCH_CLIENT_SECRET,
    grant_type: "client_credentials"
  });
  const j = await getJson(await fetch("https://id.twitch.tv/oauth2/token", { method: "POST", body }), "Twitch token");
  twitchTokenCache = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return twitchTokenCache.value;
}

// Fotos de perfil de Twitch por usuario, con memoria de 6 horas. Nunca frena los datos del torneo: espera 2,5 segundos
// como mucho y, si Twitch falla, no vuelve a probar por 2 minutos (mientras tanto sale la inicial).
const fotosCache = new Map();
let fotosPausa = 0;
async function buscarFotos(env, faltan) {
  const token = await twitchToken(env);
  const q = faltan.map(function (l) { return "login=" + l; }).join("&");
  const r = await fetch("https://api.twitch.tv/helix/users?" + q, { headers: { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: "Bearer " + token } });
  const gente = (await getJson(r, "Twitch fotos")).data || [];
  faltan.forEach(function (l) {
    const u = gente.find(function (x) { return x.login === l; });
    const url = String((u && u.profile_image_url) || "");
    fotosCache.set(l, { url: url.startsWith("https://static-cdn.jtvnw.net/") ? url : null, exp: Date.now() + 6 * 3600000 });
  });
}
async function fotosTwitch(env, logins) {
  const faltan = logins.filter(function (l) { const f = fotosCache.get(l); return /^[a-z0-9_]{1,25}$/.test(l) && (!f || f.exp < Date.now()); });
  if (faltan.length && Date.now() > fotosPausa && env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET) {
    let reloj;
    const tope = new Promise(function (_, no) { reloj = setTimeout(function () { no(new Error("Twitch tarda")); }, 2500); });
    try { await Promise.race([buscarFotos(env, faltan), tope]); }
    catch (e) { fotosPausa = Date.now() + 120000; console.log("fotos: " + (e && e.message)); }
    finally { clearTimeout(reloj); }
  }
  const sale = {};
  logins.forEach(function (l) { const f = fotosCache.get(l); if (f && f.url) { sale[l] = f.url; } });
  return sale;
}

async function twitchData(env) {
  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) { return null; }
  const login = (env.TWITCH_LOGIN || "azmeyn").toLowerCase();
  const token = await twitchToken(env);
  const h = { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: "Bearer " + token };
  const q = encodeURIComponent(login);

  const [sRes, uRes] = await Promise.all([
    fetch("https://api.twitch.tv/helix/streams?user_login=" + q, { headers: h }),
    fetch("https://api.twitch.tv/helix/users?login=" + q, { headers: h })
  ]);
  const stream = ((await getJson(sRes, "Twitch streams")).data || [])[0];
  const user = ((await getJson(uRes, "Twitch users")).data || [])[0];

  let videos = [];
  if (user && user.id) {
    try {
      const vRes = await fetch(
        "https://api.twitch.tv/helix/videos?user_id=" + encodeURIComponent(user.id) + "&type=archive&first=8",
        { headers: h }
      );
      videos = ((await getJson(vRes, "Twitch videos")).data || []).map(function (v) {
        return {
          title: v.title,
          url: v.url,
          thumbnail: (v.thumbnail_url || "").replace("%{width}x%{height}", "320x180"),
          preview: (v.thumbnail_url || "").replace("%{width}x%{height}", "1280x720"),
          date: v.created_at
        };
      });
    } catch (e) { videos = []; }
  }

  return {
    live: !!stream && stream.type === "live",
    avatar: user ? user.profile_image_url : null,
    title: stream ? stream.title : null,
    viewers: stream ? stream.viewer_count : null,
    thumbnail: stream ? (stream.thumbnail_url || "").replace("{width}x{height}", "1280x720") : null,
    since: stream ? stream.started_at : null,
    videos: videos
  };
}

/* ------------------------------- Kick ------------------------------- */
async function kickToken(env) {
  if (kickTokenCache && kickTokenCache.exp > Date.now() + 60000) { return kickTokenCache.value; }
  const body = new URLSearchParams({
    client_id: env.KICK_CLIENT_ID,
    client_secret: env.KICK_CLIENT_SECRET,
    grant_type: "client_credentials"
  });
  const j = await getJson(await fetch("https://id.kick.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  }), "Kick token");
  kickTokenCache = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return kickTokenCache.value;
}

async function kickData(env) {
  if (!env.KICK_CLIENT_ID || !env.KICK_CLIENT_SECRET) { return null; }
  const slug = (env.KICK_SLUG || "azmeyn").toLowerCase();
  const token = await kickToken(env);
  const res = await fetch("https://api.kick.com/public/v1/channels?slug=" + encodeURIComponent(slug), {
    headers: { Authorization: "Bearer " + token }
  });
  const ch = ((await getJson(res, "Kick channels")).data || [])[0];
  if (!ch) { return null; }
  const s = ch.stream || {};
  return {
    live: !!s.is_live,
    title: ch.stream_title || null,
    viewers: typeof s.viewer_count === "number" ? s.viewer_count : null,
    thumbnail: s.is_live && typeof s.thumbnail === "string" ? s.thumbnail : null,
    since: s.is_live && s.start_time ? s.start_time : null
  };
}

/* ------------------------- Presente y tickets del sorteo -------------------------
   Lo usan los comandos de StreamElements (ver TUTORIAL-STREAMELEMENTS):
     /api/presente   -> !presente   (suma puntos + 1 ticket por día, con racha)
     /api/ticket-add -> !ticket+     (para moderadores: suma tickets a mano)
     /api/tickets    -> lista de tickets para los sorteos (la abrís vos en el navegador)
   Variables (tipo Secret): SE_JWT, SE_CHANNEL_ID, PRESENTE_KEY, ADMIN_KEY
   Base de datos: KV con el nombre CHECKINS (se agrega en wrangler.jsonc, ver tutorial).
   Si falta algo de esto, solo estos comandos avisan que falta configurar; el resto del sitio anda igual. */
const EVENT_START = "2026-11-30"; // primer día del torneo (hora de Argentina)
const EVENT_DAYS = 21;            // 30/11 al 20/12
const PTS_PRESENTE = 50;
const PTS_RACHA = 100;            // se suma cada vez que la racha llega a un múltiplo de 3
const RACHA_CADA = 3;
// Presentes mínimos (`!presente` hechos, no tickets) para entrar a un sorteo; clave = semana, o "all" para el final.
// Pedido de Maxi, 7/12: semanal 2 y 3 = 3 presentes de esa semana; final = 9 presentes en los 21 días.
// Reemplaza a los mínimos de tickets del 6/12 (2 en el semanal 2, 6 en el final): con presentes ya no hacen falta.
const PRESENTES_MIN = { 2: 3, 3: 3, all: 9 };
const MIN_TICKETS_SEMANA = {};   // mínimos de tickets: sin uso (se puede pedir uno con &min=N)
// Quien ganó el sorteo semanal no entra a los semanales siguientes (clave = semana que ganó).
// Semana 1 (6/12): kosmiccandy. Semana 2 (reroll del 15/12): theonearmedx. El sorteo de 520 RP por los 1.100 seguidores no cuenta como semanal.
const GANADORES_SEMANAL = { 1: ["kosmiccandy"], 2: ["theonearmedx"] };
// !participo (pedido de Maxi, 14/12; antes !sorteo hasta las 15:00): para el semanal 3 y el final hay que escribirlo
// el 20/12 desde las 00:00 (todo el día, cambio del 17/12; antes desde las 14:00) y hasta las 19:00 (hora del sorteo)
// y estar en el Discord (eso se mira a mano antes de entregar).
const PARTICIPO_ABRE = Date.parse("2026-12-20T00:00:00-03:00");
const PARTICIPO_CIERRE = Date.parse("2026-12-20T19:00:00-03:00");
const DISCORD = "discord.gg/wr52zNaXzr";
const SE_POINTS_URL ="https://api.streamelements.com/kappa/v2/points/";

function argDay(offset) {
  // Día actual en Argentina (UTC-3) con formato AAAA-MM-DD
  return new Date(Date.now() - 3 * 3600000 + (offset || 0) * 86400000).toISOString().slice(0, 10);
}
function dayIndex(day) { return Math.round((Date.parse(day) - Date.parse(EVENT_START)) / 86400000); }
// El día del !presente (y del ticket por 3 predicciones) cambia a las 06:00 de Argentina:
// un directo que pasa la medianoche cuenta como un solo día.
const CORTE_DIA_ARG = 6;
function diaDeJuego(ms) { return new Date(ms - (3 + CORTE_DIA_ARG) * 3600000).toISOString().slice(0, 10); }
function plain(body, status) {
  return new Response(body, {
    status: status || 200,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }
  });
}
function cleanUser(u) {
  u = String(u || "").toLowerCase().replace(/^@/, "");
  return /^[a-z0-9_]{3,25}$/.test(u) ? u : "";
}
function same(a, b) {
  if (!a || !b || a.length !== b.length) { return false; }
  let r = 0;
  for (let i = 0; i < a.length; i++) { r |= a.charCodeAt(i) ^ b.charCodeAt(i); }
  return r === 0;
}
function emptyRec() { return { last: "", streak: 0, w: { 1: 0, 2: 0, 3: 0 } }; }
function totalOf(rec) { return (rec.w[1] || 0) + (rec.w[2] || 0) + (rec.w[3] || 0); }
async function loadRec(env, user) {
  const raw = await env.CHECKINS.get("u:" + user, "json");
  const rec = Object.assign(emptyRec(), raw || {});
  rec.w = Object.assign({ 1: 0, 2: 0, 3: 0 }, rec.w);
  return rec;
}
// El KV de Cloudflare acepta una sola escritura por segundo en la misma clave (si no, error 429).
// Por eso cada escritura se reintenta con una pausa.
async function kvPut(env, key, value, opts) {
  for (let intento = 1; ; intento++) {
    try { return await env.CHECKINS.put(key, value, opts); }
    catch (e) {
      if (intento >= 4) { throw e; }
      await new Promise(function (ok) { setTimeout(ok, 1100); });
    }
  }
}
async function saveRec(env, user, rec) {
  rec.v = (rec.v || 0) + 1;   // número de versión: sirve para saber qué copia es la más nueva
  // En la metadata va solo lo que usa la lista de tickets (tiene un límite de tamaño chico)
  // p = presentes por semana (se cuentan desde el 7/12); la lista de sorteos lo usa para las condiciones
  await kvPut(env, "u:" + user, JSON.stringify(rec), { metadata: rec.p ? { w: rec.w, p: rec.p } : { w: rec.w } });
}
async function sePoints(env, user, amount) {
  const r = await fetch(SE_POINTS_URL + encodeURIComponent(env.SE_CHANNEL_ID) + "/" + encodeURIComponent(user) + "/" + amount, {
    method: "PUT",
    headers: { Authorization: "Bearer " + env.SE_JWT, Accept: "application/json" }
  });
  if (!r.ok) { throw new Error("StreamElements respondió " + r.status); }
}
function missing(env, names) {
  return names.filter(function (n) { return !env[n]; });
}

// La clave de !presente queda a la vista en la página pública de comandos de StreamElements
// (los comandos activos se listan con su respuesta). Para que eso no sirva para sumar
// presentes con el directo apagado, solo se aceptan mientras el canal de Twitch está en vivo.
// Si la consulta a Twitch falla, se acepta igual (mejor no romper el comando en pleno directo).
async function twitchLive(env) {
  try {
    const t = await twitchData(env);
    return t ? t.live : true;
  } catch (e) {
    return true;
  }
}

// El presente del torneo (puntos y tickets). Ya no se usa: desde 2027 contesta presentes.js.
async function presente(url, env) {
  const miss = missing(env, ["CHECKINS", "SE_JWT", "SE_CHANNEL_ID", "PRESENTE_KEY"]);
  if (miss.length) { return plain("!presente todavía no está configurado (falta " + miss.join(", ") + ")"); }
  if (!same(url.searchParams.get("key"), env.PRESENTE_KEY)) { return plain("No autorizado", 401); }
  const user = cleanUser(url.searchParams.get("user"));
  if (!user) { return plain("No pude leer tu usuario, probá de nuevo"); }

  const today = diaDeJuego(Date.now());
  const idx = dayIndex(today);
  if (idx < 0) { return plain("@" + user + " el torneo empieza el 30/11, ahí arranca el !presente"); }
  if (idx >= EVENT_DAYS) { return plain("@" + user + " el torneo ya terminó, gracias por acompañar"); }
  if (!(await twitchLive(env))) { return plain("@" + user + " el !presente cuenta solo con el directo prendido"); }

  const before = await loadRec(env, user);
  if (before.last === today) {
    return plain("@" + user + " ya registraste tu presente hoy ✅ · racha: " + before.streak + " · tickets: " + totalOf(before));
  }
  const rec = JSON.parse(JSON.stringify(before));
  rec.streak = before.last === diaDeJuego(Date.now() - 86400000) ? before.streak + 1 : 1;
  rec.last = today;
  const week = Math.floor(idx / 7) + 1;
  rec.w[week] = (rec.w[week] || 0) + 1;
  rec.p = Object.assign({}, rec.p);
  rec.p[week] = (rec.p[week] || 0) + 1;
  const bonus = rec.streak % RACHA_CADA === 0;
  const pts = PTS_PRESENTE + (bonus ? PTS_RACHA : 0);

  // Primero se anota el día y después se suman los puntos; si StreamElements falla, se deshace.
  await saveRec(env, user, rec);
  try {
    await sePoints(env, user, pts);
  } catch (e) {
    // Se deshace solo el presente: si mientras tanto se sumó un ticket por otro lado, no se pisa
    const leida = await loadRec(env, user);
    const actual = (leida.v || 0) > (rec.v || 0) ? leida : rec;
    actual.last = before.last;
    actual.streak = before.streak;
    actual.w[week] = Math.max(0, (actual.w[week] || 0) - 1);
    actual.p = Object.assign({}, actual.p);
    actual.p[week] = Math.max(0, (actual.p[week] || 0) - 1);
    await saveRec(env, user, actual);
    return plain("@" + user + " no pude sumar tus puntos ahora, probá de nuevo en un rato");
  }
  return plain("@" + user + " presente ✅ +" + pts + " pts" +
    (bonus ? " (¡racha de " + rec.streak + " días!)" : " · racha: " + rec.streak) +
    " · tickets: " + totalOf(rec));
}

// Va en una clave aparte ("pa:<usuario>") para que un !presente hecho al mismo tiempo no la pise. Las "an:" del
// !sorteo viejo ya no cuentan. No lleva clave: solo anota a quien ya tiene ficha, así no se llena el KV con nombres inventados.
async function anotar(url, env) {
  if (!env.CHECKINS) { return plain("!participo todavía no está configurado"); }
  const user = cleanUser(url.searchParams.get("user"));
  if (!user) { return plain("No pude leer tu usuario, probá de nuevo"); }
  if (await env.CHECKINS.get("pa:" + user)) { return plain("@" + user + " ya estás adentro ✅ Acordate de poner tu nick en #anotados-sorteo del Discord: " + DISCORD); }
  if (Date.now() < PARTICIPO_ABRE) { return plain("@" + user + " !participo se abre el domingo 20 y vale todo el día hasta las 19:00. Mientras: !presente y tu nick en #anotados-sorteo del Discord: " + DISCORD); }
  if (Date.now() > PARTICIPO_CIERRE) { return plain("@" + user + " !participo cerró el domingo 20 a las 19:00"); }
  if (!(await env.CHECKINS.get("u:" + user))) { return plain("@" + user + " primero hacé !presente y volvé a escribir !participo"); }
  await kvPut(env, "pa:" + user, String(Date.now()));
  return plain("@" + user + " adentro de los sorteos de las 19:00 ✅ Falta: tu nick en #anotados-sorteo del Discord (" + DISCORD + ") y 3 !presente en la semana (9 para el final)");
}

async function ticketAdd(url, env) {
  const miss = missing(env, ["CHECKINS", "ADMIN_KEY"]);
  if (miss.length) { return plain("Los tickets todavía no están configurados (falta " + miss.join(", ") + ")"); }
  if (!same(url.searchParams.get("key"), env.ADMIN_KEY)) { return plain("No autorizado", 401); }
  const user = cleanUser(url.searchParams.get("user"));
  if (!user) { return plain("Uso: !ticket+ usuario [cantidad]"); }
  let n = parseInt(url.searchParams.get("n") || "1", 10);
  if (isNaN(n) || n < 1 || n > 10) { n = 1; }
  let week = parseInt(url.searchParams.get("week") || "", 10);
  if (isNaN(week)) {
    const idx = dayIndex(argDay(0));
    if (idx < 0 || idx >= EVENT_DAYS) { return plain("Fuera de las fechas del torneo: indicá la semana (1, 2 o 3)"); }
    week = Math.floor(idx / 7) + 1;
  }
  if (week < 1 || week > 3) { return plain("La semana tiene que ser 1, 2 o 3"); }
  const rec = await loadRec(env, user);
  rec.w[week] = (rec.w[week] || 0) + n;
  await saveRec(env, user, rec);
  return plain("🎟️ @" + user + " +" + n + " ticket(s) en la semana " + week + " · total: " + totalOf(rec));
}

async function ticketsList(url, env) {
  const miss = missing(env, ["CHECKINS", "ADMIN_KEY"]);
  if (miss.length) { return plain("Falta configurar " + miss.join(", "), 500); }
  if (!same(url.searchParams.get("key"), env.ADMIN_KEY)) { return plain("No autorizado", 401); }
  const wk = url.searchParams.get("week") || "all";
  const format = url.searchParams.get("format") || "json";
  const subs = (url.searchParams.get("subs") || "").split(",").map(cleanUser).filter(Boolean);
  // Mínimo de tickets de la semana para entrar al sorteo semanal (pedido de Maxi, 6/12: en la semana 2,
  // quien tiene 1 solo ticket no participa). Con &min=N en la dirección se cambia para esa consulta.
  const minParam = parseInt(url.searchParams.get("min") || "", 10);
  const minTickets = !isNaN(minParam) && minParam >= 1 ? minParam : (MIN_TICKETS_SEMANA[wk] || 1);
  // Presentes mínimos (pedido de Maxi, 7/12): semanal 2 y 3 = 3 presentes de esa semana; final = 9 presentes en
  // los 21 días. Cuentan los `!presente`, no los tickets (&pres=N cambia el mínimo para esa consulta, 0 lo apaga).
  const presParam = parseInt(url.searchParams.get("pres") || "", 10);
  const minPres = !isNaN(presParam) && presParam >= 0 ? presParam : (PRESENTES_MIN[wk] || 0);
  let excluidosPres = 0;
  let excluidos = 0;
  // Ganadores de semanas anteriores: afuera de los semanales siguientes (&ganadores=1 los vuelve a incluir)
  const wkNum = parseInt(wk, 10);
  const ganadoresPrevios = [];
  if (!isNaN(wkNum) && url.searchParams.get("ganadores") !== "1") {
    Object.keys(GANADORES_SEMANAL).forEach(function (s) {
      if (parseInt(s, 10) < wkNum) { GANADORES_SEMANAL[s].forEach(function (u) { ganadoresPrevios.push(u); }); }
    });
  }

  // Semanal 3 y final: solo quien escribió !participo (&anotados=0 lo apaga para esa consulta)
  const pideAnotado = (wk === "3" || wk === "all") && url.searchParams.get("anotados") !== "0";
  const anotados = new Set();
  let sinAnotarse = 0;
  if (pideAnotado) {
    let c2;
    do {
      const pg = await env.CHECKINS.list({ prefix: "pa:", cursor: c2 });
      pg.keys.forEach(function (k) { anotados.add(k.name.slice(3)); });
      c2 = pg.list_complete ? undefined : pg.cursor;
    } while (c2);
  }

  const rows = [];
  let cursor;
  do {
    const page = await env.CHECKINS.list({ prefix: "u:", cursor: cursor });
    page.keys.forEach(function (k) {
      const rec = Object.assign(emptyRec(), k.metadata || {});
      rec.w = Object.assign({ 1: 0, 2: 0, 3: 0 }, rec.w);
      const user = k.name.slice(2);
      let t = wk === "all" ? totalOf(rec) : (rec.w[wk] || 0);
      // Sin duplicar a nadie: a los subs ya les suma +2 tickets por semana tickets-auto.js
      const isSub = subs.indexOf(user) >= 0;
      const eff = t;
      if (ganadoresPrevios.indexOf(user) >= 0) { return; }
      // Presentes: de la semana pedida, o en el final los tres tramos juntos. De la semana 1 no se guardó el
      // conteo (empezó el 7/12): se toma como máximo lo que tiene de tickets esa semana (tope 7) y se marca estimado.
      const p = rec.p || {};
      let pres, estimado = false;
      if (wk === "all") {
        const p1 = p[1] != null ? p[1] : Math.min(7, rec.w[1] || 0);
        estimado = p[1] == null && (rec.w[1] || 0) > 0;
        pres = p1 + (p[2] || 0) + (p[3] || 0);
      } else {
        pres = p[wk] || 0;
      }
      if (t > 0 && pres < minPres) { excluidosPres++; return; }
      if (t > 0 && pideAnotado && !anotados.has(user)) { sinAnotarse++; return; }
      if (t >= minTickets) { rows.push({ user: user, tickets: t, effective: eff, sub: isSub, presentes: pres, presentes_estimado: estimado }); }
      else if (t > 0) { excluidos++; }
    });
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  rows.sort(function (a, b) { return b.effective - a.effective || (a.user < b.user ? -1 : 1); });
  if (format === "wheel") {
    // Un nombre por cada chance: pegalo tal cual en una ruleta digital
    const lines = [];
    rows.forEach(function (r) { for (let i = 0; i < r.effective; i++) { lines.push(r.user); } });
    return plain(lines.join("\n"));
  }
  if (format === "csv") {
    return plain("usuario,tickets,chances,suscriptor,presentes\n" + rows.map(function (r) {
      return r.user + "," + r.tickets + "," + r.effective + "," + (r.sub ? "si" : "no") + "," + r.presentes + (r.presentes_estimado ? "*" : "");
    }).join("\n"));
  }
  return new Response(JSON.stringify({ week: wk, minimo: minTickets, presentes_minimos: minPres, ganadores_excluidos: ganadoresPrevios, participantes: rows.length, excluidos_por_minimo: excluidos, excluidos_por_presentes: excluidosPres, excluidos_sin_anotarse: sinAnotarse, rows: rows }, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

/* Lo que necesita tickets-auto.js de este archivo (para no duplicar la lógica de tickets) */
const HELPERS = {
  EVENT_START: EVENT_START, EVENT_DAYS: EVENT_DAYS,
  dayIndex: dayIndex, diaDeJuego: diaDeJuego, cleanUser: cleanUser, same: same,
  loadRec: loadRec, saveRec: saveRec, sePoints: sePoints, kvPut: kvPut, plain: plain
};

/* ------------------------------ Handler ------------------------------ */
async function live(request, env, ctx) {
  // Caché de 30 segundos para no consultar a Twitch y Kick en cada visita
  // (la caché solo actúa con dominio propio; en workers.dev se consulta cada vez, y no pasa nada).
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(new URL(request.url).origin + "/api/live");
  if (cache) {
    const hit = await cache.match(key);
    if (hit) { return hit; }
  }

  const [t, k] = await Promise.allSettled([twitchData(env), kickData(env)]);
  const data = {
    twitch: t.status === "fulfilled" ? t.value : null,
    kick: k.status === "fulfilled" ? k.value : null
  };
  const res = new Response(JSON.stringify(data), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=0, s-maxage=30"
    }
  });
  if (cache) { ctx.waitUntil(cache.put(key, res.clone())); }
  return res;
}

/* Cuántos subs de Twitch hay hoy (solo el número, sin nombres). Lo lee la barra de metas de OBS.
   La lista sale de panel-stream-azmeyn; se guarda 60 segundos. */
async function subsTotal(request, env, ctx) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(new URL(request.url).origin + "/api/subs");
  if (cache) {
    const hit = await cache.match(key);
    if (hit) { return hit; }
  }
  let subs = null;
  try { subs = (await env.PANEL_STREAM.subsActuales()).length; } catch (e) { console.log("subs: " + (e && e.message)); }
  const res = new Response(JSON.stringify({ subs: subs }), {
    status: subs === null ? 503 : 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": subs === null ? "no-store" : "public, max-age=0, s-maxage=60"
    }
  });
  if (cache && subs !== null) { ctx.waitUntil(cache.put(key, res.clone())); }
  return res;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/live" && request.method === "GET") { return live(request, env, ctx); }
    if (url.pathname === "/api/subs" && request.method === "GET") { return subsTotal(request, env, ctx); }
    if (url.pathname === "/api/rankings" && request.method === "GET") { return rutaRankings(request, env, ctx); }
    if (url.pathname === "/api/presentes" && request.method === "GET") { return rutaPresentes(request, env, ctx, { diaDeJuego: diaDeJuego }); }
    if (url.pathname === "/api/torneo" && request.method === "GET") { return rutaTorneo(request, env, ctx, function (l) { return fotosTwitch(env, l); }); }
    if (url.pathname === "/api/videos" && request.method === "GET") { return rutaVideos(request, env, ctx); }
    // Avisos de videos nuevos (ver avisos.js)
    if (url.pathname === "/api/avisar") {
      const r = await handleAvisos(request, env, url);
      if (r) { return r; }
    }
    if (request.method === "GET") {
      try {
        if (url.pathname === "/api/presente") { return await rutaPresente(url, env, { plain: plain, same: same, cleanUser: cleanUser, twitchLive: twitchLive, diaDeJuego: diaDeJuego, kvPut: kvPut }); }
        if (url.pathname === "/api/anoto" || url.pathname === "/api/torneo-mod") {
          const ay = { plain: plain, same: same, cleanUser: cleanUser, noParticipa: noParticipa };
          return await (url.pathname === "/api/anoto" ? rutaAnoto(url, env, ay) : rutaTorneoMod(url, env, ay));
        }
        if (url.pathname === "/api/anotar") { return await anotar(url, env); }
        if (url.pathname === "/api/ticket-add") { return await ticketAdd(url, env); }
        if (url.pathname === "/api/tickets") { return await ticketsList(url, env); }
        if (url.pathname === "/api/tickets-auto") { return await ticketsAutoRuta(url, env, HELPERS); }
        if (url.pathname === "/api/pickem") { return await pickem(url, env, HELPERS); }
        if (url.pathname === "/api/pickem-lista") { return await pickemLista(url, env, HELPERS); }
        if (url.pathname === "/api/pickem-tabla") { return await pickemTabla(env); }
        if (url.pathname === "/api/pickem-datos") { return await pickemDatos(url, env, HELPERS); }
        if (url.pathname === "/api/pickem-estado") { return await pickemEstado(env); }
        if (url.pathname === "/api/cuenta") { return await pickemCuenta(env); }
        if (url.pathname === "/api/tickets-tabla") { return await tablaTickets(env); }
        if (url.pathname === "/api/mis-tickets") { return await misTickets(url, env, HELPERS); }
      } catch (e) {
        return plain("Error interno, probá de nuevo en un rato", 500);
      }
    }
    return env.ASSETS.fetch(request);
  },

  // Cada 5 minutos (ver "triggers" en wrangler.jsonc): tickets por canje y por predicciones.
  async scheduled(event, env, ctx) {
    // Pick'em: antes del torneo solo prueba la clave de Riot (sin clave no hace nada)
    ctx.waitUntil(pickemPrueba(env, HELPERS).catch(function (e) { console.log("pickem-prueba: " + (e && e.message)); }));
    const idx = dayIndex(argDay(0));
    if (idx < 0 || idx > EVENT_DAYS) { return; } // solo durante el torneo (y el día siguiente, por las dudas)
    // Pick'em: lee las partidas y el rango, y resuelve solo
    ctx.waitUntil(pickemVuelta(env, HELPERS).catch(function (e) { console.log("pickem: " + (e && e.message)); }));
    // Después de sumar los tickets de esta vuelta se actualiza la tabla de la web
    ctx.waitUntil(ticketsAuto(env, HELPERS, false).then(function (inf) {
      if (inf.errores.length) { console.log("tickets-auto: " + inf.errores.join(" | ")); }
    }).catch(function (e) { console.log("tickets-auto: " + (e && e.message)); }).then(function () {
      return armarTablaTickets(env, HELPERS);
    }).catch(function (e) { console.log("tickets-tabla: " + (e && e.message)); }));
  }
};
