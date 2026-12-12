/* ------------------------- Tickets automáticos (SoloBoom 6) -------------------------
   Corre solo cada 5 minutos (cron de Cloudflare, ver "triggers" en wrangler.jsonc) y hace dos cosas:

   1) CANJES: lee el Activity feed de StreamElements (con el SE_JWT que ya está cargado) y,
      por cada canje del ítem "ticket" (800 pts), suma 1 ticket en la semana que corresponde.
      Sin tope por persona desde el 12/12 (antes 3, y 6 por unas horas). Si se vuelve a poner un tope, a quien lo pase se le devuelven los 800 puntos
      (si StreamElements falla, la devolución se reintenta en la vuelta siguiente).
      Cada canje se anota en el KV para no contarlo dos veces.

   2) PREDICCIONES: le pide al Worker panel-stream-azmeyn (por un enlace interno entre Workers,
      "service binding", que no se puede usar desde internet) las predicciones de Twitch ya
      resueltas. A cada persona que acertó le suma +75 puntos en StreamElements y, cuando junta
      3 aciertos SEGUIDOS en el mismo día (hora ARG), 1 ticket y +250 puntos más (máximo 1 por día).
      Fallar una vuelve la racha a cero; no apostar en una no la corta (Maxi, 4/12).

   3) SUBS: cada domingo a las 12:00 ARG suma +2 tickets de esa semana a cada sub actual de Twitch
      (una vez por semana y por persona).
      Ojo: Twitch solo informa hasta 10 personas por opción (las que más puntos de canal apostaron).

   Ventana: solo cuenta lo que pasó entre el 30/11 17:00 y el 20/12 18:00 (hora ARG). Lo anterior
   (pruebas, canjes de antes del reset) y lo posterior se ignora.

   Rutas para Maxi (con ADMIN_KEY, la escribe él):
     /api/tickets-auto?key=...                 MODO PRUEBA (por defecto): muestra qué haría, SIN sumar nada
     /api/tickets-auto?key=...&ejecutar=1      corre una vuelta de verdad (lo mismo que hace el cron)
     /api/tickets-auto?key=...&ultimo=1        muestra el último informe guardado

   Si falta algo (SE_JWT, el enlace con el panel, el permiso de predicciones), esa parte se saltea
   y queda anotada en el resultado; el resto del sitio y !presente siguen igual. */

const SE_API = "https://api.streamelements.com/kappa/v2";
const ITEM_TICKET = "ticket";      // nombre del ítem en la tienda de StreamElements
const COSTO_TICKET = 800;
let TOPE_CANJE_SEMANA = 0;        // canjes de ticket por persona y semana; 0 = sin límite (Maxi, 12/12: antes 3, después 6)
// Solo para las pruebas: prueban la devolución de los 800 pts poniendo un tope.
export function fijarTopeCanjes(n) { TOPE_CANJE_SEMANA = n; }
const PTS_ACIERTO = 75;            // por cada predicción acertada (antes 200; bajado el 2/12 a pedido de Maxi)
const PTS_BONO_TRES = 250;         // extra en el tercer acierto seguido del día (se paga junto con el ticket, una vez por día)
const ACIERTOS_PARA_TICKET = 3;    // seguidos: un fallo vuelve la cuenta a cero
const VENTANA_HORAS = 48;          // cuánto para atrás mira el Activity feed en cada vuelta
const CANJES_POR_PEDIDO = 500;     // el máximo que acepta StreamElements en un pedido
const TANDA_GRANDE = 100;          // desde acá se pide la tanda siguiente, por si el tope real fuera menor
const MAX_TANDAS = 4;              // hasta unos 2000 canjes por vuelta sin pasar las llamadas del plan gratis
const DIAS_RECUERDO = 70;          // cuánto tiempo se recuerda un canje o predicción ya procesado
const HORA_INICIO_ARG = 17;        // el torneo arrancó a las 17:00 ARG del primer día (soloboom.net, 30/11)
const HORA_FIN_ARG = 18;           // cierre del último día, como figura en la web
const SUBS_TICKETS = 2;            // tickets por semana para cada sub (decisión D3, 25/11)
const REGALO_TICKETS = 2;          // tickets para quien regala un sub, por cada sub regalado, sin tope (Maxi, 7/12)
const HORA_SUBS_ARG = 12;          // se suman el domingo de cada semana a esta hora (antes del sorteo)
const MAX_PAGOS_VUELTA = 30;       // el plan gratis corta a las 50 llamadas externas por vuelta
const LATIDO_HORAS = 6;         // sin novedades, el informe guardado se renueva como mucho cada tanto (ahorra escrituras de KV)

