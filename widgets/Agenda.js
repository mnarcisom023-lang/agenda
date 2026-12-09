// Agenda · widget para Scriptable (iPhone)
// Parámetro del widget (mantén pulsado el widget › Editar widget › Parameter):
//   lista            → eventos por hacer
//   dia | semana | mes → calendario
//   Puedes filtrar por calendario o grupo con dos puntos, p. ej.  lista:Uni  o  semana:Cálculo
// La primera vez, ejecuta el script dentro de Scriptable para iniciar sesión.

const API_KEY = "AIzaSyAdTFrJExDkrO5OxU2pF7y401lv8xPU4v4";
const PROJECT = "agenda-88dc9";
const APP_URL = "https://mnarcisom023-lang.github.io/agenda/";
const KC = "agenda_widget_auth";

const BG = Color.dynamic(new Color("#ffffff"), new Color("#121215"));
const INK = Color.dynamic(new Color("#16161a"), new Color("#f1f0ec"));
const MUTE = Color.dynamic(new Color("#6b6a66"), new Color("#9d9ca3"));
const ACC = new Color("#ec4a3c");
const DEF_CATS = { entrega: { name: "Entregas", type: "fecha" }, presencial: { name: "Presenciales", type: "cita" }, continuo: { name: "En curso", type: "periodo" }, pendiente: { name: "Pendientes", type: "libre" }, otro: { name: "Otros", type: "libre" } };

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
  const [cals, evs, groups, cats] = await Promise.all(["cals", "evs", "groups", "cats"].map(c => coll(s, c)));
  const C = {}; for (const k in DEF_CATS) C[k] = { ...DEF_CATS[k] }; for (const k in cats) C[k] = { ...(C[k] || {}), ...cats[k] };
  const data = { cals, groups, cats: C, evs: Object.entries(evs).map(([id, e]) => ({ id, ...e })) };
  Keychain.set(KC + "_cache", JSON.stringify(data));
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
const norm = s => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function prep(D, filter) {
  const color = id => new Color((D.cals[id] || {}).color || "#888888");
  let evs = D.evs.filter(e => D.cals[e.cal]);
  if (filter) {
    const f = norm(filter);
    evs = evs.filter(e => { const c = D.cals[e.cal]; const g = D.groups[c.group]; return norm(c.name) === f || (g && norm(g.name) === f); });
  }
  const isRange = e => ((D.cats[e.zone] || {}).type) === "periodo";
  const on = k => evs.filter(e => isRange(e) ? ((e.date || e.end) && k >= (e.date || e.end) && k <= (e.end || e.date)) : e.date === k)
    .sort((a, b) => isRange(a) - isRange(b) || (a.time || "99").localeCompare(b.time || "99"));
  return { evs, color, on, isRange };
}

// ---------- drawing ----------
function row(st, e, P, size, right) {
  const r = st.addStack(); r.centerAlignContent(); r.spacing = 6;
  const bar = r.addStack(); bar.size = new Size(4, size + 6); bar.backgroundColor = P.color(e.cal); bar.cornerRadius = 2;
  if (e.time && !P.isRange(e)) { const t = r.addText(e.time); t.font = Font.semiboldSystemFont(size - 1); t.textColor = MUTE; }
  const t = r.addText(e.title || ""); t.font = Font.mediumSystemFont(size); t.textColor = INK; t.lineLimit = 1;
  if (e.done) t.textOpacity = 0.45;
  if (right) { r.addSpacer(); const x = r.addText(right[0]); x.font = Font.systemFont(size - 2); x.textColor = right[1] || MUTE; }
}
function header(w, text, sub) {
  const h = w.addStack(); h.centerAlignContent();
  const t = h.addText(text); t.font = Font.boldSystemFont(15); t.textColor = INK;
  if (sub) { h.addSpacer(); const s = h.addText(sub); s.font = Font.semiboldSystemFont(12); s.textColor = ACC; }
  w.addSpacer(6);
}
function maxRows(fam) { return { small: 5, medium: 5, large: 13, extraLarge: 13 }[fam] || 5; }

