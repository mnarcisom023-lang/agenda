// Agenda · widget para Scriptable (iPhone)
// Este script se actualiza solo: cada vez que se ejecuta descarga la última versión del widget.
// Parámetro del widget: lista | dia | semana | mes | horario  (filtro opcional: lista:Uni)
// La primera vez, ejecútalo dentro de Scriptable para iniciar sesión.
const CORE_URL = "https://mnarcisom023-lang.github.io/agenda/widgets/core.js";
const fm = module.filename.includes("/Mobile Documents/") ? FileManager.iCloud() : FileManager.local();
const dir = module.filename.substring(0, module.filename.lastIndexOf("/"));
const corePath = fm.joinPath(dir, "agenda-core.js");
try {
  const r = new Request(CORE_URL + "?t=" + Date.now()); r.timeoutInterval = 10;
  const code = await r.loadString();
  if (r.response && r.response.statusCode === 200 && code.includes("AGENDA_CORE")) fm.writeString(corePath, code);
} catch (e) { /* sin conexión: se usa la última versión descargada */ }
if (fm.isFileInCloud && fm.isFileInCloud(corePath)) await fm.downloadFileFromiCloud(corePath);
if (!fm.fileExists(corePath)) {
  const w = new ListWidget(); w.addText("Sin conexión. Ejecuta «Agenda» en Scriptable cuando tengas internet.");
  if (config.runsInWidget) Script.setWidget(w); else await w.presentMedium();
} else {
  await importModule("agenda-core")();
}
Script.complete();