// El KV puede tardar en mostrar lo recién escrito: durante una vuelta se recuerda lo que se
// guardó y se usa esa copia si es más nueva (rec.v) que la que devuelve el KV. Así no se pisa
// un ticket con otro, ni un !presente que haya entrado en el medio.
function conMemoria(h) {
  const fichas = new Map();
  const copia = function (o) { return JSON.parse(JSON.stringify(o)); };
  return Object.assign({}, h, {
    loadRec: async function (env, user) {
      const leida = await h.loadRec(env, user);
      const mia = fichas.get(user);
      return mia && (mia.v || 0) > (leida.v || 0) ? copia(mia) : leida;
    },
    saveRec: async function (env, user, rec) {
      await h.saveRec(env, user, rec);
      fichas.set(user, copia(rec));
    }
  });
}

// true = StreamElements respondió con un error (no sumó nada, se puede reintentar).
// false = no hubo respuesta: no se sabe si sumó.
function contestoQueNo(e) { return /respondió \d/.test(String(e && e.message)); }

// Lo que hay que mirar a mano queda en el informe y en una lista aparte que no se pisa
function aRevisar(informe, texto) {
  informe.revisar.push(texto);
  informe.errores.push("revisar a mano " + texto);
}

function argDayOf(iso) {
  return new Date(Date.parse(iso) - 3 * 3600000).toISOString().slice(0, 10);
}

// Inicio y fin del torneo en milisegundos (la medianoche ARG es 03:00 UTC)
function ventana(h) {
  const dia1 = Date.parse(h.EVENT_START + "T03:00:00Z");
  const inicio = dia1 + HORA_INICIO_ARG * 3600000;
  const fin = dia1 + (h.EVENT_DAYS - 1) * 86400000 + HORA_FIN_ARG * 3600000;
  return { inicio: inicio, fin: fin };
}

function anotarItemIgnorado(informe, item) {
  const k = (item || "(vacío)").slice(0, 60);
  const o = informe.canjes.otrosItems;
  if (o[k] || Object.keys(o).length < 20) { o[k] = (o[k] || 0) + 1; }
}

/* ---------------------------------- Canjes ---------------------------------- */
async function pedirCanjes(env, desdeMs, hastaMs, tipo) {
  const q = new URLSearchParams({
    after: new Date(desdeMs).toISOString(),
    before: new Date(hastaMs).toISOString(),
    limit: String(CANJES_POR_PEDIDO),
    types: tipo || "redemption",
    origin: "feed"
  });
  const r = await fetch(SE_API + "/activities/" + encodeURIComponent(env.SE_CHANNEL_ID) + "?" + q, {
    headers: { Authorization: "Bearer " + env.SE_JWT, Accept: "application/json" }
  });
  if (!r.ok) { throw new Error("StreamElements (activity feed) respondió " + r.status); }
  const j = await r.json();
  return Array.isArray(j) ? j : (j && Array.isArray(j.docs) ? j.docs : []);
}