function viewList(w, D, P, fam) {
  const today = ymd(new Date()), tm = ymd(addD(new Date(), 1));
  const key = e => P.isRange(e) ? (e.end || "9999") : (e.date || "9999");
  const l = P.evs.filter(e => !e.done).sort((a, b) => key(a).localeCompare(key(b)) || (a.date || "9999").localeCompare(b.date || "9999") || (a.time || "99").localeCompare(b.time || "99") || (a.order ?? 1e15) - (b.order ?? 1e15));
  header(w, "Por hacer", String(l.length));
  if (!l.length) { const t = w.addText("Nada pendiente 🎉"); t.textColor = MUTE; t.font = Font.systemFont(13); }
  const small = fam === "small";
  for (const e of l.slice(0, maxRows(fam))) {
    let right = null;
    if (P.isRange(e)) { if (e.end && !small) { const d = pd(e.end); right = [`hasta ${d.getDate()} ${MON[d.getMonth()]}`]; } }
    else if (e.date && !small) {
      if (e.date < today && ((D.cats[e.zone] || {}).type) !== "cita") right = ["atrasado", ACC];
      else if (e.date === today) right = ["hoy", ACC];
      else if (e.date === tm) right = ["mañana"];
      else { const d = pd(e.date); right = [`${d.getDate()} ${MON[d.getMonth()]}`]; }
    }
    row(w, e, P, small ? 12 : 13, right); w.addSpacer(4);
  }
}
function viewDay(w, D, P, fam) {
  const d = new Date(), l = P.on(ymd(d));
  header(w, `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`, l.length ? String(l.length) : "");
  if (!l.length) { const t = w.addText("Nada para hoy"); t.textColor = MUTE; t.font = Font.systemFont(13); }
  for (const e of l.slice(0, maxRows(fam))) { row(w, e, P, fam === "small" ? 12 : 13); w.addSpacer(4); }
}
function viewWeek(w, D, P, fam) {
  header(w, "Próximos 7 días");
  let left = { small: 6, medium: 6, large: 16 }[fam] || 6;
  for (let i = 0; i < 7 && left > 0; i++) {
    const d = addD(new Date(), i), l = P.on(ymd(d));
    if (!l.length && i) continue;
    const h = w.addText(i === 0 ? "Hoy" : i === 1 ? "Mañana" : `${DOW[d.getDay()]} ${d.getDate()}`);
    h.font = Font.boldSystemFont(11); h.textColor = i === 0 ? ACC : MUTE; left--;
    if (!l.length) { const t = w.addText("Nada"); t.font = Font.systemFont(12); t.textColor = MUTE; left--; }
    for (const e of l) { if (left <= 0) break; row(w, e, P, 12); w.addSpacer(2); left--; }
    w.addSpacer(3);
  }
}
function monthImage(P, W, H) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const first = new Date(y, m, 1), off = (first.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
  const rows = Math.ceil((off + n) / 7);
  const dc = new DrawContext(); dc.size = new Size(W, H); dc.opaque = false; dc.respectScreenScale = true;
  const top = 16, cw = W / 7, ch = (H - top) / rows, fs = Math.min(13, ch * 0.5);
  dc.setFont(Font.semiboldSystemFont(10)); dc.setTextAlignedCenter();
  ["L", "M", "X", "J", "V", "S", "D"].forEach((x, i) => { dc.setTextColor(MUTE); dc.drawTextInRect(x, new Rect(i * cw, 0, cw, 14)); });
  for (let i = 1; i <= n; i++) {
    const p = off + i - 1, cx = (p % 7) * cw, cy = top + Math.floor(p / 7) * ch;
    const k = ymd(new Date(y, m, i)), l = P.on(k);
    const today = i === now.getDate();
    if (today) { dc.setFillColor(ACC); const r = fs + 6; dc.fillEllipse(new Rect(cx + cw / 2 - r / 2, cy + 1, r, r)); }
    dc.setFont(today ? Font.boldSystemFont(fs) : Font.mediumSystemFont(fs));
    dc.setTextColor(today ? Color.white() : INK);
    dc.drawTextInRect(String(i), new Rect(cx, cy + 3, cw, fs + 4));
    const dots = l.slice(0, 3), ds = 4, gap = 2, tw = dots.length * ds + (dots.length - 1) * gap;
    dots.forEach((e, j) => { dc.setFillColor(P.color(e.cal)); dc.fillEllipse(new Rect(cx + cw / 2 - tw / 2 + j * (ds + gap), cy + fs + 9, ds, ds)); });
  }
  return dc.getImage();
}
function viewMonth(w, D, P, fam) {
  const now = new Date();
  header(w, `${MONL[now.getMonth()]} ${now.getFullYear()}`);
  if (fam === "medium") {
    const s = w.addStack(); s.spacing = 10;
    const img = s.addImage(monthImage(P, 150, 112)); img.imageSize = new Size(150, 112);
    const r = s.addStack(); r.layoutVertically();
    const up = upcoming(P, 5); if (!up.length) { const t = r.addText("Sin eventos próximos"); t.font = Font.systemFont(12); t.textColor = MUTE; }
    for (const [d, e] of up) { row(r, e, P, 11, [d]); r.addSpacer(3); }
  } else if (fam === "small") {
    const img = w.addImage(monthImage(P, 134, 112)); img.imageSize = new Size(134, 112);
  } else {
    const img = w.addImage(monthImage(P, 310, 190)); img.imageSize = new Size(310, 190);
    w.addSpacer(8);
    for (const [d, e] of upcoming(P, 6)) { row(w, e, P, 12, [d]); w.addSpacer(3); }
  }
}
function upcoming(P, n) {
  const out = [];
  for (let i = 0; i < 60 && out.length < n; i++) {
    const d = addD(new Date(), i);
    for (const e of P.on(ymd(d))) { if (P.isRange(e) || e.done) continue; out.push([i === 0 ? "hoy" : `${d.getDate()} ${MON[d.getMonth()]}`, e]); if (out.length >= n) break; }
  }
  return out;
}

