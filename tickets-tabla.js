// Tabla pública de tickets (pedido de Maxi, 28/11): cuántos tiene cada uno, por semana y en total.
// El cron la arma cada 5 minutos a partir de lo que ya guarda cada "u:<usuario>" y la escribe solo
// si cambió (así no gasta la cuota del KV). La web solo lee esa copia: no lista usuarios por visita.
const CLAVE = "tk:tabla";
const total = (f) => f[1] + f[2] + f[3];
// Tickets pagados en puntos a mano que el comando !ticket+ no pudo cargar (18/12, pedido de Maxi). Se suman solo al mostrar,
// sin tocar lo guardado, así que no se duplican con los tickets automáticos. rociioo__1: 2 de la semana 2 y 3 de la semana 3.
const AJUSTES = { rociioo__1: { 2: 2, 3: 3 } };

export async function armarTablaTickets(env, h) {
  if (!env.CHECKINS) { return null; }
  const filas = [];
  // Presentes de las semanas 2 y 3 (usuario -> [semana2, semana3]): la ruleta del sorteo deja entrar a quien tiene 3
  const presentes = {};
  let cursor;
  do {
    const pagina = await env.CHECKINS.list({ prefix: "u:", cursor: cursor });
    for (const k of pagina.keys) {
      // Los tickets viajan en la metadata de la clave: no hace falta leer una por una
      const w = Object.assign({}, (k.metadata && k.metadata.w) || {});
      const aj = AJUSTES[k.name.slice(2)];
      if (aj) { for (const n in aj) { w[n] = (Number(w[n]) || 0) + aj[n]; } }
      const f = [k.name.slice(2)].concat([1, 2, 3].map((n) => Math.max(0, Math.floor(Number(w[n]) || 0))));
      if (total(f)) { filas.push(f); }
      const p = (k.metadata && k.metadata.p) || {};
      const dias = [2, 3].map((n) => Math.max(0, Math.floor(Number(p[n]) || 0)));
      if (dias[0] || dias[1]) { presentes[f[0]] = dias; }
    }
    cursor = pagina.list_complete ? undefined : pagina.cursor;
  } while (cursor);
  filas.sort((a, b) => total(b) - total(a) || (a[0] < b[0] ? -1 : 1));
  // Quiénes escribieron !participo (para el semanal 3 y el final)
  const anotados = [];
  let c2;
  do {
    const pg = await env.CHECKINS.list({ prefix: "pa:", cursor: c2 });
    for (const k of pg.keys) { anotados.push(k.name.slice(3)); }
    c2 = pg.list_complete ? undefined : pg.cursor;
  } while (c2);
  anotados.sort();
  const previa = await env.CHECKINS.get(CLAVE, "json");
  if (previa && JSON.stringify(previa.filas) === JSON.stringify(filas) && JSON.stringify(previa.presentes) === JSON.stringify(presentes) &&
      JSON.stringify(previa.anotados) === JSON.stringify(anotados)) { return previa; }
  const nueva = { filas: filas, presentes: presentes, anotados: anotados, cuando: new Date().toISOString() };
  await h.kvPut(env, CLAVE, JSON.stringify(nueva));
  return nueva;
}

// Comando !tickets del chat: cuántos tiene quien pregunta, o el usuario que nombre. Solo lee.
export async function misTickets(url, env, h) {
  const quien = h.cleanUser(url.searchParams.get("user"));
  // El comando manda "-" cuando no escriben nada después de !tickets
  const otro = h.cleanUser(url.searchParams.get("de"));
  if (!quien || !env.CHECKINS) { return h.plain("No pude leer tu usuario, probá de nuevo"); }
  const hoy = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);   // día en Argentina
  if (h.dayIndex(hoy) < 0) { return h.plain("@" + quien + " los tickets arrancan el lunes 30/11"); }
  const ajeno = otro && otro !== quien;
  const rec = await h.loadRec(env, ajeno ? otro : quien);
  const aj = AJUSTES[ajeno ? otro : quien];
  if (aj) { for (const n in aj) { rec.w[n] = (Number(rec.w[n]) || 0) + aj[n]; } }
  const partes = [1, 2, 3].filter((n) => rec.w[n] > 0).map((n) => "semana " + n + ": " + rec.w[n]);
  const suma = [1, 2, 3].reduce((a, n) => a + (rec.w[n] || 0), 0);
  if (!suma) {
    return h.plain("@" + quien + (ajeno ? " " + otro + " todavía no tiene tickets" : " todavía no tenés tickets. Sumá con !presente"));
  }
  return h.plain("@" + quien + (ajeno ? " " + otro + " tiene " : " tenés ") + suma + (suma === 1 ? " ticket" : " tickets") +
    " (" + partes.join(" · ") + "). Tabla: azmeyn.com/soloboom");
}

export async function tablaTickets(env) {
  const t = env.CHECKINS ? await env.CHECKINS.get(CLAVE) : null;
  return new Response(t || '{"filas":[]}', {
    // access-control: la ruleta es un archivo en la compu de Maxi y lee esta tabla desde ahí
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60", "access-control-allow-origin": "*" }
  });
}
