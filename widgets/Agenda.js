// Agenda · widget para Scriptable (iPhone) — script completo
// Parámetro del widget (mantén pulsado el widget › Editar widget › Parameter):
//   lista            → eventos por hacer, por categorías y con el mismo orden que la app (mejor en tamaño mediano)
//   dia | semana | mes → calendario
//   horario          → solo tus clases de la semana
//   Puedes filtrar por calendario o grupo con dos puntos, p. ej.  lista:Uni  o  semana:Cálculo
// La primera vez, ejecuta el script dentro de Scriptable para iniciar sesión.

const API_KEY = "AIzaSyAdTFrJExDkrO5OxU2pF7y401lv8xPU4v4";
const PROJECT = "agenda-88dc9";
const APP_URL = "https://mnarcisom023-lang.github.io/agenda/";
const KC = "agenda_widget_auth";
const VERSION = "v13";
let LAST_ERR = null;
const CACHE = (() => { try { const fm = FileManager.local(); return { fm, path: fm.joinPath(fm.documentsDirectory(), "agenda-cache.json") }; } catch (e) { return null; } })();
function saveCache(d) { try { if (CACHE) CACHE.fm.writeString(CACHE.path, JSON.stringify(d)); } catch (e) {} }
function readCache() { try { if (CACHE && CACHE.fm.fileExists(CACHE.path)) return JSON.parse(CACHE.fm.readString(CACHE.path)); } catch (e) {} return null; }

// Fixed dark look: iOS does not reliably tell widgets whether dark mode is on, so text is always light on dark
const BG = new Color("#16161b");
const INK = new Color("#ffffff");
const MUTE = new Color("#a3a2a9");
const ACC = new Color("#ec4a3c");
const DEF_CATS = { diario: { name: "Diario", type: "diario", order: 0 }, entrega: { name: "Entregas", type: "fecha", order: 1 }, presencial: { name: "Presenciales", type: "cita", order: 2 }, continuo: { name: "En curso", type: "periodo", order: 3 }, pendiente: { name: "Pendientes", type: "libre", order: 4 }, otro: { name: "Otros", type: "libre", order: 5 }, horario: { name: "Horario", type: "horario", order: 6 } };
const DARK = true;
const dINK = new Color(DARK ? "#ffffff" : "#16161a"), dMUTE = new Color(DARK ? "#a3a2a9" : "#6b6a66"), dLINE = new Color(DARK ? "#2c2c33" : "#e4e2dd");

// ---------- auth ----------
async function post(url, body, form) {
  const r = new Request(url);
  r.method = "POST";
  if (form) { r.headers = { "Content-Type": "application/x-www-form-urlencoded" }; r.body = body; }
  else { r.headers = { "Content-Type": "application/json" }; r.body = JSON.stringify(body); }
  const j = await r.loadJSON();
  if (j.error) throw new Error(j.error.message || String(j.error));
  return j;
}
async function login() {
  const a = new Alert();
  a.title = "Entrar en tu agenda";
  a.message = "Usa el mismo correo y contraseña que en la app.";
  a.addTextField("Correo");
  a.addSecureTextField("Contraseña");
  a.addAction("Entrar");
  a.addCancelAction("Cancelar");
  if (await a.present() === -1) return null;
  const j = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, { email: a.textFieldValue(0).trim(), password: a.textFieldValue(1), returnSecureToken: true });
  Keychain.set(KC, JSON.stringify({ refresh: j.refreshToken, uid: j.localId }));
  return { token: j.idToken, uid: j.localId };
}
async function session() {
  if (!Keychain.contains(KC)) return null;
  const s = JSON.parse(Keychain.get(KC));
  const j = await post(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, `grant_type=refresh_token&refresh_token=${encodeURIComponent(s.refresh)}`, true);
  if (j.refresh_token && j.refresh_token !== s.refresh) Keychain.set(KC, JSON.stringify({ refresh: j.refresh_token, uid: j.user_id }));
  return { token: j.id_token, uid: j.user_id };
}