// StreamElements entrega como mucho 500 canjes por pedido y todos los artículos comparten ese
// cupo (el !tts, que es gratis, también). Si una tanda viene grande, se pide lo que sigue hasta
// que no aparezca nada nuevo. Sirve venga ordenada de la más nueva a la más vieja o al revés.
async function leerCanjes(env, desdeMs, hastaMs, informe) {
  const todos = [];
  const vistos = new Set();
  let desde = desdeMs;
  let hasta = hastaMs;
  let falta = false;
  for (let n = 1; n <= MAX_TANDAS; n++) {
    let tanda;
    try { tanda = await pedirCanjes(env, desde, hasta); }
    catch (e) {
      if (n === 1) { throw e; }
      // Lo que ya llegó se procesa igual; el resto se reintenta en la vuelta siguiente
      if (informe) { informe.errores.push("canjes: no pude leer la tanda " + n + " (" + e.message + ")"); }
      return todos;
    }
    let nuevos = 0;
    for (const a of tanda) {
      const id = a && a._id ? String(a._id) : null;
      if (id && vistos.has(id)) { continue; }
      if (id) { vistos.add(id); nuevos++; }
      if (a && a.type === "redemption" && a.data) { todos.push(a); }
    }
    falta = tanda.length >= TANDA_GRANDE;
    // Una tanda grande sin nada nuevo significa que no se puede avanzar: queda avisado abajo
    if (!falta || !nuevos) { break; }
    const primera = Date.parse(tanda[0] && tanda[0].createdAt);
    const ultima = Date.parse(tanda[tanda.length - 1] && tanda[tanda.length - 1].createdAt);
    if (isNaN(primera) || isNaN(ultima)) { break; }
    // El milisegundo de margen hace que no se pierda un canje con la misma hora que el del borde
    if (primera >= ultima) { hasta = ultima + 1; } else { desde = ultima - 1; }
  }
  if (falta && informe) { informe.errores.push("canjes: hay más de los que se pueden leer en una vuelta (" + todos.length + " leídos)"); }
  return todos;
}

async function procesarCanjes(env, h, prueba, informe) {
  const ahora = Date.now();
  const v = ventana(h);
  if (ahora < v.inicio) { informe.canjes.nota = "el torneo todavía no empezó"; return; }
  const desde = Math.max(v.inicio, ahora - VENTANA_HORAS * 3600000);

  const acts = await leerCanjes(env, desde, ahora, informe);
  informe.canjes.vistos = acts.length;
  for (const a of acts) {
    const item = String(a.data.redemption || "").trim().toLowerCase();
    // Los ítems que no son "ticket" se ignoran, pero se anotan en el informe: si el ítem de
    // tickets tuviera otro nombre en StreamElements, se vería acá en vez de fallar en silencio.
    if (item !== ITEM_TICKET) { anotarItemIgnorado(informe, item); continue; }
    const user = h.cleanUser(a.data.username);
    const id = String(a._id || "");
    if (!user || !id) { informe.canjes.raros.push({ id: id, usuario: a.data.username || null }); continue; }
    const anotado = await env.CHECKINS.get("canje:" + id);
    if (anotado && anotado !== "reintentar") { continue; }

    const ts = Date.parse(a.createdAt);
    if (isNaN(ts)) { informe.canjes.raros.push({ id: id, usuario: user }); continue; }
    const idx = h.dayIndex(argDayOf(a.createdAt));
    if (!(ts >= v.inicio && ts <= v.fin) || idx < 0 || idx >= h.EVENT_DAYS) { informe.canjes.fueraDeFecha.push(user); continue; }
    const week = Math.floor(idx / 7) + 1;

    const rec = await h.loadRec(env, user);
    rec.c = Object.assign({ 1: 0, 2: 0, 3: 0 }, rec.c);
    if ((rec.cx || []).indexOf(id) >= 0) {   // ya sumado en una vuelta que se cortó antes de marcarlo
      if (!prueba) { await h.kvPut(env, "canje:" + id, "ok", { expirationTtl: DIAS_RECUERDO * 86400 }); }
      continue;
    }
    if (TOPE_CANJE_SEMANA > 0 && rec.c[week] >= TOPE_CANJE_SEMANA) {
      if (!prueba) {
        // Se anota ANTES de devolver, así nunca se devuelve dos veces. Si StreamElements contesta
        // que no, queda para reintentar; si no contesta, queda para revisar a mano.
        const marcar = function (valor) {
          return h.kvPut(env, "canje:" + id, valor, { expirationTtl: DIAS_RECUERDO * 86400 });
        };
        await marcar("devolviendo");
        try { await h.sePoints(env, user, COSTO_TICKET); }
        catch (e) {
          if (contestoQueNo(e)) {
            await marcar("reintentar");
            informe.errores.push("no pude devolver 800 pts a " + user + " (se reintenta en la próxima vuelta)");
          } else {
            await marcar("revisar");
            aRevisar(informe, "los 800 pts a devolver a " + user + " (StreamElements no contestó)");
          }
          continue;
        }
        await marcar("devuelto");
      }
      informe.canjes.devueltos.push({ usuario: user, semana: week });
      continue;
    }
    informe.canjes.sumados.push({ usuario: user, semana: week });
    if (!prueba) {
      // El ticket y la anotación del canje se guardan juntos en la ficha (rec.cx) y recién
      // después se marca el canje: si algo falla en el medio, no se pierde ni se duplica.
      rec.c[week] += 1;
      rec.w[week] = (rec.w[week] || 0) + 1;
      rec.cx = (rec.cx || []).concat(id).slice(-12);
      await h.saveRec(env, user, rec);
      await h.kvPut(env, "canje:" + id, "ok", { expirationTtl: DIAS_RECUERDO * 86400 });
    }
  }
}