// ---------- main ----------
async function build(param, fam) {
  const w = new ListWidget(); w.backgroundColor = BG; w.setPadding(12, 14, 12, 14);
  const [modeRaw, filter] = (param || "lista").split(":");
  const mode = norm(modeRaw.trim()) || "lista";
  w.url = APP_URL + (mode === "lista" ? "#eventos" : "#calendario");
  let D, s;
  try {
    s = await session();
    if (!s) { const t = w.addText("Abre Scriptable y ejecuta «Agenda» para iniciar sesión."); t.font = Font.systemFont(13); t.textColor = INK; return w; }
    D = await loadAll(s);
  } catch (e) {
    if (Keychain.contains(KC + "_cache")) D = JSON.parse(Keychain.get(KC + "_cache"));
    else { const t = w.addText("No se pudo cargar: " + e.message); t.font = Font.systemFont(12); t.textColor = MUTE; return w; }
  }
  const P = prep(D, filter && filter.trim());
  if (mode === "dia") viewDay(w, D, P, fam);
  else if (mode === "semana") viewWeek(w, D, P, fam);
  else if (mode === "mes") viewMonth(w, D, P, fam);
  else viewList(w, D, P, fam);
  w.addSpacer();
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  return w;
}

if (config.runsInWidget) {
  Script.setWidget(await build(args.widgetParameter, config.widgetFamily));
} else {
  if (!Keychain.contains(KC)) {
    try { if (!(await login())) return Script.complete(); }
    catch (e) { const a = new Alert(); a.title = "No se pudo entrar"; a.message = e.message; a.addAction("Vale"); await a.present(); return Script.complete(); }
  }
  const a = new Alert(); a.title = "Vista previa del widget"; a.message = "Elige qué ver. Después añade el widget a tu pantalla de inicio.";
  const opts = ["lista", "dia", "semana", "mes"]; for (const o of opts) a.addAction(o);
  a.addDestructiveAction("Cerrar sesión"); a.addCancelAction("Salir");
  const i = await a.present();
  if (i === opts.length) { Keychain.remove(KC); if (Keychain.contains(KC + "_cache")) Keychain.remove(KC + "_cache"); }
  else if (i >= 0) { const w = await build(opts[i], "large"); await w.presentLarge(); }
}
Script.complete();
