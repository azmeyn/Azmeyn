// Avisos de videos nuevos (Reel de Instagram, TikTok, Short de YouTube).
// Etapa 1: POST /api/avisar publica el video en #clips-y-videos de Discord (webhook) y guarda el último aviso.
// Etapas siguientes (todavía no activas): /api/aviso-twitch y /api/aviso-kick para los timers.
//
// Variables que hay que cargar en Cloudflare (Settings > Variables and Secrets, tipo "Secret"):
//   VIDEO_KEY               clave tuya para la página /avisar (inventala larga, distinta de ADMIN_KEY)
//   DISCORD_WEBHOOK_VIDEOS  webhook del canal #clips-y-videos (Discord > Configuración del canal > Integraciones)
// Usa el KV que ya existe (binding CHECKINS) con la clave "video:last".
// Si falta algo, solo /api/avisar avisa qué falta; el resto del sitio anda igual.

const PLATAFORMAS = {
  tiktok:    { nombre: "TikTok",    emoji: "🎵", hosts: ["tiktok.com"] },
  instagram: { nombre: "Instagram", emoji: "📸", hosts: ["instagram.com"] },
  youtube:   { nombre: "YouTube",   emoji: "▶️", hosts: ["youtube.com", "youtu.be"] }
};

// Frases de entrada para Discord. Se elige una según el título, así cada video queda distinto
// pero el mismo título siempre da el mismo texto (vista previa y publicación coinciden).
// Las eligió Maxi (25/11). Hay solo dos a propósito: mejor pocas que suenen a él.
const INTROS_DISCORD = [
  "Subí un video nuevo a {plat}",
  "Video nuevo en {plat}"
];

