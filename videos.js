// GET /api/videos: los videos propios de YouTube (incluye Shorts) y TikTok, sin claves ni carga a mano.
// YouTube: el feed público del canal. TikTok: la tarjeta pública de perfil que TikTok ofrece para insertar.
// Se arma una vez por hora; si una fuente falla, quedan los de esa red de la última vez (KV "videos:ultimo").

const CANAL_YOUTUBE = "UC-UkMmlcbkt_-kF0lfZIYqA";
const USUARIO_TIKTOK = "azmeyn";
const MAXIMO = 8;
const AGENTE = { "user-agent": "Mozilla/5.0 (compatible; azmeyn.com)", "accept-language": "es-AR" };

const sinEntidades = (t) => String(t || "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const corto = (t) => {
  const limpio = String(t || "").replace(/\s+/g, " ").trim();
  return limpio.length > 90 ? limpio.slice(0, 89).trimEnd() + "…" : limpio;
};

export function leerYoutube(xml) {
  return (xml.match(/<entry>[\s\S]*?<\/entry>/g) || []).map(function (e) {
    const uno = (re) => (e.match(re) || [])[1] || "";
    const id = uno(/<yt:videoId>([^<]+)</);
    const url = uno(/<link rel="alternate" href="([^"]+)"/);
    return {
      red: "youtube", id: id, url: url, vertical: url.includes("/shorts/"),
      titulo: corto(sinEntidades(uno(/<title>([^<]*)</))), fecha: uno(/<published>([^<]+)</),
      portada: id ? "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg" : ""
    };
  }).filter((v) => v.id && v.url);
}

export function leerTiktok(html) {
  const m = html.match(/<script id="__FRONTITY_CONNECT_STATE__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) { throw new Error("tiktok: cambió la página"); }
  const datos = (JSON.parse(m[1]).source || {}).data || {};
  const conLista = Object.values(datos).filter((d) => d && Array.isArray(d.videoList));
  if (!conLista.length) { throw new Error("tiktok: cambió la página"); }
  const lista = conLista.flatMap((d) => d.videoList);
  return lista.filter((v) => v && /^\d+$/.test(v.id)).map(function (v) {
    const cuando = new Date(Number(BigInt(v.id) >> 32n) * 1000);
    return {
      red: "tiktok", id: v.id, vertical: true,
      url: "https://www.tiktok.com/@" + USUARIO_TIKTOK + "/video/" + v.id,
      titulo: corto(v.desc) || "Video en TikTok",
      // el número de un video de TikTok trae la fecha en sus primeros bits
      fecha: isNaN(cuando) ? "" : cuando.toISOString(),
      portada: v.coverUrl || v.originCoverUrl || ""
    };
  });
}

async function texto(url) {
  const r = await fetch(url, { headers: AGENTE, signal: AbortSignal.timeout(6000) });
  if (!r.ok) { throw new Error(url + " " + r.status); }
  return r.text();
}

export async function juntarVideos(anteriores) {
  const fuentes = [
    ["youtube", async () => leerYoutube(await texto("https://www.youtube.com/feeds/videos.xml?channel_id=" + CANAL_YOUTUBE))],
    ["tiktok", async () => leerTiktok(await texto("https://www.tiktok.com/embed/@" + USUARIO_TIKTOK))]
  ];
  const partes = await Promise.all(fuentes.map(async function ([red, pedir]) {
    try { return await pedir(); }
    catch (e) { console.log("videos " + red + ": " + (e && e.message)); return (anteriores || []).filter((v) => v.red === red); }
  }));
  return partes.flat().sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).slice(0, MAXIMO);
}

export async function rutaVideos(request, env, ctx) {
  const cache = typeof caches !== "undefined" && caches.default;
  const llave = new Request(new URL("/api/videos?v=1", request.url).toString());
  if (cache) { const guardada = await cache.match(llave); if (guardada) { return guardada; } }
  let antes = null;
  if (env.CHECKINS) { try { antes = await env.CHECKINS.get("videos:ultimo", "json"); if (!Array.isArray(antes)) { antes = null; } } catch (e) { antes = null; } }
  const videos = await juntarVideos(antes);
  if (env.CHECKINS && videos.length && JSON.stringify(videos.map((v) => v.id)) !== JSON.stringify((antes || []).map((v) => v.id))) {
    ctx.waitUntil(env.CHECKINS.put("videos:ultimo", JSON.stringify(videos)).catch(() => {}));
  }
  const res = new Response(JSON.stringify({ videos: videos }), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      // sin videos (fallaron las dos fuentes y no hay copia) se vuelve a probar en 5 minutos, no en una hora
      "cache-control": videos.length ? "public, max-age=900, s-maxage=3600" : "public, max-age=300"
    }
  });
  if (cache) { ctx.waitUntil(cache.put(llave, res.clone())); }
  return res;
}