/* ------------------------------- Predicciones ------------------------------- */
async function procesarPredicciones(env, h, prueba, informe) {
  if (!env.PANEL_STREAM || typeof env.PANEL_STREAM.prediccionesResueltas !== "function") {
    informe.predicciones.nota = "falta el enlace con panel-stream-azmeyn (service binding PANEL_STREAM)";
    return;
  }
  const v = ventana(h);
  const preds = await env.PANEL_STREAM.prediccionesResueltas();
  informe.predicciones.vistas = preds.length;
  const simulados = {}; // solo en modo prueba: aciertos acumulados por persona y día
  let pagos = 0;        // llamadas de pago hechas en esta vuelta
  const hora = function (p) { return Date.parse(p.ended_at || p.created_at) || 0; };
  for (const p of preds.slice().sort(function (a, b) { return hora(a) - hora(b); })) {   // de la más vieja a la más nueva
    const cuando = p.ended_at || p.created_at;
    const ts = Date.parse(cuando);
    if (!(ts >= v.inicio && ts <= v.fin)) { continue; }
    const day = h.diaDeJuego(ts);   // el día cambia a las 06:00 ARG, igual que el !presente
    const idx = h.dayIndex(day);
    if (idx < 0 || idx >= h.EVENT_DAYS) { continue; }
    const clave = "pred:" + p.id;
    const estado = Object.assign({ hechos: [], cortados: [], pagando: [], pagados: [], revisar: [], bono: [], completa: false },
      (await env.CHECKINS.get(clave, "json")) || {});
    if (estado.completa) { continue; }
    const guardar = function () {
      return h.kvPut(env, clave, JSON.stringify(estado), { expirationTtl: DIAS_RECUERDO * 86400 });
    };
    const week = Math.floor(idx / 7) + 1;
    const ganadores = (p.ganadores || []).map(h.cleanUser)
      .filter(function (u, i, todos) { return u && todos.indexOf(u) === i; });   // sin nombres repetidos
    const resumen = { titulo: p.title, dia: day, ganadores: ganadores.length, tope10: !!p.tope10, tickets: [], cortadas: [] };
    const pendientes = ganadores.filter(function (u) {
      return estado.pagados.indexOf(u) < 0 && estado.revisar.indexOf(u) < 0 && estado.pagando.indexOf(u) < 0;
    });
    // Si hay mucho atrasado, lo que no entra queda entero para la vuelta siguiente (en orden)
    if (!prueba && pagos > 0 && pagos + pendientes.length > MAX_PAGOS_VUELTA) { break; }

    const marca = String(p.id).slice(-8);
    // Paso 0: el que falló vuelve su racha del día a cero. Se anota en "cortados" aunque no tuviera
    // racha: si la predicción se vuelve a mirar (pago pendiente), no borra aciertos posteriores.
    const perdedores = (p.perdedores || []).map(h.cleanUser)
      .filter(function (u, i, todos) { return u && todos.indexOf(u) === i && ganadores.indexOf(u) < 0; });
    for (const user of perdedores) {
      if (estado.cortados.indexOf(user) >= 0) { continue; }
      const rec = await h.loadRec(env, user);
      const sim = user + "|" + day;
      const pd = prueba && simulados[sim] ? simulados[sim] : (rec.pd && rec.pd.day === day ? rec.pd : null);
      if (pd && pd.n > 0 && (pd.ids || []).indexOf(marca) < 0) {
        resumen.cortadas.push(user);
        const nueva = Object.assign({}, pd, { n: 0, ids: (pd.ids || []).concat(marca).slice(-30) });
        if (prueba) { simulados[sim] = nueva; continue; }
        rec.pd = nueva;
        await h.saveRec(env, user, rec);
      }
      if (!prueba) { estado.cortados.push(user); }
    }

    // Paso 1: contar el acierto (y el ticket, si corresponde). La ficha recuerda qué predicciones
    // ya contó (pd.ids), así un corte a mitad de camino nunca cuenta dos veces.
    for (const user of ganadores) {
      if (estado.hechos.indexOf(user) >= 0) { continue; }
      const rec = await h.loadRec(env, user);
      // Una predicción de un día anterior que aparece tarde no pisa la cuenta del día más nuevo
      if (!prueba && rec.pd && rec.pd.day > day) {
        aRevisar(informe, "el acierto atrasado de " + user + " del " + day + " (ver si le corresponde ticket)");
        estado.hechos.push(user);
        continue;
      }
      const sim = user + "|" + day;
      let pd = prueba && simulados[sim] ? simulados[sim] : (rec.pd && rec.pd.day === day ? rec.pd : { day: day, n: 0, t: false });
      if ((pd.ids || []).indexOf(marca) < 0) {
        pd.n += 1;
        pd.ids = (pd.ids || []).concat(marca).slice(-30);
        let ticket = false;
        if (pd.n >= ACIERTOS_PARA_TICKET && !pd.t) { pd.t = true; ticket = true; }
        if (ticket) { resumen.tickets.push(user); if (estado.bono.indexOf(user) < 0) { estado.bono.push(user); } }
        if (prueba) { simulados[sim] = pd; continue; }
        rec.pd = pd;
        if (ticket) { rec.w[week] = (rec.w[week] || 0) + 1; }
        await h.saveRec(env, user, rec);
      }
      estado.hechos.push(user);
    }
    if (prueba) { informe.predicciones.procesadas.push(resumen); continue; }

    // Paso 2: pagar los puntos (75, y 75 + 250 a quien con esta llegó a 3 aciertos en el día, en un solo pago). Antes de pagar se anota a quiénes ("pagando") y después cómo salió:
    // dos escrituras por predicción. Si una vuelta se corta en el medio, no se vuelve a pagar a
    // ciegas: esos nombres quedan en "revisar" para mirarlos a mano.
    if (estado.pagando.length) {
      aRevisar(informe, "los puntos de " + estado.pagando.join(", ") + " (una vuelta se cortó mientras pagaba)");
      estado.revisar = estado.revisar.concat(estado.pagando);
      estado.pagando = [];
    }
    let faltan = false;
    if (pendientes.length) {
      pagos += pendientes.length;
      estado.pagando = pendientes;
      await guardar();
      for (const user of pendientes) {
        try {
          await h.sePoints(env, user, PTS_ACIERTO + (estado.bono.indexOf(user) >= 0 ? PTS_BONO_TRES : 0));
          estado.pagados.push(user);
        } catch (e) {
          if (contestoQueNo(e)) {
            // StreamElements contestó que no: se puede reintentar sin riesgo de pagar dos veces
            faltan = true;
            informe.errores.push("no pude sumar los puntos a " + user + " (se reintenta en la próxima vuelta)");
          } else {
            // Sin respuesta no se sabe si sumó o no: mejor revisarlo a mano que pagar doble
            estado.revisar.push(user);
            aRevisar(informe, "los puntos de " + user + " (StreamElements no contestó)");
          }
        }
      }
      estado.pagando = [];
    }
    estado.completa = !faltan;
    await guardar();
    informe.predicciones.procesadas.push(resumen);
  }
}