function respuesta(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function iguales(a, b) {
  if (!a || !b || a.length !== b.length) { return false; }
  let r = 0;
  for (let i = 0; i < a.length; i++) { r |= a.charCodeAt(i) ^ b.charCodeAt(i); }
  return r === 0;
}

function hash(texto) {
  let h = 0;
  for (let i = 0; i < texto.length; i++) { h = (h * 31 + texto.charCodeAt(i)) >>> 0; }
  return h;
}

// Saca menciones y saltos de línea para que un título raro no ping-ee a nadie ni rompa el formato.
function limpiarTexto(t, max) {
  return String(t || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/@(everyone|here)/gi, "@​$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function validarLink(link, plataforma) {
  let u;
  try { u = new URL(String(link || "").trim()); } catch (e) { return ""; }
  if (u.protocol !== "https:") { return ""; }
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, "").replace(/^vm\.|^vt\./, "");
  const ok = PLATAFORMAS[plataforma].hosts.some(function (h) { return host === h || host.endsWith("." + h); });
  return ok ? u.toString() : "";
}

// "TikTok", "TikTok y YouTube", "TikTok, Instagram y YouTube"
function enumerar(nombres) {
  return nombres.length < 2 ? nombres.join("") : nombres.slice(0, -1).join(", ") + " y " + nombres[nombres.length - 1];
}

function textoDiscord(v) {
  // Un solo aviso para el mismo video en varias redes (Maxi, 29/11): nombra solo las redes con link.
  const redes = v.links ? Object.keys(PLATAFORMAS).filter(function (k) { return v.links[k]; }) : [v.plataforma];
  const varias = redes.length > 1;
  const intro = varias
    ? "Video nuevo en " + enumerar(redes.map(function (k) { return PLATAFORMAS[k].nombre; }))
    : INTROS_DISCORD[hash(v.titulo) % INTROS_DISCORD.length].replace("{plat}", PLATAFORMAS[redes[0]].nombre);
  const lineas = [intro, "**" + v.titulo + "**"];
  if (v.gancho) { lineas.push("_" + v.gancho + "_"); }
  if (varias) {
    redes.forEach(function (k) { lineas.push(PLATAFORMAS[k].nombre + ": " + v.links[k]); });
  } else {
    lineas.push(v.links ? v.links[redes[0]] : v.link);
  }
  // La mención a todos va siempre al final y la pone el código; el título y el gancho no pueden meterla
  // (limpiarTexto neutraliza @everyone y @here).
  lineas.push("@everyone");
  return lineas.join("\n");
}

async function avisar(request, env) {
  if (request.method !== "POST") { return respuesta({ ok: false, error: "Usá POST desde la página /avisar" }, 405); }
  if (!env.VIDEO_KEY) { return respuesta({ ok: false, error: "Falta cargar el Secret VIDEO_KEY en Cloudflare" }, 500); }
  if (!iguales(request.headers.get("x-video-key"), env.VIDEO_KEY)) { return respuesta({ ok: false, error: "Clave incorrecta" }, 401); }

  let b;
  try { b = await request.json(); } catch (e) { return respuesta({ ok: false, error: "No pude leer los datos" }, 400); }

  // Formato nuevo: links = { tiktok, instagram, youtube } (los que haya). El anterior (plataforma + link) sigue valiendo.
  let pedidos = b.links;
  if (!pedidos || typeof pedidos !== "object") {
    const una = String(b.plataforma || "").toLowerCase();
    if (!PLATAFORMAS[una]) { return respuesta({ ok: false, error: "Elegí plataforma: tiktok, instagram o youtube" }, 400); }
    pedidos = { [una]: b.link || " " };
  }
  const titulo = limpiarTexto(b.titulo, 120);
  if (!titulo) { return respuesta({ ok: false, error: "Falta el título" }, 400); }
  const links = {};
  for (const k of Object.keys(PLATAFORMAS)) {
    if (!pedidos[k]) { continue; }
    const ok = validarLink(pedidos[k], k);
    if (!ok) { return respuesta({ ok: false, error: "El link no es https de " + PLATAFORMAS[k].nombre }, 400); }
    links[k] = ok;
  }
  const redes = Object.keys(links);
  if (!redes.length) { return respuesta({ ok: false, error: "Pegá al menos un link" }, 400); }
  const gancho = limpiarTexto(b.gancho, 140);

  // plataforma y link (la primera red) quedan para los timers de las etapas siguientes
  const v = { plataforma: redes[0], titulo: titulo, gancho: gancho, link: links[redes[0]], links: links, ts: Date.now() };
  const texto = textoDiscord(v);

  // Vista previa: devuelve lo que saldría, sin publicar ni guardar nada
  if (b.vista_previa) { return respuesta({ ok: true, vista_previa: true, discord: texto }); }

  if (!env.DISCORD_WEBHOOK_VIDEOS) { return respuesta({ ok: false, error: "Falta cargar el Secret DISCORD_WEBHOOK_VIDEOS en Cloudflare" }, 500); }
  let r;
  try {
    r = await fetch(env.DISCORD_WEBHOOK_VIDEOS, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: texto, allowed_mentions: { parse: ["everyone"] } })
    });
  } catch (e) {
    return respuesta({ ok: false, error: "No pude conectar con Discord" }, 502);
  }
  if (!r.ok) { return respuesta({ ok: false, error: "Discord respondió " + r.status + " (revisá que el webhook sea el de #clips-y-videos)" }, 502); }

  // Guarda el último video para los timers (etapas 2 y 3). Si el KV falla, Discord ya salió: se avisa igual.
  let guardado = false;
  if (env.CHECKINS) {
    try { await env.CHECKINS.put("video:last", JSON.stringify(v)); guardado = true; } catch (e) { guardado = false; }
  }
  return respuesta({ ok: true, discord: texto, guardado: guardado });
}

export async function handleAvisos(request, env, url) {
  try {
    if (url.pathname === "/api/avisar") { return await avisar(request, env); }
  } catch (e) {
    return respuesta({ ok: false, error: "Error interno, probá de nuevo en un rato" }, 500);
  }
  return null;
}

// Para las pruebas locales y las etapas siguientes
export { PLATAFORMAS, textoDiscord, validarLink, limpiarTexto, hash };
