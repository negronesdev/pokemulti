// 🌐 Idioma da edição de venda (12/12/2026): português, inglês ou espanhol. Na primeira vez segue o idioma do sistema;
// depois vale o que a pessoa escolher (🌐 na barra ou na bandeja), gravado em idioma.json na pasta de dados.
// O código continua escrito em português: as telas traduzem o texto na hora (ver idioma-tela.js, dentro do preload.js)
// e aqui se traduzem as caixas de aviso, as notificações e os menus do processo principal.
const { app, dialog, Menu, Notification, Tray, ipcMain, webContents, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const criarTradutor = require('./idioma-nucleo.js');

const NOMES = { pt: 'Português', en: 'English', es: 'Español' };
let atual = null, tradutor = null, dicAtual = {};
// 🐧 No Linux (23/12/2026), os textos que dizem "Windows" passam a dizer "Linux", nos três idiomas; e a dica do ícone é outra
const SO = process.platform === 'linux' ? 'Linux' : '';
const SO_FRASES = SO ? require('./idioma-linux.json') : {};
const doSO = s => (SO && typeof s === 'string' ? s.replace(/\bWindows\b/g, SO) : s);
const avisar = [];

function arquivo() { return path.join(app.getPath('userData'), 'idioma.json'); }
function doSistema() {
  let ls = [];
  try { ls = app.getPreferredSystemLanguages?.() || []; } catch {}
  try { ls.push(app.getLocale()); } catch {}
  for (const l of ls) {
    const b = String(l || '').toLowerCase().slice(0, 2);
    if (b === 'pt') return 'pt';
    if (b === 'es') return 'es';
    if (b === 'en') return 'en';
  }
  return ls.length ? 'en' : 'pt'; // sistema em outro idioma: inglês
}
function idioma() {
  if (atual) return atual;
  try { const l = JSON.parse(fs.readFileSync(arquivo(), 'utf8')).idioma; if (NOMES[l]) atual = l; } catch {}
  if (!atual && !app.isReady()) return 'pt'; // ainda cedo para saber o do sistema; não guarda
  if (!atual) atual = doSistema();
  return atual;
}
function dic() {
  const l = idioma();
  if (tradutor && tradutor.l === l) return dicAtual;
  dicAtual = {};
  if (l !== 'pt') try { dicAtual = JSON.parse(fs.readFileSync(path.join(__dirname, `idioma-${l}.json`), 'utf8')); } catch {}
  Object.assign(dicAtual, SO_FRASES[l]);
  tradutor = criarTradutor(dicAtual);
  tradutor.l = l;
  return dicAtual;
}
function t(s) {
  if (idioma() === 'pt') return doSO(s);
  dic();
  return doSO(tradutor(s));
}

// ---- o que o processo principal mostra
const tOpc = o => {
  if (!o || typeof o !== 'object' || (idioma() === 'pt' && !SO)) return o;
  const r = { ...o };
  for (const k of ['title', 'message', 'detail', 'checkboxLabel', 'buttonLabel', 'body', 'subtitle', 'nameFieldLabel']) if (typeof r[k] === 'string') r[k] = t(r[k]);
  if (Array.isArray(r.buttons)) r.buttons = r.buttons.map(t);
  if (Array.isArray(r.filters)) r.filters = r.filters.map(f => ({ ...f, name: t(f.name) }));
  return r;
};
// dialog.showMessageBox(janela?, opções)
const comJanela = f => function (a, b, ...resto) {
  return (b === undefined || typeof a === 'string') ? f.call(dialog, tOpc(a), b, ...resto) : f.call(dialog, a, tOpc(b), ...resto);
};
for (const k of ['showMessageBox', 'showMessageBoxSync', 'showOpenDialog', 'showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync']) {
  const f = dialog[k];
  if (typeof f === 'function') dialog[k] = comJanela(f);
}
{ const f = dialog.showErrorBox; dialog.showErrorBox = (a, b) => f.call(dialog, t(a), t(b)); }
{
  const f = Menu.buildFromTemplate;
  const tItens = l => l.map(i => {
    if (!i || typeof i !== 'object' || i.constructor?.name === 'MenuItem') return i;
    const r = { ...i };
    for (const k of ['label', 'sublabel', 'toolTip']) if (typeof r[k] === 'string' && !r.semTraducao) r[k] = t(r[k]);
    delete r.semTraducao;
    if (Array.isArray(r.submenu)) r.submenu = tItens(r.submenu);
    return r;
  });
  Menu.buildFromTemplate = tpl => f.call(Menu, Array.isArray(tpl) ? tItens(tpl) : tpl);
}
{
  const f = Notification.prototype.show;
  Notification.prototype.show = function () {
    try { if (this.title) this.title = t(this.title); if (this.body) this.body = t(this.body); } catch {}
    return f.call(this);
  };
}
{ const f = Tray.prototype.setToolTip; Tray.prototype.setToolTip = function (s) { return f.call(this, t(s)); }; }
{ const f = BrowserWindow.prototype.setTitle; BrowserWindow.prototype.setTitle = function (s) { return f.call(this, t(s)); }; }

// ---- as telas pedem o dicionário ao abrir (o preload não lê arquivo)
ipcMain.on('idioma:dic', e => {
  try { e.returnValue = { l: idioma(), dic: idioma() === 'pt' ? SO_FRASES.pt || {} : dic(), so: SO }; } catch { e.returnValue = { l: 'pt', dic: {} }; }
});
function escolher(l) {
  if (!NOMES[l] || l === idioma()) return;
  atual = l;
  try { fs.writeFileSync(arquivo(), JSON.stringify({ idioma: l })); } catch {}
  dic();
  // recarrega as telas do app (as páginas do jogo e das lives ficam como estão)
  for (const wc of webContents.getAllWebContents()) {
    try { if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) wc.reload(); } catch {}
  }
  for (const f of avisar) try { f(l); } catch {}
}
function itensMenu() {
  return [{ label: 'Idioma', submenu: Object.entries(NOMES).map(([l, nome]) => ({ label: nome, semTraducao: true, type: 'radio', checked: idioma() === l, click: () => escolher(l) })) }];
}
ipcMain.on('idioma:menu', e => {
  const w = BrowserWindow.fromWebContents(e.sender) || BrowserWindow.getFocusedWindow();
  Menu.buildFromTemplate(itensMenu()[0].submenu).popup(w ? { window: w } : {});
});

module.exports = { t, idioma, escolher, itensMenu, aoMudar: f => avisar.push(f), NOMES };