/* ------------------------- Subs regalados: 2 tickets al que regala -------------------------
   Pedido de Maxi (7/12): por cada sub que alguien regala en Twitch, el que regala suma 2 tickets en
   la semana en que lo regaló, sin tope. El que recibe el sub no suma por esto (sí tiene sus +2 del
   domingo como cualquier sub). Se leen del Activity feed de StreamElements (tipo "subscriber" con
   gifted = true y sender = quien regala). Cada regalo se anota en la ficha de quien regala (rec.gx) para
   no contarlo dos veces; rec.g guarda cuántos regaló por semana. Ojo: para entrar a un sorteo, quien
   regala igual tiene que cumplir los presentes mínimos. */
async function procesarRegalos(env, h, prueba, informe) {
  const ahora = Date.now();
  const v = ventana(h);
  if (ahora < v.inicio) { informe.regalos.nota = "el torneo todavía no empezó"; return; }
  const desde = Math.max(v.inicio, ahora - VENTANA_HORAS * 3600000);
  const acts = await pedirCanjes(env, desde, ahora, "subscriber");
  const porUser = new Map();
  for (const a of acts) {
    if (!a || a.type !== "subscriber" || !a.data || a.data.gifted !== true) { continue; }
    informe.regalos.vistos++;
    const regala = h.cleanUser(a.data.sender);
    const recibe = h.cleanUser(a.data.username);
    const id = String(a._id || "");
    if (!regala || !id || regala === recibe) { informe.regalos.raros.push({ id: id, regala: a.data.sender || null, recibe: a.data.username || null }); continue; }
    const ts = Date.parse(a.createdAt);
    const idx = isNaN(ts) ? -1 : h.dayIndex(argDayOf(a.createdAt));
    if (!(ts >= v.inicio && ts <= v.fin) || idx < 0 || idx >= h.EVENT_DAYS) { continue; }
    if (!porUser.has(regala)) { porUser.set(regala, []); }
    porUser.get(regala).push({ id: id, week: Math.floor(idx / 7) + 1 });
  }
  let personas = 0;
  for (const [user, lista] of porUser) {
    if (personas >= MAX_PAGOS_VUELTA / 2) { informe.regalos.nota = "quedan regalos para la vuelta siguiente"; break; }
    const rec = await h.loadRec(env, user);
    const gx = rec.gx || [];
    const nuevos = lista.filter(function (x) { return gx.indexOf(x.id) < 0; });
    if (!nuevos.length) { continue; }
    personas++;
    nuevos.forEach(function (x) { informe.regalos.sumados.push({ usuario: user, semana: x.week }); });
    if (prueba) { continue; }
    rec.g = Object.assign({ 1: 0, 2: 0, 3: 0 }, rec.g);
    nuevos.forEach(function (x) {
      rec.g[x.week] = (rec.g[x.week] || 0) + 1;
      rec.w[x.week] = (rec.w[x.week] || 0) + REGALO_TICKETS;
    });
    rec.gx = gx.concat(nuevos.map(function (x) { return x.id; })).slice(-300);
    await h.saveRec(env, user, rec);
  }
}

