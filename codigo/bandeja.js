// Bandeja do Windows (16/11/2026, pedido de cliente; no app pessoal desde 21/11/2026): o app fica em segundo plano no canto da barra de tarefas, perto do
// relógio, com as contas rodando. Minimizar e o X mandam para a bandeja (padrão desde 16/11/2026, pedido do usuário); cada
// um pode ser desligado no menu do ícone. Clique no ícone traz de volta; "Sair do PokeMulti" no menu fecha de verdade.
// Esconder a janela não freia as contas: as páginas do jogo e das lives já rodam com backgroundThrottling desligado, igual
// a quando o app está minimizado.
const { app, Tray, Menu, Notification, BrowserWindow, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const NOME = 'PokeMulti'; // a venda troca para PokeMulti (gerar-venda.js)
// 🍎 No Mac (11/12/2026), a bandeja é a barra de menus, no alto da tela, e o "junto com o Windows" é abrir ao entrar no Mac
const MAC = process.platform === 'darwin';
const ONDE = MAC ? 'na barra de menus, no alto da tela' : 'aqui na bandeja';
// 🐧 No Linux (23/12/2026), as janelas não herdam o ícone do executável: cada uma recebe o desenho ao nascer
const LINUX = process.platform === 'linux';
if (LINUX) app.on('browser-window-created', (_e, w) => { try { w.setIcon(path.join(__dirname, 'icone-linux.png')); } catch {} });

let tray = null, win = null, cfg = null, salvar = () => {}, log = () => {};
let saindo = false, naBandeja = false;
let escondidas = []; // janelas de ferramentas (Sniper, Preços...) que estavam abertas ao ir para a bandeja

const opcoes = () => (cfg.bandeja = { minimizar: true, fechar: true, avisou: false, ...(cfg.bandeja || {}) });
const viva = w => w && !w.isDestroyed();

// 🐧 Nem toda área de trabalho do Linux tem bandeja (o GNOME puro não tem): esconder a janela ali faria o app sumir. Quem
// sabe é o StatusNotifierWatcher, no D-Bus: pergunta na hora de esconder, com a primeira ferramenta que o sistema tiver.
const SNI = 'org.kde.StatusNotifierWatcher', SNI_TEM = 'IsStatusNotifierHostRegistered';
const PERGUNTAS = [
  ['gdbus', ['call', '--session', '--dest', SNI, '--object-path', '/StatusNotifierWatcher', '--method', 'org.freedesktop.DBus.Properties.Get', SNI, SNI_TEM]],
  ['dbus-send', ['--session', '--print-reply', `--dest=${SNI}`, '/StatusNotifierWatcher', 'org.freedesktop.DBus.Properties.Get', `string:${SNI}`, `string:${SNI_TEM}`]],
  ['busctl', ['--user', 'get-property', SNI, '/StatusNotifierWatcher', SNI, SNI_TEM]]
];
async function temBandeja() {
  if (!LINUX) return true;
  for (const [cmd, args] of PERGUNTAS) {
    const r = await new Promise(res => execFile(cmd, args, { timeout: 2000 }, (err, out) => res(err?.code === 'ENOENT' ? null : !err && /\btrue\b/.test(String(out)))));
    if (r !== null) return r;
  }
  return false;
}
// O ícone criado antes de o painel do sistema subir (app aberto junto com o Linux) não aparece nele: cria de novo
let trayComPainel = false;
async function podeEsconder() {
  const tem = await temBandeja();
  if (LINUX && tem && !trayComPainel && viva(win)) { criarIcone(); trayComPainel = true; }
  return tem;
}

function mostrar() {
  if (!viva(win)) return;
  if (win.isMinimized()) win.restore();
  if (naBandeja) {
    naBandeja = false;
    win.show();
    for (const w of escondidas) if (viva(w)) w.showInactive();
    escondidas = [];
  }
  focarOriginal();
}
let focarOriginal = () => {};

// Outro programa mostrou a janela com o app na bandeja (26/12/2026: o controle de tela do Claude esconde as janelas dos outros
// e depois as devolve). O Electron não fica sabendo: a janela aparecia, mas para as páginas ela seguia escondida, e a tela ficava
// parada na última imagem. Confere uma vez por segundo, só enquanto está na bandeja, e assume que voltou, sem tomar o foco.
let vigia = null;
function vigiar() {
  clearInterval(vigia);
  if (process.platform !== 'win32') return;
  vigia = setInterval(() => {
    if (!viva(win) || !naBandeja) return clearInterval(vigia);
    if (!win.isVisible() || win.isMinimized()) return;
    clearInterval(vigia);
    naBandeja = false;
    win.showInactive();
    for (const w of escondidas) if (viva(w)) w.showInactive();
    escondidas = [];
    log('bandeja: outro programa mostrou a janela; voltei a desenhar');
  }, 1000);
}

// No Windows, o minimizar não dá para cancelar: a janela já chega aqui minimizada (e o Electron diz que ela não está
// visível). Por isso quem marca "está na bandeja" é o naBandeja, e não o isVisible().
function esconder() {
  if (!viva(win) || naBandeja) return;
  naBandeja = true;
  // Janelas filhas à vista (no X, a principal não minimiza antes) somem junto e voltam junto. Ao minimizar, o Windows
  // já esconde as filhas sozinho e as traz de volta no restore. No Linux elas minimizam junto e sobrariam na barra.
  escondidas = BrowserWindow.getAllWindows().filter(w => w !== win && (w.isVisible() || (LINUX && w.isMinimized())) && w.getParentWindow() === win);
  for (const w of escondidas) w.hide();
  win.hide();
  vigiar();
  log('bandeja: app escondido na bandeja');
  const o = opcoes();
  if (!o.avisou && Notification.isSupported()) {
    o.avisou = true; salvar();
    const n = new Notification({ title: NOME, body: `O ${NOME} continua rodando ${ONDE}, com as contas abertas. Clique no ícone para voltar. Para fechar de vez, clique com o botão direito no ícone e escolha Sair.` });
    n.on('click', mostrar);
    n.show();
  }
}

// Abrir junto com o Windows (20/11/2026, pedido do dono): fica no Executar do usuário (HKCU\...\Run), ligado pelo menu
// do ícone; desligado de fábrica. Quem vale é o próprio Windows: se o cliente desligar no Gerenciador de Tarefas, a caixa
// aparece desmarcada. O desinstalador apaga a entrada (empacotar.js); a atualização não mexe nela.
// O getLoginItemSettings().openAtLogin só enxerga o nome padrão; por isso a busca pelo nome nos launchItems.
const NOME_INICIO = process.env.PKM_TESTE_INICIO || NOME;
// (O instalador é por usuário e sempre usa a mesma pasta, então o caminho do exe não muda entre versões.)
// 🐧 No Linux é um arquivo na pasta de início da sessão, o mesmo que os ajustes do sistema mostram e desligam
const arquivoInicio = () => path.join(app.getPath('appData'), 'autostart', 'pokemulti.desktop');
function textoInicio() {
  const lancador = path.join(path.dirname(process.execPath), 'pokemulti').replace(/[\\"`$]/g, '\\$&').replace(/%/g, '%%');
  return ['[Desktop Entry]', 'Type=Application', `Name=${NOME}`, `Exec="${lancador}"`, 'Icon=pokemulti', 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n');
}
function abreComWindows() {
  if (LINUX) { try { return !/^(Hidden=true|X-GNOME-Autostart-enabled=false)\s*$/m.test(fs.readFileSync(arquivoInicio(), 'utf8')); } catch { return false; } }
  if (MAC) { try { return app.getLoginItemSettings().openAtLogin; } catch { return false; } }
  try { return app.getLoginItemSettings({ path: process.execPath }).launchItems.some(x => x.name === NOME_INICIO && x.enabled); }
  catch { return false; }
}
function mudarComWindows(sim) {
  if (LINUX) {
    try {
      if (sim) { fs.mkdirSync(path.dirname(arquivoInicio()), { recursive: true }); fs.writeFileSync(arquivoInicio(), textoInicio()); }
      else fs.rmSync(arquivoInicio(), { force: true });
      log(`inicio: ${sim ? 'abre' : 'não abre mais'} junto com o Linux`);
    } catch (e) { log(`inicio: não consegui mudar (${e.message})`); }
    return;
  }
  if (MAC) {
    try { app.setLoginItemSettings({ openAtLogin: sim }); log(`inicio: ${sim ? 'abre' : 'não abre mais'} ao entrar no Mac`); }
    catch (e) { log(`inicio: não consegui mudar (${e.message})`); }
    return;
  }
  try {
    app.setLoginItemSettings({ openAtLogin: sim, path: process.execPath, args: [], name: NOME_INICIO, enabled: sim });
    log(`inicio: ${sim ? 'abre' : 'não abre mais'} junto com o Windows`);
  } catch (e) { log(`inicio: não consegui mudar (${e.message})`); }
}

function sair() {
  saindo = true;
  app.quit();
}

require('./idioma.js').aoMudar(() => { if (tray) montarMenu(); });
function montarMenu() {
  const o = opcoes();
  const refazer = () => { if (LINUX) montarMenu(); }; // no Linux, a marca só muda no menu entregue de novo
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Abrir o ${NOME}`, click: mostrar },
    { type: 'separator' },
    { label: 'Minimizar manda para a bandeja', type: 'checkbox', checked: o.minimizar, click: i => { o.minimizar = i.checked; salvar(); refazer(); } },
    { label: 'O X manda para a bandeja (não fecha)', type: 'checkbox', checked: o.fechar, click: i => { o.fechar = i.checked; salvar(); refazer(); } },
    { label: MAC ? 'Abrir ao entrar no Mac' : 'Abrir junto com o Windows', type: 'checkbox', checked: abreComWindows(), click: i => { mudarComWindows(i.checked); refazer(); } },
    { type: 'separator' },
    // No app pessoal não há novidades nem atualização: só o tutorial
    ...(require('./ajuda.js').comAtualizacao()
      ? [{ label: 'Ajuda e novidades', click: () => { mostrar(); require('./ajuda.js').abrir('novidades'); } },
         { label: 'Verificar atualizações', click: () => { mostrar(); require('./ajuda.js').abrir('novidades'); } }]
      : [{ label: 'Ajuda', click: () => { mostrar(); require('./ajuda.js').abrir('ferramentas'); } }]),
    { type: 'separator' },
    ...require('./idioma.js').itensMenu(),
    { type: 'separator' },
    { label: `Sair do ${NOME}`, click: sair }
  ]));
}

function criarIcone() {
  if (tray && !tray.isDestroyed()) tray.destroy();
  // No Mac, a barra de menus não lê .ico: o desenho em PNG (bandeja-mac.png e a @2x, para tela Retina), se houver. O Linux também não lê
  const icone = nativeImage.createFromPath(path.join(__dirname, MAC ? 'bandeja-mac.png' : LINUX ? 'bandeja-linux.png' : 'bandeja.ico'));
  tray = new Tray(icone.isEmpty() ? nativeImage.createEmpty() : icone);
  tray.setToolTip(NOME);
  tray.on('click', mostrar);
  montarMenu();
}

// Chamado pelo main.js logo depois de criar a janela principal
function ligar(janela, { config, salvarConfig, appLog }) {
  win = janela; cfg = config; salvar = salvarConfig || salvar; log = appLog || log;
  opcoes();
  // Quem chama win.focus() (aviso clicado, segunda abertura do app) traz a janela de volta da bandeja
  focarOriginal = win.focus.bind(win);
  win.focus = () => { if (viva(win) && naBandeja) return mostrar(); focarOriginal(); };

  criarIcone();
  if (LINUX) temBandeja().then(tem => { trayComPainel = tem; log(`bandeja: painel do sistema = ${tem}`); });

  win.on('minimize', async () => { if (opcoes().minimizar && (!LINUX || await podeEsconder())) esconder(); });
  if (MAC) app.on('activate', mostrar); // clique no ícone do Dock traz de volta
  app.on('before-quit', () => { saindo = true; });
  win.on('session-end', () => { saindo = true; }); // desligando o Windows: fecha de verdade, sem segurar
  win.on('closed', () => { clearInterval(vigia); if (tray && !tray.isDestroyed()) tray.destroy(); tray = null; });
}

// Chamado no começo do win.on('close') do main.js: com "O X manda para a bandeja" ligado, segura o fechamento (e o
// main.js não fecha as contas). Ao sair pelo menu, pelo desligamento do Windows ou por app.quit(), fecha normalmente.
function segurarFechar(e) {
  if (saindo || !cfg || !opcoes().fechar) return false;
  e.preventDefault();
  if (LINUX) podeEsconder().then(tem => (tem ? esconder() : sair())); // sem bandeja, o X fecha de verdade
  else esconder();
  return true;
}

module.exports = { ligar, segurarFechar, mostrar, abreComWindows };