// ---------- data ----------
function val(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("mapValue" in v) return obj(v.mapValue.fields || {});
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(val);
  return null;
}
function obj(f) { const o = {}; for (const k in f) o[k] = val(f[k]); return o; }
async function coll(s, name) {
  const out = {};
  let page = "";
  do {
    const r = new Request(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/${s.uid}/${name}?pageSize=300${page ? "&pageToken=" + encodeURIComponent(page) : ""}`);
    r.headers = { Authorization: "Bearer " + s.token };
    const j = await r.loadJSON();
    if (j.error) throw new Error(j.error.message);
    for (const d of j.documents || []) out[d.name.split("/").pop()] = obj(d.fields || {});
    page = j.nextPageToken || "";
  } while (page);
  return out;
}
async function loadAll(s) {
  const [cals, evs, groups, cats, prefs] = await Promise.all(["cals", "evs", "groups", "cats", "prefs"].map(c => coll(s, c)));
  const C = {}; for (const k in DEF_CATS) C[k] = { ...DEF_CATS[k] }; for (const k in cats) C[k] = { ...(C[k] || {}), ...cats[k] };
  const data = { cals, groups, cats: C, sort: (prefs.ui || {}).sort || "fecha", wExCats: (prefs.ui || {}).wExCats || [], wExCals: (prefs.ui || {}).wExCals || [], evs: Object.entries(evs).map(([id, e]) => ({ id, ...e })) };
  saveCache(data);
  return data;
}

// ---------- helpers ----------
const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const pd = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const DOW = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const MON = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONL = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const didOn = (e, k) => !!(e.log && e.log[k]);
const norm = s => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function prep(D, filter) {
  const color = id => new Color((D.cals[id] || {}).color || "#888888");
  let evs = D.evs.filter(e => D.cals[e.cal]);
  if (filter) {
    const f = norm(filter);
    evs = evs.filter(e => { const c = D.cals[e.cal]; const g = D.groups[c.group]; return norm(c.name) === f || (g && norm(g.name) === f); });
  }
  const type = e => (D.cats[e.zone] || {}).type;
  const isRange = e => type(e) === "periodo", isSched = e => type(e) === "horario";
  // daily events: `log` has the completed days, so at midnight they are pending again
  const isDaily = e => type(e) === "diario", today = ymd(new Date());
  evs = evs.map(e => isDaily(e) ? { ...e, daily: true, date: "", time: "", done: didOn(e, today) || (!!e.end && e.end < today) } : e);
  const dailyOn = (e, k) => k >= (e.since || ymd(new Date(e.created || e.updated || Date.now()))) && (!e.end || k <= e.end);
  const wd = k => (pd(k).getDay() + 6) % 7 + 1;
  // withSched: include weekly classes and daily events (only the day timeline and the schedule widget use them)
  const schedOn = (e, k) => e.repeat === false ? e.date === k : ((e.days || []).includes(wd(k)) && (!e.date || k >= e.date) && (!e.end || k <= e.end));
  const on = (k, withSched) => evs.filter(e => isSched(e) ? (withSched && schedOn(e, k)) : e.daily ? (withSched && dailyOn(e, k))
    : isRange(e) ? ((e.date || e.end) && k >= (e.date || e.end) && k <= (e.end || e.date)) : e.date === k)
    .sort((a, b) => isRange(a) - isRange(b) || (a.time || "99").localeCompare(b.time || "99"));
  return { evs, color, on, isRange, isSched };
}

// ---------- drawing ----------
function row(st, e, P, size, right) {
  const r = st.addStack(); r.centerAlignContent(); r.spacing = 6;
  const bar = r.addStack(); bar.size = new Size(4, size + 6); bar.backgroundColor = P.color(e.cal); bar.cornerRadius = 2;
  if (e.time && !P.isRange(e)) { const t = r.addText(e.time); t.font = Font.semiboldSystemFont(size - 1); t.textColor = MUTE; }
  const t = r.addText(e.title || ""); t.font = Font.mediumSystemFont(size); t.textColor = INK; t.lineLimit = 1;
  if (e.done) t.textOpacity = 0.45;
  r.addSpacer(); // keeps every row aligned to the left
  if (right) { const x = r.addText(right[0]); x.font = Font.systemFont(size - 2); x.textColor = right[1] || MUTE; }
}
function header(w, text, sub) {
  const h = w.addStack(); h.centerAlignContent();
  const t = h.addText(text); t.font = Font.boldSystemFont(15); t.textColor = INK;
  if (sub) { h.addSpacer(); const s = h.addText(sub); s.font = Font.semiboldSystemFont(12); s.textColor = ACC; }
  w.addSpacer(6);
}
function maxRows(fam) { return { small: 5, medium: 5, large: 13, extraLarge: 13 }[fam] || 5; }

// same ordering as the app (Eventos › Orden)
function sortEvs(l, D) {
  const cal = id => D.cals[id] || { name: "" };
  const day = e => (e.daily ? ymd(new Date()) : e.date) || "9999";
  const byDate = (a, b) => day(a).localeCompare(day(b)) || (a.time || "99").localeCompare(b.time || "99");
  const f = { fecha: byDate,
    calendario: (a, b) => cal(a.cal).name.localeCompare(cal(b.cal).name) || byDate(a, b),
    nombre: (a, b) => (a.title || "").localeCompare(b.title || ""),
    reciente: (a, b) => (b.created || b.updated || 0) - (a.created || a.updated || 0),
    manual: (a, b) => (a.order ?? 1e15) - (b.order ?? 1e15) || byDate(a, b) }[D.sort] || byDate;
  return l.sort(f);
}
function whenText(e, D, P) {
  const today = ymd(new Date()), tm = ymd(addD(new Date(), 1));
  if (P.isRange(e) || e.daily) { if (!e.end) return null; const d = pd(e.end); return [`hasta ${d.getDate()} ${MON[d.getMonth()]}`]; }
  if (!e.date) return null;
  if (e.date < today && ((D.cats[e.zone] || {}).type) !== "cita") return ["atrasado", ACC];
  if (e.date === today) return [e.time ? "hoy " + e.time : "hoy", ACC];
  if (e.date === tm) return ["mañana"];
  const d = pd(e.date); return [`${d.getDate()} ${MON[d.getMonth()]}`];
}
function viewList(w, D, P, fam) {
  const xc = new Set(D.wExCats || []), xl = new Set(D.wExCals || []);
  const cats = Object.entries(D.cats).filter(([k, c]) => !c.deleted && c.type !== "horario" && !xc.has(k)).sort((a, b) => (a[1].order ?? 99) - (b[1].order ?? 99) || a[1].name.localeCompare(b[1].name));
  const allKnown = new Set(Object.keys(D.cats).filter(k => !D.cats[k].deleted));
  const pend = P.evs.filter(e => !e.done && !P.isSched(e) && !xl.has(e.cal) && (!allKnown.has(e.zone) || !xc.has(e.zone)));
  const known = new Set(cats.map(([k]) => k));
  const groups = cats.map(([k, c]) => [c.name, sortEvs(pend.filter(e => e.zone === k), D)]);
  const orphan = pend.filter(e => !allKnown.has(e.zone)); if (orphan.length) groups.push(["Sin categoría", sortEvs(orphan, D)]);
  // lines: category header + its events
  const lines = [];
  for (const [name, l] of groups) { if (!l.length) continue; lines.push({ h: name, n: l.length }); for (const e of l) lines.push({ e }); }
  const top = w.addStack(); top.centerAlignContent();
  const t = top.addText("Por hacer"); t.font = Font.boldSystemFont(15); t.textColor = INK;
  top.addSpacer(); const c = top.addText(String(pend.length)); c.font = Font.semiboldSystemFont(13); c.textColor = ACC;
  w.addSpacer(4);
  if (!lines.length) { const x = w.addText("Nada pendiente 🎉"); x.textColor = MUTE; x.font = Font.systemFont(14); return; }
  // fit the text to the widget: biggest font that fits in 1 column, else 2 columns
  const W = { small: 130, medium: 310, large: 310, extraLarge: 650 }[fam] || 310;
  const H = ({ small: 134, medium: 134, large: 330, extraLarge: 330 }[fam] || 134) - 38;
  const lh = (L, fs) => L.h ? fs * 0.78 * 1.25 + 2 : fs * 1.25 + 3;
  const total = fs => lines.reduce((a, L) => a + lh(L, fs), 0);
  let fs = 17, cols = 1;
  while (fs > 11 && total(fs) > H) fs -= 0.5;
  if (total(fs) > H && fam !== "small") { cols = 2; fs = 15; while (fs > 10.5 && total(fs) > 2 * H * 0.94) fs -= 0.5; }
  const colW = cols === 1 ? W : (W - 12) / 2;
  const body = w.addStack(); body.spacing = 12; body.topAlignContent();
  let i = 0, shown = 0;
  for (let col = 0; col < cols && i < lines.length; col++) {
    const st = body.addStack(); st.layoutVertically(); st.size = new Size(colW, 0);
    let used = 0;
    while (i < lines.length) {
      const L = lines[i], hh = lh(L, fs);
      if (used + hh > H || (L.h && used + hh + lh({}, fs) > H)) break;
      if (L.h) { if (used) st.addSpacer(2); const hs = st.addStack(); if (colW) hs.size = new Size(colW, 0); const h = hs.addText(`${L.h.toUpperCase()} · ${L.n}`); h.font = Font.boldSystemFont(fs * 0.72); h.textColor = MUTE; hs.addSpacer(); }
      else { const row = rowSmall(st, L.e, P, whenText(L.e, D, P), fs, colW); if (fam !== "small") row.url = `scriptable:///run/${encodeURIComponent(Script.name())}?ev=${encodeURIComponent(L.e.id)}`; shown++; }
      i++; used += hh;
    }
  }
  const rest = pend.length - shown;
  if (rest > 0) { const m = w.addText(`+${rest} más`); m.font = Font.systemFont(10); m.textColor = MUTE; }
}
function rowSmall(st, e, P, right, fs = 12, width = 0) {
  const r = st.addStack(); r.centerAlignContent(); r.spacing = 6;
  if (width) r.size = new Size(width, 0);
  // tappable check circle in the calendar colour
  const dot = r.addStack(); const ds = Math.round(fs * 0.95); dot.size = new Size(ds, ds); dot.cornerRadius = ds / 2; dot.borderWidth = 2; dot.borderColor = P.color(e.cal);
  const t = r.addText(e.title || ""); t.font = Font.mediumSystemFont(fs); t.textColor = INK; t.lineLimit = 1; t.minimumScaleFactor = 0.8;
  r.addSpacer(); // keeps every row aligned to the left
  if (right) { const x = r.addText(right[0]); x.font = Font.systemFont(fs * 0.8); x.textColor = right[1] || MUTE; x.lineLimit = 1; }
  return r;
}
// mark an event as done (tap on a row of the list widget)
// e.daily → only the given day is marked in its log; the rest of the log is left untouched
async function markDone(s, e, done, day) {
  const mask = e.daily ? "log.`" + day + "`" : "done";
  const r = new Request(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/${s.uid}/evs/${encodeURIComponent(e.id)}?updateMask.fieldPaths=${encodeURIComponent(mask)}&updateMask.fieldPaths=updated&currentDocument.exists=true`);
  r.method = "PATCH"; r.headers = { Authorization: "Bearer " + s.token, "Content-Type": "application/json" };
  const fields = { updated: { integerValue: String(Date.now()) } };
  if (e.daily) fields.log = { mapValue: { fields: done ? { [day]: { booleanValue: true } } : {} } };
  else fields.done = { booleanValue: done };
  r.body = JSON.stringify({ fields });
  const j = await r.loadJSON(); if (j.error) throw new Error(j.error.message);
}
async function tapEvent(id) {
  const s = await session(); if (!s) return;
  const D = await loadAll(s), day = ymd(new Date()), e = prep(D).evs.find(x => x.id === id);
  if (!e) { const a = new Alert(); a.title = "Ese evento ya no existe"; a.addAction("Vale"); await a.present(); return; }
  if (e.daily && e.end && e.end < day) { const a = new Alert(); a.title = "Este evento diario ya terminó"; a.addAction("Vale"); await a.present(); return; }
  // tap = mark as done straight away, with the option to undo
  await markDone(s, e, !e.done, day);
  const ok = new Alert(); ok.title = e.done ? "Vuelve a estar pendiente" : e.daily ? "✓ Hecho por hoy" : "✓ Hecho"; ok.message = `«${e.title || "Evento"}»\nEl widget se actualizará en unos instantes.`;
  ok.addAction("Vale"); ok.addAction("Deshacer"); ok.addAction("Abrir en la agenda");
  const i = await ok.present();
  if (i === 1) await markDone(s, e, !!e.done, day);
  else if (i === 2) Safari.open(APP_URL + "#eventos");
}
async function completeFromApp() {
  const s = await session(); if (!s) return;
  for (;;) {
    const D = await loadAll(s), P = prep(D), day = ymd(new Date());
    const l = sortEvs(P.evs.filter(e => !e.done && !P.isSched(e)), D).slice(0, 25);
    const a = new Alert(); a.title = "Marcar como hecho"; a.message = l.length ? "Toca un evento para completarlo." : "No tienes nada pendiente.";
    for (const e of l) a.addAction(e.title || "Evento");
    a.addCancelAction("Terminar");
    const i = await a.present();
    if (i < 0) return;
    await markDone(s, l[i], true, day);
  }
}

// ---- day: hour timeline
const hm = s => { if (!s) return null; const [h, m] = s.split(":").map(Number); return h + (m || 0) / 60; };
function dayImage(D, P, W, H, full) {
  const d = new Date(), l = P.on(ymd(d), true);
  const timed = l.filter(e => e.time && !P.isRange(e)), allday = l.filter(e => (!e.time || P.isRange(e)) && !(e.daily && e.done)).sort((a, b) => !!a.daily - !!b.daily);
  // room for the all-day strip; when not everything fits, its last line says how many are missing
  const adMax = full ? 6 : 3, adN = Math.min(allday.length, adMax), adShow = allday.length > adMax ? adMax - 1 : adN;
  let h0 = 7, h1 = 23;
  for (const e of timed) { h0 = Math.min(h0, Math.floor(hm(e.time))); h1 = Math.max(h1, Math.ceil(hm(e.timeEnd) || hm(e.time) + 1)); }
  const dc = new DrawContext(); dc.size = new Size(W, H); dc.opaque = false; dc.respectScreenScale = true;
  const adH = adN ? adN * 16 + 4 : 0;
  const top = adH, lab = 30, rowH = (H - top) / (h1 - h0);
  // all-day strip
  if (allday.length > adShow) { dc.setFont(Font.semiboldSystemFont(10)); dc.setTextColor(dMUTE); dc.setTextAlignedLeft(); dc.drawTextInRect(`+${allday.length - adShow} más`, new Rect(lab + 6, adShow * 16 + 1, W - lab - 8, 13)); }
  allday.slice(0, adShow).forEach((e, j) => {
    const r = new Rect(lab, j * 16, W - lab, 14); const c = P.color(e.cal);
    dc.setFillColor(new Color(c.hex, 0.25)); dc.fill(r);
    dc.setFillColor(c); dc.fill(new Rect(lab, j * 16, 3, 14));
    dc.setFont(Font.mediumSystemFont(10)); dc.setTextColor(dINK); dc.setTextAlignedLeft(); dc.drawTextInRect(e.title || "", new Rect(lab + 6, j * 16 + 1, W - lab - 8, 13));
  });
  // hour lines
  dc.setFont(Font.systemFont(9)); dc.setTextAlignedLeft();
  for (let h = h0; h <= h1; h++) {
    const y = top + (h - h0) * rowH;
    dc.setFillColor(dLINE); dc.fill(new Rect(lab, y, W - lab, 0.6));
    const step = rowH < 8 ? 3 : rowH < 13 ? 2 : 1;
    if ((h - h0) % step === 0 && (h < h1 || rowH > 12)) { dc.setTextColor(dMUTE); dc.drawTextInRect(pad(h % 24) + ":00", new Rect(0, y - 1, lab - 2, 11)); }
  }
  // now line
  const nh = d.getHours() + d.getMinutes() / 60;
  if (nh >= h0 && nh <= h1) { const y = top + (nh - h0) * rowH; dc.setFillColor(ACC); dc.fill(new Rect(lab - 3, y - 0.75, W - lab + 3, 1.5)); dc.fillEllipse(new Rect(lab - 5, y - 3, 6, 6)); }
  // events (side by side when overlapping)
  const ev = timed.map(e => ({ e, a: hm(e.time), b: Math.max(hm(e.timeEnd) || hm(e.time) + 1, hm(e.time) + 0.5) })).sort((x, y) => x.a - y.a);
  const lanes = []; for (const x of ev) { let k = lanes.findIndex(end => end <= x.a); if (k < 0) { k = lanes.length; lanes.push(0); } lanes[k] = x.b; x.k = k; }
  const n = Math.max(1, lanes.length), lw = (W - lab - 2) / n;
  for (const x of ev) {
    const y0 = top + (Math.max(x.a, h0) - h0) * rowH, y1 = top + (Math.min(x.b, h1) - h0) * rowH;
    if (y1 <= top || y0 >= H) continue;
    const r = new Rect(lab + 2 + x.k * lw, y0 + 1, lw - 2, Math.max(12, y1 - y0 - 2)); const c = P.color(x.e.cal);
    dc.setFillColor(new Color(c.hex, 0.28)); dc.fill(r);
    dc.setFillColor(c); dc.fill(new Rect(r.x, r.y, 3, r.height));
    dc.setTextColor(dINK); dc.setFont(Font.semiboldSystemFont(10));
    dc.drawTextInRect(`${x.e.time} ${x.e.title || ""}`, new Rect(r.x + 5, r.y + 1, r.width - 6, r.height - 1));
  }
  return dc.getImage();
}
function viewDay(w, D, P, fam) {
  const d = new Date();
  header(w, `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`);
  const sz = { small: [134, 116], medium: [310, 116], large: [310, 300], extraLarge: [310, 300] }[fam] || [310, 116];
  const img = w.addImage(dayImage(D, P, sz[0], sz[1], fam === "large" || fam === "extraLarge")); img.imageSize = new Size(sz[0], sz[1]);
}

// ---- schedule (horario): same as the week widget, only weekly classes
// monday of the week to show: this week, or next week on Saturday and Sunday
function schedMonday() { const n = new Date(), wd = (n.getDay() + 6) % 7; const m = addD(n, -wd); m.setHours(0, 0, 0, 0); return wd >= 5 ? addD(m, 7) : m; }
function schedImage(D, P, W, H) {
  const mon = schedMonday(), todayK = ymd(new Date());
  const list = i => P.on(ymd(addD(mon, i)), true).filter(e => P.isSched(e));
  // Monday–Friday always; Saturday/Sunday only if they have classes → wider columns
  const days = [0, 1, 2, 3, 4].concat([5, 6].filter(i => list(i).length));
  const dc = new DrawContext(); dc.size = new Size(W, H); dc.opaque = false; dc.respectScreenScale = true;
  const cw = W / days.length, head = 28, gap = 3;
  const maxN = Math.max(1, ...days.map(i => list(i).length));
  // block height: as big as fits, between 2 and 4 lines of text
  const bh = Math.max(26, Math.min(58, (H - head - gap * (maxN - 1)) / maxN));
  const fsName = bh >= 44 ? 11 : bh >= 34 ? 10 : 9, fsTime = fsName - 1.5;
  days.forEach((i, col) => {
    const day = addD(mon, i), k = ymd(day), x = col * cw, isT = k === todayK;
    if (isT) { dc.setFillColor(new Color("#ec4a3c", 0.14)); dc.fill(new Rect(x + 1, 0, cw - 2, H)); }
    if (col) { dc.setFillColor(dLINE); dc.fill(new Rect(x, 0, 0.6, H)); }
    dc.setTextAlignedCenter();
    dc.setFont(Font.semiboldSystemFont(9.5)); dc.setTextColor(isT ? ACC : dMUTE); dc.drawTextInRect(DOW[day.getDay()], new Rect(x, 0, cw, 12));
    dc.setFont(Font.boldSystemFont(13)); dc.setTextColor(isT ? ACC : dINK); dc.drawTextInRect(String(day.getDate()), new Rect(x, 11, cw, 15));
    const l = list(i), room = Math.max(1, Math.floor((H - head + gap) / (bh + gap)));
    l.slice(0, room).forEach((e, j) => {
      const y = head + j * (bh + gap), c = P.color(e.cal), r = new Rect(x + 2, y, cw - 4, bh);
      dc.setFillColor(new Color(c.hex, 0.34)); dc.fill(r);
      dc.setFillColor(c); dc.fill(new Rect(r.x, r.y, 2.5, bh));
      dc.setTextAlignedLeft();
      dc.setFont(Font.semiboldSystemFont(fsTime)); dc.setTextColor(dMUTE);
      dc.drawTextInRect(e.time || "", new Rect(r.x + 4.5, y + 2, r.width - 5, fsTime + 3));
      dc.setFont(Font.boldSystemFont(fsName)); dc.setTextColor(dINK);
      dc.drawTextInRect(e.title || "", new Rect(r.x + 4.5, y + fsTime + 4, r.width - 6, bh - fsTime - 5));
    });
    if (l.length > room) { dc.setTextAlignedCenter(); dc.setFont(Font.boldSystemFont(9)); dc.setTextColor(ACC); dc.drawTextInRect(`+${l.length - room}`, new Rect(x, H - 11, cw, 11)); }
  });
  return dc.getImage();
}
function viewSched(w, D, P, fam) {
  w.setPadding(10, 12, 10, 12);
  const s0 = schedMonday(), e0 = addD(s0, 6), next = s0 > new Date();
  header(w, `Horario · ${s0.getDate()}–${e0.getDate()} ${MON[e0.getMonth()]}${next ? " (próxima)" : ""}`);
  if (!P.evs.some(e => P.isSched(e))) { const t = w.addText("Añade tus clases en la app: Eventos › Horario semanal."); t.font = Font.systemFont(12); t.textColor = MUTE; return; }
  const sz = { small: [134, 112], medium: [314, 112], large: [314, 300], extraLarge: [314, 300] }[fam] || [314, 112];
  const img = w.addImage(schedImage(D, P, sz[0], sz[1])); img.imageSize = new Size(sz[0], sz[1]);
}

// ---- week: one column per day
function weekImage(D, P, W, H, fs, onlySched) {
  const dc = new DrawContext(); dc.size = new Size(W, H); dc.opaque = false; dc.respectScreenScale = true;
  const start = addD(new Date(), -((new Date().getDay() + 6) % 7)), today = ymd(new Date());
  const cw = W / 7, head = 26, gap = 2, bh = fs + 5;
  for (let i = 0; i < 7; i++) {
    const day = addD(start, i), k = ymd(day), x = i * cw, isT = k === today;
    if (isT) { dc.setFillColor(new Color("#ec4a3c", 0.12)); dc.fill(new Rect(x + 1, 0, cw - 2, H)); }
    if (i) { dc.setFillColor(dLINE); dc.fill(new Rect(x, 0, 0.6, H)); }
    dc.setTextAlignedCenter();
    dc.setFont(Font.semiboldSystemFont(9)); dc.setTextColor(isT ? ACC : dMUTE); dc.drawTextInRect(DOW[day.getDay()], new Rect(x, 0, cw, 11));
    dc.setFont(Font.boldSystemFont(12)); dc.setTextColor(isT ? ACC : dINK); dc.drawTextInRect(String(day.getDate()), new Rect(x, 11, cw, 14));
    const l = onlySched ? P.on(k, true).filter(e => P.isSched(e)) : P.on(k), room = Math.floor((H - head) / (bh + gap));
    dc.setTextAlignedLeft();
    l.slice(0, l.length > room ? room - 1 : room).forEach((e, j) => {
      const y = head + j * (bh + gap), c = P.color(e.cal), r = new Rect(x + 2, y, cw - 4, bh);
      dc.setFillColor(new Color(c.hex, P.isRange(e) ? 0.14 : 0.3)); dc.fill(r);
      dc.setFillColor(c); dc.fill(new Rect(r.x, r.y, 2, bh));
      dc.setFont(Font.mediumSystemFont(fs)); dc.setTextColor(e.done ? dMUTE : dINK);
      dc.drawTextInRect(onlySched && e.time ? `${e.time} ${e.title || ""}` : (e.title || ""), new Rect(r.x + 3, y + 1, r.width - 4, bh - 1));
    });
    if (l.length > room) { dc.setFont(Font.systemFont(fs)); dc.setTextColor(dMUTE); dc.setTextAlignedCenter(); dc.drawTextInRect(`+${l.length - room + 1}`, new Rect(x, head + (room - 1) * (bh + gap), cw, bh)); }
  }
  return dc.getImage();
}
function viewWeek(w, D, P, fam) {
  const s = addD(new Date(), -((new Date().getDay() + 6) % 7)), e = addD(s, 6);
  header(w, `Semana ${s.getDate()}–${e.getDate()} ${MON[e.getMonth()]}`);
  const sz = { small: [134, 116, 7], medium: [310, 116, 8], large: [310, 300, 9], extraLarge: [310, 300, 9] }[fam] || [310, 116, 8];
  const img = w.addImage(weekImage(D, P, sz[0], sz[1], sz[2])); img.imageSize = new Size(sz[0], sz[1]);
}
function monthImage(P, W, H, big) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const first = new Date(y, m, 1), off = (first.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
  const rows = Math.ceil((off + n) / 7);
  const dc = new DrawContext(); dc.size = new Size(W, H); dc.opaque = false; dc.respectScreenScale = true;
  // title + weekday row
  dc.setTextAlignedLeft(); dc.setFont(Font.boldSystemFont(big ? 15 : 13)); dc.setTextColor(dINK);
  dc.drawTextInRect(`${MONL[m]} ${y}`, new Rect(2, 0, W, 18));
  const tH = big ? 20 : 16, wH = 13, top = tH + wH, cw = W / 7, ch = (H - top) / rows;
  dc.setFont(Font.semiboldSystemFont(10)); dc.setTextAlignedCenter();
  ["L", "M", "X", "J", "V", "S", "D"].forEach((x, i) => { dc.setTextColor(i > 4 ? ACC : dMUTE); dc.drawTextInRect(x, new Rect(i * cw, tH, cw, wH)); });
  for (let r = 1; r < rows; r++) { dc.setFillColor(dLINE); dc.fill(new Rect(0, top + r * ch, W, 0.5)); }
  const nf = big ? 13 : Math.min(13, ch * 0.62);
  for (let i = 1; i <= n; i++) {
    const p = off + i - 1, cx = (p % 7) * cw, cy = top + Math.floor(p / 7) * ch;
    const l = P.on(ymd(new Date(y, m, i))), isT = i === now.getDate();
    if (big) {
      // number on top, then event names
      const nr = new Rect(cx + cw / 2 - 10, cy + 2, 20, 17);
      if (isT) { dc.setFillColor(ACC); dc.fillEllipse(new Rect(cx + cw / 2 - 9.5, cy + 1.5, 19, 19)); }
      dc.setTextAlignedCenter(); dc.setFont(Font.boldSystemFont(nf)); dc.setTextColor(isT ? Color.white() : dINK);
      dc.drawTextInRect(String(i), new Rect(cx, cy + 3, cw, 16));
      const slotH = 11, room = Math.max(0, Math.floor((ch - 23) / (slotH + 1)));
      const shown = l.length > room ? room - 1 : room;
      dc.setTextAlignedLeft();
      l.slice(0, Math.max(0, shown)).forEach((e, j) => {
        const r = new Rect(cx + 1.5, cy + 22 + j * (slotH + 1), cw - 3, slotH), c = P.color(e.cal);
        dc.setFillColor(new Color(c.hex, P.isRange(e) ? 0.16 : 0.32)); dc.fill(r);
        dc.setFillColor(c); dc.fill(new Rect(r.x, r.y, 2, slotH));
        dc.setFont(Font.mediumSystemFont(8.5)); dc.setTextColor(dINK);
        dc.drawTextInRect(e.title || "", new Rect(r.x + 3.5, r.y, r.width - 4, slotH));
      });
      if (l.length > room && room > 0) { dc.setTextAlignedCenter(); dc.setFont(Font.semiboldSystemFont(8.5)); dc.setTextColor(dMUTE); dc.drawTextInRect(`+${l.length - shown}`, new Rect(cx, cy + 22 + shown * (slotH + 1), cw, slotH)); }
    } else {
      // number + coloured dots underneath
      const r = Math.min(ch - 6, nf + 6);
      if (isT) { dc.setFillColor(ACC); dc.fillEllipse(new Rect(cx + cw / 2 - r / 2, cy + 0.5, r, r)); }
      dc.setTextAlignedCenter(); dc.setFont(isT || l.length ? Font.boldSystemFont(nf) : Font.mediumSystemFont(nf));
      dc.setTextColor(isT ? Color.white() : dINK);
      dc.drawTextInRect(String(i), new Rect(cx, cy + 0.5 + (r - nf) / 2 - 1.5, cw, nf + 4));
      const dots = l.slice(0, 4), ds = 4, gap = 2, tw = dots.length * ds + (dots.length - 1) * gap;
      dots.forEach((e, j) => { dc.setFillColor(P.color(e.cal)); dc.fillEllipse(new Rect(cx + cw / 2 - tw / 2 + j * (ds + gap), cy + r + 1, ds, ds)); });
    }
  }
  return dc.getImage();
}
function viewMonth(w, D, P, fam) {
  w.setPadding(10, 12, 10, 12);
  const sz = { small: [134, 134, false], medium: [314, 138, false], large: [314, 330, true], extraLarge: [314, 330, true] }[fam] || [314, 138, false];
  const img = w.addImage(monthImage(P, sz[0], sz[1], sz[2])); img.imageSize = new Size(sz[0], sz[1]);
}

// ---------- main ----------
async function build(param, fam) {
  const w = new ListWidget(); w.backgroundColor = BG; w.setPadding(12, 14, 12, 14);
  const [modeRaw, filter] = (param || "lista").split(":");
  const mode = norm(modeRaw.trim()) || "lista";
  w.url = APP_URL + "#" + ({ dia: "dia", semana: "semana", mes: "mes" }[mode] || "eventos");
  let D, s;
  try {
    s = await session();
    if (!s) { const t = w.addText("Abre Scriptable y ejecuta «Agenda» para iniciar sesión."); t.font = Font.systemFont(13); t.textColor = INK; return w; }
    D = await loadAll(s);
  } catch (e) {
    LAST_ERR = e.message || String(e);
    D = readCache();
    if (!D) { const t = w.addText("No se pudo cargar: " + e.message); t.font = Font.systemFont(12); t.textColor = MUTE; return w; }
  }
  const P = prep(D, filter && filter.trim());
  if (mode === "dia") viewDay(w, D, P, fam);
  else if (mode === "semana") viewWeek(w, D, P, fam);
  else if (mode === "mes") viewMonth(w, D, P, fam);
  else if (mode === "horario") viewSched(w, D, P, fam);
  else viewList(w, D, P, fam);
  w.addSpacer();
  if (mode === "lista") { const now = new Date(); const u = w.addText(`${VERSION} · act. ${pad(now.getHours())}:${pad(now.getMinutes())}${LAST_ERR ? " · sin conexión" : ""}`); u.font = Font.systemFont(8); u.textColor = LAST_ERR ? ACC : MUTE; u.rightAlignText(); }
  // refresh every 5 minutes, and right after midnight so the daily events come back
  const mid = addD(new Date(), 1); mid.setHours(0, 0, 5, 0);
  w.refreshAfterDate = new Date(Math.min(Date.now() + 5 * 60 * 1000, mid.getTime()));
  return w;
}

try { if (Keychain.contains(KC + "_cache")) Keychain.remove(KC + "_cache"); } catch (e) {}
if (config.runsInWidget) {
  Script.setWidget(await build(args.widgetParameter, config.widgetFamily));
} else if (args.queryParameters && args.queryParameters.ev) {
  try { await tapEvent(args.queryParameters.ev); }
  catch (e) { const x = new Alert(); x.title = "No se pudo actualizar"; x.message = e.message; x.addAction("Vale"); await x.present(); }
} else {
  if (!Keychain.contains(KC)) {
    try { if (!(await login())) return; }
    catch (e) { const a = new Alert(); a.title = "No se pudo entrar"; a.message = e.message; a.addAction("Vale"); await a.present(); return; }
  }
  const a = new Alert(); a.title = "Vista previa del widget"; a.message = "Elige qué ver. Después añade el widget a tu pantalla de inicio.";
  const opts = ["lista", "dia", "semana", "mes", "horario"]; for (const o of opts) a.addAction(o);
  a.addAction("✓ Completar eventos");
  a.addDestructiveAction("Cerrar sesión"); a.addCancelAction("Salir");
  const i = await a.present();
  if (i === opts.length) await completeFromApp();
  else if (i === opts.length + 1) { Keychain.remove(KC); if (Keychain.contains(KC + "_cache")) Keychain.remove(KC + "_cache"); try { if (CACHE && CACHE.fm.fileExists(CACHE.path)) CACHE.fm.remove(CACHE.path); } catch (e) {} }
  else if (i >= 0) {
    const w = await build(opts[i], opts[i] === "lista" ? "medium" : "large");
    if (LAST_ERR) { const e = new Alert(); e.title = "No se pudieron leer los datos"; e.message = LAST_ERR + "\n\nSe muestra la última copia guardada."; e.addAction("Vale"); await e.present(); }
    opts[i] === "lista" ? await w.presentMedium() : await w.presentLarge();
  }
}
Script.complete();