/* ---------------------------- Subs: +2 tickets por semana ----------------------------
   Cada domingo del torneo a las 12:00 ARG (antes del sorteo del cierre) le suma +2 tickets
   de esa semana a cada sub actual de Twitch. Una sola vez por semana y por persona: queda
   anotado en la ficha (rec.s) y en el KV (subs:N). Si el cron se saltea un domingo, lo
   recupera en la vuelta siguiente. La lista sale de panel-stream-azmeyn (permiso
   channel:read:subscriptions de Twitch). */
async function procesarSubs(env, h, prueba, informe) {
  if (!env.PANEL_STREAM || typeof env.PANEL_STREAM.subsActuales !== "function") {
    informe.subs.nota = "falta subsActuales en panel-stream-azmeyn";
    return;
  }
  const ahora = Date.now();
  const v = ventana(h);
  if (ahora < v.inicio) { informe.subs.nota = "el torneo todavía no empezó"; return; }
  const base = Date.parse(h.EVENT_START + "T03:00:00Z");           // 00:00 ARG del primer día
  let subs = null;
  for (let w = 1; w <= 3; w++) {
    const cuando = base + (7 * w - 1) * 86400000 + HORA_SUBS_ARG * 3600000;   // domingo de la semana w, 12:00 ARG
    if (ahora < cuando) { continue; }
    if (await env.CHECKINS.get("subs:" + w)) { continue; }
    // La lista de cada semana se guarda la primera vez: si la vuelta se corta, el reintento usa la misma.
    let lista = prueba ? null : await env.CHECKINS.get("subs:" + w + ":lista", "json");
    if (!lista) {
      if (!subs) { subs = (await env.PANEL_STREAM.subsActuales()).map(h.cleanUser).filter(Boolean); }
      lista = subs;
      if (!prueba) { await h.kvPut(env, "subs:" + w + ":lista", JSON.stringify(lista), { expirationTtl: DIAS_RECUERDO * 86400 }); }
    }
    informe.subs.semanas.push(w);
    for (const user of lista) {
      const rec = await h.loadRec(env, user);
      rec.s = Object.assign({}, rec.s);
      if (rec.s[w]) { continue; }
      informe.subs.sumados.push({ usuario: user, semana: w });
      if (prueba) { continue; }
      rec.s[w] = true;
      rec.w[w] = (rec.w[w] || 0) + SUBS_TICKETS;
      await h.saveRec(env, user, rec);
    }
    if (!prueba) { await h.kvPut(env, "subs:" + w, "ok", { expirationTtl: DIAS_RECUERDO * 86400 }); }
  }
}

/* Solo en modo prueba: lo que ven StreamElements y Twitch en los últimos 7 días, sin importar
   las fechas del torneo. Sirve para comprobar antes del 30/11 que los datos llegan bien. */
async function muestra(env, informe) {
  informe.muestra = { canjes7dias: null, predicciones: null };
  try {
    const acts = await leerCanjes(env, Date.now() - 7 * 86400000, Date.now());
    informe.muestra.canjes7dias = acts.slice(0, 20).map(function (a) {
      return { item: a.data.redemption || null, usuario: a.data.username || null, fecha: a.createdAt || null };
    });
  } catch (e) { informe.muestra.canjes7dias = "error: " + e.message; }
  if (env.PANEL_STREAM && typeof env.PANEL_STREAM.prediccionesResueltas === "function") {
    try {
      const preds = await env.PANEL_STREAM.prediccionesResueltas();
      informe.muestra.predicciones = preds.slice(0, 10).map(function (p) {
        return { titulo: p.title, fin: p.ended_at, acertaron: (p.ganadores || []).length };
      });
    } catch (e) { informe.muestra.predicciones = "error: " + (e && e.message ? e.message : "sin detalle"); }
  } else {
    informe.muestra.predicciones = "falta el enlace con panel-stream-azmeyn";
  }
  // Cuántos subs ve hoy (sirve para comprobar el permiso de Twitch antes del primer domingo)
  try {
    const subs = await env.PANEL_STREAM.subsActuales();
    informe.muestra.subs = { cantidad: subs.length, primeros: subs.slice(0, 5) };
  } catch (e) { informe.muestra.subs = "error: " + (e && e.message ? e.message : "sin detalle"); }
}

/* --------------------------------- Entrada --------------------------------- */
export async function ticketsAuto(env, h, prueba) {
  const informe = {
    prueba: !!prueba,
    hora: new Date(Date.now()).toISOString(),
    canjes: { vistos: 0, sumados: [], devueltos: [], fueraDeFecha: [], raros: [], otrosItems: {} },
    predicciones: { vistas: 0, procesadas: [] },
    subs: { semanas: [], sumados: [], nota: null },
    regalos: { vistos: 0, sumados: [], raros: [], nota: null },
    errores: [],
    revisar: []
  };
  if (!env.CHECKINS) { informe.errores.push("falta el KV CHECKINS"); return informe; }
  if (!env.SE_JWT || !env.SE_CHANNEL_ID) {
    informe.errores.push("faltan SE_JWT o SE_CHANNEL_ID");
    return informe;
  }
  h = conMemoria(h);
  try { await procesarCanjes(env, h, prueba, informe); } catch (e) { informe.errores.push("canjes: " + e.message); }
  try { await procesarPredicciones(env, h, prueba, informe); } catch (e) { informe.errores.push("predicciones: " + e.message); }
  try { await procesarSubs(env, h, prueba, informe); } catch (e) { informe.errores.push("subs: " + (e && e.message ? e.message : "sin detalle")); }
  try { await procesarRegalos(env, h, prueba, informe); } catch (e) { informe.errores.push("regalos: " + (e && e.message ? e.message : "sin detalle")); }
  if (prueba) { await muestra(env, informe); }
  if (!prueba && informe.revisar.length) {
    try {
      const previos = (await env.CHECKINS.get("auto:revisar", "json")) || [];
      const nuevos = informe.revisar.map(function (t) { return informe.hora + " · " + t; });
      await h.kvPut(env, "auto:revisar", JSON.stringify(previos.concat(nuevos).slice(-50)), { expirationTtl: DIAS_RECUERDO * 86400 });
    } catch (e) { informe.errores.push("no pude guardar la lista para revisar"); }
  }
  if (!prueba) {
    // Se guarda solo si pasó algo, o si el último informe es viejo (así se ve que el cron sigue vivo
    // sin gastar una escritura de KV cada 5 minutos).
    const hubo = informe.canjes.sumados.length || informe.canjes.devueltos.length || informe.canjes.fueraDeFecha.length ||
      informe.canjes.raros.length || informe.predicciones.procesadas.length || informe.subs.sumados.length || informe.regalos.sumados.length || informe.errores.length;
    let viejo = true;
    if (!hubo) {
      const previo = await env.CHECKINS.get("auto:ultimo", "json");
      viejo = !previo || !(Date.now() - Date.parse(previo.hora) < LATIDO_HORAS * 3600000);
    }
    if (hubo || viejo) {
      await h.kvPut(env, "auto:ultimo", JSON.stringify(informe), { expirationTtl: DIAS_RECUERDO * 86400 });
    }
  }
  return informe;
}

export async function ticketsAutoRuta(url, env, h) {
  if (!env.ADMIN_KEY || !h.same(url.searchParams.get("key"), env.ADMIN_KEY)) {
    return new Response("No autorizado", { status: 401 });
  }
  let cuerpo;
  if (url.searchParams.get("ultimo") === "1") {
    cuerpo = (await env.CHECKINS.get("auto:ultimo", "json")) || { nota: "todavía no corrió ninguna vuelta" };
    cuerpo.paraRevisarAMano = (await env.CHECKINS.get("auto:revisar", "json")) || [];
  } else {
    // Por defecto es PRUEBA (no suma nada). Para correr de verdad hay que pedirlo con &ejecutar=1.
    const real = url.searchParams.get("ejecutar") === "1" && url.searchParams.get("prueba") !== "1";
    cuerpo = await ticketsAuto(env, h, !real);
    if (!real) { cuerpo.aviso = "Modo prueba: no se sumó nada. Para correr de verdad agregá &ejecutar=1 a la dirección."; }
  }
  return new Response(JSON.stringify(cuerpo, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}
