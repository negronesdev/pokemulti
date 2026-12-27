// PokeMulti — 4 contas em abas internas, cada uma com sessão (cookies/localStorage) isolada.
const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, dialog, clipboard, Notification, crashReporter, screen, net, utilityProcess, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const idioma = require('./idioma.js'); // 🌐 português, inglês ou espanhol (edição de venda)
const licenca = require('./licenca.js');
const bandeja = require('./bandeja.js');
const ajuda = require('./ajuda.js');
const PR = require('./precificador.js'); // o 💲 Precificador (preço de um pokémon em gemas)
const PM = require('./preco-modelo.js'); // o modelo de preço dele (aprende nas vendas com os status de combate)

// ---------- Pasta de dados em Documentos ----------
// Os dados (logins, lives, config) ficam em Documentos\PokeMulti-dados, e não no AppData.
// Descoberto em 20/10/2026: o que um app aberto pelo Claude grava no AppData fica numa camada
// do sandbox dele, que o app aberto normalmente (dois cliques) não enxerga — os logins "sumiam".
// Documentos não tem esse problema, e a pasta também sobrevive a um novo empacotamento.
{
  const nome = app.getName() === 'pokeidle-multi' ? 'PokeidleMulti-dados' : `${app.getName()}-dados`;
  const dados = path.join(app.getPath('documents'), nome);
  try {
    fs.mkdirSync(dados, { recursive: true });
    app.setPath('userData', dados);
    app.setPath('crashDumps', path.join(dados, 'Crashpad'));
  } catch {}
}

// ---------- Diagnóstico: por que o app fechou? ----------
// Em 20/10/2026 o app saiu sozinho sem deixar rastro no Windows. Daqui em diante: o arquivo de
// travamento do Electron fica no PC (Crashpad, na pasta de dados; nada é enviado) e o app.log
// registra abertura, fechamento, quedas de processos com o motivo, erros e a memória.
crashReporter.start({ uploadToServer: false });
const appLog = msg => {
  try {
    const f = path.join(app.getPath('userData'), 'app.log');
    // Não deixa o registro crescer sem fim: passou de 2 MB, recomeça
    try { if (fs.statSync(f).size > 2 * 1024 * 1024) fs.renameSync(f, f + '.old'); } catch {}
    fs.appendFileSync(f, `${new Date().toLocaleString('pt-BR')}  ${msg}\n`);
  } catch {}
};
// Os outros registros (sniper.log, reposicao.log) também não crescem sem fim: passou de 5 MB, fica só o último 1 MB
function registroComLimite(f, max = 5 * 1024 * 1024, fica = 1024 * 1024) {
  try {
    const tam = fs.statSync(f).size;
    if (tam <= max) return;
    const fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(fica);
    try { fs.readSync(fd, buf, 0, fica, tam - fica); } finally { fs.closeSync(fd); }
    const corte = buf.indexOf(10); // começa numa linha inteira
    fs.writeFileSync(f, buf.subarray(corte + 1));
  } catch {}
}
process.on('uncaughtException', err => appLog(`ERRO não tratado: ${err?.stack || err}`));
process.on('unhandledRejection', err => appLog(`ERRO de promessa: ${err?.stack || err}`));
app.on('child-process-gone', (_e, d) => appLog(`processo caiu: tipo=${d.type} motivo=${d.reason} código=${d.exitCode}${d.name ? ` (${d.name})` : ''}`));
app.on('render-process-gone', (_e, wc, d) => {
  let url = ''; try { url = new URL(wc.getURL()).host + new URL(wc.getURL()).pathname; } catch {}
  appLog(`página caiu: ${url} motivo=${d.reason} código=${d.exitCode}`);
});
app.on('before-quit', () => appLog('fechando (before-quit)'));
app.on('will-quit', () => appLog('saiu (will-quit)'));

const GAME_URL = 'https://pokeidle.io/app';
const TOTAL = 4;
const BAR_H = 44;
const JOGOS_W = 52; // 🎮 o menu dos jogos, à esquerda do jogo (jogos.html)
let jogosView = null;

// ---------- Config persistente (nomes das abas, opções) ----------
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
const defaults = {
  names: ['Conta 1', 'Conta 2', 'Conta 3', 'Conta 4'],
  muteHidden: true,        // silencia abas que não estão visíveis
  throttleHidden: false,   // economia extra: deixa o Chromium "desacelerar" abas ocultas
  ultra: false,            // ultra leve: a economia extra + movimento reduzido e faxina de memória
  active: 0,
  grid: false,             // modo grade: as 4 contas visíveis ao mesmo tempo (2x2)
  gridZoom: 0.6,           // zoom do jogo dentro de cada quadro no modo grade
  gridFps: 15,             // limite de quadros/s das contas NÃO selecionadas no modo grade (0 = sem limite)
  fpsVista: 30,            // limite de quadros/s da conta à vista (0 = sem limite); 30 desde 06/11/2026, pedido do usuário
  // Painel da Twitch: por conta, as lives abertas ({ login, video }) e qual está à vista
  twitch: { open: false, lista: true, canais: [[], [], [], []], ativo: ['', '', '', ''] },
  caixa: { ligado: false },
  bounds: { width: 1280, height: 820 }
};
let cfg = { ...defaults };
function loadCfg() {
  try { cfg = { ...defaults, ...JSON.parse(fs.readFileSync(cfgPath(), 'utf8')) }; } catch { cfg = { ...defaults }; }
}
// Grava ao lado e troca: se o PC desligar no meio, fica o arquivo de antes, e não um pela metade (20/12/2026)
function gravarInteiro(arq, texto) {
  fs.writeFileSync(arq + '.tmp', texto);
  try { fs.renameSync(arq + '.tmp', arq); } catch { fs.writeFileSync(arq, texto); } // um antivírus segurando o arquivo
}
function saveCfg() {
  try { gravarInteiro(cfgPath(), JSON.stringify(cfg, null, 2)); } catch {}
}

// ---------- Otimizações globais do Chromium ----------
// CalculateNativeWinOcclusion: não "congela" ao minimizar a janela.
// IntensiveWakeUpThrottling: página escondida e desacelerada há 5+ min tem os timers acordados só 1x por minuto.
// Teste isolado de 26/10/2026, mesmo com WebSocket aberto: um setInterval de 25 s (o ping do jogo) passou a sair
// a cada 48 e 60 s — e o servidor derruba quem fica ~60 s calado. Sem essa trava, segue a cada 25 s.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,IntensiveWakeUpThrottling');
app.commandLine.appendSwitch('enable-features', 'BackForwardCacheMemoryControls');
// Cada página da Twitch abria uns 120 quadros invisíveis de empresas de anúncio trocando cookies entre si, em ~30 processos: todos
// saem de um endereço só, que aqui não responde. Medido em 20/12/2026 com 2 lives: 75 -> 6 processos, 3,4 -> 1,3 GB, 37% menos
// CPU. O vídeo, o chat, os pontos e os anúncios que aparecem na live vêm de outros endereços. Se um dia os pontos da Twitch
// pararem de subir, a primeira coisa a testar é tirar esta linha.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP s.amazon-adsystem.com ^NOTFOUND');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=768'); // 768 desde 09/12/2026

let win, bar, twbar;
const views = [];
let active = 0;

const TW_W = 380;    // largura do painel da Twitch
// Altura da lista de lives no topo do painel: cabeçalho + uma linha por live (até ~45% do painel)
const TWHEAD_H = 40, TWROW_H = 30, TWVENDO_H = 34; // TWVENDO_H: a linha do 📌 (ver twVendo)
function twbarHeight(area) {
  const n = cfg.twitch.canais[active]?.length ?? 0, topo = TWHEAD_H + (twVendo(active) ? TWVENDO_H : 0);
  if (twMax) return topo; // ⛶ maximizada: só os botões, o resto é da live
  const noAr = twNoAr(active).length, linhas = n + (noAr ? 1 + (cfg.twitch.noAr === false ? 0 : Math.min(noAr, 4)) : 0); // os outros no ar: 4 à vista e o resto rolando, para sobrar tela para a live
  if (!cfg.twitch.lista || !linhas) return topo;
  return topo + Math.min(linhas * TWROW_H + 6, Math.max(TWROW_H * 2, Math.floor(area * 0.45)));
}

function layout() {
  if (!win) return;
  const [W, h] = win.getContentSize();
  bar.setBounds({ x: 0, y: 0, width: W, height: BAR_H });
  const area = Math.max(0, h - BAR_H);
  // Com o painel da Twitch aberto, o jogo perde a faixa da direita
  const twOpen = cfg.twitch.open;
  const w = twOpen ? Math.max(200, W - TW_W) : W;
  if (twbar) {
    const th = twbarHeight(area);
    twbar.setVisible(twOpen);
    twbar.setBounds({ x: w, y: BAR_H, width: W - w, height: th });
    const box = { x: w, y: BAR_H + th, width: W - w, height: Math.max(0, area - th) };
    // A live da Twitch com vídeo que não está à vista, e a do "ouvir", ficam "visíveis" FORA da janela: o player da
    // Twitch não toca escondido, mas toca assim, sem aparecer na tela. No tamanho de uma janela normal: estreita, a
    // página esconde o chat, e é junto dele que ficam os pontos do canal.
    const fora = { x: W + 50, y: 0, width: 1100, height: 720 };
    // A maximizada (ou em tela cheia) NÃO passa por aqui: posta no tamanho do painel e em seguida no grande, a página da Kick
    // trocava do formato estreito para o largo, remontava o player e ele ficava parado em preto (19/12/2026)
    const grande = twGrande();
    twViews.forEach((m, i) => m.forEach((v, id) => { if (v !== grande) v.setBounds(tocaFora(i, id) ? fora : box); }));
  }
  layoutMax(W, h);
  // 🎮 O menu dos jogos ocupa a faixa da esquerda; o jogo, o Início e a grade começam depois dele
  const x0 = jogosView ? JOGOS_W : 0, wj = Math.max(200, w - x0);
  if (jogosView) jogosView.setBounds({ x: 0, y: BAR_H, width: JOGOS_W, height: area });
  if (inicioView) inicioView.setBounds({ x: x0, y: BAR_H, width: wj, height: area }); // 🏠
  const todas = views;
  if (cfg.grid) {
    // 2x2 com uma linha fina entre os quadros
    const gap = 2;
    const cw = Math.floor((wj - gap) / 2), ch = Math.floor((area - gap) / 2);
    [views].forEach(lista => lista.forEach((v, i) => v.setBounds({
      x: x0 + (i % 2) * (cw + gap),
      y: BAR_H + Math.floor(i / 2) * (ch + gap),
      width: cw, height: ch
    })));
  } else {
    todas.forEach(v => v.setBounds({ x: x0, y: BAR_H, width: wj, height: area }));
  }
}

// ⛶ A live maximizada (19/12/2026, pedido do dono: "maximizar a live e assistir dentro do app"): a live à vista e a barra dela
// cobrem o jogo, que fica por baixo do mesmo tamanho (a caçada segue). Sai no botão, no Esc ou trocando de conta/tela. E o botão
// de tela cheia do próprio player (twCheia) dá à live a janela inteira.
let twMax = false, twCheia = null;
const twVistaAtual = () => (cfg.twitch.open ? twViews[active].get(cfg.twitch.ativo[active]) ?? null : null);
// A view que ocupa mais que o painel agora (maximizada ou na tela cheia do player), ou null
function twGrande() {
  const v = twVistaAtual();
  return v && !cfg.twitch.pausado && (twMax || twCheia === v.webContents) ? v : null;
}
// Depois de mudar de tamanho (painel <-> grande), a Kick remonta o player e às vezes ele fica parado no começo, em preto. Vigia
// por 30 s (com o PC cheio de lives a troca demora, e nos primeiros segundos quem toca ainda é o player antigo: até 19/12/2026 a
// vigia parava ali): player novo parado no começo leva o play; 6 s parado assim mesmo com o play, a página recarrega, uma vez.
// Parado mais adiante é a pessoa que pausou: não mexe.
const TW_TOCAR_JS = `(() => {
  const v = [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  if (!v) return 'sem';
  if (v.currentTime >= 2) return v.paused ? 'pausado' : 'ok:' + v.currentTime.toFixed(1);
  if (v.paused) v.play().catch(() => {});
  return 'inicio:' + v.currentTime.toFixed(1);
})()`;
const twTocarVez = new WeakMap();
async function twTocar(v) {
  const wc = v.webContents;
  const vez = (twTocarVez.get(wc) ?? 0) + 1;
  twTocarVez.set(wc, vez);
  let antes = '', parado = 0, recarregou = false;
  for (let k = 0; k < 30; k++) {
    await espera(1000);
    if (wc.isDestroyed() || twTocarVez.get(wc) !== vez) return;
    if (wc.isLoadingMainFrame()) { parado = 0; continue; } // só a página: com os anúncios dela, isLoading() quase nunca termina
    const r = String(await wc.executeJavaScript(TW_TOCAR_JS).catch(() => ''));
    // A página ficou no tamanho antigo (a mudança se perdeu numa recarga): um pixel de diferença e o tamanho certo de novo
    const tam = await wc.executeJavaScript('[innerWidth, innerHeight]').catch(() => null);
    if (wc.isDestroyed() || twTocarVez.get(wc) !== vez) return;
    const caixa = v.getBounds();
    const z = wc.getZoomFactor(), longe = (a, b) => b > 1 && Math.abs(a * z - b) > 40;
    if (tam && (longe(tam[0], caixa.width) || longe(tam[1], caixa.height))) {
      v.setBounds({ ...caixa, width: caixa.width - 1 });
      await espera(60);
      if (wc.isDestroyed() || twTocarVez.get(wc) !== vez) return;
      v.setBounds(caixa);
    }
    // 'sem' = a página nem montou o player; 'ok' com o tempo parado = travou. 'pausado' é a pessoa
    parado = r && r !== 'pausado' && r === antes ? parado + 1 : 0;
    antes = r;
    if (parado >= 6 && !recarregou) { recarregou = true; parado = 0; twAutoLog(`Live maximizada ou de volta ao painel ficou parada (${r}); recarreguei a página`); wc.reload(); }
  }
  if (parado >= 3) twAutoLog(`Live maximizada ou de volta ao painel continua parada (${antes})`);
}
function layoutMax(W, h) {
  const v = twVistaAtual();
  if (!v || cfg.twitch.pausado) twMax = false;
  const cheia = !!v && twCheia === v.webContents;
  if (twMax) {
    const th = twbarHeight(0);
    twbar.setBounds({ x: 0, y: BAR_H, width: W, height: th });
    // Um tamanho só por vez: dois seguidos e o segundo se perde (a tela cheia da Kick ficava esperando por ele, 20/12/2026)
    if (!cheia) v.setBounds({ x: 0, y: BAR_H + th, width: W, height: Math.max(0, h - BAR_H - th) });
  }
  if (cheia) v.setBounds({ x: 0, y: 0, width: W, height: h });
  const grande = twGrande(), antes = layoutMax.grande ?? null;
  if (grande !== antes) {
    layoutMax.grande = grande;
    for (const x of [antes, grande]) if (x?.webContents && !x.webContents.isDestroyed()) twTocar(x);
  }
  const ordem = twMax || cheia ? `${twMax}|${cheia}|${active}|${cfg.twitch.ativo[active]}` : '';
  // Só mexe nas camadas se a live não estiver já por cima (recolocar a view esconde e mostra a página)
  if (ordem && layoutMax.ordem !== ordem && win.contentView.children?.at(-1) !== v) { win.contentView.addChildView(twbar); win.contentView.addChildView(v); }
  layoutMax.ordem = ordem;
}
// A qualidade da live: as que só estão pelos pontos tocam em 160p; a maximizada volta para o automático do player, e quando sai
// de vista desce de novo. As duas plataformas só leem isso ao carregar, daí o recarregar.
const twAltas = new Set(); // `${conta}|${id}`
function twQualidade(i, id, alta) {
  const wc = twViews[i].get(id)?.webContents, k = `${i}|${id}`;
  if (!wc || wc.isDestroyed()) return twAltas.delete(k);
  if (alta === twAltas.has(k)) return;
  if (alta) twAltas.add(k); else twAltas.delete(k);
  const js = id.startsWith('kick:')
    ? (alta ? "sessionStorage.removeItem('stream_quality')" : "sessionStorage.setItem('stream_quality', '160')")
    : (alta ? "localStorage.removeItem('video-quality')" : "localStorage.setItem('video-quality', '{\"default\":\"160p30\"}')");
  // Recarregar no mesmo instante em que a view muda de tamanho deixava a página presa na largura antiga: espera ela assentar
  wc.executeJavaScript(js + '; 0').catch(() => {}).then(() => espera(700)).then(() => { if (!wc.isDestroyed()) wc.reload(); });
}
function twMaximizar(ligar = !twMax) {
  const i = active, id = cfg.twitch.ativo[i], v = twVistaAtual();
  if (ligar && !v) return;
  twMax = ligar;
  if (ligar) {
    const o = cfg.twitch.ouvir;
    if (o && !(o.conta === i && o.id === id)) cfg.twitch.ouvir = null; // o som é da que a pessoa vai ver
    const c = cfg.twitch.canais[i].find(x => canalId(x) === id);
    if (c && !c.video) { c.video = true; v.webContents.loadURL(twUrl(c)); }
    twQualidade(i, id, true);
    saveCfg();
  }
  applyTwitchVisibility();
  pushState();
  if (ligar) v.webContents.focus();
}

function applyZoom(wc) {
  if (!wc.isDestroyed()) wc.setZoomFactor(cfg.grid ? cfg.gridZoom : 1);
}

// Limite de quadros por segundo: troca o requestAnimationFrame da página por um que só deixa
// passar N quadros por segundo. Só a animação fica menos fluida, a caçada é no servidor.
// Espera a vez com setTimeout e só então pede o quadro. O jeito antigo pedia quadro a cada vsync (60 por segundo) e
// pulava os que sobravam: no banco de teste de 04/12/2026 (WebGL a 15 quadros/s), a página caiu de 4% para 2% de um
// núcleo, com o mesmo desenho.
const FPS_SCRIPT = `(() => {
  if (window.__pkmFps) return;
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  const map = new Map();
  let seq = 0, last = -1e9;
  window.__pkmFps = { limit: 0 };
  window.requestAnimationFrame = cb => {
    const id = ++seq;
    const lim = window.__pkmFps.limit;
    const falta = lim ? 1000 / lim - 2 - (performance.now() - last) : 0;
    const vai = () => map.set(id, { r: raf(ts => { map.delete(id); last = performance.now(); cb(ts); }) });
    if (falta > 4) map.set(id, { t: setTimeout(vai, falta) }); else vai();
    return id;
  };
  window.cancelAnimationFrame = id => {
    const x = map.get(id); if (!x) return;
    if (x.t != null) clearTimeout(x.t);
    if (x.r != null) caf(x.r);
    map.delete(id);
  };
})();`;

// A conta à vista (e a selecionada na grade) desenha a 30 quadros/s desde 06/11/2026 (pedido do usuário depois da análise:
// com a janela à frente, ela era 0,5 a 0,8 núcleo e a placa de vídeo outros 0,55 a 0,75). O botão direito no 🍃 troca
// para sem limite. As não selecionadas na grade seguem o 🎞.
// Janela sem foco: no máximo 10 quadros/s. Com um monitor só, o app e outra janela abertos se cobrem, e a janela de
// trás seguia desenhando a 30 (o Chromium não sabe que está coberta, porque o app desliga a detecção para não congelar
// minimizado). Medido em 04/12/2026 com a janela atrás de outra: a conta à vista com 0,6 a 1,2 núcleo e a placa de
// vídeo outros 0,6 a 0,9.
const FPS_SEM_FOCO = 10;
const semFoco = () => !!win && !win.isDestroyed() && !win.isFocused();
const fpsFor = i => {
  const f = cfg.grid && i !== active ? cfg.gridFps : (cfg.fpsVista ?? 30);
  return semFoco() ? Math.min(f || FPS_SEM_FOCO, FPS_SEM_FOCO) : f;
};
function applyFps(wc, i) {
  if (wc.isDestroyed()) return;
  wc.executeJavaScript(`${FPS_SCRIPT}; window.__pkmFps.limit = ${Number(fpsFor(i)) || 0};`).catch(() => {});
}

// MOVIMENTO REDUZIDO (🍃 Ultra leve). O jogo já tem um modo para quem pede "menos movimento" ao sistema
// (112 blocos `prefers-reduced-motion` no CSS e checagens no código): desliga as animações infinitas que
// repintam a tela — chuva, brasas, brilhos, pulsos; 99 das 300 — e os números que rolam. O app liga esse modo
// só nas páginas do jogo, pelo debugger do Electron (o mesmo pedido do DevTools ao emular a mídia). Testado em
// 26/10/2026: vale só na view escolhida, segue valendo ao recarregar e ao navegar, e some ao desligar.
function aplicarMovimento(wc) {
  if (wc.isDestroyed()) return;
  const d = wc.debugger;
  try {
    if (!d.isAttached()) { if (!cfg.ultra) return; d.attach('1.3'); }
  } catch { return; }
  d.sendCommand('Emulation.setEmulatedMedia', { features: cfg.ultra ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : [] })
    .then(() => { if (!cfg.ultra && d.isAttached()) d.detach(); })
    .catch(() => {});
}

// DESACELERAR (🐢 Economia extra; sempre ligado no 🍃 Ultra leve). Medido em 26/10/2026 num teste isolado
// (Electron 44): uma view escondida SEM isso continua desenhando 60 quadros/s, e com a janela minimizada a
// conta à vista também. Com isso, a página que ninguém vê — conta oculta, live escondida e tudo com o app
// minimizado — para de desenhar e os timers dela andam 1x por segundo (o socket do jogo segue igual, e o ping
// dele é a cada 25 s). A que está à vista desenha normal com ou sem, então vale para todas as contas.
const desacelera = () => cfg.throttleHidden || cfg.ultra;

function applyVisibility(focus = true) {
  twMax = false; // trocou de conta ou de tela: a live maximizada volta para o painel
  layout();
  views.forEach((v, i) => {
    const visible = !cfg.inicio && (cfg.grid || i === active); // com o 🏠 Início aberto, por baixo
    v.setVisible(visible);
    const wc = v.webContents;
    // No modo grade, só a conta selecionada toca som
    wc.setAudioMuted(cfg.muteHidden ? i !== active : false);
    wc.setBackgroundThrottling(desacelera());
    applyZoom(wc);
    applyFps(wc, i);
  });
  applyTwitchVisibility();
  if (inicioView) inicioView.setVisible(!!cfg.inicio);
  if (focus) (cfg.inicio && inicioView ? inicioView : contaAVista()).webContents.focus();
  views.forEach((v, i) => ecoJogoAgendar(i, cfg.ultra && !(!cfg.inicio && !naRo() && (cfg.grid || i === active))));
  pushState();
}

// 🔋 ECONOMIA DO JOGO (04/12/2026, ideia do PokeIdle Multiview, MIT): com o 🍃 Ultra leve, a conta que sai da tela liga o
// "ULTRA Economia de bateria" do PRÓPRIO jogo (⚙ → Desempenho): a página troca a tela inteira por uma caixa de texto e para
// de repintar o HUD, o chat e os sprites. A caçada, o socket e tudo que o app escuta seguem iguais. O app liga pelos botões do
// jogo, 5 s depois de a conta sair da tela, e desliga assim que ela volta; só desfaz o que ele fez (a marca `pkm-ultra`): o
// ULTRA que a pessoa ligou à mão fica como está.
const ECO_JOGO_ESPERA_MS = 5000;
const ecoJogoTimer = [];
const ECO_JOGO_JS = ligar => `(async () => {
  const vez = window.__pkmEcoVez = (window.__pkmEcoVez || 0) + 1, velha = () => window.__pkmEcoVez !== vez;
  const pr = await import('/preferencias.mjs').catch(() => null);
  if (!pr?.ultraLigado) return 'sem preferencias.mjs';
  const nossa = () => { try { return localStorage.getItem('pkm-ultra') === '1'; } catch { return false; } };
  const marca = v => { try { v ? localStorage.setItem('pkm-ultra', '1') : localStorage.removeItem('pkm-ultra'); } catch {} };
  const naTela = () => document.documentElement.classList.contains('modo-ultra');
  const espera = ms => new Promise(r => setTimeout(r, ms));
  for (let k = 0; k < (${ligar} ? 90 : 20); k++) { // ligar: espera até 3 min a conta entrar
    if (velha()) return 'substituída';
    if (${ligar}) {
      if (pr.ultraLigado() && naTela()) return nossa() ? 'já estava (nosso)' : 'já estava (da pessoa)';
      const app = document.querySelector('#app');
      if (app && !app.classList.contains('hidden') && window.__pkmEu) {
        let mexi = false;
        if (!pr.ultraLigado()) {
          mexi = true;
          document.querySelector('#btn-config')?.click();
          await espera(300);
          if (velha()) return 'substituída';
          document.querySelector('#cfg-ultra')?.click();
          await espera(300);
        }
        if (naTela()) { marca(true); return 'liguei'; }
        if (mexi && pr.ultraLigado()) pr.definirUltra(false);
      }
    } else {
      if (!nossa()) return 'deixei como está';
      if (!pr.ultraLigado() && !naTela()) { marca(false); return 'já estava desligado'; }
      const sair = document.querySelector('#ultra-sair');
      if (sair) sair.click(); else pr.definirUltra(false);
      await espera(300);
      if (!pr.ultraLigado() && !naTela()) { marca(false); return 'desliguei'; }
    }
    await espera(2000);
  }
  return 'não deu (a conta não ficou pronta)';
})()`;
function ecoJogoAgendar(i, ligar) {
  clearTimeout(ecoJogoTimer[i]);
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed()) return;
  ecoJogoTimer[i] = setTimeout(() => {
    if (wc.isDestroyed()) return;
    wc.executeJavaScript(ECO_JOGO_JS(ligar)).then(r => {
      if (r && r !== 'substituída' && r !== 'deixei como está' && !r.startsWith('já estava')) appLog(`economia do jogo: ${cfg.names[i]} ${r}`);
    }).catch(() => {});
  }, ligar ? ECO_JOGO_ESPERA_MS : 0);
}

function pushState() {
  if (!bar) return;
  const enviar = s => { bar.webContents.send('state', s); if (jogosView && !jogosView.webContents.isDestroyed()) jogosView.webContents.send('state', s); };
  enviar({
    active,
    inicio: !!cfg.inicio,
    jogo: 'pokeidle',
    names: cfg.names,
    muteHidden: cfg.muteHidden,
    throttleHidden: cfg.throttleHidden,
    ultra: cfg.ultra,
    grid: cfg.grid,
    gridZoom: cfg.gridZoom,
    gridFps: cfg.gridFps,
    fpsVista: cfg.fpsVista ?? 30,
    twitchOpen: cfg.twitch.open,
    twitchPausado: !!cfg.twitch.pausado,
    votos: votos.map(v => !!v?.pode),
    caixa: caixaNivelBarra(),
    tc: { luz: tcLuz(), conta: tcCfg().conta },
    loading: views.map(v => !!v.webContents && !v.webContents.isDestroyed() && v.webContents.isLoading()),
    mem: null
  });
  pushTwitchState();
}

// ---------- Painel de lives (Twitch e Kick) ----------
// O bônus do jogo vem de PONTOS DO CANAL nas duas plataformas (na Twitch desde 04/11/2026, jogo 1.400; antes era o
// vigia do servidor procurando o jogador no chat). Os pontos só caem para quem assiste com o vídeo rodando na página
// do canal, então a live abre com vídeo, sem som; só o chat fica como opção e não ganha nada. Cada conta usa a própria
// sessão, então cada uma pode ter a sua Twitch logada. Cada live tem um id: o login puro na Twitch (como sempre foi,
// para a config antiga continuar valendo) e "kick:<canal>" na Kick.
const twViews = [new Map(), new Map(), new Map(), new Map()]; // id -> WebContentsView

const isTwitchHost = host => /(^|\.)twitch\.tv$/.test(host);
const isKickHost = host => /(^|\.)kick\.com$/.test(host);
const canalId = c => (c.plat === 'kick' ? `kick:${c.login}` : c.login);

// Aceita "nome", "@nome", "kick:nome", "kick/nome" ou um link da Twitch/Kick
function lerCanal(raw) {
  let s = String(raw ?? '').trim(), plat = 'twitch';
  const pref = s.match(/^kick[:/](.+)$/i);
  if (pref) { plat = 'kick'; s = pref[1]; }
  else if (/^https?:/i.test(s) || /(twitch\.tv|kick\.com)/i.test(s)) {
    try {
      const u = new URL(/^https?:/i.test(s) ? s : `https://${s}`);
      if (isKickHost(u.hostname)) plat = 'kick';
      else if (!isTwitchHost(u.hostname)) return null;
      const partes = u.pathname.split('/').filter(Boolean);
      s = (partes[0] === 'popout' ? partes[1] : partes[0]) ?? '';
    } catch { return null; }
  }
  s = s.replace(/^@/, '').toLowerCase();
  const ok = plat === 'kick' ? /^[a-z0-9_-]{2,30}$/.test(s) : /^[a-z0-9_]{3,25}$/.test(s);
  return ok ? { login: s, plat } : null;
}
function twUrl(c) {
  if (c.plat === 'kick') return c.video ? `https://kick.com/${c.login}` : `https://kick.com/popout/${c.login}/chat`;
  return c.video ? `https://www.twitch.tv/${c.login}` : `https://www.twitch.tv/popout/${c.login}/chat?popout=`;
}
const normCanal = c => {
  const p = lerCanal(c?.plat === 'kick' ? `kick:${c?.login}` : c?.login);
  return p ? { ...p, video: p.plat === 'kick' ? c?.video !== false : !!c?.video, ...(c?.fixo ? { fixo: true } : {}) } : null;
};

function twCreate(i, c) {
  if (!licenca.contaLiberada(i)) return; // plano grátis: lives só na Conta 1
  const part = `persist:conta${i + 1}`;
  // A Twitch tem um preload: a página diz que não decodifica AV1 nem HEVC (ver twitch-preload.js)
  const v = new WebContentsView({
    webPreferences: { partition: part, backgroundThrottling: false, spellcheck: false, contextIsolation: true, sandbox: true,
      ...(c.plat === 'twitch' ? { preload: path.join(__dirname, 'twitch-preload.js') } : {}) }
  });
  v.setBackgroundColor('#0e0e10');
  const wc = v.webContents;
  wc.setAudioMuted(true);
  // Login da Twitch/Kick e afins abrem em pop-up na mesma sessão; o resto vai para o navegador
  wc.setWindowOpenHandler(abrirPopupNaSessao(part, () => twAVista(i, canalId(c))));
  wc.on('did-create-window', w => twGuardarPopup(i, part, w));
  for (const ev of ['did-navigate', 'did-navigate-in-page']) wc.on(ev, twVendoMudou);
  wc.on('render-process-gone', () => setTimeout(() => { if (!wc.isDestroyed()) wc.reload(); }, 3000));
  wc.on('before-input-event', (e, input) => handleKeys(e, input, false));
  // A live da Twitch que só está ali pelos pontos roda na menor qualidade (o player lê isto ao iniciar). A que a
  // pessoa está vendo ou ouvindo fica como ela deixou.
  if (c.plat === 'twitch') wc.on('dom-ready', () => {
    const id = canalId(c);
    if (c.video && !twAVista(i, id) && !(cfg.twitch.ouvir?.conta === i && cfg.twitch.ouvir?.id === id)) {
      wc.executeJavaScript(`localStorage.setItem('video-quality', '{"default":"160p30"}')`).catch(() => {});
    }
    // Página nova: o CSS de fora da janela (ver `twAplicarCssFora`) sumiu junto com a antiga
    twAplicarCssFora(wc, tocaFora(i, id) && !twAVista(i, id), true);
  });
  // ⚡ Na Kick também (10/12/2026): o player dela lê a qualidade do sessionStorage "stream_quality" (um número: a altura)
  // ao iniciar, e sem ele abre no automático (720p medido). Com 160, a página da live gastou 13% de um núcleo em vez de 18%,
  // fora a decodificação na GPU. Só na live que está ali pelos pontos, e uma recarga só (depois o valor já está lá).
  if (c.plat === 'kick') wc.on('dom-ready', () => {
    const id = canalId(c);
    if (c.video === false || twAVista(i, id) || (cfg.twitch.ouvir?.conta === i && cfg.twitch.ouvir?.id === id)) return;
    wc.executeJavaScript(`(() => { if (sessionStorage.getItem('stream_quality') === '160') return false; sessionStorage.setItem('stream_quality', '160'); location.reload(); return true; })()`)
      .then(r => { if (r) twAutoLog(`Conta ${i + 1}: ${c.login} na Kick recarregada para ficar em 160p`); }).catch(() => {});
  });
  // A live no "ouvir" volta com som depois de recarregar (o player pode guardar "mudo")
  wc.on('did-finish-load', () => {
    const o = cfg.twitch.ouvir;
    if ((o?.conta !== i || o?.id !== canalId(c)) && !(twMax && twAVista(i, canalId(c)))) return;
    setTimeout(() => wc.isDestroyed() || wc.executeJavaScript(
      `document.querySelectorAll('video').forEach(x => { x.muted = false; if (!x.volume) x.volume = 0.5; if (x.paused) x.play().catch(() => {}); })`).catch(() => {}), 8000);
  });
  // O botão de tela cheia do player: a live toma a janela inteira, e não só o painel
  wc.on('enter-html-full-screen', () => { twCheia = wc; layout(); twTocar(v); });
  wc.on('leave-html-full-screen', () => { 
    if (twCheia === wc) twCheia = null;
    layout();
    // A janela ainda está voltando da tela cheia: o tamanho dado agora pode se perder. Um pixel a menos e o certo, depois
    setTimeout(() => {
      if (wc.isDestroyed() || !win || win.isDestroyed()) return;
      const b = v.getBounds(); v.setBounds({ ...b, height: Math.max(0, b.height - 1) });
      setTimeout(() => { if (win && !win.isDestroyed()) layout(); }, 50);
    }, 500);
    twTocar(v);
  });
  twAltas.delete(`${i}|${canalId(c)}`);
  wc.on('did-finish-load', () => { v.pkmCarregouEm = Date.now(); }); // ver twSeguirConferir
  wc.loadURL(twUrl(c));
  win.contentView.addChildView(v);
  layoutMax.ordem = ''; // a que acabou de entrar fica por cima: com uma maximizada, a ordem é refeita
  v.setVisible(false);
  twViews[i].set(canalId(c), v);
  return v;
}

// O login com Google ou Apple abre uma janelinha EM BRANCO e só depois vai para a página de entrar. Até 19/12/2026 ela ia
// para o navegador de fora (5 tentativas no registro, "about:blank") e o login não acontecia. Numa live, só a que está à
// vista pode abrir janela em branco, para um anúncio de uma live escondida não abrir nada.
const LOGIN_HOSTS = /^(accounts\.google\.com|appleid\.apple\.com)$/;
function abrirPopupNaSessao(part, podeEmBranco = () => true) {
  return ({ url }) => {
    let host = '';
    try { host = new URL(url).hostname; } catch {}
    if (isTwitchHost(host) || isKickHost(host) || LOGIN_HOSTS.test(host) || (/^about:blank/.test(url) && podeEmBranco())) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 760, autoHideMenuBar: true, webPreferences: { partition: part } } };
    }
    if (!/^https?:/i.test(url)) return { action: 'deny' };
    appLog(`link de uma live aberto no navegador: ${host}`);
    shell.openExternal(url);
    return { action: 'deny' };
  };
}

// ---- 📌 O streamer que a pessoa está vendo (19/12/2026, pedido do dono: "um botão para adicionar o streamer da live que estou
// assistindo"). A pessoa pode ter saído do canal da lista clicando em outro dentro da página, ou aberto numa janelinha: vale o
// canal que está na tela. Adicionado pelo 📌, ele fica `fixo`: a verificação automática não o fecha, e ele ocupa uma das 2
// vagas da plataforma naquela conta enquanto estiver no ar.
const twPopups = [new Set(), new Set(), new Set(), new Set()];
const TW_NAO_CANAL = new Set(['directory', 'login', 'signup', 'settings', 'videos', 'video', 'clips', 'clip', 'downloads', 'subscriptions', 'inventory', 'wallet', 'drops', 'search', 'jobs', 'turbo',
  'u', 'p', 'following', 'browse', 'category', 'categories', 'dashboard', 'about', 'privacy', 'privacy-policy', 'terms', 'terms-of-service', 'moderator', 'embed', 'popular', 'friends', 'bits', 'store',
  'products', 'prime', 'logout', 'auth', 'community-guidelines', 'transactions', 'notifications', 'messages', 'activate', 'oauth', 'careers']);
function canalDaUrl(url) {
  try {
    const u = new URL(url);
    if (!/^(www\.|m\.)?(twitch\.tv|kick\.com)$/.test(u.hostname)) return null;
    const p = u.pathname.split('/').filter(Boolean), s = p[0] === 'popout' ? p[1] : p[0];
    return !s || TW_NAO_CANAL.has(s.toLowerCase()) ? null : lerCanal(url);
  } catch { return null; }
}
function twGuardarPopup(i, part, w) {
  twPopups[i].add(w);
  w.webContents.setWindowOpenHandler(abrirPopupNaSessao(part));
  w.webContents.on('did-create-window', x => twGuardarPopup(i, part, x));
  for (const ev of ['did-navigate', 'did-navigate-in-page']) w.webContents.on(ev, twVendoMudou);
  w.on('closed', () => { twPopups[i].delete(w); twVendoMudou(); });
}
// 📡 Os streamers do jogo que estão no ar com bônus e ainda não estão na lista da conta, só das plataformas em que ela está
// logada: aparecem sozinhos no painel, sem abrir a página (só 2 por plataforma dão pontos). Da última conferência.
function twNoAr(i) {
  if (cfg.twitch.pausado) return [];
  const tem = new Set(cfg.twitch.canais[i].map(canalId)), a = twAutos[i];
  return (a.lista || []).filter(id => !tem.has(id) && !twBloqueada(id))
    .map(id => ({ id, login: id.replace(/^kick:/, ''), plat: id.startsWith('kick:') ? 'kick' : 'twitch', pontos: a.pontos[id] ?? null }))
    .sort((x, y) => (y.pontos ?? -1) - (x.pontos ?? -1));
}
// O canal na tela desta conta: a janelinha mais nova com uma live; senão, a live à vista no painel
function twVendo(i) {
  if (cfg.twitch.pausado) return null;
  for (const w of [...twPopups[i], twLoginWins[`kick${i}`], twLoginWins[`twitch${i}`]].reverse()) {
    const c = w && !w.isDestroyed() ? canalDaUrl(w.webContents.getURL()) : null;
    if (c) return c;
  }
  const ativo = cfg.twitch.ativo[i], wc = twViews[i].get(ativo)?.webContents;
  const salvo = cfg.twitch.canais[i].find(c => canalId(c) === ativo);
  return (wc && !wc.isDestroyed() ? canalDaUrl(wc.getURL()) : null) ?? (wc && salvo ? { login: salvo.login, plat: salvo.plat } : null);
}
let twVendoTimer = null;
function twVendoMudou() {
  clearTimeout(twVendoTimer);
  twVendoTimer = setTimeout(() => { if (win && !win.isDestroyed()) { layout(); pushTwitchState(); } }, 300);
}
function twFixar(i, c, contas = [i]) {
  const id = canalId(c);
  cfg.twitch.bloqueadas = (cfg.twitch.bloqueadas || []).filter(x => x !== id);
  // A live da lista que a pessoa tinha trocado por esta volta para o canal dela, e a janelinha fecha: senão a mesma live
  // ficaria aberta duas vezes
  for (const [k, v] of twViews[i]) {
    const la = v.webContents.isDestroyed() ? null : canalDaUrl(v.webContents.getURL()), dela = cfg.twitch.canais[i].find(x => canalId(x) === k);
    if (la && dela && k !== id && canalId(la) === id) v.webContents.loadURL(twUrl(dela));
  }
  for (const w of [...twPopups[i]]) { const la = w.isDestroyed() ? null : canalDaUrl(w.webContents.getURL()); if (la && canalId(la) === id) w.close(); }
  for (const j of contas) {
    twAdd(j, { login: c.login, plat: c.plat }, { show: j === i });
    const x = cfg.twitch.canais[j].find(y => canalId(y) === id);
    if (!x) continue;
    x.fixo = true;
    if (!x.video) { x.video = true; twViews[j].get(id)?.webContents.loadURL(twUrl(x)); }
  }
  saveCfg();
  twAutoLog(`📌 ${id} adicionado e fixo em: ${contas.map(j => cfg.names[j]).join(', ')}`);
  applyTwitchVisibility();
  pushState();
  twAutoVerificar();
}
function twSoltar(i, id) {
  const x = cfg.twitch.canais[i].find(y => canalId(y) === id);
  if (!x) return;
  delete x.fixo;
  saveCfg();
  twAutoLog(`📌 ${id} solto em ${cfg.names[i]}: a verificação automática volta a decidir`);
  pushTwitchState();
}

function twAdd(i, raw, { show = true } = {}) {
  const p = typeof raw === 'object' ? raw : lerCanal(raw);
  if (!p || i < 0 || i >= TOTAL) return false;
  if (cfg.twitch.pausado) twRetomar(`abriu ${p.login}`); // quem abre um canal quer as lives de volta
  const id = canalId(p);
  const lista = cfg.twitch.canais[i];
  if (!lista.some(c => canalId(c) === id)) lista.push({ login: p.login, plat: p.plat, video: true });
  if (show) { cfg.twitch.ativo[i] = id; cfg.twitch.open = true; }
  else if (!cfg.twitch.ativo[i]) cfg.twitch.ativo[i] = id;
  if (!twViews[i].has(id)) twCreate(i, lista.find(x => canalId(x) === id));
  saveCfg();
  layout();
  applyTwitchVisibility();
  pushState();
  return true;
}

// ---------- Abrir sozinho as lives com pontos (todas as contas logadas; até 19/12/2026, só a Conta 1) ----------
// O servidor manda ao jogo, pelo WebSocket, os blocos `twitch` e `kick` do estado: os canais oficiais
// (`oficiais`, com `aoVivo` e `ativo` = as recompensas do jogo estão no canal) e as horas de bônus de
// quem resgatou. O estado chega em delta, mas cada chave de topo vem INTEIRA quando muda (ver
// shared/estado-delta.mjs do jogo), então basta guardar o último `twitch` e `kick` que passaram.
// Este script só escuta as mensagens; não muda nada no jogo.
const TW_AUTO_CONTA = 0;           // Conta 1: a lista de lives do jogo sai dela
const TW_AUTO_MS = 30 * 60 * 1000; // a cada 30 minutos
// Também serve ao Sniper do Mercado (ver SNIPER_SCRIPT): guarda o socket do jogo (o sniper pede
// pelo MESMO canal, sem abrir conexão nova), o relógio do servidor (a retenção é pelo relógio dele)
// e repassa as respostas e eventos do Mercado. Só abre (JSON.parse) as mensagens que interessam.
// E à Reposição (nas 4 contas): as bolas, os itens e as coins do estado (o estado vem em delta, mas cada
// chave de topo vem INTEIRA quando muda), o catálogo de bolas e os itens nossos do welcome e a última recusa do jogo.
const WS_ESCUTA = `(() => {
  if (window.__pkmWs) return;
  window.__pkmWs = true;
  const W = window.WebSocket;
  // Envio do sniper: direto, sem passar pela marcação de "item aberto pela pessoa"
  window.__pkmEnviar = obj => { const s = window.__pkmSock; if (!s || s.readyState !== 1) return false; W.prototype.send.call(s, JSON.stringify(obj)); return true; };
  window.WebSocket = class extends W {
    constructor(...a) {
      super(...a);
      window.__pkmSock = this;
      window.__pkmFechou = null;
      this.addEventListener('close', ev => { if (window.__pkmSock === this) window.__pkmFechou = { em: Date.now(), code: ev.code }; });
      this.addEventListener('message', ev => {
        const d = ev.data;
        if (typeof d !== 'string') return;
        // A resposta que o 📚 estudo pediu: fica com o app e não chega ao jogo
        // A resposta do resgate automático do 🎟 passe também fica com o app (senão a janela do passe abriria sozinha)
        if (window.__pkmPasseEsp && d.indexOf('"t":"passe"') >= 0) {
          try { const m = JSON.parse(d); if (m.t === 'passe' && window.__pkmPasseEsp(m)) { ev.stopImmediatePropagation(); return; } } catch {}
        }
        if (window.__pkmEstudo?.pend && (d.indexOf('"t":"comunidade"') >= 0 || d.indexOf('"t":"campeonato"') >= 0)) {
          try { const m = JSON.parse(d); if ((m.t === 'comunidade' || m.t === 'campeonato') && window.__pkmEstudo.pend(m)) { ev.stopImmediatePropagation(); return; } } catch {}
        }
        // A vigia de sessão zumbi (main.js) olha quando chegou o último pedaço do combate
        if (d.indexOf('"t":"batalha"') >= 0) window.__pkmBatalhaEm = Date.now();
        const hora = d.indexOf('"servidorAgora":');
        if (hora >= 0) { const n = Number(/^"servidorAgora":(\\d+)/.exec(d.slice(hora))?.[1]); if (n) window.__pkmOffset = n - Date.now(); }
        const tw = d.indexOf('"twitch"') >= 0, kk = d.indexOf('"kick"') >= 0;
        const item = d.indexOf('"aba":"item"') >= 0;
        // Vitrine de pokemon (anúncios de uma espécie, ou de todas): o Sniper de pokemon confere
        // e o 📡 Radar avalia (RADAR_SCRIPT)
        if (d.indexOf('"aba":"vitrine"') >= 0 && (window.__pkmSniper?.aoVitrine || window.__pkmRadar)) {
          try {
            const m = JSON.parse(d);
            if (m.t === 'market' && m.aba === 'vitrine') { window.__pkmSniper?.aoVitrine?.(m); try { window.__pkmRadar?.vitrine(m); } catch {} }
          } catch {}
        }
        // Resumo de todos os itens do RMT (menor preço e média de 7 dias): o Monitor de Preços guarda
        if (d.indexOf('"aba":"itens"') >= 0) {
          try { const m = JSON.parse(d); if (m.t === 'market' && m.aba === 'itens') window.__pkmItensResp = { em: Date.now(), resumo: m.resumo || {}, medias: m.medias || {} }; } catch {}
        }
        const evMk = d.indexOf('"marketComprado"') >= 0 || d.indexOf('"mktSorteio"') >= 0;
        const loja = d.indexOf('"balls"') >= 0 || d.indexOf('"items"') >= 0 || d.indexOf('"gold":') >= 0 || d.indexOf('"t":"erro"') >= 0;
        const est = d.indexOf('"t":"estado"') >= 0; // todo pedaço do estado vai para a Melhor hunt (ver HUNT_ESCUTA)
        const abate = d.indexOf('"k":"morte"') >= 0; // e cada abate, para o ritmo medido dela
        const golpe = d.indexOf('"por":"jogador"') >= 0; // e cada golpe dele (golpes por abate)
        const tcm = d.indexOf('"topCatch') >= 0 || d.indexOf('"trocaLivreEm"') >= 0; // a 🏆 Caça do Top Catch
        const cen = d.indexOf('"k":"centro"') >= 0; // e por que a conta foi ao Centro (morte, vitoria, desistencia ou a pessoa)
        // ✨ Monitor de Shiny: os anúncios de shiny do chat (e o histórico do chat na entrada) e a ficha pedida
        const shy = d.indexOf('"shinyCaptura"') >= 0 || d.indexOf('"lendarioCaptura"') >= 0;
        const fic = d.indexOf('"ranking.ficha"') >= 0;
        const tor = d.indexOf('"t":"torre"') >= 0; // 🗼 a resposta do torre.info
        const com = d.indexOf('"t":"comunidade"') >= 0; // ⚔ os torneios da comunidade
        const ami = d.indexOf('"t":"amigos"') >= 0; // 💬 as mensagens privadas entre amigos
        if (!tw && !kk && !item && !evMk && !loja && !est && !abate && !golpe && !tcm && !cen && !shy && !fic && !tor && !com && !ami) return;
        try {
          const m = JSON.parse(d);
          if (m.t === 'erro') window.__pkmErro = { em: Date.now(), chave: String(m.chave || ''), msg: String(m.msg || '') };
          if (com && m.t === 'comunidade' && Array.isArray(m.lista)) window.__pkmTorneios = { em: Date.now(), lista: m.lista };
          if (tor && m.t === 'torre' && m.info) window.__pkmTorreInfo = { em: Date.now(), info: m.info };
          if (shy) { try { window.__pkmShinyChat?.(m); } catch {} }
          // 💬 Cada mensagem privada que a conta recebe ou manda (a mesma que o jogo põe na conversa): as 200 últimas, só aqui
          if (ami && m.t === 'amigos' && m.dm) {
            const L = (window.__pkmDms ||= []), x = m.dm;
            L.push({ id: x.id ?? null, de: String(x.de || ''), para: String(x.para || ''), tx: String(x.texto ?? '').slice(0, 2000), ts: Number(x.ts) || Date.now(), tp: Number(x.tipo) || 0, v: x.valor ?? null });
            if (L.length > 200) L.shift();
          }
          if (fic && m.t === 'ranking.ficha') { try { window.__pkmShinyFichaResp?.(m); } catch {} }
          if (m.t === 'welcome' && Array.isArray(m.catalogoBolas)) {
            window.__pkmCatBolas = m.catalogoBolas.map(b => ({ id: b.id, nome: b.nome, preco: b.priceGold, compravel: !!b.compravel }));
          }
          // Os itens NOSSOS do jogo (fora do items.json, como a Golden Potion) entram no catálogo da loja como no
          // cliente: só os de cura. A cada entrada o catálogo é refeito (ver __pkmLoja): montado antes dela, ficava
          // sem eles para sempre (28/10: a Golden Potion faltou na lista)
          if (m.t === 'welcome') {
            window.__pkmItensNossos = (Array.isArray(m.itensNossos) ? m.itensNossos : []).filter(i => i && (i.category === 'heal' || i.category === 'revive'));
            window.__pkmEntrouEm = Date.now();
            window.__pkmCatItens = null;
            window.__pkmCatItensP = null;
          }
          // As hunts e as regras do combate da entrada, e o estado inteiro remontado: a Melhor hunt (HUNT_ESCUTA)
          // ✨ As regras da captura e a chance de shiny que o servidor manda na entrada (Shiny para vender, na Melhor hunt)
          if (m.t === 'welcome') window.__pkmCaptura = { chance: Number(m.chanceShiny) || 0, regras: m.captura && typeof m.captura === 'object' ? m.captura : null,
            bolas: (Array.isArray(m.catalogoBolas) ? m.catalogoBolas : []).map(b => ({ id: Number(b.id), nome: String(b.nome || ''), taxa: Number(b.catchRate) || 0 })) };
          // O looktype do shiny de cada espécie (o Monitor de Pokémons desenha o shiny com as cores dele)
          if (m.t === 'welcome' && m.shinyLooks) window.__pkmShinyLooks = { looks: m.shinyLooks || {}, outland: m.shinyLooksOutland || {} };
          if (m.t === 'welcome') {
            window.__pkmHuntBase = { em: Date.now(), hunts: Array.isArray(m.hunts) ? m.hunts : [], tabelaTipos: m.tabelaTipos || {},
              tiposBoost: m.tiposBoost || [], amp: m.ampliacaoHunt ?? 1.5, multHp: m.multHpSelvagem ?? 5, multDano: m.multDanoSelvagem ?? 1.8 };
          }
          if ((m.t === 'welcome' || m.t === 'estado') && m.estado) window.__pkmEstadoMsg?.(m);
          if ((abate || golpe) && m.t === 'batalha' && Array.isArray(m.ev)) for (const e of m.ev) {
            if (e?.k === 'morte' && e.quem === 'selvagem' && !e.safari) window.__pkmContarAbate?.(e);
            else if (e?.k === 'ataque' && e.por === 'jogador') window.__pkmContarGolpe?.();
          }
          if ((m.t === 'welcome' || m.t === 'estado') && m.estado) {
            if (m.estado.balls && typeof m.estado.balls === 'object') window.__pkmBolas = { em: Date.now(), b: m.estado.balls };
            if (m.estado.items && typeof m.estado.items === 'object') window.__pkmItens = { em: Date.now(), i: m.estado.items };
            if (typeof m.estado.gold === 'number') window.__pkmOuro = m.estado.gold;
          }
          if (item && m.t === 'market' && m.aba === 'item') window.__pkmSniper?.aoItem(m);
          if (evMk && Array.isArray(m.ev)) for (const e of m.ev) if (e.k === 'marketComprado' || e.k === 'mktSorteio') window.__pkmSniper?.aoEvento(e);
          // 🏆 Caça do Top Catch: a lista das espécies da semana (resposta ao topcatch.pedir), cada espécie nova capturada e
          // quando a próxima troca de hunt fica livre (o jogo manda no evento "hunt")
          if (tcm) {
            if (m.t === 'topCatch') window.__pkmTcDados = { s: String(m.s ?? ''), e: Array.isArray(m.e) ? m.e.map(x => String(x[0])) : [], parcial: !!m.parcial, em: Date.now() };
            if (m.t === 'batalha' && Array.isArray(m.ev)) for (const e of m.ev) {
              if (e?.k === 'topCatchNova' && e.chave != null) {
                const n = (window.__pkmTcNovas ||= []); n.push({ s: String(e.s ?? ''), chave: String(e.chave) }); if (n.length > 200) n.shift();
                const g = (window.__pkmTcPegas ||= {}); (g[String(e.s ?? '')] ||= {})[String(e.chave)] = 1; // a 🔴 Beast Ball na Torre lê sem esvaziar
              }
              if (e?.trocaLivreEm) window.__pkmTrocaLivreEm = Number(e.trocaLivreEm) || 0;
            }
          }
          if (cen && Array.isArray(m.ev)) for (const e of m.ev) if (e?.k === 'centro') window.__pkmCentroEv = { motivo: String(e.motivo || ''), em: Date.now() };
          // Catálogo do RMT (vem na entrada): nomes de itens que não estão no items.json
          if (m.t === 'welcome' && Array.isArray(m.mercado?.catalogo)) {
            window.__pkmCatalogo = {};
            for (const it of m.mercado.catalogo) if (it?.id && it.nome) window.__pkmCatalogo[it.id] = it.nome;
          }
          // Os itens "nossos" do jogo (de 70000 para cima), com o ícone: o Monitor de Preços desenha por eles
          if (m.t === 'welcome' && Array.isArray(m.itensNossos)) {
            window.__pkmItensIco = {}; // nome proprio: __pkmItensNossos e a lista (so cura) que a Reposicao percorre
            for (const it of m.itensNossos) if (it?.id) window.__pkmItensIco[it.id] = { n: it.name || it.nome || '', i: it.icon || '' };
          }
          if ((m.t !== 'welcome' && m.t !== 'estado') || !m.estado) return;
          if ('twitch' in m.estado) window.__pkmTwitch = { em: Date.now(), tw: m.estado.twitch };
          if ('kick' in m.estado) window.__pkmKick = { em: Date.now(), kk: m.estado.kick };
        } catch {}
      });
    }
    // O item que a pessoa abriu no Mercado (o jogo pede os anúncios dele): o sniper oferece esse
    send(dado) {
      if (typeof dado === 'string' && dado.indexOf('"market.item"') >= 0) {
        try { const o = JSON.parse(dado); if (o.t === 'market.item' && o.itemId) window.__pkmUltimoItem = { itemId: o.itemId, moeda: o.moeda || 'orb', em: Date.now() }; } catch {}
      }
      return super.send(dado);
    }
  };
  // As poções e os revives que a loja vende, com o preço dela: a MESMA receita do cliente (items.json sem os
  // duplicados e os mortos, com os ajustes do espelho — o Max Revive custa 5.000, não os 2.500 do arquivo — e os
  // itens nossos do welcome), filtrada como a vitrine: categoria heal/revive com preço de NPC. O items.json e os
  // módulos já foram baixados pelo jogo: vêm do cache do navegador.
  window.__pkmCatItensCarregar = async () => {
    const [j, aj, vn, al] = await Promise.all([
      fetch('/assets/items.json').then(r => r.json()),
      import('/shared/ajuste-item-espelho.mjs').catch(() => null),
      import('/shared/venda-npc-item.mjs').catch(() => null),
      import('/shared/alias-item.mjs').catch(() => null),
    ]);
    const lista = [];
    for (let i of j.items || j) {
      if (al?.IDS_ITEM_DUPLICADO?.has(i.id) || vn?.itemMortoDoJogo?.(i)) continue;
      if (vn?.normalizarNpcPriceItem) i = vn.normalizarNpcPriceItem(i);
      if (aj?.ajustarItemEspelho) i = aj.ajustarItemEspelho(i);
      lista.push(i);
    }
    for (const i of window.__pkmItensNossos || []) lista.push(i);
    const porId = new Map();
    for (const i of lista) if ((i.category === 'heal' || i.category === 'revive') && i.npcPrice > 0) porId.set(i.id, { id: i.id, nome: i.name || i.nome || ('item ' + i.id), preco: i.npcPrice, cat: i.category });
    return (window.__pkmCatItens = [...porId.values()].sort((a, b) => (a.cat === b.cat ? a.preco - b.preco : a.cat === 'heal' ? -1 : 1)));
  };
  // O que a Reposição lê (ver repConta); a 1ª leitura DEPOIS da entrada na conta monta o catálogo de poções
  window.__pkmLoja = () => {
    if (window.__pkmEntrouEm && !window.__pkmCatItens && !window.__pkmCatItensP) window.__pkmCatItensP = window.__pkmCatItensCarregar().catch(() => { window.__pkmCatItensP = null; });
    return {
      con: window.__pkmSock?.readyState === 1, bolas: window.__pkmBolas || null, itens: window.__pkmItens || null, ouro: window.__pkmOuro ?? null,
      catBolas: window.__pkmCatBolas || null, catItens: window.__pkmCatItens || null, erro: window.__pkmErro || null
    };
  };
})();`;

// ---------- Melhor hunt: o estado inteiro de cada conta, remontado com o código do jogo ----------
// O estado chega em pedaços (delta); o jogo remonta com `criarMescladorDeEstado` (shared/estado-delta.mjs), e a
// Melhor hunt usa a MESMA função numa cópia nossa: o pokémon em campo (`activeId` → `pokemons`, com os `stats` e o
// `maxHp` que o servidor calcula), o nível do treinador, a hunt atual e os boosts. `__pkmHuntDados` junta isso às
// hunts da entrada e às contas do próprio jogo (XP e ouro por abate e multiplicadores do Hunt Analyser, efetividade
// de tipos, Z-Move). A luta é simulada na janela (hunts.html), fora da página do jogo, para não travar a tela dele.
const HUNT_ESCUTA = `(() => {
  if (window.__pkmEstadoMsg) return;
  let mesclar = null, fila = [];
  const aplicar = parte => { try { const eu = mesclar(parte); if (eu) window.__pkmEu = eu; } catch {} };
  // Se a peça do jogo não baixar, tenta de novo em 2, 5 e 15 s (o ?pkm= porque o navegador guarda a falha); até 27/12/2026
  // era uma vez só, e a conta ficava sem leitura até recarregar. Se nem assim, o vigia recarrega (ver vigiaLeitura)
  const baixar = n => import('/shared/estado-delta.mjs' + (n ? '?pkm=' + n : ''))
    .then(mod => { mesclar = mod.criarMescladorDeEstado(); for (const p of fila.splice(0)) aplicar(p); fila = null; })
    .catch(() => { if (n < 3) setTimeout(baixar, [2000, 5000, 15000][n], n + 1); else fila = null; });
  baixar(0);
  window.__pkmEstadoMsg = m => {
    const parte = m.t === 'welcome' ? { ...m.estado, cheio: true } : m.estado;
    if (mesclar) aplicar(parte);
    else if (fila && fila.length < 2000) fila.push(parte);
  };
  // O ritmo MEDIDO na hunt atual (a mesma conta da prancheta do jogo: o evento "morte" do selvagem): recomeça ao trocar
  // de hunt, de pokémon ou de dia sazonal, e depois de 2 min sem abate (Centro, queda, conta parada). A corrida que
  // valeu (20 abates em 3 min) fica guardada com o pokémon daquela hora: o main junta as das 4 contas (ritmoColetar)
  // e a 🗺 tira delas o tempo do MAPA, descontando a luta simulada desse pokémon
  const heroi = eu => {
    const p = (eu?.pokemons || []).find(x => x.id === eu.activeId);
    return p && { speciesId: p.speciesId, level: p.level, stats: p.stats || null, maxHp: p.maxHp ?? null, ivs: p.ivs || null, tipos: p.tipos || null,
      tmAoe: !!(p.tmAoe ?? p.tm_aoe), tmElemental: p.tmElemental || null, tmFisico: p.tmFisico ?? null };
  };
  const valeu = r => r.abates >= 21 && r.ultimo - r.inicio >= 180000;
  // O Shield do Novato (shared/dia-sazonal.mjs: escudoSazonal): abaixo da mediana de nível do servidor, os
  // selvagens do tipo sazonal não ficam mais fortes contra a conta; o pokémon dela continua com o ×2 (26/11/2026)
  const escudoDe = eu => { const a = Number(eu?.loja?.medianaServidor), n = Number(eu?.level); return Number.isFinite(a) && a > 1 && Number.isFinite(n) && n < a; };
  window.__pkmContarAbate = e => {
    const eu = window.__pkmEu, slug = eu?.huntSlug || '', pk = eu?.activeId ?? null, saz = eu?.diaSazonal?.tipo || '', agora = Date.now();
    const esc = !!saz && escudoDe(eu);
    let r = window.__pkmRitmo;
    // Torre Eterna (02/12/2026): XP ×3 e outro ritmo; não é hunt. Fecha a corrida que estava aberta e não mede nada lá
    if (eu?.torre) {
      if (r && valeu(r)) { const p = (window.__pkmRitmosProntos ||= []); p.push({ ...r }); if (p.length > 30) p.shift(); }
      window.__pkmRitmo = null;
      return;
    }
    if (!r || r.slug !== slug || r.pk !== pk || r.saz !== saz || !!r.esc !== esc || agora - r.ultimo > 120000) {
      if (r && valeu(r)) { const p = (window.__pkmRitmosProntos ||= []); p.push({ ...r }); if (p.length > 30) p.shift(); }
      r = window.__pkmRitmo = { slug, pk, saz, esc, inicio: agora, ultimo: agora, abates: 0, golpes: 0, xpPk: 0, xpTr: 0, ouro: 0, heroi: null, heroiEm: 0 };
    }
    r.abates++;
    r.ultimo = agora;
    if (r.abates > 1) { // o 1º abate só abre o relógio
      r.xpPk += Number(e.xpPokemon ?? e.xp) || 0;
      r.xpTr += Number(e.xpTreinador ?? e.xp) || 0;
      r.ouro += Number(e.ouro) || 0;
    }
    if (agora - r.heroiEm > 60000) { r.heroi = heroi(eu); r.heroiEm = agora; } // ele sobe de nível no caminho
  };
  // Os golpes dele depois do 1º abate: golpes por abate (1 = mata de um golpe, e o tempo medido é o do mapa)
  window.__pkmContarGolpe = () => {
    const r = window.__pkmRitmo, eu = window.__pkmEu;
    if (r && !eu?.torre && Date.now() - r.ultimo <= 120000 && r.slug === (eu?.huntSlug || '') && r.pk === (eu?.activeId ?? null)) r.golpes++;
  };
  // O que o main leva (a cada 5 min): as corridas que acabaram e a de agora, se já valeu, com o Z-Move pronto
  window.__pkmRitmosTirar = async () => {
    const lista = (window.__pkmRitmosProntos || []).splice(0), r = window.__pkmRitmo;
    if (r && valeu(r)) lista.push({ ...r });
    if (!lista.length) return [];
    const tm = await import('/shared/tm-elemental.mjs').catch(() => null);
    return lista.filter(c => c.heroi?.stats).map(({ heroiEm, xpTr, heroi: { tmElemental, tmFisico, ...h }, ...c }) =>
      ({ ...c, heroi: { ...h, zmove: tmElemental && tm ? tm.golpeTmElemental(tmElemental, tmFisico) : null } }));
  };
  // Os pokémon da conta para o 💲 Precificador: a coleção do estado (a equipe tem slot 0 a 4), os IVs em 6 letras
  window.__pkmMeusPokemons = () => {
    const eu = window.__pkmEu;
    if (!eu) return null;
    const K = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
    const iv = o => o && K.every(k => Number.isInteger(o[k]) && o[k] >= 1 && o[k] <= 32) ? K.map(k => (o[k] - 1).toString(32)).join('') : null;
    const refino = r => { if (typeof r === 'string') { try { r = JSON.parse(r); } catch (e) { r = null; } } return !!r && typeof r === 'object' && Object.values(r).some(x => Number(x) > 0); };
    return (eu.pokemons || []).map(p => ({ id: p.id, sp: p.speciesId, nome: p.nome || '', lv: p.level, sh: !!p.shiny, pot: p.potencia,
      q: p.quality ?? p.qualidade, ivs: iv(p.ivs), z: p.tmElemental || '', zf: p.tmFisico === true, aoe: !!(p.tmAoe ?? p.tm_aoe),
      ref: refino(p.refino), slot: p.slot ?? null, ativo: p.id === eu.activeId }));
  };
  // 🎟 Passe de Batalha (07/12/2026, pedido do dono): o dia do passe como o próprio jogo lê (shared/passe-batalha.mjs,
  // estadoDoPasse sobre eu.passe) e o resgate, a mesma mensagem do botão "Resgatar o dia". A resposta do resgate fica com o
  // app (senão a janela do passe abriria sozinha na tela). Nunca compra o Premium.
  window.__pkmPasse = async () => {
    const eu = window.__pkmEu;
    if (!eu) return null;
    if (!eu.passe || typeof eu.passe !== 'object') return { erro: 'o jogo ainda não mandou o passe' };
    const pb = await import('/shared/passe-batalha.mjs').catch(() => null);
    if (!pb || !pb.estadoDoPasse) return { erro: 'o jogo está sem o passe' };
    const agora = Date.now() + (window.__pkmOffset || 0), st = pb.estadoDoPasse({ passe: eu.passe }, agora);
    return { nivel: Number(eu.level) || 0, nivelMin: pb.PASSE_NIVEL_MIN, dia: pb.diaDoPasse(agora), degrau: st.degrau, jaPegouHoje: !!st.jaPegouHoje, vipPendenteHoje: !!st.vipPendenteHoje };
  };
  window.__pkmPasseResgatar = () => new Promise(fim => {
    if (window.__pkmPasseEsp || window.__pkmSock?.readyState !== 1) return fim({ erro: window.__pkmPasseEsp ? 'ocupado' : 'sem conexão' });
    const acaba = r => { clearTimeout(relogio); window.__pkmPasseEsp = null; fim(r); };
    const relogio = setTimeout(() => acaba({ erro: 'o jogo não respondeu' }), 12000);
    window.__pkmPasseEsp = m => {
      if (m.resgate) { acaba({ ok: { degrau: Number(m.resgate.degrau) || null, premios: Array.isArray(m.resgate.premios) ? m.resgate.premios.length : 0 } }); return true; }
      if (m.recusa) { acaba({ erro: String(m.recusa) }); return true; }
      return false;
    };
    if (!window.__pkmEnviar({ t: 'passe.resgatar' })) acaba({ erro: 'sem conexão' });
  });
  // 🎯 Prey diária (04/12/2026, ideia do PokeIdle Multiview, MIT): as cartelas de hoje como o próprio jogo lê
  // (shared/prey.mjs: preyDoMomento e cartelasLiberadas sobre o automation do estado). Cada cartela liberada: 'rolar' (a
  // roletada grátis do dia ainda não saiu), 'escolher' (rolou e falta escolher o pokémon) ou 'ok'. Só lê.
  window.__pkmPrey = async () => {
    const eu = window.__pkmEu;
    if (!eu || !eu.automation) return null;
    const pr = await import('/shared/prey.mjs').catch(() => null);
    if (!pr || !pr.preyDoMomento) return { erro: 'o jogo está sem a Prey' };
    const hoje = pr.preyDoMomento(eu.automation, Date.now() + (window.__pkmOffset || 0));
    const n = pr.cartelasLiberadas(eu.automation);
    const cartelas = [];
    for (let i = 0; i < n; i++) {
      const c = hoje.cartelas[i];
      cartelas.push({ estado: !c || !c.bonus ? 'rolar' : c.pk == null ? 'escolher' : 'ok', pk: c ? c.pk : null, bonus: c ? c.bonus : null, est: c ? c.est : null });
    }
    return { dia: hoje.dia, cartelas };
  };
  // ⚔ Abates (05/12/2026): o total de derrotados de cada espécie que a Pokédex do jogo guarda (k), somado. Só lê.
  window.__pkmAbates = () => {
    const d = window.__pkmEu && window.__pkmEu.pokedex;
    if (!d || typeof d !== 'object') return null;
    let k = 0, c = 0, sv = 0, sc = 0;
    const por = {};
    for (const ch in d) { const v = d[ch] || {}, n = Number(v.k) || 0; k += n; c += Number(v.c) || 0; sv += Number(v.sv) || 0; sc += Number(v.sc) || 0; if (n > 0) por[ch] = (por[ch] || 0) + n; }
    return { k, c, sv, sc, por };
  };
  // 🗼 Painel da Torre (02/12/2026): as regras vêm do próprio jogo (shared/torre.mjs); do servidor, só o torre.info
  // que a janela da Torre também pede (no máximo um a cada 20 s). Nunca entra na Torre.
  window.__pkmTorre = async pedir => {
    const eu = window.__pkmEu, base = window.__pkmHuntBase;
    if (!eu || !base) return { erro: 'a conta ainda não entrou no jogo' };
    const con = window.__pkmSock?.readyState === 1;
    let tr;
    try { tr = await import('/shared/torre.mjs'); } catch (e) { return { erro: 'o jogo está sem a Torre' }; }
    const [ha, te, cg] = await Promise.all([import('/hunt-analyser.mjs'), import('/shared/tipo-efetividade.mjs'), import('/shared/cooldown-golpes.mjs')]);
    if (pedir && con && Date.now() - (window.__pkmTorrePediu || 0) > 20000) {
      window.__pkmTorrePediu = Date.now();
      const antes = window.__pkmTorreInfo?.em || 0;
      window.__pkmEnviar({ t: 'torre.info' });
      for (let k = 0; k < 20 && (window.__pkmTorreInfo?.em || 0) === antes; k++) await new Promise(r => setTimeout(r, 200));
    }
    const agora = Date.now() + (window.__pkmOffset || 0), virada = tr.proximaViradaTorre(agora), info = window.__pkmTorreInfo;
    const vale = info && info.em >= tr.inicioDoDiaTorre(agora) - (window.__pkmOffset || 0) ? info.info : null;
    const dia = r => ({ rotacao: r, nome: tr.nomeDaRotacao(r), andares: Array.from({ length: tr.TORRE_ANDARES }, (_, k) => {
      const a = tr.infoDoAndar(r, k + 1);
      return { andar: a.andar, nivel: a.nivel, especies: a.especies || [], chefes: a.chefes, acompanhantes: a.acompanhantes, quantidade: a.quantidade, tema: a.tema || '' };
    }) });
    const matriz = {};
    for (const a of ha.TIPOS_ELEMENTAIS) { matriz[a] = {}; for (const d of ha.TIPOS_ELEMENTAIS) matriz[a][d] = te.efetividade(a, d, null, base.tabelaTipos || {}); }
    const slot = p => Number.isInteger(p.slot) && p.slot >= 0 && p.slot < 6 ? p.slot : null;
    const equipe = (eu.pokemons || []).filter(p => slot(p) != null || p.id === eu.activeId)
      .sort((a, b) => (b.id === eu.activeId) - (a.id === eu.activeId) || slot(a) - slot(b)).slice(0, 5)
      .map(p => ({ id: p.id, nome: p.nome || '', speciesId: p.speciesId, level: p.level, shiny: !!p.shiny, stats: p.stats || null, maxHp: p.maxHp ?? null, ivs: p.ivs || null, tipos: p.tipos || null }));
    return {
      con, agora, virada, hoje: dia(tr.rotacaoDoDia(agora)), amanha: dia(tr.rotacaoDoDia(virada + 1000)),
      custos: tr.CUSTOS_TORRE, multHpChefe: tr.MULT_HP_CHEFE,
      drops: Object.fromEntries([10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(a => [a, tr.dropsDoChefeTorre(a)])),
      tokens: Number(eu.items?.[tr.TORRE_TOKEN_ID] ?? vale?.tokens ?? 0) || 0, tokenId: tr.TORRE_TOKEN_ID,
      dentro: eu.torre && !eu.noCentro ? { andar: Number(eu.torre.andar) || 0, alvo: Number(eu.torre.alvo) || 0 } : null,
      info: vale ? { ligada: !!vale.ligada, usada: !!vale.usadaHoje, ativa: !!vale.ativa, hoje: vale.hoje || null, recorde: vale.recordeSemana || null } : null,
      equipe, matriz, amp: base.amp, multHp: base.multHp, multDano: base.multDano,
      regras: { intervalo: ha.CD_GOLPE_MS, tetoSpeed: cg.SPEED_POTENCIAL_TETO_PCT }
    };
  };
  // 🔴 Beast Ball na Torre (14/12/2026, pedido do dono: "quando aparecer um Pokémon que eu não tenho como acessar ainda
  // pelo level, ativar a Beast Ball e desativar quando sair do andar"). As espécies do andar são as que o próprio jogo
  // mostra no botão de tipos da Torre (shared/torre.mjs: infoDoAndar; andar comum = especies, andar de chefe = chefes da
  // subida + acompanhantes). "Fora do alcance" = não aparece em nenhuma hunt do Mapa liberada para o nível do treinador; com
  // soFalta, só se ainda não foi pega no Top Catch da semana. Achou: a automação de bolas fica SÓ com a
  // Beast Ball (com outras marcadas não dá para saber qual o jogo lança) e, ao trocar de andar ou sair da Torre, volta
  // exatamente às bolas que estavam marcadas. O que estava antes fica no localStorage (sobrevive a recarregar a página).
  window.__pkmBeast = async (soFalta, desligar) => {
    const eu = window.__pkmEu, base = window.__pkmHuntBase, BEAST = 5, K = 'pkmBeast';
    const con = window.__pkmSock?.readyState === 1;
    if (!eu || !eu.automation || !base?.hunts?.length) return { pronto: false };
    let st = null;
    try { st = JSON.parse(localStorage.getItem(K) || 'null'); } catch (e) {}
    const guardar = v => { try { v ? localStorage.setItem(K, JSON.stringify(v)) : localStorage.removeItem(K); } catch (e) {} };
    const [as, tr, pdx] = await Promise.all([import('/shared/auto-set.mjs'), import('/shared/torre.mjs'), import('/shared/pokedex.mjs')]);
    const marcadas = (Array.isArray(eu.automation.ballIds) ? eu.automation.ballIds : []).map(Number);
    const lancando = !!(eu.automation.autoBallAteCapturar || eu.automation.autoBallSemParar || eu.automation.autoBall);
    const beasts = Number(eu.balls?.[BEAST]) || 0;
    const res = { pronto: true, con, lancando, beasts, ligada: !!st, acao: '' };
    // As bolas "normais" (14/12/2026: uma conta já estava só com a Beast Ball ao ligar o modo, e a volta deixava a Beast
    // gastando no Arbok): nunca a Beast; sem nenhuma outra marcada, a melhor que a conta tem (Ultra, Super, Great, Poké)
    const normais = l => {
      const r = l.filter(x => x !== BEAST);
      if (r.length) return r;
      const m = [4, 3, 2, 1].find(x => (Number(eu.balls?.[x]) || 0) > 0);
      return m ? [m] : [];
    };
    const voltar = motivo => {
      if (!st) return;
      const volta = normais(st.antes);
      if (!con || !window.__pkmEnviar(as.pacoteAutoSet(eu.automation, { ballIds: volta }))) { res.erro = 'sem conexão para desligar a Beast Ball'; return; }
      res.acao = 'desligou'; res.motivo = motivo; res.antes = volta; res.andarAntes = st.andar;
      st = null; guardar(null); res.ligada = false;
    };
    const t = eu.torre && !eu.noCentro ? eu.torre : null;
    if (desligar) { voltar('modo desligado'); return res; }
    if (!t) { voltar('saiu da Torre'); return res; }
    const andar = Number(t.andar) || 0, rot = Number(t.rotacao) || tr.rotacaoDoDia(Date.now() + (window.__pkmOffset || 0));
    res.andar = andar;
    if (st && (st.andar !== andar || st.rot !== rot)) voltar('saiu do andar ' + st.andar);
    const info = tr.infoDoAndar(rot, andar);
    if (!info) return res;
    const ids = info.tipo === 'comum' ? [...info.especies] : [...(t.chefes || info.chefes || []), ...info.acompanhantes];
    const chave = id => String(pdx.chavePokedex(id) ?? id);
    const nivel = Number(eu.level) || 0, alcance = new Map();
    for (const h of base.hunts) {
      const hn = Number(h?.nivel ?? h?.level) || 0;
      if (h && Array.isArray(h.especies) && h.slug !== 'centro_pokemon' && hn <= nivel) for (const e of h.especies) if (!alcance.has(chave(e.pokeId))) alcance.set(chave(e.pokeId), (h.nome || h.name || h.slug) + ' (Nv ' + hn + ')');
    }
    // O que conta é o 🏆 Top Catch da semana (14/12/2026, pedido do dono: "a Pokédex que é para verificar é a do catch
    // semanal"): a lista da semana (topcatch.pedir, a mesma da Caça do Top Catch) mais as capturas novas do evento
    const semana = String(eu.topCatch?.s ?? ''), d = window.__pkmTcDados;
    const listaOk = !!semana && !!d && d.s === semana && !d.parcial;
    if (soFalta && !listaOk && con && Date.now() - (window.__pkmBeastPediu || 0) > 30000) { window.__pkmBeastPediu = Date.now(); window.__pkmEnviar({ t: 'topcatch.pedir' }); }
    const pegas = new Set([...(d && d.s === semana ? d.e : []), ...Object.keys((window.__pkmTcPegas || {})[semana] || {})]);
    res.semana = pegas.size;
    const vistos = new Set();
    res.alvos = []; res.fora = []; res.nivel = nivel;
    for (const id of ids) {
      const ch = chave(id);
      if (vistos.has(ch)) continue;
      vistos.add(ch);
      const tem = pegas.has(ch);
      // Por que não é alvo (a janela da Torre e o log mostram): a hunt liberada onde ela aparece, ou já capturada
      if (alcance.has(ch)) { res.fora.push({ id: Number(id), hunt: alcance.get(ch), tem }); continue; }
      if (soFalta && tem) { res.fora.push({ id: Number(id), tem }); continue; }
      res.alvos.push({ id: Number(id), tem });
    }
    // 15/12/2026 (pedido do dono: "voltar para a Ultra Ball quando os que faltam da dex forem capturados"): com o modo
    // "só os que faltam", capturou o último alvo do andar, a Beast sai na hora (antes, só ao trocar de andar)
    if (st && soFalta && !res.alvos.length && st.andar === andar && st.rot === rot) { voltar('capturou os que faltavam do andar ' + andar); return res; }
    // 18/12/2026 (pedido do dono: "quando acabar as Beast Ball, trocar para Ultra Ball"): o estoque zerou no meio do andar,
    // as bolas normais voltam na hora. Só vale com o estoque já recebido do jogo (sem ele, 0 seria "ainda não sei")
    const acabou = !beasts && !!eu.balls && typeof eu.balls === 'object';
    if (st && acabou) { res.semBola = true; voltar('ficou sem Beast Ball no andar ' + andar); return res; }
    if (!st && acabou && marcadas.includes(BEAST) && res.acao !== 'desligou') {
      const volta = normais(marcadas);
      if (volta.length && con && window.__pkmEnviar(as.pacoteAutoSet(eu.automation, { ballIds: volta }))) { res.semBola = true; res.acao = 'desligou'; res.motivo = 'está sem Beast Ball no andar ' + andar; res.antes = volta; return res; }
    }
    if (st) { res.ligada = true; return res; }
    if (soFalta && !listaOk) { res.esperaLista = true; return res; }
    if (!res.alvos.length) {
      // Andar sem alvo com a Beast marcada (pela pessoa ou de antes do modo): na Torre, com o modo ligado, ela sai
      if (marcadas.includes(BEAST) && res.acao !== 'desligou') {
        const volta = normais(marcadas);
        if (con && window.__pkmEnviar(as.pacoteAutoSet(eu.automation, { ballIds: volta }))) { res.acao = 'desligou'; res.motivo = 'andar ' + andar + ' sem pokémon fora do alcance'; res.antes = volta; }
      }
      return res;
    }
    if (!beasts) { res.semBola = true; return res; }
    if (!con) { res.erro = 'sem conexão'; return res; }
    const novo = { andar, rot, antes: marcadas, em: Date.now() };
    if (!window.__pkmEnviar(as.pacoteAutoSet(eu.automation, { ballIds: [BEAST] }))) { res.erro = 'sem conexão'; return res; }
    guardar(novo); st = novo;
    res.ligada = true; res.acao = 'ligou'; res.antes = marcadas;
    return res;
  };
  // 📚 Estudo dos torneios (03/12/2026): pede a chave e os replays de um torneio que já acabou, um por vez. A resposta do que
  // o app pediu não passa para o jogo (senão cada replay abriria na tela da pessoa).
  window.__pkmEstudo = { pend: null };
  window.__pkmEstudoPedir = (msg, tipo, chave) => new Promise(fim => {
    if (window.__pkmEstudo.pend || window.__pkmSock?.readyState !== 1) return fim({ erro: window.__pkmEstudo.pend ? 'ocupado' : 'sem conexão' });
    const acaba = r => { clearTimeout(relogio); window.__pkmEstudo.pend = null; fim(r); };
    const relogio = setTimeout(() => acaba({ erro: 'o jogo não respondeu' }), 15000);
    window.__pkmEstudo.pend = m => {
      if (m.recusa) { acaba({ erro: String(m.recusa) }); return true; }
      if (tipo === 'fita' && m.fita && String(m.fita.partida) === chave) { acaba({ ok: m.fita }); return true; }
      if (tipo === 'info' && !m.fita && !m.andou && String(m.campeonato?.id).replace('tc-', '') === chave.replace('tc-', '') && (Array.isArray(m.inscritos) || m.chave)) { acaba({ ok: m }); return true; }
      return false;
    };
    if (!window.__pkmEnviar(msg)) acaba({ erro: 'sem conexão' });
  });
  // ⚔ Equipes de torneio (02/12/2026): os pokémon da conta e os torneios da comunidade com as regras. Ao servidor, só o
  // resumo que a janela de Torneios também pede (no máximo um a cada 20 s). Nunca inscreve nem muda equipe.
  window.__pkmEquipes = async ids => {
    const eu = window.__pkmEu, base = window.__pkmHuntBase;
    if (!eu || !base) return { erro: 'a conta ainda não entrou no jogo' };
    const con = window.__pkmSock?.readyState === 1;
    const [tc, sd, ps, rf, ha, te, cg] = await Promise.all(['/shared/torneio-comunidade.mjs', '/shared/showdown.mjs', '/shared/pvp-passivas.mjs', '/shared/refino-stats.mjs',
      '/hunt-analyser.mjs', '/shared/tipo-efetividade.mjs', '/shared/cooldown-golpes.mjs'].map(u => import(u)));
    if (con && Date.now() - (window.__pkmTorneiosPediu || 0) > 20000) {
      window.__pkmTorneiosPediu = Date.now();
      const antes = window.__pkmTorneios?.em || 0;
      window.__pkmEnviar({ t: 'comunidade.info', resumo: true });
      for (let k = 0; k < 20 && (window.__pkmTorneios?.em || 0) === antes; k++) await new Promise(r => setTimeout(r, 200));
    }
    const agora = Date.now() + (window.__pkmOffset || 0);
    const quando = v => (Number.isFinite(Number(v)) ? Number(v) : Date.parse(v) || 0);
    const torneios = (window.__pkmTorneios?.lista || []).filter(c => c && c.regras && !c.canceladoEm && quando(c.lutasEm) > agora)
      .map(c => ({ id: String(c.id), nome: String(c.nome || ''), lutasEm: quando(c.lutasEm), inscrito: !!c.inscrito, regras: tc.normalizarRegras(c.regras) }))
      .sort((a, b) => b.inscrito - a.inscrito || a.lutasEm - b.lutasEm);
    const passados = (window.__pkmTorneios?.lista || []).filter(c => c && c.regras && !c.canceladoEm && Number.isFinite(quando(c.lutasEm)) && quando(c.lutasEm) < agora - 36e5)
      .map(c => ({ id: /^tc-/.test(String(c.id)) ? String(c.id) : 'tc-' + Number(c.id), nome: String(c.nome || ''), lutasEm: quando(c.lutasEm), inscritos: Number(c.inscritos) || 0, replays: c.replaysAbertos === true, campeao: String(c.campeao?.nick || c.campeao || ''), regras: tc.normalizarRegras(c.regras) }));
    const flags = {};
    for (const [id, nome] of ids) flags[id] = [sd.ehOutlandShowdown(id), sd.ehLendarioShowdown(id), sd.ehMegaShowdown(id), tc.especieNoTorneio({ speciesId: id }), ps.PASSIVA_POR_ESPECIE.get(id) || '', !!ps.ehOuTemMega?.({ pokeId: id, name: nome })]; // o 6º: é ou tem mega (03/12/2026: sem Rain Dance nem Recover de aliado)
    const matriz = {};
    for (const a of ha.TIPOS_ELEMENTAIS) { matriz[a] = {}; for (const d of ha.TIPOS_ELEMENTAIS) matriz[a][d] = te.efetividade(a, d, null, base.tabelaTipos || {}); }
    const K = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
    const lista = (eu.pokemons || []).filter(p => p.ivs && K.every(k => Number(p.ivs[k]) >= 1)).map(p => {
      const ref = rf.normalizarRefino(p.refino);
      return { id: p.id, sp: Number(p.speciesId), nome: p.nome || '', lv: Number(p.level) || 1, shiny: !!p.shiny, pot: Number(p.potencia) || 1, q: Number(p.quality ?? p.qualidade) || 1,
        ivs: Object.fromEntries(K.map(k => [k, Number(p.ivs[k])])), z: p.tmElemental || '', zf: p.tmFisico === true, aoe: !!(p.tmAoe ?? p.tm_aoe), ref, temRef: rf.temRefino(ref) };
    });
    const passivas = Object.fromEntries(Object.values(ps.PASSIVAS).map(p => [p.id, { ...p }]));
    return { nick: String(eu.nick || ''), torneios, passados, flags, matriz, lista, passivas, regras: { intervalo: ha.CD_GOLPE_MS, tetoSpeed: cg.SPEED_POTENCIAL_TETO_PCT } };
  };
  window.__pkmHuntDados = async () => {
    const eu = window.__pkmEu, base = window.__pkmHuntBase;
    if (!eu) return { erro: 'esperando o estado da conta (ela já entrou no jogo?)' };
    if (!base?.hunts?.length) return { erro: 'esperando a lista de hunts do jogo' };
    const [ha, cg, tm, te] = await Promise.all([import('/hunt-analyser.mjs'), import('/shared/cooldown-golpes.mjs'),
      import('/shared/tm-elemental.mjs'), import('/shared/tipo-efetividade.mjs')]);
    const agora = Date.now(), tb = base.tiposBoost || [];
    const bonus = ha.bonusLootPct(eu, agora, tb, Number(eu.evento?.farmPct) || 0);
    // 🎯 A Prey de hoje (13/12/2026): as cartelas completas e liberadas, como o jogo aplica (shared/prey.mjs: efeitosDoPrey).
    // Dano e Defensivo mexem na luta contra a espécie da cartela; Spawn põe +1 a +5 dela em cada onda, além da onda normal;
    // Capture Boost não muda XP nem ouro. Só nas hunts do Mapa (as desta lista)
    let prey = [], idAtual = id => id;
    const preyInfo = { cartelas: [], erro: '' }; // o que foi lido, para a janela dizer por que a Prey não entrou
    try {
      const [pr, ho] = await Promise.all([import('/shared/prey.mjs'), import('/shared/hoenn-numero-antigo.mjs')]);
      idAtual = id => ho.pokeIdAtual(Number(id)) ?? Number(id);
      const hoje = pr.preyDoMomento(eu.automation, agora + (window.__pkmOffset || 0)), n = pr.cartelasLiberadas(eu.automation);
      prey = pr.efeitosDoPrey(eu.automation, hoje.dia).map(e => ({ pk: Number(e.pk), bonus: e.bonus, est: e.est, valor: Number(e.valor) || 0 }));
      for (let i = 0; i < n; i++) {
        const c = hoje.cartelas[i];
        preyInfo.cartelas.push({ estado: !c || !c.bonus ? 'rolar' : c.pk == null ? 'escolher' : 'ok', bonus: c?.bonus || null, valor: c?.bonus ? pr.valorDoPrey(c.bonus, c.est) : 0 });
      }
    } catch (e) { preyInfo.erro = String(e?.message || e); }
    const hunts = [];
    for (const h of base.hunts) {
      if (!h || !Array.isArray(h.especies) || !h.especies.length || h.slug === 'centro_pokemon') continue;
      let md;
      try { md = ha.mediaPorKill(h, new Map(), bonus); } catch { continue; }
      const item = { slug: h.slug, nome: h.nome || h.name || h.slug, area: h.area || '', regiao: h.regiao || '', nivel: Number(h.nivel ?? h.level) || 0,
        especies: h.especies.map(e => [Number(e.pokeId), Number(e.pontos) || 1]), xp: md.xp, ouro: md.gold };
      const py = [];
      h.especies.forEach((e, i) => { for (const p of prey) if (idAtual(e.pokeId) === p.pk) { py.push({ i, bonus: p.bonus, valor: p.valor }); p.hunts = (p.hunts || 0) + 1; } });
      if (py.length) {
        item.prey = py;
        // A onda: os pontos de spawn somados, no máximo MAX_MOBS (killsPorHora do jogo); o Spawn vem por cima
        const P = h.especies.reduce((s, e) => s + (Number(e.pontos) || 1), 0) || 1, N = Math.min(ha.MAX_MOBS, P);
        const extra = h.especies.map((e, i) => py.filter(p => p.i === i && p.bonus === 'spawn').reduce((s, p) => s + p.valor, 0));
        if (extra.some(Boolean)) {
          const pts = h.especies.map((e, i) => (Number(e.pontos) || 1) * N / P + extra[i]);
          let m2 = null;
          try { m2 = ha.mediaPorKill({ ...h, especies: h.especies.map((e, i) => ({ ...e, pontos: pts[i] })) }, new Map(), bonus); } catch {}
          Object.assign(item, { onda: N, extras: extra.reduce((s, v) => s + v, 0), ptsPrey: pts, xpPrey: m2 ? m2.xp : md.xp, ouroPrey: m2 ? m2.gold : md.gold });
        }
      }
      hunts.push(item);
    }
    const T = ha.TIPOS_ELEMENTAIS, matriz = {};
    for (const a of T) { matriz[a] = {}; for (const d of T) matriz[a][d] = te.efetividade(a, d, null, base.tabelaTipos || {}); }
    // ✨ Shiny para vender (18/12/2026): a chance de shiny, a bola marcada (a Beast fica de fora: é só da Torre) e as
    // espécies que não seguem a captura pelo degrau da evolução (lendários e míticos)
    let captura = null;
    const cp = window.__pkmCaptura;
    if (cp?.regras && cp.chance > 0) {
      const cd = await import('/shared/captura-degrau.mjs').catch(() => null);
      const marc = (Array.isArray(eu.automation?.ballIds) ? eu.automation.ballIds : []).map(Number).filter(x => x !== 5);
      const b = cp.bolas.filter(x => marc.includes(x.id) && x.taxa > 0 && x.taxa < 255).sort((x, y) => y.taxa - x.taxa)[0] || cp.bolas.find(x => x.id === 4);
      if (cd?.capturaPeloDegrau && b?.taxa > 0) {
        const chaves = cd.chavesEmHunt(base.hunts), raros = new Set();
        for (const h of hunts) for (const e of h.especies) if (!cd.capturaPeloDegrau(e[0], chaves)) raros.add(e[0]);
        const g = cp.regras;
        captura = { chance: cp.chance, base: Number(g.base) || 0.0075, piso: Number(g.piso) || 0, teto: Number(g.teto) || 1, porDegrau: { ...(g.porDegrau || cd.FATOR_CAPTURA_DO_DEGRAU) }, raros: [...raros], bola: b.nome, taxa: b.taxa };
      }
    }
    const pk = (eu.pokemons || []).find(p => p.id === eu.activeId) || null;
    const r = window.__pkmRitmo;
    return {
      em: agora, nivel: Number(eu.level) || 0, huntSlug: eu.huntSlug || '', noCentro: !!eu.noCentro,
      sazonal: eu.diaSazonal?.tipo ? { tipo: String(eu.diaSazonal.tipo), fim: Number(eu.diaSazonal.fim) || 0,
        escudo: escudoDe(eu), alvo: Number(eu.loja?.medianaServidor) || 0 } : null,
      multTr: ha.multXpTreinador(eu, agora, tb), multPk: ha.multXpPokemon(eu, agora, tb), bonusLoot: bonus,
      amp: base.amp, multHp: base.multHp, multDano: base.multDano,
      regras: { onda: ha.MS_ONDA, maxMobs: ha.MAX_MOBS, intervalo: ha.CD_GOLPE_MS, desloc: ha.MS_DESLOC_MS, espera: ha.CD_MOVIMENTO_MEDIO_MS ?? 2000, tetoSpeed: cg.SPEED_POTENCIAL_TETO_PCT },
      captura, matriz, hunts, prey, preyInfo, medido: r ? { slug: r.slug, pk: r.pk, saz: r.saz, esc: !!r.esc, inicio: r.inicio, ultimo: r.ultimo, abates: r.abates, golpes: r.golpes, xpPk: r.xpPk, ouro: r.ouro } : null,
      ativo: pk && { id: pk.id, nome: pk.nome || '', speciesId: pk.speciesId, level: pk.level, shiny: !!pk.shiny, potencia: pk.potencia,
        quality: pk.quality ?? pk.qualidade, ivs: pk.ivs || null, stats: pk.stats || null, maxHp: pk.maxHp ?? null, tipos: pk.tipos || null,
        tmAoe: !!(pk.tmAoe ?? pk.tm_aoe), zmove: pk.tmElemental ? tm.golpeTmElemental(pk.tmElemental, pk.tmFisico) : null }
    };
  };
  // 🏆 Caça do Top Catch: a foto da conta para o main decidir (ver tcTick). A trava do combate é a MESMA que o jogo mostra
  // no "Ir para o Centro Pokemon" (o botão fica desligado, com a contagem); sem o botão à vista, vale o horário que o
  // servidor manda (centroLivreEm). A chave de cada espécie é a da Pokédex do jogo (shared/pokedex.mjs), a mesma do Top Catch.
  window.__pkmTc = async () => {
    const eu = window.__pkmEu, base = window.__pkmHuntBase;
    const con = window.__pkmSock?.readyState === 1;
    if (!eu || !base?.hunts?.length) return { con, pronto: false };
    const pdx = await import('/shared/pokedex.mjs').catch(() => null);
    const chave = id => String(pdx?.chavePokedex ? pdx.chavePokedex(id) : id);
    const agoraSrv = Date.now() + (window.__pkmOffset || 0);
    const vis = s => { const e = document.querySelector(s); return !!e && !e.classList.contains('hidden'); };
    const contaMs = s => { const n = parseFloat(String(document.querySelector(s)?.textContent || '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.ceil(n * 1000) : 1000; };
    let travaMs, travaDe;
    const ultra = document.documentElement.classList.contains('modo-ultra'); // 🔋 no ULTRA do jogo, os botões não se repintam
    if (ultra) { travaMs = eu.huntSlug && !eu.noCentro ? Math.max(0, (Number(eu.centroLivreEm) || 0) - agoraSrv) : 0; travaDe = 'servidor'; }
    else if (vis('#hunt-saida') && document.querySelector('#ir-centro')) { travaMs = document.querySelector('#ir-centro').disabled ? contaMs('#ir-centro-conta') : 0; travaDe = 'botão'; }
    else if (vis('#eco-ir-centro')) { travaMs = document.querySelector('#eco-ir-centro').disabled ? contaMs('#eco-ir-centro-conta') : 0; travaDe = 'botão'; }
    else { travaMs = eu.huntSlug && !eu.noCentro ? Math.max(0, (Number(eu.centroLivreEm) || 0) - agoraSrv) : 0; travaDe = 'servidor'; }
    const d = window.__pkmTcDados, semana = String(eu.topCatch?.s ?? '');
    const novas = (window.__pkmTcNovas || []).splice(0);
    const hunts = [];
    for (const h of base.hunts) {
      if (!h || !Array.isArray(h.especies) || !h.especies.length || h.slug === 'centro_pokemon') continue;
      hunts.push({ slug: h.slug, nome: h.nome || h.name || h.slug, regiao: h.regiao || '', nivel: Number(h.nivel ?? h.level) || 0,
        especies: h.especies.map(e => ({ id: Number(e.pokeId), chave: chave(e.pokeId), pontos: Number(e.pontos) || 1 })) });
    }
    return {
      con, pronto: true, nivel: Number(eu.level) || 0, huntSlug: eu.huntSlug || '', noCentro: !!eu.noCentro,
      ocupada: eu.boss?.arena ? 'boss' : eu.mistico ? 'místico' : eu.safari?.dentro ? 'safari' : eu.casa?.dentro ? 'casa' : eu.torre ? 'Torre' : '',
      travaMs, travaDe, trocaLivreMs: Math.max(0, (window.__pkmTrocaLivreEm || 0) - agoraSrv),
      tokens: eu.items && typeof eu.items === 'object' ? Number(eu.items[70000]) || 0 : null, centro: window.__pkmCentroEv || null, // Boss Tokens e a última ida ao Centro
      semana, dadosOk: !!d && !!semana && d.s === semana && !d.parcial, capturadas: d && d.s === semana ? d.e : [], novas,
      erro: window.__pkmErro || null, hunts
    };
  };
})();`;

// ---------- Sniper do Mercado (nas 4 contas, cada uma com a sua lista) ----------
// Os Termos do jogo (seção 5, AUTOMAÇÃO) permitem automação no Mercado desde que siga as mesmas
// regras de quem compra na mão, não burle as travas e retenções e não sobrecarregue o servidor.
// Desde 01/11/2026 (pedido do usuário: "uma lista separada para cada conta", "todas entram na disputa") cada conta
// tem a sua lista, o seu modo e o que já comprou, mas só UMA conta pergunta ao Mercado: a que OLHA (a Conta 1; se
// ela cair, a primeira conectada). Os anúncios são os mesmos para todo mundo, e 4 contas perguntando seriam 4 vezes
// mais pedidos ao servidor pela mesma informação. Ela pergunta pela lista das 4 juntas, sem repetir, e o app repassa
// a cada conta o que pode servir a ela (ver sniperRepassar); cada conta pede a compra pelo PRÓPRIO socket. Quando
// duas contas querem o mesmo anúncio, as duas pedem e entram no sorteio (os Termos permitem até 4 contas por pessoa,
// e cada pedido tem a mesma chance). Medido em 01/11 (scratchpad\app-teste12, pior caso: cada resposta com todos os
// anúncios do item): +0,15% de um núcleo e +5 a 7 MB por conta com Sniper.
// Então este sniper:
//   - pergunta os anúncios de cada item da lista no máximo a cada `intervalo` s (padrão 15 s);
//   - anúncio RETIDO: espera o `compravelEm` (relógio do servidor) e pede logo depois. Os pedidos
//     dos 3 primeiros segundos vão para o SORTEIO do jogo (um por jogador, mesma chance) — o sniper
//     só garante estar lá na hora, como quem fica de olho na tela;
//   - anúncio já livre: pede na hora (aí leva quem pedir primeiro, a regra normal);
//   - nunca acima do preço máximo por unidade, nunca além da quantidade definida;
//   - em SIMULAÇÃO só anota o que compraria.
// Pede pelo socket do próprio jogo (`__pkmEnviar`, ver WS_ESCUTA): as respostas também passam pela
// tela do jogo, que as ignora quando não é o item que ela está mostrando.
// Pedido-e-resposta pelo socket do jogo, para os monitores (preços de itens e de pokemon):
// manda `msg` e espera a primeira resposta com `"aba":"<aba>"` (e o mesmo `seq`, se vier um).
// `__pkmMercadoAberto` diz se a pessoa está com o Mercado aberto nesta conta: as respostas de grade
// e de vitrine passam pela tela do jogo, e chegar uma no meio trocaria a página que ela está vendo.
const PEDIR_SCRIPT = `(() => {
  if (window.__pkmPedir) return;
  window.__pkmMercadoAberto = () => !!document.querySelector('#cm-lista')?.offsetParent;
  window.__pkmPedir = (msg, aba, ms = 12000) => new Promise(res => {
    const s = window.__pkmSock;
    if (!s || s.readyState !== 1) return res({ erro: 'sem conexão com o jogo' });
    const fim = setTimeout(() => { s.removeEventListener('message', f); res({ erro: 'sem resposta' }); }, ms);
    function f(ev) {
      const d = ev.data;
      if (typeof d !== 'string' || d.indexOf('"aba":"' + aba + '"') < 0) return;
      try {
        const m = JSON.parse(d);
        if (m.t !== 'market' || m.aba !== aba || (msg.seq != null && m.seq != null && m.seq !== msg.seq)) return;
        clearTimeout(fim); s.removeEventListener('message', f); res(m);
      } catch {}
    }
    s.addEventListener('message', f);
    if (!window.__pkmEnviar(msg)) { clearTimeout(fim); s.removeEventListener('message', f); res({ erro: 'sem conexão com o jogo' }); }
  });
})();`;

const SNIPER_CONTA = 0; // a conta que olha o Mercado quando está conectada
// Na página de cada conta: `cfg.alvos` são os alvos DESTA conta; `olheiro` diz se é ela quem pergunta ao Mercado, e
// `consultas` é o que ela pergunta (os alvos das 4 contas juntos, ver sniperConsultas)
const SNIPER_SCRIPT = `(() => {
  if (window.__pkmSniper) return;
  const S = window.__pkmSniper = {
    cfg: { alvos: [], simular: true, intervalo: 30, olheiro: false, consultas: [] },
    comprados: {}, log: [], nomes: {}, ultimaVista: {}, pendentes: {}, agendados: {}, tentados: {}, repasse: [],
    gasto: { dia: '', gold: 0, orb: 0 }
  };
  // Teto de gasto por dia (20/11/2026, pedido do dono): por conta e por moeda (\`tetoDia\`: { gold, orb }, 0 = sem teto).
  // Conta o que COMPROU hoje (dia do PC) mais o que está pedido e sem resposta; o pedido que estouraria o teto não sai
  // (o de item sai com a quantidade que cabe). O gasto do dia vai para o app (S.estado) e volta na config depois de
  // recarregar a página, e zera sozinho na virada do dia.
  // Esconder o sorteio (02/12/2026, pedido do dono): só a janela dos anúncios que o Sniper pediu some, por CSS; o pedido
  // e o resultado não mudam. Com ela aberta o jogo não mostra o aviso de compra, então quem ganha vê um aviso nosso.
  const escondidos = [];
  const pintarEscondidos = () => {
    let el = document.getElementById('pkm-smk');
    if (!el) { el = document.createElement('style'); el.id = 'pkm-smk'; document.documentElement.appendChild(el); }
    el.textContent = S.cfg.esconderSorteio === false ? '' : escondidos.map(id => '.smk-janela[data-id="' + id + '"]').join(',') + (escondidos.length ? '{display:none!important}' : '');
  };
  const esconder = id => { id = Number(id); if (!(id > 0) || escondidos.includes(id)) return; escondidos.push(id); if (escondidos.length > 60) escondidos.shift(); pintarEscondidos(); };
  const avisarGanhou = txt => {
    const el = document.createElement('div');
    el.textContent = '🎯 Sniper ganhou: ' + txt;
    el.style.cssText = 'position:fixed;left:50%;bottom:70px;transform:translateX(-50%);z-index:99999;background:#14361f;color:#b7f5c6;border:1px solid #2f8f4e;border-radius:8px;padding:8px 14px;font:600 13px system-ui;pointer-events:none';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 6000);
  };
  const hoje = () => new Date().toLocaleDateString('sv');
  const gastoHoje = m => (S.gasto.dia === hoje() ? Number(S.gasto[m]) || 0 : 0);
  const reservado = m => Object.values(S.pendentes).filter(p => p.alvo.moeda === m).reduce((t, p) => t + (p.valor || 0), 0);
  const tetoDe = m => Math.max(0, Number(S.cfg.tetoDia?.[m]) || 0);
  const agora = () => Date.now() + (window.__pkmOffset || 0);
  // Alvo de ITEM: item:moeda (como sempre foi). Alvo de POKEMON: pk:<uid> (cada alvo conta à parte)
  const ehPk = a => a.tipo === 'pokemon';
  const chave = a => (ehPk(a) ? 'pk:' + a.uid : a.itemId + ':' + a.moeda);
  // O nome como a tela do jogo mostra. O items.json só traz os itens do jogo base; os "nossos" (de 70000 para cima:
  // fragmentos, tickets, ovos...) vêm do catálogo do Mercado em inglês ("Bicycle Fragment"), e a tela do jogo os traduz
  // pelo dicionário dela (/i18n.mjs). Aqui, o mesmo dicionário: o nome em inglês acha a chave, e a chave dá o nome no
  // idioma do jogo ("Fragmento de Bicicleta"). Antes, sem o catálogo, esses itens ficavam "item 70013" (01/11/2026).
  const nome = id => { const n = S.nomes[id] || window.__pkmCatalogo?.[id]; return (n && S.traduzir?.(n)) || n || ('item ' + id); };
  const nomeAlvo = a => (ehPk(a) ? (a.nome || 'Qualquer pokémon') : nome(a.itemId));
  const moedaTxt = m => (m === 'gold' ? 'coins' : 'gemas');
  const reg = txt => { S.log.push({ em: Date.now(), txt }); if (S.log.length > 300) S.log.splice(0, S.log.length - 300); };
  // O mesmo anúncio (mesmo preço e quantidade) entra no registro uma vez só a cada 6 h. Em 12/11/2026 a simulação
  // regravou "compraria" a cada 20 s para cada anúncio: 116 mil linhas num dia, e o sniper.log chegou a 34 MB.
  const regUmaVez = (marca, txt) => { const a = (S.avisados ??= {}); if (a[marca]) return; a[marca] = Date.now(); reg(txt); };
  fetch('/assets/items.json').then(r => r.json()).then(j => { for (const i of (j.items || j)) S.nomes[i.id] = i.name; }).catch(() => {});
  import('/i18n.mjs').then(m => {
    const chaves = new Map();
    for (const [k, v] of Object.entries(m._dicionarios?.en || {})) {
      if ((k.startsWith('item.') || k.startsWith('caixas.nome.')) && typeof v === 'string') chaves.set(v.toLowerCase(), k);
    }
    S.traduzir = n => { const k = chaves.get(String(n).toLowerCase()); const tr = k ? m.t(k) : null; return tr && tr !== k ? tr : null; };
  }).catch(() => {});

  const ativos = () => S.cfg.alvos.filter(a => a.ativo && !(a.qtdMax > 0 && (S.comprados[chave(a)] || 0) >= a.qtdMax));
  const mercadoAberto = () => !!document.querySelector('#cm-lista')?.offsetParent;

  // Os filtros do alvo de pokemon que o servidor aceita no market.listar (as faixas do Mercado)
  const filtrosServidor = a => {
    const f = a.filtros || {}, out = {};
    for (const [k, c] of [['notaMin', 'notaMin'], ['nivelMin', 'nivelMin'], ['ivMin', 'ivMin'], ['qualidadeMin', 'qualidadeMin'], ['potenciaMin', 'potenciaMin']]) {
      if (f[k] != null && f[k] !== '') out[c] = f[k];
    }
    if (f.shiny === 'so') out.soShiny = true;
    return out;
  };
  // ...e a conferência completa de um anúncio contra o alvo, feita aqui antes de pedir
  const servePk = (a, l) => {
    const fi = l.ficha || {}, f = a.filtros || {};
    if (l.tipo !== 'pokemon' || l.moeda !== a.moeda) return false;
    if (a.especie && fi.speciesId !== a.especie) return false;
    const preco = Number(l.preco);
    if (!(preco > 0) || preco > a.precoMax) return false;
    if (f.notaMin != null && f.notaMin !== '' && !((fi.nota ?? -1) >= f.notaMin - 1e-9)) return false;
    if (f.nivelMin != null && f.nivelMin !== '' && !((fi.level ?? 0) >= f.nivelMin)) return false;
    if (f.ivMin != null && f.ivMin !== '' && !((fi.ivTotal ?? 0) >= f.ivMin)) return false;
    if (f.qualidadeMin != null && f.qualidadeMin !== '' && !((fi.quality ?? 0) >= f.qualidadeMin - 1e-9)) return false;
    if (f.potenciaMin != null && f.potenciaMin !== '' && !((fi.potencia ?? 0) >= f.potenciaMin)) return false;
    if (f.shiny === 'so' && !fi.shiny) return false;
    if (f.shiny === 'nao' && fi.shiny) return false;
    return true;
  };

  // Uma consulta por vez, em rodízio: cada uma é perguntada a cada \`intervalo\` s, com no mínimo 2 s entre pedidos.
  // Só a conta que OLHA pergunta. A de pokemon espera enquanto o Mercado estiver aberto na tela dela (a resposta
  // trocaria a página que a pessoa está vendo).
  let vez = 0, relogio = null, ultimoPedido = 0;
  function rodar() {
    clearTimeout(relogio);
    const lista = S.cfg.olheiro ? S.cfg.consultas : [];
    const passo = Math.max(20, Number(S.cfg.intervalo) || 30) * 1000 / Math.max(1, lista.length);
    if (lista.length) {
      const a = lista[vez++ % lista.length];
      ultimoPedido = Date.now();
      if (!ehPk(a)) window.__pkmEnviar?.({ t: 'market.item', itemId: a.itemId, moeda: a.moeda });
      else if (!mercadoAberto()) {
        window.__pkmEnviar?.({ t: 'market.listar', tipo: 'pokemon', moeda: a.moeda, busca: '', ordem: 'baratos', criterios: [], elementos: [], pagina: 0, especieId: a.especie || 0, ...filtrosServidor(a) });
        S.pausadoMercado = false;
      } else S.pausadoMercado = true;
    } else S.pausadoMercado = false;
    // Anúncio tentado há mais de 20 s já pode ser tentado de novo: não precisa mais da marca
    for (const id in S.tentados) if (Date.now() - S.tentados[id] > 20000) delete S.tentados[id];
    if (S.avisados) for (const k in S.avisados) if (Date.now() - S.avisados[k] > 6 * 3600e3) delete S.avisados[k];
    relogio = setTimeout(rodar, Math.max(4000, passo));
  }

  S.config = (cfg, comprados, zerar, gasto) => {
    S.cfg = cfg;
    pintarEscondidos();
    if (gasto && gasto.dia === hoje()) {
      if (S.gasto.dia !== hoje()) S.gasto = { dia: hoje(), gold: 0, orb: 0 };
      for (const m of ['gold', 'orb']) S.gasto[m] = Math.max(Number(S.gasto[m]) || 0, Number(gasto[m]) || 0);
    }
    // O que já comprou só cresce: o app manda o que tinha guardado (para a página que acabou de abrir) e a página
    // fica com o maior; o "Zerar comprados" troca de vez. (A cópia do app tem até 30 s de atraso.)
    if (zerar) S.comprados = { ...(comprados || {}) };
    else for (const [k, v] of Object.entries(comprados || {})) if (!(S.comprados[k] >= v)) S.comprados[k] = v;
    // Agendamento de alvo que saiu da lista, foi desligado ou ficou com teto abaixo do anúncio cai; os outros ficam
    // (a config chega de novo quando qualquer conta muda a lista dela)
    for (const id in S.agendados) {
      const x = S.agendados[id], a = S.cfg.alvos.find(b => chave(b) === chave(x.alvo));
      if (a && a.ativo && Number(x.l.preco) <= a.precoMax) { x.alvo = a; continue; }
      clearTimeout(x.t);
      delete S.agendados[id];
    }
    // Sem pedido a mais: a próxima consulta respeita os 2 s desde a última
    clearTimeout(relogio);
    relogio = setTimeout(rodar, Math.max(0, 4000 - (Date.now() - ultimoPedido)));
  };

  // A conta que olha guarda para as outras (o app vem buscar, ver sniperRepassar) o que pode servir a elas: do item,
  // os anúncios até o maior teto entre as contas, com o menor preço e quantos anúncios havia; da vitrine de pokemon,
  // as fichas. O aviso pelo console faz o app buscar na hora; ele também confere a cada 5 s.
  const repassar = m => {
    S.repasse.push(m);
    if (S.repasse.length > 50) S.repasse.splice(0, S.repasse.length - 50);
    console.debug('__pkmSnRepasse');
  };
  S.tirarRepasse = () => S.repasse.splice(0);
  // O que a conta que olha repassou, conferido contra a lista DESTA conta
  S.receber = lista => { for (const m of lista || []) { if (m.aba === 'item') S.aoItem(m, true); else if (m.aba === 'vitrine') S.aoVitrine(m, true); } };

  // Resposta de item do próprio socket (do Sniper ou da tela do jogo) ou repassada (\`deFora\`: já vem com o menor
  // preço e quantos anúncios havia, e só com os que podem servir)
  S.aoItem = (m, deFora) => {
    const alvo = S.cfg.alvos.find(a => !ehPk(a) && a.ativo && a.itemId === Number(m.itemId) && a.moeda === m.moeda);
    const linhas = Array.isArray(m.linhas) ? m.linhas : [];
    const menor = deFora ? m.menor : linhas.reduce((x, l) => Math.min(x, Number(l.preco) || Infinity), Infinity);
    S.ultimaVista[m.itemId + ':' + m.moeda] = { em: deFora ? m.em : Date.now(), menor: isFinite(menor) ? menor : null, qtd: deFora ? m.qtd : linhas.length };
    const c = !deFora && S.cfg.olheiro ? S.cfg.consultas.find(x => !ehPk(x) && x.repassar && x.itemId === Number(m.itemId) && x.moeda === m.moeda) : null;
    if (c) repassar({ aba: 'item', itemId: Number(m.itemId), moeda: m.moeda, em: Date.now(), menor: isFinite(menor) ? menor : null, qtd: linhas.length, linhas: linhas.filter(l => Number(l.preco) > 0 && Number(l.preco) <= c.teto) });
    if (!alvo) return;
    for (const l of linhas) {
      const preco = Number(l.preco);
      if (!(preco > 0) || preco > alvo.precoMax) continue;
      planejar(alvo, l);
    }
  };

  // Qualquer vitrine de pokemon que passar (do sniper ou da própria tela do jogo) é conferida contra
  // TODOS os alvos de pokemon: cada anúncio só é pedido se bater com algum alvo
  S.aoVitrine = (m, deFora) => {
    const linhas = Array.isArray(m.linhas) ? m.linhas : [];
    if (!deFora && S.cfg.olheiro && S.cfg.consultas.some(x => ehPk(x) && x.repassar)) repassar({ aba: 'vitrine', em: Date.now(), linhas });
    for (const a of ativos().filter(ehPk)) {
      const servem = linhas.filter(l => servePk(a, l));
      const menor = linhas.filter(l => l.moeda === a.moeda && (!a.especie || l.ficha?.speciesId === a.especie)).reduce((x, l) => Math.min(x, Number(l.preco) || Infinity), Infinity);
      if (isFinite(menor)) S.ultimaVista[chave(a)] = { em: Date.now(), menor, qtd: linhas.length };
      for (const l of servem) planejar(a, l);
    }
  };

  function quantoFalta(alvo) {
    return alvo.qtdMax > 0 ? alvo.qtdMax - (S.comprados[chave(alvo)] || 0) - Object.values(S.pendentes).filter(p => chave(p.alvo) === chave(alvo)).reduce((s, p) => s + p.qtd, 0) : Infinity;
  }

  const descrever = (alvo, l, q) => {
    if (!ehPk(alvo)) return nome(alvo.itemId) + ' ' + q + 'x a ' + l.preco + ' ' + moedaTxt(alvo.moeda) + ' (de ' + (l.vendedor || '?') + ')';
    const f = l.ficha || {};
    return (f.shiny ? 'Shiny ' : '') + (f.nome || 'pokémon') + ' Nv ' + (f.level ?? '?') + ' N' + (f.nota != null ? Number(f.nota).toFixed(2) : '?') + ' IV ' + (f.ivTotal ?? '?') + ' P' + (f.potencia ?? '?') + ' a ' + l.preco + ' ' + moedaTxt(alvo.moeda) + ' (de ' + (l.vendedor || '?') + ') [alvo: ' + nomeAlvo(alvo) + ']';
  };

  function planejar(alvo, l) {
    const id = l.id;
    if (S.agendados[id] || S.pendentes[id]) return;
    if (S.tentados[id] && Date.now() - S.tentados[id] < 20000) return; // não insiste no mesmo anúncio
    const q = ehPk(alvo) ? Math.min(1, quantoFalta(alvo)) : Math.min(Number(l.qtd) || 1, quantoFalta(alvo));
    if (!(q > 0)) return;
    const espera = (Number(l.compravelEm) || 0) - agora();
    if (espera > 0) {
      // Retido: pede 300 ms depois de liberar, dentro dos 3 s do sorteio (com o alvo como estiver na hora)
      S.agendados[id] = { t: setTimeout(() => { const x = S.agendados[id]; delete S.agendados[id]; if (x) pedir(x.alvo, l, q); }, espera + 300), alvo, l };
      regUmaVez('ag|' + id + '|' + l.preco + '|' + q, 'agendado: ' + descrever(alvo, l, q) + ', libera em ' + Math.ceil(espera / 1000) + ' s');
    } else pedir(alvo, l, q);
  }

  function pedir(alvo, l, q) {
    q = Math.min(q, quantoFalta(alvo));
    if (!(q > 0) || !alvo.ativo) return;
    const teto = tetoDe(alvo.moeda), preco = Number(l.preco) || 0;
    if (teto > 0) {
      const livre = teto - gastoHoje(alvo.moeda) - reservado(alvo.moeda);
      const cabe = preco > 0 ? Math.floor(livre / preco) : 0;
      if (cabe < q) {
        if (cabe < 1 || ehPk(alvo)) {
          regUmaVez('teto|' + hoje() + '|' + alvo.moeda + '|' + l.id, 'teto do dia: não comprei ' + descrever(alvo, l, q) + ' (gasto hoje ' + gastoHoje(alvo.moeda) + ' de ' + teto + ' ' + moedaTxt(alvo.moeda) + ')');
          return;
        }
        q = cabe;
      }
    }
    S.tentados[l.id] = Date.now();
    const desc = descrever(alvo, l, q);
    if (S.cfg.simular) { regUmaVez('si|' + l.id + '|' + l.preco + '|' + q, '[simulação] compraria ' + desc); return; }
    esconder(l.id);
    const ok = window.__pkmEnviar?.({ t: 'market.comprar', id: l.id, qtd: q, preco: l.preco, moeda: alvo.moeda, sorteioUi: 1 });
    if (!ok) { reg('sem conexão com o jogo, não pedi ' + desc); return; }
    S.pendentes[l.id] = { alvo, qtd: q, em: Date.now(), desc, preco, valor: preco * q };
    setTimeout(() => { delete S.pendentes[l.id]; }, 30000); // sem resposta em 30 s, libera a cota
    reg('pedido: ' + desc);
  }

  S.aoEvento = e => {
    const p = S.pendentes[e.id];
    if (e.k === 'marketComprado' && p) {
      const q = ehPk(p.alvo) ? 1 : (Number(e.qtd) || p.qtd);
      S.comprados[chave(p.alvo)] = (S.comprados[chave(p.alvo)] || 0) + q;
      if (S.gasto.dia !== hoje()) S.gasto = { dia: hoje(), gold: 0, orb: 0 };
      S.gasto[p.alvo.moeda] = (Number(S.gasto[p.alvo.moeda]) || 0) + (p.preco || 0) * q;
      delete S.pendentes[e.id];
      reg('COMPROU ' + p.desc + (e.sorteio ? ' (ganhou o sorteio)' : ''));
      if (e.sorteio && S.cfg.esconderSorteio !== false) avisarGanhou(p.desc);
    } else if (e.k === 'mktSorteio' && p && (e.fase === 'fim' || e.fim)) {
      // O fim do sorteio (sorteio-janela.mjs do jogo): \`ok\` = levou (o marketComprado conta), \`perdeu\` = outro levou;
      // sem os dois, o pedido não passou (\`msg\` diz por quê). Até 01/11/2026 isto lia campos que não existem e anotava
      // "não levou" também quando levou.
      if (e.perdeu) reg('sorteio: não levou desta vez (não paga nada) — ' + p.desc);
      else if (!e.ok) reg('sorteio: o pedido não passou' + (e.msg ? ' (' + e.msg + ')' : '') + ' — ' + p.desc);
      if (!e.ok) delete S.pendentes[e.id]; // não levou: a quantidade volta a valer para outros anúncios
    }
  };

  S.estado = () => ({
    comprados: S.comprados, gasto: S.gasto.dia === hoje() ? S.gasto : { dia: hoje(), gold: 0, orb: 0 }, log: S.log.slice(-60), pausadoMercado: !!S.pausadoMercado, olheiro: !!S.cfg.olheiro,
    agendados: Object.values(S.agendados).map(x => ({ item: ehPk(x.alvo) ? (x.l.ficha?.nome || nomeAlvo(x.alvo)) : nome(x.alvo.itemId), preco: x.l.preco, libera: x.l.compravelEm })),
    ultimoItem: window.__pkmUltimoItem ? { ...window.__pkmUltimoItem, nome: nome(window.__pkmUltimoItem.itemId) } : null,
    nomesAlvos: Object.fromEntries(S.cfg.alvos.filter(a => !ehPk(a)).map(a => [a.itemId, nome(a.itemId)])),
    ultimaVista: S.ultimaVista, conectado: window.__pkmSock?.readyState === 1
  });
})();`;

// Config do sniper (salva na config do app) e o que ele já comprou, por item:moeda
// Config do sniper (salva na config do app): o intervalo vale para todas; cada conta tem a lista, o modo e o que já
// comprou (por item:moeda, ou pk:<uid>)
const sniperCfg = () => {
  const s = (cfg.sniper ??= { intervalo: 30 });
  // Até 01/11/2026 o Sniper era só da Conta 1: a lista, o modo e o que ela comprou viram os da Conta 1
  if (!Array.isArray(s.contas)) {
    s.contas = [{ alvos: s.alvos ?? [], simular: s.simular ?? true, comprados: s.comprados ?? {} }];
    delete s.alvos; delete s.simular; delete s.comprados;
    for (let i = 1; i < TOTAL; i++) s.contas[i] = { alvos: [], simular: true, comprados: {} };
    s.intervalo ??= 30;
    saveCfg();
  }
  for (let i = 0; i < TOTAL; i++) s.contas[i] ??= { alvos: [], simular: true, comprados: {} };
  return s;
};

// O executeJavaScript espera a página terminar de carregar: uma conta presa carregando não pode parar o Sniper das outras
const sniperJs = (wc, codigo, ms = 5000) => Promise.race([wc.executeJavaScript(codigo).catch(() => null), new Promise(r => setTimeout(() => r(null), ms))]);

// O que a conta que olha pergunta: os alvos ligados (e ainda por completar) das 4 contas, sem repetir, cada um com o
// maior preço máximo entre elas (até onde vale repassar) e se alguma OUTRA conta precisa do repasse
let sniperOlheiro = SNIPER_CONTA;
function sniperConsultas() {
  const m = new Map();
  sniperCfg().contas.forEach((c, i) => {
    for (const a of c.alvos) {
      const pk = a.tipo === 'pokemon';
      if (!a.ativo || (a.qtdMax > 0 && (c.comprados?.[pk ? 'pk:' + a.uid : a.itemId + ':' + a.moeda] || 0) >= a.qtdMax)) continue;
      const k = pk ? JSON.stringify([a.moeda, a.especie || 0, a.filtros || {}]) : a.itemId + ':' + a.moeda;
      const x = m.get(k) ?? (pk ? { tipo: 'pokemon', moeda: a.moeda, especie: a.especie || 0, filtros: a.filtros || {}, teto: 0 } : { tipo: 'item', itemId: a.itemId, moeda: a.moeda, teto: 0 });
      x.teto = Math.max(x.teto, a.precoMax);
      if (i !== sniperOlheiro) x.repassar = true;
      m.set(k, x);
    }
  });
  // A vitrine de pokemon serve a TODOS os alvos de pokemon: repassa se outra conta tiver algum
  const pkFora = sniperCfg().contas.some((c, i) => i !== sniperOlheiro && c.alvos.some(a => a.ativo && a.tipo === 'pokemon'));
  return [...m.values()].map(x => (x.tipo === 'pokemon' ? { ...x, repassar: pkFora } : x));
}

// Manda a cada página a lista dela (e à que olha, também as consultas). `so` = só aquela conta e a que olha (a lista
// das consultas muda quando qualquer conta muda a dela); `zerar` = o "Zerar comprados" daquela conta.
let sniperConsultasEnviadas = '';
function sniperEnviarConfig(so = null, zerar = false) {
  const s = sniperCfg(), consultas = sniperConsultas();
  sniperConsultasEnviadas = JSON.stringify(consultas);
  views.forEach((v, i) => {
    const wc = v?.webContents;
    if (!wc || wc.isDestroyed() || (so != null && i !== so && i !== sniperOlheiro)) return;
    const c = s.contas[i], olheiro = i === sniperOlheiro;
    const conf = { alvos: c.alvos, simular: c.simular, intervalo: s.intervalo, olheiro, consultas: olheiro ? consultas : [], tetoDia: c.tetoDia || { gold: 0, orb: 0 }, esconderSorteio: s.esconderSorteio !== false };
    wc.executeJavaScript(`window.__pkmSniper?.config(${JSON.stringify(conf)}, ${JSON.stringify(c.comprados || {})}, ${zerar && i === so}, ${JSON.stringify(c.gasto || null)})`).catch(() => {});
  });
}

// Leva às outras contas o que a que olha viu, só o que pode servir a cada uma: o item que está na lista dela, ou a
// vitrine se ela tiver alvo de pokemon. A página avisa pelo console (ver createGameView); a cada 5 s o app confere
// também, para o caso de o aviso falhar.
let sniperRepassando = false, sniperRepassarDeNovo = false;
async function sniperRepassar() {
  if (sniperRepassando) { sniperRepassarDeNovo = true; return; }
  sniperRepassando = true;
  try {
    do {
      sniperRepassarDeNovo = false;
      const o = sniperOlheiro, wc = views[o]?.webContents;
      if (!wc || wc.isDestroyed()) break;
      const lote = (await sniperJs(wc, 'window.__pkmSniper?.tirarRepasse?.() ?? []')) || [];
      if (!lote.length) continue;
      const s = sniperCfg();
      views.forEach((v, j) => {
        const dest = v?.webContents;
        if (j === o || !dest || dest.isDestroyed()) return;
        const alvos = s.contas[j].alvos.filter(a => a.ativo);
        const serve = lote.filter(m => (m.aba === 'vitrine' ? alvos.some(a => a.tipo === 'pokemon') : alvos.some(a => a.tipo !== 'pokemon' && a.itemId === m.itemId && a.moeda === m.moeda)));
        if (serve.length) dest.executeJavaScript(`window.__pkmSniper?.receber(${JSON.stringify(serve)})`).catch(() => {});
      });
    } while (sniperRepassarDeNovo);
  } finally { sniperRepassando = false; }
}
const sniperOutrasComAlvo = () => sniperCfg().contas.some((c, i) => i !== sniperOlheiro && c.alvos.some(a => a.ativo));

// Quem olha o Mercado: a Conta 1; se ela ficar 2 leituras seguidas sem conexão, a primeira conectada; quando a Conta 1
// volta, volta para ela
const sniperSemConexao = Array(TOTAL).fill(0);
function sniperEscolherOlheiro(sts) {
  sts.forEach((st, i) => { sniperSemConexao[i] = st?.conectado ? 0 : sniperSemConexao[i] + 1; });
  let novo = sniperOlheiro;
  if (sniperOlheiro !== SNIPER_CONTA && !sniperSemConexao[SNIPER_CONTA]) novo = SNIPER_CONTA;
  else if (sniperSemConexao[sniperOlheiro] >= 2) {
    const ligada = sniperSemConexao.findIndex(n => n === 0);
    if (ligada >= 0) novo = ligada;
  }
  if (novo === sniperOlheiro) return;
  const antes = sniperOlheiro;
  sniperOlheiro = novo;
  appLog(`sniper: quem olha o Mercado agora é a ${cfg.names[novo]} (${novo === SNIPER_CONTA ? 'ela voltou' : `a ${cfg.names[antes]} está sem conexão`})`);
  sniperEnviarConfig(antes);
}

// Lê o estado do sniper nas 4 páginas: guarda o que cada conta comprou, grava o registro novo no sniper.log
// e manda para a janela do sniper (se aberta). A cada 3 s com a janela aberta, 30 s sem ela.
let sniperUltimoLog = Array(TOTAL).fill(0), sniperWin = null, sniperTimer = null;
async function sniperLer() {
  const s = sniperCfg();
  const sts = await Promise.all(views.map(v => {
    const wc = v?.webContents;
    return wc && !wc.isDestroyed() ? sniperJs(wc, 'window.__pkmSniper?.estado() ?? null') : null;
  }));
  let mudou = false;
  const registro = [];
  sts.forEach((st, i) => {
    if (!st) return;
    const c = s.contas[i];
    if (JSON.stringify(st.comprados) !== JSON.stringify(c.comprados)) { c.comprados = st.comprados; mudou = true; }
    if (st.gasto && JSON.stringify(st.gasto) !== JSON.stringify(c.gasto)) { c.gasto = st.gasto; mudou = true; }
    // O alvo guardado com o nome provisório ("item 70013", de quando o Sniper não sabia o nome dos itens fora do
    // items.json) fica com o nome que o jogo mostra
    for (const a of c.alvos) {
      const n = st.nomesAlvos?.[a.itemId];
      if (a.tipo !== 'pokemon' && n && !/^item \d+$/.test(n) && (!a.nome || /^item \d+$/.test(a.nome))) { a.nome = n; mudou = true; }
    }
    const novos = (st.log || []).filter(l => l.em > sniperUltimoLog[i]);
    if (novos.length) {
      sniperUltimoLog[i] = novos[novos.length - 1].em;
      for (const l of novos) registro.push({ em: l.em, txt: `[${cfg.names[i]}] ${l.txt}` });
    }
  });
  if (mudou) saveCfg();
  if (registro.length) {
    registro.sort((a, b) => a.em - b.em);
    for (const l of registro) if (/\bCOMPROU\b/.test(l.txt)) dcAviso('sniper', '🎯 O Sniper comprou', l.txt);
    registroComLimite(path.join(app.getPath('userData'), 'sniper.log'));
    try { fs.appendFileSync(path.join(app.getPath('userData'), 'sniper.log'), registro.map(l => `${new Date(l.em).toLocaleString('pt-BR')}  ${l.txt}`).join('\n') + '\n'); } catch {}
  }
  sniperEscolherOlheiro(sts);
  // Alvo que completou sai das consultas de quem olha
  if (JSON.stringify(sniperConsultas()) !== sniperConsultasEnviadas) sniperEnviarConfig(sniperOlheiro);
  // As espécies conhecidas (do Monitor de Pokémons) para escolher no alvo de pokemon; o catálogo dos itens, só quando muda
  if (sniperWin && !sniperWin.isDestroyed()) {
    const sig = sniperCatalogoSig(), catalogo = sig !== sniperCatEnviado ? await sniperCatalogo() : undefined;
    if (catalogo) sniperCatEnviado = sig;
    if (sniperWin && !sniperWin.isDestroyed()) sniperWin.webContents.send('snstate', { cfg: s, sts, nomes: cfg.names, olheiro: sniperOlheiro, consultas: sniperConsultas().length, especies: pkmLer().especies, catalogo, lendoPrecos: precoColetando });
  }
  clearTimeout(sniperTimer);
  sniperTimer = setTimeout(sniperLer, sniperWin && !sniperWin.isDestroyed() ? 3000 : 30000);
}

// 🎯 O catálogo do Sniper (21/12/2026, pedido do dono: "a lista de todos os itens já prontos, com marcadores do preço médio
// atual e o mais barato no momento"). Sai do resumo do Mercado que o Monitor de Preços já pede a cada `verificarMin`
// (market.itens: UMA consulta para todos os itens), então o servidor não recebe nenhum pedido a mais. Vão junto o nome e o
// desenho como o jogo mostra e, do diário, os 14 últimos dias de cada item: o mais barato na última leitura do dia e a média
// de venda. Os itens do catálogo do Mercado sem anúncio e sem venda entram também, sem preço. A janela só recebe quando muda.
let sniperCatEnviado = '';
const sniperCatalogoSig = () => `${precosLer().atual?.em || 0}|${Object.keys(itensJogoLer().icones).length}|${Object.keys(precosLer().diario || {}).length}`;
async function sniperCatalogo() {
  const p = precosLer(), g = itensJogoLer(), at = p.atual?.itens || {};
  const wc = views[PRECO_CONTA]?.webContents;
  const cat = wc && !wc.isDestroyed() ? await sniperJs(wc, 'window.__pkmCatalogo ?? null', 3000) : null;
  const ids = [...new Set([...Object.keys(at), ...Object.keys(cat && typeof cat === 'object' ? cat : {})])].filter(id => Number(id) > 0);
  const dias = Object.keys(p.diario || {}).sort().slice(-14);
  return {
    em: p.atual?.em || 0,
    proxima: precoUltimaVerificacao ? precoUltimaVerificacao + precoOpcoes().verificarMin * 60000 : 0,
    dias,
    itens: ids.map(id => ({
      id: Number(id), nome: g.rotulos[id] || p.nomes[id] || cat?.[id] || 'item ' + id, ingles: p.nomes[id] || cat?.[id] || '',
      ico: /^data:image\//.test(g.icones[id]?.d || '') ? g.icones[id].d : '', l: at[id] || null,
      // Cada dia: [mais barato em gemas, em coins, média de venda em gemas, em coins] (colunas do diário: 1, 5, 8 e 10)
      h: dias.map(d => { const x = p.diario[d]?.[id]; return x ? [x[1], x[5], x[8], x[10]] : null; })
    }))
  };
}

function abrirSniper() {
  if (sniperWin && !sniperWin.isDestroyed()) { if (sniperWin.isMinimized()) sniperWin.restore(); return sniperWin.focus(); }
  // 21/12/2026: mais larga, com o catálogo dos itens ao lado (era 760 x 940)
  sniperWin = new BrowserWindow({
    width: 1240, height: 940, minWidth: 900, minHeight: 600, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Sniper do Mercado',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  sniperWin.on('page-title-updated', e => e.preventDefault());
  sniperWin.loadFile(path.join(__dirname, 'sniper.html'));
  sniperWin.webContents.on('did-finish-load', () => { sniperCatEnviado = ''; sniperLer(); });
  sniperWin.on('closed', () => { sniperWin = null; });
}

// A lista de alvos como o app guarda, venha da janela, de um perfil ou do texto que outra pessoa mandou
const snNum = (x, min, max) => Math.min(max, Math.max(min, Math.floor(Number(x) || 0)));
const snUid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const snChave = a => (a.tipo === 'pokemon' ? 'pk:' + a.uid : a.itemId + ':' + a.moeda);
const snCopia = x => JSON.parse(JSON.stringify(x));
function sniperLimpar(lista) {
  const num = snNum;
  const dec = x => (x === '' || x == null || !Number.isFinite(Number(String(x).replace(',', '.'))) ? '' : Number(String(x).replace(',', '.')));
  return (Array.isArray(lista) ? lista : []).filter(a => a && typeof a === 'object').slice(0, 1000).map(a => {
    const base = { nome: String(a.nome ?? '').slice(0, 60), moeda: a.moeda === 'gold' ? 'gold' : 'orb', precoMax: num(a.precoMax, 0, 1e12), qtdMax: num(a.qtdMax, 0, 1e7), ativo: !!a.ativo };
    if (a.tipo !== 'pokemon') return { ...base, tipo: 'item', itemId: num(a.itemId, 0, 1e9) }; // id que não é número cai no filtro lá embaixo
    // Alvo de POKEMON: espécie (0 = qualquer uma), filtros mínimos e shiny; `uid` separa a contagem de cada alvo
    const f = a.filtros && typeof a.filtros === 'object' ? a.filtros : {};
    return {
      ...base, tipo: 'pokemon', especie: num(a.especie, 0, 1e7), uid: String(a.uid || snUid()).slice(0, 20),
      filtros: { notaMin: dec(f.notaMin), nivelMin: dec(f.nivelMin), ivMin: dec(f.ivMin), qualidadeMin: dec(f.qualidadeMin), potenciaMin: dec(f.potenciaMin), shiny: ['so', 'nao'].includes(f.shiny) ? f.shiny : 'todos' }
    };
  }).filter(a => a.precoMax > 0 && (a.tipo === 'pokemon' || a.itemId));
}
// Só os alvos que mudaram, em cima da lista guardada aqui (22/12/2026): a janela mandava a lista inteira, e duas mudanças
// seguidas, antes de a primeira voltar para ela, apagavam uma à outra. `tirar` remove; alvo que não existe entra.
function sniperMudar(lista, mudar) {
  const por = new Map(lista.map(a => [snChave(a), a]));
  for (const x of mudar.slice(0, 1000)) {
    if (!x || typeof x !== 'object') continue;
    if (x.tipo === 'pokemon' && !x.uid) x.uid = snUid();
    const k = snChave(x);
    if (x.tirar) por.delete(k); else por.set(k, { ...(por.get(k) || {}), ...x });
  }
  return sniperLimpar([...por.values()]);
}
// Antes de uma troca grande (perfil, lista importada, copiar, pôr todos): a lista de agora fica guardada para o Desfazer
const sniperGuardarAntes = (c, txt) => { c.antes = { em: Date.now(), txt: String(txt || '').slice(0, 80), alvos: snCopia(c.alvos), tetoDia: c.tetoDia ? { ...c.tetoDia } : null, perfil: c.perfil || '' }; };

// O que a janela pode mudar: de uma conta (`conta`), os alvos (a lista inteira ou só os que mudaram), a simulação e o
// zerar; de todas, o intervalo
function sniperSalvar(novo) {
  const s = sniperCfg();
  const num = snNum;
  const i = Number.isInteger(novo?.conta) && novo.conta >= 0 && novo.conta < TOTAL ? novo.conta : null;
  const c = i == null ? null : s.contas[i];
  if (c && novo.guardarAntes) sniperGuardarAntes(c, novo.guardarAntes);
  if (c && novo.semPerfil) c.perfil = '';
  if (c && Array.isArray(novo.alvos)) c.alvos = sniperLimpar(novo.alvos);
  if (c && Array.isArray(novo.mudar)) c.alvos = sniperMudar(c.alvos, novo.mudar);
  if (c && 'simular' in novo) c.simular = !!novo.simular;
  if (c && novo.tetoDia && typeof novo.tetoDia === 'object') c.tetoDia = { gold: num(novo.tetoDia.gold, 0, 1e15), orb: num(novo.tetoDia.orb, 0, 1e15) };
  if ('intervalo' in (novo ?? {})) s.intervalo = num(novo.intervalo, 20, 600);
  if ('esconderSorteio' in (novo ?? {})) s.esconderSorteio = !!novo.esconderSorteio;
  if (c && novo.zerar) c.comprados = {};
  saveCfg();
  if (c) appLog(`sniper ${cfg.names[i]}: ${c.simular ? 'SIMULAÇÃO' : 'COMPRA LIGADA'}, ${c.alvos.filter(a => a.ativo).length} alvos ativos (${c.alvos.filter(a => a.ativo && a.tipo === 'pokemon').length} de pokémon), a cada ${s.intervalo}s, teto do dia ${c.tetoDia?.gold || 'sem'} coins e ${c.tetoDia?.orb || 'sem'} gemas`);
  else appLog(`sniper: a cada ${s.intervalo}s`);
  sniperEnviarConfig(i, !!(c && novo.zerar));
  sniperLer();
}

// 🗂 Perfis do Sniper (22/12/2026, pedido do dono: "opções de salvar perfis diferentes de configurações"): a lista de alvos
// (preço, quantidade, ligado ou desligado) e o teto do dia, com um nome, para usar em qualquer conta. O modo (simulação ou
// compra) e o que a conta já comprou não entram: trocar de perfil nunca liga a compra de verdade.
const SN_PERFIS_MAX = 30;
const snNome = x => String(x ?? '').replace(/[\u0000-\u001f\u007f\[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
function sniperPerfil(acao, d = {}) {
  const s = sniperCfg(), P = (s.perfis ??= []);
  const i = Number.isInteger(d?.conta) && d.conta >= 0 && d.conta < TOTAL ? d.conta : null, c = i == null ? null : s.contas[i];
  const p = P.find(x => x.id === d?.id), nome = snNome(d?.nome);
  const erro = txt => ({ ok: false, erro: txt });
  const daConta = () => ({ em: Date.now(), alvos: snCopia(c.alvos), tetoDia: c.tetoDia ? { ...c.tetoDia } : { gold: 0, orb: 0 } });
  let mandar = false;
  if (acao === 'salvar' || acao === 'importar') {
    if (!nome) return erro('Dê um nome ao perfil.');
    if (acao === 'salvar' && !c) return erro('Escolha a conta.');
    const dados = acao === 'salvar' ? daConta() : { em: Date.now(), alvos: sniperLimpar(d.alvos), tetoDia: null };
    if (!dados.alvos.length) return erro(acao === 'salvar' ? 'Esta conta ainda não tem alvos para guardar.' : 'Nenhum alvo escolhido.');
    let x = P.find(y => y.nome.toLowerCase() === nome.toLowerCase());
    if (x && !d.trocar) return { ok: false, existe: true, erro: 'Já existe um perfil com esse nome.' };
    if (!x) {
      if (P.length >= SN_PERFIS_MAX) return erro(`São no máximo ${SN_PERFIS_MAX} perfis. Apague um que você não usa.`);
      P.push(x = { id: snUid() });
    }
    Object.assign(x, { nome }, dados);
    if (acao === 'salvar') c.perfil = x.id;
  } else if (acao === 'usar') {
    if (!c || !p) return erro('Esse perfil não existe mais.');
    sniperGuardarAntes(c, p.nome);
    c.alvos = sniperLimpar(snCopia(p.alvos));
    if (p.tetoDia) c.tetoDia = { ...p.tetoDia };
    c.perfil = p.id;
    mandar = true;
  } else if (acao === 'atualizar') {
    if (!c || !p) return erro('Esse perfil não existe mais.');
    Object.assign(p, daConta());
    c.perfil = p.id;
  } else if (acao === 'renomear') {
    if (!p) return erro('Esse perfil não existe mais.');
    if (!nome) return erro('Dê um nome ao perfil.');
    if (P.some(x => x !== p && x.nome.toLowerCase() === nome.toLowerCase())) return erro('Já existe um perfil com esse nome.');
    p.nome = nome;
  } else if (acao === 'apagar') {
    s.perfis = P.filter(x => x !== p);
    for (const x of s.contas) if (x.perfil === d.id) x.perfil = '';
  } else if (acao === 'desfazer') {
    if (!c?.antes) return erro('Não há troca para desfazer.');
    const a = c.antes;
    c.alvos = sniperLimpar(a.alvos);
    if (a.tetoDia) c.tetoDia = { ...a.tetoDia }; else delete c.tetoDia;
    c.perfil = a.perfil || '';
    delete c.antes;
    mandar = true;
  } else return erro('Pedido desconhecido.');
  saveCfg();
  appLog(`sniper: perfil ${acao}${c ? ` na ${cfg.names[i]} (${c.alvos.filter(a => a.ativo).length} de ${c.alvos.length} alvos ligados, ${c.simular ? 'simulação' : 'compra ligada'})` : ''}`);
  if (mandar) sniperEnviarConfig(i);
  sniperLer();
  return { ok: true };
}

// 📤 Lista para outra pessoa (22/12/2026, pedido do dono: "exportar/importar o Sniper de alguém"): um texto que cabe numa
// mensagem, SNIPER1[...], com os alvos comprimidos. Vão item ou espécie, moeda, preço, quantidade e filtros. Não vão o nome
// da conta, o que ela comprou, o gasto, o teto nem o modo. Quem recebe vê a lista antes, e tudo entra DESLIGADO.
const zlib = require('zlib');
const SN_FILTROS = ['notaMin', 'nivelMin', 'ivMin', 'qualidadeMin', 'potenciaMin', 'shiny'];
function sniperTexto(nome, alvos) {
  const l = alvos.map(a => (a.tipo === 'pokemon'
    ? [1, a.especie || 0, a.moeda === 'gold' ? 1 : 0, a.precoMax, a.qtdMax, a.nome || '', SN_FILTROS.map(k => a.filtros?.[k] ?? '')]
    : [0, a.itemId, a.moeda === 'gold' ? 1 : 0, a.precoMax, a.qtdMax, a.nome || '']));
  const cod = zlib.deflateSync(Buffer.from(JSON.stringify({ n: nome, l }), 'utf8'), { level: 9 }).toString('base64');
  const recado = `🎯 Lista do Sniper${nome ? `: ${nome}` : ''} (${alvos.length} alvo${alvos.length === 1 ? '' : 's'})\nPara usar: copie esta mensagem inteira e cole no Sniper, em "Importar e exportar".`;
  return `${idioma.t(recado)}\n\nSNIPER1[${cod}]\n`; // separado: a venda traduz só o recado
}
// Texto de fora: só vira alvo depois de passar pelo mesmo filtro da janela. Tamanho com teto dos dois lados.
function sniperLerTexto(texto) {
  const t = String(texto ?? '').slice(0, 600000), m = t.match(/SNIPER(\d+)\s*\[([^\]]*)(\])?/i);
  if (!m) return { ok: false, erro: 'Não achei uma lista do Sniper nesse texto. Copie a mensagem inteira, com a parte que começa em SNIPER1.' };
  if (m[1] !== '1') return { ok: false, erro: 'Essa lista foi feita numa versão mais nova do app. Atualize o seu para usar.' };
  try {
    if (!m[3]) throw new Error('sem o fim');
    const d = JSON.parse(zlib.inflateSync(Buffer.from(m[2].replace(/[^A-Za-z0-9+/=]/g, ''), 'base64'), { maxOutputLength: 2e6 }).toString('utf8'));
    const vistos = new Set();
    const alvos = sniperLimpar((Array.isArray(d.l) ? d.l : []).filter(Array.isArray).map(x => ({
      tipo: x[0] === 1 ? 'pokemon' : 'item', itemId: x[1], especie: x[1], moeda: x[2] === 1 ? 'gold' : 'orb', precoMax: x[3], qtdMax: x[4], nome: typeof x[5] === 'string' ? x[5] : '', ativo: false,
      filtros: Array.isArray(x[6]) ? Object.fromEntries(SN_FILTROS.map((k, j) => [k, x[6][j]])) : {}
    }))).filter(a => { // o mesmo alvo duas vezes no texto entra uma só
      const k = a.tipo === 'pokemon' ? JSON.stringify([a.especie, a.moeda, a.filtros]) : snChave(a);
      return !vistos.has(k) && vistos.add(k);
    });
    if (!alvos.length) return { ok: false, erro: 'Essa lista está vazia.' };
    return { ok: true, nome: snNome(d.n), alvos };
  } catch { return { ok: false, erro: 'A lista veio cortada ou mudada. Peça para mandarem de novo e copie até o fim.' }; }
}
async function sniperExportar(d = {}) {
  const s = sniperCfg(), p = d.perfil ? (s.perfis || []).find(x => x.id === d.perfil) : null;
  const alvos = p ? p.alvos : Number.isInteger(d.conta) ? s.contas[d.conta]?.alvos : null;
  if (!alvos?.length) return { ok: false, erro: 'Não há alvos para exportar.' };
  const texto = sniperTexto(snNome(d.nome), alvos);
  if (d.como !== 'arquivo') { clipboard.writeText(texto); return { ok: true, n: alvos.length, letras: texto.length }; }
  const r = await dialog.showSaveDialog(sniperWin && !sniperWin.isDestroyed() ? sniperWin : win, { title: 'Salvar a lista do Sniper', defaultPath: `sniper-${(snNome(d.nome) || 'lista').normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'lista'}.txt`, filters: [{ name: 'Lista do Sniper', extensions: ['txt'] }] });
  if (r.canceled || !r.filePath) return { ok: false, cancelou: true };
  try { fs.writeFileSync(r.filePath, texto, 'utf8'); return { ok: true, n: alvos.length, arquivo: path.basename(r.filePath) }; } catch { return { ok: false, erro: 'Não consegui gravar o arquivo nessa pasta.' }; }
}
async function sniperImportar(d = {}) {
  if (typeof d.texto === 'string') return sniperLerTexto(d.texto);
  const r = await dialog.showOpenDialog(sniperWin && !sniperWin.isDestroyed() ? sniperWin : win, { title: 'Abrir uma lista do Sniper', properties: ['openFile'], filters: [{ name: 'Lista do Sniper', extensions: ['txt'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, cancelou: true };
  try {
    if (fs.statSync(r.filePaths[0]).size > 600000) return { ok: false, erro: 'Esse arquivo é grande demais para ser uma lista do Sniper.' };
    return sniperLerTexto(fs.readFileSync(r.filePaths[0], 'utf8'));
  } catch { return { ok: false, erro: 'Não consegui ler esse arquivo.' }; }
}

// ---------- Reposição automática (loja do jogo, nas 4 contas): bolas, poções e revives ----------
// Pedido do usuário (28/10/2026): o VIP ("Lançar sem Parar", "Usar Poções", "Usar Revive") gasta da bolsa o tempo
// todo; para cada conta, uma LISTA do que recomprar na LOJA do jogo (NPC, em coins): quando o estoque de um item cair
// abaixo do "menos de", comprar até o "compra até".
// O pedido é o mesmo do botão Comprar da loja (`shop.buy`: kind ball para bolas, item para poções e revives), pelo
// socket da própria conta (`__pkmEnviar`), com no máximo 9.999 por compra (o teto do jogo, o do botão "Máx"). Os
// Termos (seção 5) só proíbem automação que explora falha, burla limite ou sobrecarrega o servidor: aqui é UMA compra
// por vez em cada conta, e a próxima só depois de a anterior aparecer (de 40 mil para 100 mil bolas são 7 compras,
// ~6 s entre elas). Os itens da lista são atendidos na ordem dela.
// A compra "apareceu" quando o estoque sobe mais que metade do comprado ou as coins caem mais que metade do total
// (o jogo faz igual no "+N" da loja: com a auto-ball jogando, o estoque sobe menos que o comprado).
// Travas: as coins da conta; o teto de gasto por dia (da conta, somando todos os itens); compra pequena (< 100, ou
// menos que a faixa entre os dois números) não sai; e a compra que não aparece em 20 s pausa AQUELE item por 5 min
// e, na 2ª seguida, desliga o item (o estoque pode não estar chegando ao app, e comprar às cegas seria gastar sem ver).
const REP_TETO_COMPRA = 9999;
const REP_MIN_COMPRA = 100;
const REP_TESTE = process.env.PKM_REP_TESTE === '1'; // o teste isolado encurta as esperas
const REP_ESPERA_MS = REP_TESTE ? 3000 : 20000;      // a compra tem de aparecer até aqui
const REP_PAUSA_MS = REP_TESTE ? 2000 : 5 * 60000;   // depois de uma compra que não apareceu
const REP_LEITURA_MS = 20000;                        // conta ligada e janela fechada: confere o estoque a cada 20 s
// Até o catálogo do jogo chegar (bolas: o `catalogoBolas` do welcome; poções e revives: ver __pkmCatItensCarregar)
const REP_PADRAO = [
  { tipo: 'bola', id: 1, nome: 'Poké Ball', preco: 5 }, { tipo: 'bola', id: 2, nome: 'Great Ball', preco: 20 },
  { tipo: 'bola', id: 3, nome: 'Super Ball', preco: 50 }, { tipo: 'bola', id: 4, nome: 'Ultra Ball', preco: 130 },
];
const repChave = x => `${x.tipo}:${x.id}`;
// Por conta: ligado, o teto de gasto por dia e a lista `itens` ({ tipo: bola|item, id, abaixo, ate, ativo }).
// A 1ª versão (28/10 de manhã) tinha uma bola só (bola/abaixo/ate): ela vira o 1º item da lista.
const repCfg = () => {
  const r = (cfg.reposicao ??= {});
  r.contas ??= [];
  for (let i = 0; i < TOTAL; i++) {
    const c = r.contas[i] = { ligado: false, tetoDia: 50000000, ...r.contas[i] };
    if (!Array.isArray(c.itens)) {
      c.itens = [{ tipo: 'bola', id: c.bola ?? 4, abaixo: c.abaixo ?? 50000, ate: c.ate ?? 100000, ativo: true }];
      delete c.bola; delete c.abaixo; delete c.ate;
    }
  }
  return r;
};
const repHoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// O gasto de hoje por conta (zera à meia-noite): o teto por dia é sobre ele
function repGasto(i, mais = 0) {
  const r = repCfg();
  if (r.gasto?.dia !== repHoje()) r.gasto = { dia: repHoje(), v: Array(TOTAL).fill(0), n: Array(TOTAL).fill(0) };
  if (mais) { r.gasto.v[i] += mais; r.gasto.n[i]++; saveCfg(); }
  return r.gasto.v[i];
}
// Por conta: a última leitura, a compra pendente (uma por vez), a pausa da conta (teto do dia ou sem coins) e, por
// item da lista, se está enchendo, até quando está pausado e quantas compras seguidas não apareceram
const repEst = Array.from({ length: TOTAL }, () => ({ leitura: null, lidoEm: 0, pend: null, ultima: null, aviso: '', erroCfg: '', pausa: 0, regras: {} }));
const repRegra = (e, k) => (e.regras[k] ??= { enchendo: false, proxCompra: 0, falhas: 0 });
const repLogs = [];
let repWin = null, repCatBolas = null, repCatItens = null, repRodando = false;
const repCatalogo = () => [
  ...(repCatBolas ? repCatBolas.filter(b => b.compravel).map(b => ({ tipo: 'bola', id: b.id, nome: b.nome, preco: b.preco })) : REP_PADRAO),
  ...(repCatItens ?? []).map(i => ({ tipo: 'item', id: i.id, nome: i.nome, preco: i.preco, cat: i.cat })),
];
const repAchar = x => repCatalogo().find(y => y.tipo === x.tipo && y.id === x.id);
const repNome = x => repAchar(x)?.nome || `${x.tipo === 'bola' ? 'bola' : 'item'} ${x.id}`;
const repPreco = x => Number(repAchar(x)?.preco) || 0;
const repFmt = n => Number(n).toLocaleString('pt-BR');
function repLog(i, txt) {
  const l = { em: Date.now(), conta: i, txt };
  repLogs.push(l);
  if (repLogs.length > 200) repLogs.splice(0, repLogs.length - 200);
  registroComLimite(path.join(app.getPath('userData'), 'reposicao.log'));
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'reposicao.log'), `${new Date(l.em).toLocaleString('pt-BR')}  ${cfg.names[i]}: ${txt}\n`); } catch {}
}

async function repConta(i) {
  const c = repCfg().contas[i], e = repEst[i], agora = Date.now();
  const ativos = c.ligado ? c.itens.filter(x => x.ativo) : [];
  const ler = e.pend || ativos.some(x => repRegra(e, repChave(x)).enchendo) || (ativos.length && agora - e.lidoEm >= REP_LEITURA_MS) || (repWin && agora - e.lidoEm >= 3000);
  if (!ler) return;
  const wc = views[i]?.webContents;
  const r = wc && !wc.isDestroyed() ? await wc.executeJavaScript('window.__pkmLoja ? window.__pkmLoja() : null').catch(() => null) : null;
  e.lidoEm = agora;
  e.leitura = r;
  if (r?.catBolas?.length) repCatBolas = r.catBolas;
  // O catálogo de poções junta o que as contas mandam (uma que ainda não entrou não apaga a Golden Potion de outra)
  if (r?.catItens?.length) {
    const porId = new Map((repCatItens ?? []).map(x => [x.id, x]));
    for (const x of r.catItens) porId.set(x.id, x);
    repCatItens = [...porId.values()].sort((a, b) => (a.cat === b.cat ? a.preco - b.preco : a.cat === 'heal' ? -1 : 1));
  }
  if (!r?.con || !r.bolas) { e.aviso = r?.con ? 'esperando o jogo mandar o estoque' : 'sem conexão com o jogo'; return; }
  e.aviso = '';
  const tem = x => Number((x.tipo === 'bola' ? r.bolas.b : r.itens?.i)?.[x.id]) || 0;

  if (e.pend) {
    const p = e.pend, total = p.qtd * p.preco, st = repRegra(e, repChave(p));
    if (tem(p) - p.antes >= p.qtd / 2 || (typeof r.ouro === 'number' && p.ouro - r.ouro >= total / 2)) {
      repGasto(i, total);
      e.ultima = { em: agora, tipo: p.tipo, id: p.id, qtd: p.qtd, total };
      repLog(i, `comprou ${repFmt(p.qtd)} ${repNome(p)} por ${repFmt(total)} coins (tinha ${repFmt(p.antes)}, agora ${repFmt(tem(p))})`);
      e.pend = null; st.falhas = 0; st.proxCompra = agora + 2500;
    } else if (agora - p.em > REP_ESPERA_MS) {
      const recusa = r.erro && r.erro.em >= p.em ? (r.erro.msg || r.erro.chave) : '';
      e.pend = null; st.enchendo = false; st.falhas++;
      if (st.falhas >= 2) {
        const x = c.itens.find(y => repChave(y) === repChave(p));
        if (x) x.ativo = false;
        saveCfg();
        repLog(i, `DESLIGUEI ${repNome(p)} na lista: a compra não apareceu 2 vezes seguidas${recusa ? ` (o jogo respondeu: ${recusa})` : ''}. Confira no jogo e marque de novo.`);
      } else {
        st.proxCompra = agora + REP_PAUSA_MS;
        repLog(i, `a compra de ${repFmt(p.qtd)} ${repNome(p)} não apareceu${recusa ? ` (o jogo respondeu: ${recusa})` : ''}; tento de novo em 5 min`);
      }
    }
    return;
  }
  if (!ativos.length || agora < e.pausa) return;
  for (const x of ativos) {
    if (x.tipo === 'item' && !r.itens) continue; // o estoque de itens ainda não chegou
    const st = repRegra(e, repChave(x)), atual = tem(x), nome = repNome(x);
    if (!st.enchendo && atual < x.abaixo && agora >= st.proxCompra) {
      st.enchendo = true;
      repLog(i, `${nome}: ${repFmt(atual)}, abaixo de ${repFmt(x.abaixo)}: comprando até ${repFmt(x.ate)}`);
    }
    if (!st.enchendo || agora < st.proxCompra) continue;
    const falta = x.ate - atual, minimo = Math.min(REP_MIN_COMPRA, x.ate - x.abaixo);
    if (falta < minimo) { st.enchendo = false; repLog(i, `${nome}: ${repFmt(atual)}, completo`); continue; }
    const preco = repPreco(x);
    if (!preco) {
      st.enchendo = false;
      st.proxCompra = agora + 10 * 60000;
      repLog(i, `${nome}: o preço na loja ainda não chegou do jogo; tento de novo em 10 min`);
      continue;
    }
    const resta = c.tetoDia > 0 ? c.tetoDia - repGasto(i) : Infinity;
    const qtd = Math.min(REP_TETO_COMPRA, falta, typeof r.ouro === 'number' ? Math.floor(r.ouro / preco) : Infinity, Math.floor(resta / preco));
    if (qtd < minimo) {
      const teto = Math.floor(resta / preco) < minimo;
      st.enchendo = false;
      const amanha = new Date();
      amanha.setHours(24, 0, 5, 0);
      e.pausa = teto ? amanha.getTime() : agora + 10 * 60000;
      repLog(i, teto ? `chegou no teto de ${repFmt(c.tetoDia)} coins de hoje; volta a comprar amanhã`
        : `sem coins para comprar ${nome} (tem ${repFmt(r.ouro)}); tento de novo em 10 min`);
      return;
    }
    const msg = { t: 'shop.buy', kind: x.tipo === 'bola' ? 'ball' : 'item', id: x.id, qty: qtd };
    const ok = await wc.executeJavaScript(`window.__pkmEnviar ? window.__pkmEnviar(${JSON.stringify(msg)}) : false`).catch(() => false);
    if (!ok) { e.aviso = 'sem conexão com o jogo'; e.pausa = agora + 30000; return; }
    e.pend = { em: agora, tipo: x.tipo, id: x.id, qtd, antes: atual, ouro: typeof r.ouro === 'number' ? r.ouro : NaN, preco };
    return; // uma compra por vez em cada conta
  }
}

// Uma volta pelas 4 contas a cada 3 s (cada conta só lê o estoque quando precisa: ver `ler` em repConta)
async function repTick() {
  if (repRodando) return;
  repRodando = true;
  try { for (let i = 0; i < TOTAL; i++) await repConta(i); } catch (e) { appLog(`reposição: erro (${e.message})`); }
  repRodando = false;
  repEnviar();
}

function repEnviar() {
  if (!repWin || repWin.isDestroyed()) return;
  const r = repCfg(), cat = repCatalogo();
  repGasto(0);
  repWin.webContents.send('repstate', {
    contas: r.contas, nomes: cfg.names, gasto: r.gasto, catalogo: cat,
    est: repEst.map(e => {
      const l = e.leitura, estoque = {};
      for (const x of cat) {
        const v = (x.tipo === 'bola' ? l?.bolas?.b : l?.itens?.i)?.[x.id];
        if (v != null) estoque[repChave(x)] = Number(v) || 0;
      }
      return {
        con: !!l?.con, lido: !!l?.bolas, itensLidos: !!l?.itens, estoque, ouro: l?.ouro ?? null, aviso: e.aviso, erroCfg: e.erroCfg,
        pend: e.pend && { tipo: e.pend.tipo, id: e.pend.id, qtd: e.pend.qtd }, ultima: e.ultima, pausa: e.pausa, regras: e.regras
      };
    }),
    log: repLogs.slice(-100),
    passe: { contas: psCfg().contas.slice(0, TOTAL), ult: psUlt.slice(0, TOTAL) }
  });
}

function abrirReposicao() {
  if (repWin && !repWin.isDestroyed()) { if (repWin.isMinimized()) repWin.restore(); return repWin.focus(); }
  repWin = new BrowserWindow({
    width: 860, height: 900, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Reposição automática',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  repWin.on('page-title-updated', e => e.preventDefault());
  repWin.loadFile(path.join(__dirname, 'reposicao.html'));
  repWin.webContents.on('did-finish-load', repEnviar);
  repWin.on('closed', () => { repWin = null; });
}

// "Repor agora": enche todos os itens marcados até o "compra até", sem esperar cair abaixo do "menos de"
function repAgora(i) {
  const c = repCfg().contas[i], e = repEst[i];
  if (!c?.ligado || e.pend) return;
  e.pausa = 0;
  e.lidoEm = 0;
  for (const x of c.itens.filter(y => y.ativo)) Object.assign(repRegra(e, repChave(x)), { enchendo: true, proxCompra: 0, falhas: 0 });
  repLog(i, 'repor agora: enchendo todos os itens marcados');
  repTick();
}

// O que a janela muda numa conta: ligado, o teto por dia e a lista (item, "menos de", "até", marcado)
function repSalvar(i, novo) {
  const c = repCfg().contas[i], e = repEst[i];
  if (!c || !novo || !Array.isArray(novo.itens)) return;
  const num = (x, min, max) => Math.min(max, Math.max(min, Math.floor(Number(x) || 0)));
  const itens = novo.itens.slice(0, 12).map(x => ({
    tipo: x.tipo === 'item' ? 'item' : 'bola', id: num(x.id, 1, 1e9), abaixo: num(x.abaixo, 1, 1e7), ate: num(x.ate, 1, 1e7), ativo: !!x.ativo
  }));
  const cat = repCatalogo(), vistos = new Set();
  e.erroCfg = '';
  for (const x of itens) {
    const nome = repNome(x), conhecido = x.tipo === 'bola' ? !!repCatBolas || x.id <= 4 : !!repCatItens;
    if (x.ate <= x.abaixo) e.erroCfg = `${nome}: o "compra até" precisa ser maior que o "menos de".`;
    else if (vistos.has(repChave(x))) e.erroCfg = `${nome} está duas vezes na lista.`;
    else if (conhecido && !cat.some(y => y.tipo === x.tipo && y.id === x.id)) e.erroCfg = `${nome} não está à venda na loja.`;
    if (e.erroCfg) return repEnviar();
    vistos.add(repChave(x));
  }
  const ligou = !c.ligado && !!novo.ligado, desligou = c.ligado && !novo.ligado;
  Object.assign(c, { ligado: !!novo.ligado, tetoDia: num(novo.tetoDia, 0, 1e13), itens });
  // Item que saiu da lista ou foi desmarcado para de encher; item marcado de novo recomeça do zero
  for (const k of Object.keys(e.regras)) if (!itens.some(x => x.ativo && repChave(x) === k)) e.regras[k].enchendo = false;
  for (const x of itens) if (x.ativo && repRegra(e, repChave(x)).falhas >= 2) Object.assign(repRegra(e, repChave(x)), { falhas: 0, proxCompra: 0 });
  if (ligou) { e.pausa = 0; e.lidoEm = 0; for (const st of Object.values(e.regras)) Object.assign(st, { falhas: 0, proxCompra: 0 }); }
  saveCfg();
  if (ligou || desligou) {
    repLog(i, ligou ? `ligada: ${itens.filter(x => x.ativo).map(x => `${repNome(x)} abaixo de ${repFmt(x.abaixo)} até ${repFmt(x.ate)}`).join('; ') || 'nenhum item marcado'}${c.tetoDia ? `; no máximo ${repFmt(c.tetoDia)} coins por dia` : ''}` : 'desligada');
  }
  repEnviar();
}

// ---------- Monitor de Preços do RMT (só Conta 1) ----------
// Pede ao servidor o resumo do RMT (`market.itens`, a MESMA consulta que o jogo faz ao abrir a vitrine de
// itens): para cada item, o menor preço anunciado em gemas e em coins, quantos anúncios e a média de venda
// dos últimos 7 dias. Pokemon não entra (é outra consulta). É UMA chamada para todos os itens.
// Dois ritmos (23/10/2026, pedido do usuário para fazer trade):
//   - VERIFICAÇÃO a cada `verificarMin` (padrão 5 min, mínimo 2 — os Termos pedem para não sobrecarregar
//     o servidor): atualiza o "agora" e procura OPORTUNIDADES (menor anúncio bem abaixo da média de 7 dias);
//   - HISTÓRICO a cada `historicoMin` (padrão 60 min): o que vai para o gráfico.
// Guardado em precos.json, na pasta de dados, como linhas compactas por item:
//   [menorGema, menorCoin, anuncios, mediaGema7d, unidadesGema7d, mediaCoin7d, unidadesCoin7d]
const PRECO_CONTA = 0;
const PRECO_MAX_REG = 24 * 365; // um ano de histórico de hora em hora
const precosPath = () => path.join(app.getPath('userData'), 'precos.json');
let precosCache = null, precosWin = null, precoColetando = false, precoUltimaVerificacao = 0;

// ---- Nome e ícone dos itens como a tela do jogo mostra (14/11/2026). O `nomes` do precos.json fica em inglês, do
// items.json ("TM Disk Piece"): é por ele que o resto do app reconhece stone, casa e bicicleta. O que APARECE vem
// daqui: o rótulo ("Fragmento de Z-Move") e o desenho, montados na página do jogo pelo itens-jogo.js a cada
// verificação e guardados em jogo-itens.json (o desenho só é baixado uma vez por item).
const itensJogoPath = () => path.join(app.getPath('userData'), 'jogo-itens.json');
let itensJogoCache = null;
function itensJogoLer() {
  if (itensJogoCache) return itensJogoCache;
  try { itensJogoCache = JSON.parse(fs.readFileSync(itensJogoPath(), 'utf8')); } catch { itensJogoCache = null; }
  if (!itensJogoCache?.icones) itensJogoCache = { rotulos: {}, icones: {} };
  itensJogoCache.rotulos ??= {};
  return itensJogoCache;
}
const rotuloItem = id => itensJogoLer().rotulos[id] || precosLer().nomes[id] || String(id);
async function itensJogoAtualizar(wc, ids) {
  try {
    const g = itensJogoLer();
    const tem = Object.fromEntries(Object.entries(g.icones).map(([id, x]) => [id, x.u]));
    const r = await wc.executeJavaScript(`(${fs.readFileSync(path.join(__dirname, 'itens-jogo.js'), 'utf8')})(${JSON.stringify(ids)}, ${JSON.stringify(tem)})`);
    let mudou = false;
    for (const [id, n] of Object.entries(r?.rotulos || {})) if (n && g.rotulos[id] !== n) { g.rotulos[id] = n; mudou = true; }
    for (const [id, x] of Object.entries(r?.icones || {})) { g.icones[id] = x; mudou = true; }
    if (!mudou) return;
    fs.writeFileSync(itensJogoPath(), JSON.stringify(g));
    const novos = Object.values(r.icones || {});
    if (novos.length) appLog(`preços: ${novos.filter(x => x.d).length} ícone(s) de item desenhado(s)` + (novos.some(x => !x.d) ? `, ${novos.filter(x => !x.d).length} sem desenho no jogo` : '') + ` (dicionário: ${r.idioma})`);
  } catch (e) {
    appLog(`preços: não montei nomes e ícones dos itens (${e.message})`);
  }
}

const precoOpcoes = () => {
  cfg.precos ??= {};
  return Object.assign(cfg.precos, {
    verificarMin: Math.max(2, Number(cfg.precos.verificarMin) || 5),
    historicoMin: Math.max(15, Number(cfg.precos.historicoMin) || 60),
    alertaPct: Math.min(90, Math.max(5, Number(cfg.precos.alertaPct) || 30)),
    alertaMinUnid: Math.max(0, Number(cfg.precos.alertaMinUnid ?? 20)),
    vendidosMin: !Number(cfg.precos.vendidosMin) ? 0 : Math.max(10, Number(cfg.precos.vendidosMin)),
    alertas: cfg.precos.alertas !== false,
    // 03/12/2026, pedido do usuário: as pedras não dão mais para revender. Fora da lista e dos avisos; a consulta ao jogo é a mesma
    semStones: cfg.precos.semStones !== false
  });
};

function precosLer() {
  if (precosCache) return precosCache;
  try { precosCache = JSON.parse(fs.readFileSync(precosPath(), 'utf8')); } catch { precosCache = null; }
  if (!precosCache?.registros) precosCache = { versao: 1, nomes: {}, registros: [] };
  precosCache.alertas ??= [];      // os últimos avisos de oportunidade
  precosCache.avisados ??= {};     // item:moeda -> preço do último aviso (para não repetir)
  // O diário nasceu depois do histórico: na primeira leitura é montado com os pontos que já existem
  if (!precosCache.diario) {
    precosCache.diario = {};
    for (const r of precosCache.registros) somarNoDiario(precosCache, r.em, r.itens);
  }
  return precosCache;
}

// ---- Diário dos itens (velas): a cada verificação, por dia e por item, o menor anúncio do dia em
// gemas e em coins — abertura (1ª verificação), fechamento (última), mínima e máxima — e a média de
// venda de 7 dias e os anúncios da última verificação do dia:
//   [gAbre, gFecha, gMin, gMax, cAbre, cFecha, cMin, cMax, mediaGema, unidGema, mediaCoin, unidCoin, anuncios]
const diaDe = ms => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function somarNoDiario(p, em, itens) {
  p.diario ??= {};
  const dia = (p.diario[diaDe(em)] ??= {});
  for (const [id, l] of Object.entries(itens)) {
    const d = (dia[id] ??= [null, null, null, null, null, null, null, null, null, null, null, null, 0]);
    for (const [col, base] of [[0, 0], [1, 4]]) {
      const v = l[col];
      if (v == null) continue;
      if (d[base] == null) d[base] = v;
      d[base + 1] = v;
      d[base + 2] = d[base + 2] == null ? v : Math.min(d[base + 2], v);
      d[base + 3] = d[base + 3] == null ? v : Math.max(d[base + 3], v);
    }
    d[8] = l[3]; d[9] = l[4]; d[10] = l[5]; d[11] = l[6]; d[12] = l[2];
  }
  // Dois anos de diário bastam
  const dias = Object.keys(p.diario).sort();
  for (const k of dias.slice(0, Math.max(0, dias.length - 730))) delete p.diario[k];
}
function precosGravar() {
  try { gravarInteiro(precosPath(), JSON.stringify(precosCache)); } catch (e) { appLog(`preços: não gravei (${e.message})`); }
}

// As colunas de cada moeda na linha do item
const COL_PRECO = { orb: { min: 0, med: 3, uni: 4 }, gold: { min: 1, med: 5, uni: 6 } };
const ehStone = nome => /\bstone$/i.test(nome || '');

// OPORTUNIDADE: o menor anúncio está `alertaPct`% (ou mais) abaixo da média de venda dos 7 dias, num item
// que vende (`alertaMinUnid` unidades na semana). Avisa uma vez; avisa de novo só se cair mais 10% ou se
// o preço subir de volta acima do limite e depois cair outra vez. Stones em gemas ficam de fora.
function procurarOportunidades(itens, p) {
  const o = precoOpcoes();
  const novas = [];
  for (const [id, l] of Object.entries(itens)) {
    if (o.semStones && ehStone(p.nomes[id])) continue;
    for (const moeda of ['orb', 'gold']) {
      if (moeda === 'orb' && ehStone(p.nomes[id])) continue;
      const c = COL_PRECO[moeda];
      const min = l[c.min], med = l[c.med], uni = l[c.uni] ?? 0;
      const k = `${id}:${moeda}`;
      if (min == null || !med || uni < o.alertaMinUnid) continue;
      const desconto = (med - min) / med * 100;
      if (desconto < o.alertaPct) continue;
      // No máximo um aviso por item a cada 6 h — a não ser que caia mais 10% abaixo do último aviso.
      // (Antes o aviso "rearmava" quando o preço voltava acima do limite: um item oscilando entre 2 e
      // 5 gemas avisava a cada 5 min — foram 200 avisos num dia.)
      const antes = p.avisados[k];
      const ant = typeof antes === 'number' ? { preco: antes, em: 0 } : antes;
      if (ant && Date.now() - ant.em < 6 * 3600e3 && min > ant.preco * 0.9) continue;
      p.avisados[k] = { preco: min, em: Date.now() };
      novas.push({ em: Date.now(), id: Number(id), moeda, preco: min, media: med, desconto: Math.round(desconto), anuncios: l[2] ?? 0 });
    }
  }
  if (!novas.length) return;
  p.alertas.push(...novas);
  if (p.alertas.length > 200) p.alertas.splice(0, p.alertas.length - 200);
  for (const a of novas) appLog(`preços: OPORTUNIDADE ${rotuloItem(a.id)} a ${a.preco} ${a.moeda === 'orb' ? 'gemas' : 'coins'} (média 7d ${a.media}, -${a.desconto}%)`);
  if (!o.alertas || !Notification.isSupported()) return;
  const fmt = v => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  const titulo = novas.length === 1 ? '📉 Oportunidade no RMT' : `📉 ${novas.length} oportunidades no RMT`;
  const corpo = novas.slice(0, 4).map(a => `${rotuloItem(a.id)}: ${fmt(a.preco)} ${a.moeda === 'orb' ? 'gemas' : 'coins'} (−${a.desconto}% da média ${fmt(a.media)})`).join('\n');
  const n = new Notification({ title: titulo, body: corpo });
  dcAviso('mercado', titulo, corpo);
  n.on('click', () => { abrirPrecos({ item: novas[0].id, moeda: novas[0].moeda }); });
  n.show();
}

async function precoColetar(motivo = 'agendado') {
  if (precoColetando) return;
  const wc = views[PRECO_CONTA]?.webContents;
  if (!wc || wc.isDestroyed()) return;
  precoColetando = true;
  precoUltimaVerificacao = Date.now();
  try {
    // Pede e espera a resposta (até 15 s) pelo socket do jogo; os nomes vêm do catálogo do jogo
    const r = await wc.executeJavaScript(`(async () => {
      const antes = window.__pkmItensResp?.em || 0;
      if (!window.__pkmEnviar?.({ t: 'market.itens' })) return { erro: 'sem conexão com o jogo' };
      for (let i = 0; i < 30 && (window.__pkmItensResp?.em || 0) <= antes; i++) await new Promise(r => setTimeout(r, 500));
      if ((window.__pkmItensResp?.em || 0) <= antes) return { erro: 'o servidor não respondeu' };
      const nomes = {};
      if (!window.__pkmNomesOk) {
        try { const j = await (await fetch('/assets/items.json')).json(); for (const it of (j.items || j)) nomes[it.id] = it.name; window.__pkmNomesOk = true; } catch {}
      }
      // Itens do RMT que não estão no items.json (ex.: 70095): o nome vem do catálogo do Mercado
      for (const [id, n] of Object.entries(window.__pkmCatalogo || {})) if (!nomes[id]) nomes['cat:' + id] = n;
      return { resumo: window.__pkmItensResp.resumo, medias: window.__pkmItensResp.medias, nomes };
    })()`);
    if (r?.erro) { appLog(`preços: não verifiquei (${r.erro})`); return; }
    const p = precosLer();
    const itens = {};
    const n = x => (Number.isFinite(Number(x)) && x !== null ? Number(x) : null);
    const ids = new Set([...Object.keys(r.resumo || {}), ...Object.keys(r.medias || {})]);
    for (const id of ids) {
      const s = r.resumo?.[id] || {}, m = r.medias?.[id] || {};
      const linha = [n(s.minOrb), n(s.minGold), n(s.anuncios) ?? 0, n(m.orb?.media), n(m.orb?.unidades), n(m.gold?.media), n(m.gold?.unidades)];
      if (linha.some((v, k) => k !== 2 && v != null) || linha[2]) itens[id] = linha;
    }
    for (const [k, v] of Object.entries(r.nomes || {})) {
      // Nome do items.json vale sempre; o do catálogo do Mercado só preenche quem não tem nome
      if (k.startsWith('cat:')) { const id = k.slice(4); if (!p.nomes[id]) p.nomes[id] = v; }
      else p.nomes[k] = v;
    }
    await itensJogoAtualizar(wc, Object.keys(itens).map(Number));
    p.atual = { em: Date.now(), itens };
    somarNoDiario(p, p.atual.em, itens);
    procurarOportunidades(itens, p);
    // Histórico: só quando já passou o intervalo dele desde o último ponto do gráfico
    const ult = p.registros.at(-1)?.em || 0;
    if (Date.now() - ult >= precoOpcoes().historicoMin * 60000 - 30000 || motivo !== 'agendado') {
      p.registros.push({ em: Date.now(), itens });
      if (p.registros.length > PRECO_MAX_REG) p.registros.splice(0, p.registros.length - PRECO_MAX_REG);
      appLog(`preços: registrei ${Object.keys(itens).length} itens no histórico (${motivo})`);
    }
    precosGravar();
    precosEnviar();
    ecEnviar();
  } catch (e) {
    appLog(`preços: erro ao verificar (${e.message})`);
  } finally {
    precoColetando = false;
  }
}

// Confere a cada minuto se já é hora da próxima verificação
function precoTalvezColetar() {
  if (!semJogo() && Date.now() - precoUltimaVerificacao >= precoOpcoes().verificarMin * 60000 - 5000) precoColetar();
}

function precosEnviar(foco) {
  if (!precosWin || precosWin.isDestroyed()) return;
  const p = precosLer(), o = precoOpcoes();
  precosWin.webContents.send('pcstate', {
    nomes: p.nomes, registros: p.registros, atual: p.atual ?? null, alertas: p.alertas, opcoes: o, diario: p.diario,
    rotulos: itensJogoLer().rotulos, icones: Object.fromEntries(Object.entries(itensJogoLer().icones).filter(([, x]) => x.d).map(([id, x]) => [id, x.d])),
    vendidos: vendResumo(p),
    proxima: precoUltimaVerificacao ? precoUltimaVerificacao + o.verificarMin * 60000 : 0,
    proximoHistorico: (p.registros.at(-1)?.em || Date.now()) + o.historicoMin * 60000,
    coletando: precoColetando, foco: foco ?? null
  });
}

function abrirPrecos(foco) {
  if (precosWin && !precosWin.isDestroyed()) {
    if (precosWin.isMinimized()) precosWin.restore();
    precosWin.focus();
    if (foco) precosEnviar(foco);
    return;
  }
  precosWin = new BrowserWindow({
    width: 1150, height: 800, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Monitor de Preços do RMT',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  precosWin.on('page-title-updated', e => e.preventDefault());
  precosWin.loadFile(path.join(__dirname, 'precos.html'));
  precosWin.webContents.on('did-finish-load', () => precosEnviar(foco));
  precosWin.on('closed', () => { precosWin = null; });
}

function precoSalvarOpcoes(novo) {
  const o = precoOpcoes();
  for (const k of ['verificarMin', 'historicoMin', 'alertaPct', 'alertaMinUnid', 'vendidosMin']) if (k in (novo ?? {})) o[k] = Number(novo[k]);
  if ('alertas' in (novo ?? {})) o.alertas = !!novo.alertas;
  if ('semStones' in (novo ?? {})) o.semStones = !!novo.semStones;
  precoOpcoes(); // aplica os limites
  saveCfg();
  appLog(`preços: verificar a cada ${o.verificarMin} min, histórico a cada ${o.historicoMin} min, alerta a -${o.alertaPct}% com ${o.alertaMinUnid}+ vendas, avisos ${o.alertas ? 'ligados' : 'desligados'}, pedras ${o.semStones ? 'fora' : 'dentro'}, vendidos ${o.vendidosMin ? `a cada ${o.vendidosMin} min` : 'desligado'}`);
  precosEnviar();
}

// A Conta 1 caiu e ainda não voltou (quem sabe é a 🛟 vigia): os monitores nem tentam. Até 20/12/2026 cada um pedia e anotava
// "sem conexão com o jogo" a cada minuto
const semJogo = (i = PRECO_CONTA) => cfg.vigia?.ligado !== false && !!vigia[i]?.jaConectou && !!vigia[i].foraDesde;

// ---------- Vendidos por dia (gráfico Diário do Monitor de Preços) ----------
// Pedido do usuário em 03/11/2026: "aparecer quantos foram vendidos cada dia no gráfico". O `market.itens` só diz o total
// dos últimos 7 dias, numa janela móvel; o número de cada dia sai da Tabela de preços do jogo (`market.historicoGlobal`),
// que traz venda por venda: 30 por página e até 41 páginas por recorte (shared/tabela-precos.mjs do jogo). Duas leituras:
//   · AS NOVAS, a cada `vendidosMin`: a tabela de todos os itens, da mais nova até encostar na última venda já contada.
//     Só entram na conta quando a leitura termina: se cair no meio, a próxima relê, sem contar nada duas vezes.
//   · OS TRECHOS QUE FALTAM (`fila`), uma página a cada 5 s: item por item e moeda por moeda, da venda mais nova para a
//     mais velha. Rodam uma vez para os dias que o gráfico já tinha, e de novo se o app ficar tanto tempo fechado que as
//     41 páginas das novas não alcançam a última contada. Item muito vendido não alcança o dia anterior: a leitura para
//     assim que vê que não vai fechar mais um dia inteiro, e o que sobrou fica em `faltam` (o gráfico marca esses dias).
// Em precos.json, `vend`: { marca e marcaEm (a última venda contada), inicio, dias: { dia: { item: [unGema, valorGema,
// unCoin, valorCoin] } }, faltam: { 'item:moeda': [[de, ate]] }, buracos: [[de, ate]], fila: [{ k, de, deId, ateId, pag, un }] }.
const VEND_TESTE = process.env.PKM_VEND_TESTE === '1';
const VEND_PAGINAS = 41;
const VEND_ESPERA_MS = VEND_TESTE ? 20 : 5000;
let vendOcupado = false, vendUlt = 0, vendEnviado = 0;
const vendSemItem = new Set();

const vendEstado = p => (p.vend ??= { marca: 0, marcaEm: 0, inicio: 0, dias: {}, faltam: {}, fila: [] });
const vendResumo = p => { const v = vendEstado(p); return { inicio: v.inicio, dias: v.dias, faltam: v.faltam, buracos: v.buracos ?? [], fila: v.fila.length }; };
// A venda de item vem como o recibo do Mercado: "4× TM Disk Piece", com o nome do catálogo
const vendQtd = l => Number(l.qtd) || Number(/^(\d+)\s*[×x]\s/i.exec(l.descricao ?? '')?.[1] ?? /^(\d+)×/.exec(l.descricao ?? '')?.[1]) || 1;
const vendNome = l => String(l.descricao ?? '').replace(/^\d+\s*(×\s*|x\s+)/i, '').replace(/\s*#\d+$/, '').trim().toLowerCase();

// Casa e Bicicleta vêm com número de série no recibo ("Common Bicycle #000452"), e até 04/11/2026 a leitura das novas
// não as reconhecia: do dia em que a contagem começou em diante, ficaram sem elas. Recontadas uma vez, pela fila.
function vendRecontarSeriais(p, v) {
  if (v.seriais || !v.marca) return;
  v.seriais = true;
  const de = new Date(v.inicio).setHours(0, 0, 0, 0);
  for (const [id, nome] of Object.entries(p.nomes)) {
    if (!/\b(house|bicycle)$/i.test(nome) || !p.atual?.itens?.[id]) continue;
    for (const moeda of ['orb', 'gold']) {
      const k = `${id}:${moeda}`, b = moeda === 'orb' ? 0 : 2;
      for (const [dia, d] of Object.entries(v.dias)) if (d[id] && new Date(`${dia}T00:00`).getTime() >= de) { d[id][b] = 0; d[id][b + 1] = 0; }
      (v.faltam[k] ??= [[0, de]]).push([de, v.marcaEm]);
      v.fila.push({ k, de, deId: 0, ateId: v.marca + 1, pag: 0, un: 0 });
    }
  }
  v.fila.sort((a, b) => a.un - b.un);
  appLog(`vendidos: recontando casas e bicicletas desde ${new Date(de).toLocaleDateString('pt-BR')}; ${v.fila.length} listas na fila`);
}

function vendSomar(v, id, moeda, qtd, bruto, em) {
  const c = ((v.dias[diaDe(em)] ??= {})[id] ??= [0, 0, 0, 0]), b = moeda === 'orb' ? 0 : 2;
  c[b] += qtd;
  c[b + 1] += Number(bruto) || 0;
}

function vendEnviar(ja) {
  if (!precosWin || precosWin.isDestroyed() || (!ja && Date.now() - vendEnviado < 20000)) return;
  vendEnviado = Date.now();
  precosWin.webContents.send('pcvend', vendResumo(precosLer()));
}

// Põe na fila o trecho sem contagem, de `de` até a venda `velha`, para cada item e moeda que o monitor acompanha. Os que
// venderam menos vêm primeiro: são poucas páginas, e os dias deles aparecem logo.
function vendEnfileirar(p, deId, de, velha) {
  const v = vendEstado(p), dentroDos7 = Date.now() - de < 7 * 864e5, itens = p.atual?.itens ?? {};
  const buracosAntes = [...(v.buracos ??= [])];
  // Item que nunca apareceu no monitor também tem de saber deste trecho: entra em `buracos`, que vale para quem não tem
  // `faltam` próprio. E quem já tem `faltam` entra na fila mesmo que a verificação de agora não traga o item.
  if (deId) v.buracos.push([de, velha.em]);
  const chaves = new Set(Object.keys(v.faltam));
  for (const [id, l] of Object.entries(itens)) for (const [moeda, c] of Object.entries(COL_PRECO)) if (l[c.min] != null || l[c.uni] != null) chaves.add(`${id}:${moeda}`);
  for (const k of chaves) {
    const [id, moeda] = k.split(':'), un = itens[id]?.[COL_PRECO[moeda].uni];
    // Nenhuma venda nos últimos 7 dias: um trecho dentro deles não tem o que contar
    if (dentroDos7 && itens[id] && !un) { if (!deId) v.faltam[k] ??= []; continue; }
    (v.faltam[k] ??= deId ? [[0, v.inicio], ...buracosAntes.map(t => [...t])] : []).push([de, velha.em]);
    v.fila.push({ k, de, deId, ateId: velha.id, pag: 0, un: un ?? 0 });
  }
  v.fila.sort((a, b) => a.un - b.un);
}

// As vendas novas de todos os itens. Devolve quantas páginas leu, ou -1 se não conseguiu.
async function vendLerNovas() {
  const p = precosLer(), v = vendEstado(p), primeira = !v.marca;
  const wc = views[PRECO_CONTA]?.webContents;
  const catalogo = wc && !wc.isDestroyed() ? await wc.executeJavaScript('window.__pkmCatalogo ?? null').catch(() => null) : null;
  const porNome = new Map([...Object.entries(p.nomes), ...Object.entries(catalogo ?? {})].map(([id, n]) => [String(n).toLowerCase(), Number(id)]));
  const novas = new Map();
  let encostou = false, acabou = false, pg = 0;
  for (; pg < VEND_PAGINAS; pg++) {
    const r = await pkmPedir({ t: 'market.historicoGlobal', tipo: 'item', pagina: pg, seq: ++pkmSeq }, 'historicoGlobal');
    if (r?.erro) { appLog(`vendidos: não li as vendas novas (${r.erro})`); return -1; }
    const linhas = r.linhas || [];
    if (primeira && linhas[0]) appLog(`vendidos: campos de uma venda: ${Object.keys(linhas[0]).join(', ')}`);
    for (const l of linhas) { if (l.id <= v.marca) encostou = true; else novas.set(l.id, l); }
    acabou = !r.temMais && (pg < VEND_PAGINAS - 1 || linhas.length < 30);
    if (encostou || !r.temMais || primeira) { pg++; break; }
    await espera(VEND_TESTE ? 5 : 1200);
  }
  if (!novas.size) return pg;
  const compras = []; // 🧾 para os Gastos dos jogadores
  for (const l of novas.values()) {
    const id = Number(l.itemId) || porNome.get(vendNome(l));
    compras.push({ l, ref: id, qtd: vendQtd(l) });
    if (id) { vendSomar(v, id, l.moeda, vendQtd(l), l.bruto, l.em); continue; }
    if (!vendSemItem.has(vendNome(l))) { vendSemItem.add(vendNome(l)); appLog(`vendidos: venda de um item que não reconheci: "${l.descricao}"`); }
  }
  GT.itens(compras, true).catch(e => appLog(`gastos: ${e.message}`));
  const ids = [...novas.keys()], velha = novas.get(Math.min(...ids)), antes = { id: v.marca, em: v.marcaEm };
  v.marca = Math.max(...ids);
  v.marcaEm = novas.get(v.marca).em;
  if (primeira) {
    v.inicio = velha.em;
    const primeiroDia = Object.keys(p.diario ?? {}).sort()[0];
    const de = primeiroDia ? new Date(`${primeiroDia}T00:00`).getTime() : velha.em;
    if (de < velha.em) vendEnfileirar(p, 0, de, velha);
    appLog(`vendidos: comecei a contar em ${new Date(velha.em).toLocaleString('pt-BR')}; ${v.fila.length} listas para preencher os dias anteriores`);
  } else if (!encostou && !acabou) {
    vendEnfileirar(p, antes.id, antes.em, velha);
    appLog(`vendidos: as 41 páginas não alcançaram a última venda contada; faltam as de ${new Date(antes.em).toLocaleString('pt-BR')} a ${new Date(velha.em).toLocaleString('pt-BR')}, ${v.fila.length} listas na fila`);
  }
  const dias = Object.keys(v.dias).sort();
  for (const k of dias.slice(0, Math.max(0, dias.length - 730))) delete v.dias[k];
  return pg;
}

// Uma página do primeiro trecho da fila. Devolve false se não conseguiu.
async function vendLerFila(p, v) {
  const job = v.fila[0], [id, moeda] = job.k.split(':');
  const r = await pkmPedir({ t: 'market.historicoGlobal', tipo: 'item', itemId: Number(id), moeda, pagina: job.pag, seq: ++pkmSeq }, 'historicoGlobal');
  if (r?.erro) { appLog(`vendidos: parei a fila (${r.erro})`); return false; }
  const linhas = r.linhas || [];
  GT.itens(linhas.filter(l => l.id < job.ateId).map(l => ({ l, ref: Number(id), qtd: vendQtd(l) })), false).catch(() => {}); // 🧾
  let chegou = false, ateId = job.ateId;
  const trecho = v.faltam[job.k]?.find(t => t[0] === job.de);
  for (const l of linhas) {
    if (l.id <= job.deId || l.em < job.de) { chegou = true; continue; }
    if (l.id >= job.ateId) continue; // já contada (a página andou porque entraram vendas novas)
    vendSomar(v, id, moeda, vendQtd(l), l.bruto, l.em);
    if (l.id < ateId) { ateId = l.id; if (trecho) trecho[1] = l.em; }
  }
  job.ateId = ateId;
  job.pag++;
  const acabou = chegou || (!r.temMais && (job.pag < VEND_PAGINAS || linhas.length < 30));
  // Pelo ritmo das páginas lidas, as que restam fecham o trecho ou o dia em que a leitura está? Se não, parar aqui poupa
  // o servidor: dia pela metade não muda o gráfico. O dobro do ritmo é a folga: a madrugada vende menos que o resto do dia.
  const em = trecho?.[1] ?? Date.now();
  const alcance = em - 2 * (Date.now() - em) / job.pag * (VEND_PAGINAS - job.pag);
  const naoFecha = job.pag >= 3 && alcance > Math.max(new Date(em).setHours(0, 0, 0, 0), job.de);
  if (acabou || !r.temMais || job.pag >= VEND_PAGINAS || naoFecha) {
    v.fila.shift();
    if (acabou) v.faltam[job.k] = (v.faltam[job.k] ?? []).filter(t => t !== trecho);
    appLog(`vendidos: ${p.nomes[id] ?? id} em ${moeda === 'orb' ? 'gemas' : 'coins'}: ${acabou ? 'dias anteriores contados' : `sem contagem antes de ${new Date(em).toLocaleString('pt-BR')}`} (${job.pag} página(s)); ${v.fila.length} na fila`);
    precosGravar();
    vendEnviar(!v.fila.length);
  } else if (job.pag % 10 === 0) precosGravar();
  return true;
}

async function vendTick() {
  const o = precoOpcoes();
  if (vendOcupado || !o.vendidosMin || semJogo() || !precosLer().atual) return;
  vendOcupado = true;
  try {
    vendRecontarSeriais(precosLer(), vendEstado(precosLer()));
    for (;;) {
      const p = precosLer(), v = vendEstado(p);
      if (Date.now() - vendUlt >= o.vendidosMin * 60000 - 5000) {
        vendUlt = Date.now();
        const pg = await vendLerNovas();
        if (pg < 0) { vendUlt = 0; break; }       // tenta de novo no próximo minuto
        if (pg > 8) vendUlt -= o.vendidosMin * 30000; // Mercado agitado: a próxima leitura vem na metade do tempo
        precosGravar();
        vendEnviar(true);
      }
      if (!v.fila.length || !await vendLerFila(p, v)) break;
      await espera(VEND_ESPERA_MS);
    }
  } catch (e) {
    appLog(`vendidos: erro (${e.message})`);
  } finally {
    vendOcupado = false;
  }
}

// ---------- Monitor de Pokémons do RMT (só Conta 1) ----------
// Três coletas, todas pelo socket do jogo, devagar (1,2 s entre pedidos) para não pesar no servidor:
//   1. VENDAS (a cada `vendasMin`, padrão 20 min): a Tabela de preços global do jogo
//      (`market.historicoGlobal`, tipo pokemon), 30 vendas por página, da mais nova para a mais
//      velha, até chegar numa venda já guardada. A ficha de cada venda já vem com a NOTA (0–10 dentro
//      da espécie, a mesma do jogo). É com elas que se avalia o preço por nota.
//   2. GRADE (a cada `gradeMin`, padrão 60 min): `market.especies`, 24 espécies por página, com
//      anúncios e o menor preço em gemas e em coins — vira o diário de cada espécie.
//   3. OBSERVADAS (a cada `avaliarMin`, padrão 30 min): os anúncios (`market.listar`) das espécies
//      marcadas, comparados ao preço estimado para a nota de cada um; avisa os que estão baratos.
// A grade e a vitrine passam pela tela do jogo: com o Mercado aberto na Conta 1 elas esperam.
// Vendas guardadas como linhas compactas (90 dias):
//   [idVenda, em, especie, preco, moeda(0=coins,1=gemas), nota, nivel, shiny, potencia, ivTotal, qualidade, tm,
//    vendedor, comprador (índices em `contas`), transferência entre contas (1/0),
//    ivs, tmElemental, marcas, minutos até a leitura]
// Vendedor e comprador só existem a partir de 26/10/2026; as vendas de antes ficam sem as três últimas posições.
// As quatro últimas (para o 💲 Precificador) existem desde 06/11/2026, ver pkmFichaExtra; as de antes recebem as três
// primeiras pela busca por espécie (pkmCompletarFichas).
const PKM_DIAS = 90;
// Um arquivo por dia, desde 20/12/2026 (ver vendas-arquivo.js)
const { Arquivo: VendasArquivo } = require('./vendas-arquivo.js');
let pkmArq = null;
const pkmArquivo = () => (pkmArq ??= new VendasArquivo(app.getPath('userData'), m => appLog(m)));
let pkmCache = null, pkmWin = null, pkmOcupado = false, pkmAviso = '';
const pkmUlt = { vendas: 0, grade: 0, avaliar: 0 };

const pkmOpcoes = () => {
  cfg.pokemons ??= {};
  const o = cfg.pokemons;
  return Object.assign(o, {
    vendasMin: Math.max(10, Number(o.vendasMin) || 20),
    gradeMin: Math.max(30, Number(o.gradeMin) || 60),
    avaliarMin: Math.max(10, Number(o.avaliarMin) || 30),
    alertaPct: Math.min(90, Math.max(5, Number(o.alertaPct) || 30)),
    minVendas: Math.max(3, Number(o.minVendas) || 6),
    alertas: o.alertas !== false,
    observadas: Array.isArray(o.observadas) ? o.observadas.map(Number).filter(Boolean).slice(0, 8) : []
  });
};

function pkmLer() {
  if (pkmCache) return pkmCache;
  pkmCache = pkmArquivo().ler() ?? {};
  pkmCache.especies ??= {};
  pkmCache.vendas ??= [];
  pkmCache.ultimaVenda ??= 0;
  pkmCache.gradeDia ??= {};       // dia -> especie -> [anuncios, menorCoin, menorGema]
  pkmCache.gradeAtual ??= null;   // { em, esp: { id: [anuncios, menorCoin, menorGema, shinys] } }
  pkmCache.ofertas ??= {};        // especie -> { em, linhas: [[idAnuncio, preco, moeda, nota, nivel, shiny, potencia, vendedor, compravelEm, tm, ivTotal, qualidade]] }
  pkmCache.alertas ??= [];
  pkmCache.avisados ??= {};       // idAnuncio -> preço avisado
  pkmCache.contas ??= [];         // nomes de vendedor/comprador; as vendas guardam o índice
  pkmCache.buracos ??= [];        // [[de, ate]]: trechos em que faltam vendas (ver pkmColetarVendas)
  // A mesma venda duas vezes (achado em 06/11/2026: 31 vendas repetidas, linha igual, de antes): fica a primeira
  const vistas = new Set(), antes = pkmCache.vendas.length;
  pkmCache.vendas = pkmCache.vendas.filter(v => (vistas.has(v[0]) ? false : (vistas.add(v[0]), true)));
  if (pkmCache.vendas.length < antes) appLog(`pokémons: ${antes - pkmCache.vendas.length} vendas repetidas tiradas`);
  // De fábrica as marcas velhas sumiam (ver pkmMarcarTransferencias): refeitas uma vez, nos 90 dias
  const tudo = !pkmCache.transfRefeitas;
  pkmCache.transfRefeitas = true;
  pkmMarcasAoLer = pkmMarcarTransferencias(pkmCache, tudo);
  return pkmCache;
}

// O índice de um nome em `contas` (o nome inteiro em cada venda dobraria o arquivo)
let pkmContaIdx = null;
function idxConta(p, nome) {
  nome = String(nome ?? '');
  pkmContaIdx ??= new Map(p.contas.map((n, i) => [n, i]));
  let i = pkmContaIdx.get(nome);
  if (i == null) { i = p.contas.length; p.contas.push(nome); pkmContaIdx.set(nome, i); }
  return i;
}

// TRANSFERÊNCIA entre contas da mesma pessoa não é preço de mercado: na Tabela de preços de 26/10/2026 as
// vendas "fulano → fulano2" tinham mediana de 378 gemas, contra 15 das outras. Três regras:
//   · o mesmo nome tirando números, símbolos e sufixos de conta reserva (Fulano → Fulano4);
//   · nome QUASE igual (até 2 letras de diferença, 5+ letras: Ciclano → ZCiclan, Valhala → Valhalla), desde
//     que o par seja 30%+ das compras do comprador — sem isso "Beltrano13 → Beltran" (um comprador que compra
//     de todo mundo) virava transferência;
//   · comprador "exclusivo": 4+ compras do mesmo vendedor em 14 dias, e 60%+ das compras dele vêm desse
//     vendedor (Fulana → FulanaDark). Quem compra de todo mundo fica de fora (o do exemplo: 9%).
// Marca a venda com 1 na posição 14; o preço estimado (aqui, na janela e na Economia) não a usa.
const raizConta = n => String(n).toLowerCase().replace(/[^a-z]/g, '').replace(/(alt|bank|banco|farm|conta|main|reserva)+$/, '');
// Quantas letras trocar, pôr ou tirar para um nome virar o outro (Levenshtein), parando em `teto` + 1
function distanciaNomes(a, b, teto = 2) {
  if (Math.abs(a.length - b.length) > teto) return teto + 1;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const at = [i];
    for (let j = 1; j <= b.length; j++) at[j] = Math.min(ant[j] + 1, at[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...at) > teto) return teto + 1;
    ant = at;
  }
  return ant[b.length];
}
// Até 20/12/2026 as regras que contam compras (2ª e 3ª) só olhavam os últimos 14 dias e a marca de TODAS as vendas era refeita
// a cada coleta: passados os 14 dias, a transferência voltava a valer como preço de mercado. Agora cada venda é julgada com as
// compras do trecho de 14 dias dela, e só as dos últimos 14 são refeitas; as mais velhas ficam como estavam.
// Devolve as que mudaram ([[id, marca]]), para o banco dos Gastos.
const TRANSF_MS = 14 * 864e5;
let pkmMarcasAoLer = []; // as que mudaram ao abrir o app (o banco dos 🧾 Gastos pega depois)
const pkmParecidos = new Map(); // vendedor:comprador -> 'igual', 'quase' ou ''
function pkmMarcarTransferencias(p, tudo = false) {
  const agora = Date.now(), corte = agora - TRANSF_MS, mudaram = [];
  const trechos = new Map();
  for (let i = p.vendas.length - 1; i >= 0; i--) {
    const v = p.vendas[i];
    if (v[1] < corte && !tudo) break; // estão em ordem de data
    if (v[12] == null) continue;
    const n = Math.floor((agora - v[1]) / TRANSF_MS);
    let g = trechos.get(n);
    if (!g) trechos.set(n, g = { vendas: [], compras: new Map(), par: new Map() });
    const k = v[12] * 1e7 + v[13];
    g.vendas.push(v);
    g.compras.set(v[13], (g.compras.get(v[13]) || 0) + 1);
    g.par.set(k, (g.par.get(k) || 0) + 1);
  }
  for (const g of trechos.values()) for (const v of g.vendas) {
    const k = v[12] * 1e7 + v[13], n = g.par.get(k), fatia = n / g.compras.get(v[13]);
    let nome = pkmParecidos.get(k);
    if (nome == null) {
      const a = p.contas[v[12]], b = p.contas[v[13]], ra = raizConta(a), rb = raizConta(b);
      nome = a === b || (ra.length >= 4 && ra === rb) ? 'igual' : ra.length >= 5 && rb.length >= 5 && distanciaNomes(ra, rb) <= 2 ? 'quase' : '';
      pkmParecidos.set(k, nome);
    }
    const marca = nome === 'igual' || (nome === 'quase' && fatia >= 0.3) || (n >= 4 && fatia >= 0.6) ? 1 : 0;
    if (v[14] === marca) continue;
    if (v[14] === 1 || marca) { mudaram.push([v[0], marca]); pkmArquivo().mudou(v[1]); }
    v[14] = marca;
  }
  return mudaram;
}
function pkmGravar() { return pkmArquivo().gravar(pkmLer()); }

// O que o 💲 Precificador precisa de cada venda, além do que o Monitor sempre guardou (posições 15 a 18): os 6 IVs
// em 6 letras (o IV − 1 em base 32, na ordem hp atk def spAtk spDef speed), o tipo do Z-Move, as marcas (1 AoE,
// 2 Z-Move físico, 4 refino, 8 TM incerto, 16 ficha completada depois) e quantos minutos depois da venda ela foi
// lida. A ficha da Tabela de preços é a de QUANDO SE LÊ: um TM posto depois da venda não estava no preço.
const temRefino = r => {
  if (typeof r === 'string') { try { r = JSON.parse(r); } catch { return false; } }
  return !!r && typeof r === 'object' && Object.values(r).some(x => Number(x) > 0);
};
const pkmFichaExtra = (f, em, lidaEm) => [PR.ivsParaTexto(f.ivs), f.tmElemental ? String(f.tmElemental) : '',
  ((f.tmAoe ?? f.tm_aoe) ? 1 : 0) | (f.tmFisico === true ? 2 : 0) | (temRefino(f.refino) ? 4 : 0),
  Math.max(0, Math.round((lidaEm - em) / 60000))];

// COMPLETAR AS FICHAS (06/11/2026): as vendas guardadas antes do Precificador têm só a SOMA dos IVs, e o Poder
// precisa dos seis. A Tabela de preços do jogo busca por espécie (`busca`) nos últimos 30 dias, até 41 páginas de 30
// (shared/tabela-precos.mjs), e cada venda volta com a ficha inteira: o app procura cada venda guardada pelo id e
// completa os IVs. Uma espécie por vez, uma página a cada 4 s, nunca junto com a coleta do Monitor; é uma vez só
// (cada espécie fica marcada em `completar`), e as vendas novas já chegam completas. Espécie com mais de 41 páginas
// tenta também a ordem das mais caras e a das mais baratas. Do Z-Move e do AoE, a ficha de hoje só vale se a venda
// já tinha TM quando foi lida (posição 11); se hoje ela tem os dois, ou nenhum, o TM fica incerto (marca 8).
const PKM_COMPLETAR_MS = process.env.PKM_COMPLETAR_TESTE === '1' ? 50 : 4000;
let pkmCompletando = false;
async function pkmCompletarFichas() {
  return; // edição de venda: desligada
  if (pkmCompletando || pkmOcupado || !jogoLer()) return;
  const p = pkmLer();
  const c = (p.completar ??= { especies: {}, linhas: 0 });
  if (c.desligado) return;
  const corte = Date.now() - 30 * 864e5;
  const faltam = new Map(), maisVelha = new Map();
  for (const v of p.vendas) {
    if (v[4] !== 1 || v[1] < corte || v[15] != null || c.especies[v[2]]) continue;
    faltam.set(v[0], v);
    maisVelha.set(v[2], Math.min(maisVelha.get(v[2]) ?? Infinity, v[1]));
  }
  if (!faltam.size) return;
  pkmCompletando = true;
  let paginas = 0, achadas = 0, feitas = 0;
  try {
    // As espécies com mais vendas primeiro (o nome mais longo antes, quando um nome está dentro do outro)
    const fila = [...maisVelha.keys()].map(id => ({ id, nome: p.especies[id] || jogoLer()?.especies?.[id]?.n || '', n: [...faltam.values()].filter(v => v[2] === id).length }))
      .filter(e => e.nome).sort((a, b) => b.n - a.n || b.nome.length - a.nome.length);
    for (const e of fila) {
      if (c.especies[e.id]) continue; // completada junto com outra
      let achouAqui = 0, parou = '', seguir = false;
      for (const ordem of ['recentes', 'baratos', 'caros']) {
        // A próxima ordem só quando a anterior bateu nas 41 páginas sem cobrir tudo, e ainda falta venda desta espécie
        if (ordem !== 'recentes' && (!seguir || ![...faltam.values()].some(v => v[2] === e.id))) break;
        for (let pg = 0; pg < 41; pg++) {
          while (pkmOcupado) await espera(2000);
          const msg = { t: 'market.historicoGlobal', tipo: 'pokemon', moeda: 'orb', busca: e.nome, pagina: pg, seq: ++pkmSeq };
          if (ordem !== 'recentes') msg.ordem = ordem;
          const r = await pkmPedir(msg, 'historicoGlobal');
          paginas++;
          if (r?.erro) { parou = r.erro; break; }
          const linhas = (r.linhas || []).filter(l => l.tipo === 'pokemon' && l.ficha);
          // A busca tem de filtrar: se nenhuma venda da página tem o nome buscado, o jogo ignorou a busca
          if (linhas.length && !linhas.some(l => String(l.ficha.nome || '').toLowerCase().includes(e.nome.toLowerCase()))) {
            c.desligado = `a busca por espécie não filtrou (${e.nome})`;
            appLog(`pokémons: completar fichas DESLIGADO: ${c.desligado}`);
            return;
          }
          let velha = Infinity;
          for (const l of linhas) {
            velha = Math.min(velha, l.em);
            const v = faltam.get(l.id);
            if (!v || !pkmCompletarLinha(v, l.ficha)) continue;
            faltam.delete(l.id);
            achadas++; achouAqui++;
          }
          // Chegou às mais velhas que faltam, ou acabaram as vendas: a busca cobriu tudo. Na 41ª página o jogo para (e
          // diz que não tem mais): com a página cheia e sem ter chegado às mais velhas, bateu no teto.
          if (!linhas.length || (ordem === 'recentes' && velha < (maisVelha.get(e.id) ?? 0))) { seguir = false; break; }
          if (pg === 40) { seguir = linhas.length >= 30; break; }
          if (!r.temMais) { seguir = false; break; }
          await espera(PKM_COMPLETAR_MS);
        }
        if (parou) break;
      }
      if (parou) { appLog(`pokémons: completar fichas parou em ${e.nome} (${parou}); tenta de novo depois`); break; }
      c.especies[e.id] = 1;
      feitas++;
      c.linhas = (c.linhas || 0) + achouAqui;
      if (feitas % 10 === 0) { pkmGravar(); prEnviar(); }
      await espera(PKM_COMPLETAR_MS);
    }
  } finally {
    pkmCompletando = false;
    if (feitas || achadas) {
      pkmGravar();
      prEnviar();
      appLog(`pokémons: completei a ficha de ${achadas} vendas (${feitas} espécies, ${paginas} páginas); faltam ${faltam.size}`);
    }
  }
}
// Uma venda guardada ganha os IVs (e o TM, se ela já tinha TM quando foi lida) da ficha de hoje
function pkmCompletarLinha(v, f) {
  const ivs = PR.ivsParaTexto(f.ivs);
  if (!ivs) return false;
  const zHoje = f.tmElemental ? String(f.tmElemental) : '', aoeHoje = !!(f.tmAoe ?? f.tm_aoe);
  let z = '', marcas = 16 | (temRefino(f.refino) ? 4 : 0);
  if (v[11] === 1) {
    if (zHoje && aoeHoje || !zHoje && !aoeHoje) marcas |= 8;
    z = zHoje;
    if (aoeHoje) marcas |= 1;
    if (f.tmFisico === true) marcas |= 2;
  }
  while (v.length < 15) v.push(v.length === 14 ? 0 : null);
  v[15] = ivs; v[16] = z; v[17] = marcas; v[18] = null;
  pkmArquivo().mudou(v[1]);
  return true;
}

async function pkmPedir(msg, aba) {
  const wc = views[PRECO_CONTA]?.webContents;
  if (!wc || wc.isDestroyed()) return { erro: 'sem a conta 1' };
  return wc.executeJavaScript(`window.__pkmPedir ? window.__pkmPedir(${JSON.stringify(msg)}, ${JSON.stringify(aba)}) : { erro: 'jogo ainda carregando' }`).catch(e => ({ erro: e.message }));
}
const pkmMercadoAberto = () => views[PRECO_CONTA]?.webContents.executeJavaScript('window.__pkmMercadoAberto?.() ?? false').catch(() => false);
const espera = ms => new Promise(r => setTimeout(r, ms));
let pkmSeq = 900000;

// 1. Vendas novas da Tabela de preços global
// Lê até encostar nas vendas já guardadas. Antes eram no máximo 12 páginas (360 vendas) por coleta, e no
// pico do meio-dia de 26/10/2026 saíram até 88 vendas por MINUTO: o app perdeu ~500 vendas, e como a marca
// avançava mesmo assim, nenhuma coleta voltava para buscá-las. Agora a marca (`ultimaVenda`) só avança
// quando a leitura chega nela, ou quando não há mais como chegar (ver `buracos` abaixo); fora do pico
// continua sendo 1 a 3 páginas. Devolve quantas páginas leu.
async function pkmColetarVendas() {
  const p = pkmLer();
  const primeira = !p.vendas.length;
  const maxPaginas = primeira ? 40 : 120;
  // Só as de depois da marca importam (as outras nem passam daqui)
  const conhecidas = new Set(), chegaram = [];
  for (const v of p.vendas) if (v[0] > p.ultimaVenda) conhecidas.add(v[0]);
  let novas = 0, maior = p.ultimaVenda, parou = '', chegou = false, encostou = false, pg = 0, maisVelha = Infinity;
  for (; pg < maxPaginas; pg++) {
    const r = await pkmPedir({ t: 'market.historicoGlobal', tipo: 'pokemon', pagina: pg, seq: ++pkmSeq }, 'historicoGlobal');
    if (r?.erro) { parou = r.erro; break; }
    const lidaEm = Date.now();
    for (const v of r.linhas || []) {
      if (v.tipo !== 'pokemon' || !v.ficha) continue;
      if (v.id <= p.ultimaVenda) { encostou = true; continue; }
      maisVelha = Math.min(maisVelha, v.em);
      if (conhecidas.has(v.id)) continue;
      conhecidas.add(v.id);
      const f = v.ficha;
      p.especies[f.speciesId] ??= f.nome;
      const linha = [v.id, v.em, f.speciesId, Number(v.bruto) || 0, v.moeda === 'orb' ? 1 : 0, f.nota ?? null, f.level ?? null,
        f.shiny ? 1 : 0, f.potencia ?? null, f.ivTotal ?? null, f.quality ?? null, (f.tmElemental || f.tmAoe) ? 1 : 0,
        idxConta(p, v.vendedor), idxConta(p, v.comprador), 0, ...pkmFichaExtra(f, v.em, lidaEm)];
      p.vendas.push(linha);
      chegaram.push(linha);
      pkmArquivo().mudou(v.em);
      maior = Math.max(maior, v.id);
      novas++;
    }
    if (encostou || !r.temMais) { chegou = true; pg++; break; }
    await espera(1200);
  }
  // A leitura acabou sem encostar nas guardadas: o app ficou fechado tempo demais (mais de 120 páginas de vendas)
  // ou o histórico do jogo já não tem as mais velhas. As vendas entre a marca e a mais velha lida ficam faltando.
  // A marca avança assim mesmo (parada, toda coleta releria as 120 páginas, para sempre), e o trecho vai para
  // `buracos`: o "Por dia" da janela avisa que esses dias estão incompletos.
  const buraco = !encostou && !primeira && !parou && maisVelha < Infinity;
  if (buraco) {
    const de = p.vendas.reduce((m, v) => v[0] <= p.ultimaVenda && v[1] > m ? v[1] : m, 0);
    if (de && de < maisVelha) {
      p.buracos.push([de, maisVelha]);
      appLog(`pokémons: faltam as vendas de ${new Date(de).toLocaleString('pt-BR')} a ${new Date(maisVelha).toLocaleString('pt-BR')} (a leitura não alcançou as guardadas)`);
    }
  }
  if (chegou || primeira || buraco) p.ultimaVenda = maior;
  const corte = Date.now() - PKM_DIAS * 864e5;
  if (novas) p.vendas.sort((a, b) => a[1] - b[1]);
  let velhas = 0;
  while (velhas < p.vendas.length && p.vendas[velhas][1] < corte) velhas++;
  if (velhas) { p.vendas = p.vendas.slice(velhas); pkmArquivo().apagarAntes(diaDe(corte)); }
  p.buracos = p.buracos.filter(b => b[1] >= corte);
  if (novas) {
    const mudaram = pkmMarcarTransferencias(p);
    pkmDelta.novas.push(...chegaram);
    pkmDelta.marcas.push(...mudaram);
    const jaVao = new Set(chegaram.map(v => v[0]));
    GT.pokemons(p, chegaram, mudaram.filter(m => !jaVao.has(m[0]))).catch(e => appLog(`gastos: ${e.message}`)); // 🧾
  }
  if (novas || parou) appLog(`pokémons: ${novas} vendas novas em ${pg} página(s)${parou ? ` (parou: ${parou})` : ''}${!chegou && !primeira && !buraco ? ' — ainda falta encostar nas guardadas' : ''}, ${p.vendas.length} guardadas`);
  return chegou ? pg : maxPaginas;
}

// 2. A grade de espécies (anúncios e menor preço) -> diário
async function pkmColetarGrade() {
  const p = pkmLer();
  const esp = {};
  let total = Infinity, pg = 0;
  while (pg * 24 < total && pg < 40) {
    if (await pkmMercadoAberto()) return 'adiada (mercado aberto)';
    const r = await pkmPedir({ t: 'market.especies', tipo: 'pokemon', moeda: '', busca: '', ordem: 'recentes', criterios: [], elementos: [], pagina: pg }, 'especies');
    if (r?.erro) return r.erro;
    total = Number(r.total) || 0;
    for (const e of r.linhas || []) {
      esp[e.speciesId] = [e.anuncios ?? 0, e.minGold ?? null, e.minOrb ?? null, e.shinys ?? 0];
      p.especies[e.speciesId] ??= e.nome;
    }
    pg++;
    await espera(1200);
  }
  p.gradeAtual = { em: Date.now(), esp };
  const dia = (p.gradeDia[diaDe(Date.now())] ??= {});
  for (const [id, [n, g, o]] of Object.entries(esp)) {
    const d = (dia[id] ??= [n, g, o]);
    d[0] = n;
    if (g != null) d[1] = d[1] == null ? g : Math.min(d[1], g);
    if (o != null) d[2] = d[2] == null ? o : Math.min(d[2], o);
  }
  const dias = Object.keys(p.gradeDia).sort();
  for (const k of dias.slice(0, Math.max(0, dias.length - 365))) delete p.gradeDia[k];
  appLog(`pokémons: grade com ${Object.keys(esp).length} espécies`);
  return '';
}

// O VALOR de um pokemon: a mediana do preço das vendas MAIS PARECIDAS com ele (mesma espécie e moeda,
// últimos 30 dias). "Parecida" pesa a nota (o principal), o nível (que mexe muito no preço — um Nv 500
// vale outra coisa), a potência e o TM; shiny só se compara com shiny. Começou como uma reta
// log(preço) × nota, mas as vendas se concentram em N3,5–5 e a reta extrapolava para bilhões: a
// mediana dos vizinhos não inventa preço onde não houve venda. Sem vendas parecidas, sem valor.
// Mesma conta em pokemons.html.
function pkmAvaliar(vendas, especie, moeda, alvo, minVendas) {
  const corte = Date.now() - 30 * 864e5;
  const cand = vendas.filter(v => !v[14] && v[2] === especie && v[4] === moeda && !!v[7] === !!alvo.shiny && v[5] != null && v[3] > 0 && v[1] >= corte);
  if (cand.length < minVendas || alvo.nota == null) return null;
  const lg = x => Math.log10(Math.max(1, Number(x) || 1));
  const dist = v => Math.abs(v[5] - alvo.nota) / 0.2 + Math.abs(lg(v[6]) - lg(alvo.nivel)) / 0.25
    + (v[8] !== alvo.potencia ? 0.6 : 0) + (!!v[11] !== !!alvo.tm ? 1 : 0);
  const viz = cand.map(v => ({ v, d: dist(v) })).sort((a, b) => a.d - b.d).slice(0, Math.min(8, cand.length));
  const dm = viz.reduce((s, x) => s + x.d, 0) / viz.length;
  if (dm > 3) return null; // nada parecido o bastante
  const p = viz.map(x => x.v[3]).sort((a, b) => a - b), k = p.length >> 1;
  return { valor: p.length % 2 ? p[k] : (p[k - 1] + p[k]) / 2, n: viz.length, distancia: dm };
}

// Linha compacta de um anúncio de pokemon (a janela lê pelas posições):
//   [idAnuncio, preco, moeda(0 coins, 1 gemas), nota, nivel, shiny, potencia, vendedor, compravelEm, tm, ivTotal, qualidade,
//    ivs [hp, atk, def, spAtk, spDef, speed] | null, tipo do Z-Move | '', Z-Move físico (1/0), especie]
// O IV de cada stat e o Z-Move vêm na ficha do anúncio (é o que a ficha do jogo desenha); anúncio antigo pode vir sem.
const IV_CHAVES = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
function linhaDoAnuncio(a) {
  const f = a.ficha;
  return [a.id, Number(a.preco) || 0, a.moeda === 'orb' ? 1 : 0, f.nota ?? null, f.level ?? null, f.shiny ? 1 : 0, f.potencia ?? null,
    a.vendedor ?? '', a.compravelEm ?? 0, (f.tmElemental || f.tmAoe) ? 1 : 0, f.ivTotal ?? null, f.quality ?? null,
    f.ivs && typeof f.ivs === 'object' ? IV_CHAVES.map(k => Number(f.ivs[k]) || 0) : null,
    f.tmElemental ? String(f.tmElemental) : '', f.tmFisico === true ? 1 : 0, Number(f.speciesId) || 0];
}
// O Mercado do jogo ORDENA por estes critérios (ORDER BY ... DESC, e o "mais baratos" fecha); são os do
// menu "Filtrar por" da vitrine. A janela usa o IV de ATK ou de SP.ATK, conforme os golpes da espécie.
const PKM_CRITERIOS = new Set(['ivAtk', 'ivSpAtk', 'ivSpd', 'nota', 'iv', 'qualidade', 'potencia', 'nivel']);
const pkmErroDaConta = erro => erro === 'sem conexão com o jogo' || erro === 'jogo ainda carregando'
  ? 'A Conta 1 não está conectada ao jogo agora (entrando ou reconectando). Tente de novo em instantes.'
  : `o jogo não respondeu (${erro}). Tente de novo.`;

// 3. Avalia os anúncios das espécies observadas e avisa as pechinchas
// Os filtros que o próprio servidor aceita no `market.listar` (as faixas da barra do Mercado do jogo e
// o "Só shiny"): com eles a busca recorta TODOS os anúncios da espécie, e não só as primeiras páginas.
function pkmFiltrosServidor(f) {
  if (!f || typeof f !== 'object') return {};
  const out = {};
  const num = (v, dec) => { const n = Number(String(v ?? '').replace(',', '.')); return v === '' || v == null || !Number.isFinite(n) ? '' : dec ? String(n) : Math.round(n); };
  for (const [c, dec] of [['nivelMin', 0], ['nivelMax', 0], ['potenciaMin', 0], ['potenciaMax', 0], ['ivMin', 0], ['ivMax', 0], ['qualidadeMin', 1], ['qualidadeMax', 1], ['notaMin', 1], ['notaMax', 1]]) {
    const v = num(f[c], dec);
    if (v !== '') out[c] = v;
  }
  if (f.shiny === 'so') out.soShiny = true;
  return out;
}

async function pkmAvaliarObservadas(soEstas = null, filtros = null) {
  const p = pkmLer(), o = pkmOpcoes();
  const lista = soEstas ?? o.observadas;
  const novos = [];
  const fs_ = pkmFiltrosServidor(filtros);
  // "⚔ Atacantes" na janela: os anúncios com o maior IV de ATK (ou SP.ATK) primeiro, em vez dos mais baratos
  const criterios = PKM_CRITERIOS.has(filtros?.criterio) ? [filtros.criterio] : [];
  for (const especie of lista) {
    if (await pkmMercadoAberto()) return 'adiada (mercado aberto)';
    const linhas = [];
    for (let pg = 0; pg < 3; pg++) {
      const r = await pkmPedir({ t: 'market.listar', tipo: 'pokemon', moeda: '', busca: '', ordem: 'baratos', criterios, elementos: [], pagina: pg, especieId: especie, ...fs_ }, 'vitrine');
      // Falhou já na 1ª página: não grava lista vazia por cima da que existia, e diz o porquê
      if (r?.erro && pg === 0) return pkmErroDaConta(r.erro);
      if (r?.erro) break;
      for (const a of r.linhas || []) {
        if (a.tipo !== 'pokemon' || !a.ficha) continue;
        p.especies[a.ficha.speciesId] ??= a.ficha.nome;
        linhas.push(linhaDoAnuncio(a));
      }
      if ((pg + 1) * 24 >= (Number(r.total) || 0)) break;
      await espera(1200);
    }
    p.ofertas[especie] = { em: Date.now(), linhas, filtros: fs_, pedido: filtros ?? {} };
    // Aviso de pechincha só nas espécies observadas ★ (olhar uma espécie na janela não dispara aviso)
    if (!o.observadas.includes(especie)) { await espera(1200); continue; }
    for (const moeda of [0, 1]) {
      for (const l of linhas) {
        if (l[2] !== moeda || l[3] == null) continue;
        const av = pkmAvaliar(p.vendas, especie, moeda, { nota: l[3], nivel: l[4], shiny: l[5], potencia: l[6], tm: l[9] }, o.minVendas);
        if (!av) continue;
        const est = av.valor;
        const desconto = (est - l[1]) / est * 100;
        if (desconto < o.alertaPct) continue;
        if (p.avisados[l[0]] != null && l[1] >= p.avisados[l[0]]) continue;
        p.avisados[l[0]] = l[1];
        novos.push({ em: Date.now(), especie, anuncio: l[0], preco: l[1], moeda, nota: l[3], nivel: l[4], estimado: Math.round(est), desconto: Math.round(desconto), vendedor: l[7] });
      }
    }
    await espera(1200);
  }
  if (novos.length) {
    p.alertas.push(...novos);
    if (p.alertas.length > 200) p.alertas.splice(0, p.alertas.length - 200);
    const ids = new Set(Object.values(p.ofertas).flatMap(x => x.linhas.map(l => String(l[0]))));
    for (const k of Object.keys(p.avisados)) if (!ids.has(k)) delete p.avisados[k]; // anúncio que sumiu
    const fmt = v => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
    for (const a of novos) appLog(`pokémons: PECHINCHA ${p.especies[a.especie]} N${a.nota} a ${a.preco} (estimado ${a.estimado}, -${a.desconto}%)`);
    if (o.alertas && Notification.isSupported()) {
      const n = new Notification({
        title: novos.length === 1 ? '🐉 Pechincha de pokémon no RMT' : `🐉 ${novos.length} pechinchas de pokémon no RMT`,
        body: novos.slice(0, 4).map(a => `${p.especies[a.especie]} N${(a.nota ?? 0).toFixed(2)}: ${fmt(a.preco)} ${a.moeda ? 'gemas' : 'coins'} (vale ~${fmt(a.estimado)}, −${a.desconto}%)`).join('\n')
      });
      dcAviso('mercado', n.title, n.body);
      n.on('click', () => abrirPokemons({ especie: novos[0].especie }));
      n.show();
    }
  }
  return '';
}

// ⚔ ATACANTES de todas as espécies: os anúncios com o MAIOR IV de ATK e os com o maior IV de SP.ATK (o
// próprio Mercado ordena por IV de cada stat), 3 páginas de cada — os mais baratos dentro do mesmo IV.
// Se o IV alto está no stat que os golpes da espécie usam, quem julga é a janela (pokemons.html).
// São 6 pedidos, 1,2 s entre eles, e só quando a pessoa clica.
async function pkmBuscarAtacantes(moeda, filtros) {
  const p = pkmLer();
  const fs_ = pkmFiltrosServidor(filtros);
  const linhas = new Map();
  for (const criterio of ['ivAtk', 'ivSpAtk']) {
    for (let pg = 0; pg < 3; pg++) {
      if (await pkmMercadoAberto()) return 'adiada (mercado aberto)';
      const r = await pkmPedir({ t: 'market.listar', tipo: 'pokemon', moeda, busca: '', ordem: 'baratos', criterios: [criterio], elementos: [], pagina: pg, especieId: 0, ...fs_ }, 'vitrine');
      if (r?.erro && !linhas.size) return pkmErroDaConta(r.erro);
      if (r?.erro) break;
      for (const a of r.linhas || []) {
        if (a.tipo !== 'pokemon' || !a.ficha) continue;
        p.especies[a.ficha.speciesId] ??= a.ficha.nome;
        linhas.set(a.id, linhaDoAnuncio(a));
      }
      if ((pg + 1) * 24 >= (Number(r.total) || 0)) break;
      await espera(1200);
    }
  }
  p.atacantes = { em: Date.now(), moeda, linhas: [...linhas.values()], pedido: filtros ?? {} };
  return '';
}

// ✨ SHINY e P5 de todas as espécies (13/11/2026): os anúncios só de shiny e os só de potência 5, os mais baratos
// primeiro, 3 páginas de cada. São até 6 pedidos, 1,2 s entre eles, e só quando a pessoa clica. Quem separa e
// avalia cada um é a janela (pokemons.html).
async function pkmBuscarRaros(moeda) {
  const p = pkmLer();
  const linhas = new Map();
  for (const filtro of [{ shiny: 'so' }, { potenciaMin: 5, potenciaMax: 5 }]) {
    const fs_ = pkmFiltrosServidor(filtro);
    for (let pg = 0; pg < 3; pg++) {
      if (await pkmMercadoAberto()) return 'adiada (mercado aberto)';
      const r = await pkmPedir({ t: 'market.listar', tipo: 'pokemon', moeda, busca: '', ordem: 'baratos', criterios: [], elementos: [], pagina: pg, especieId: 0, ...fs_ }, 'vitrine');
      if (r?.erro && !linhas.size) return pkmErroDaConta(r.erro);
      if (r?.erro) break;
      for (const a of r.linhas || []) {
        if (a.tipo !== 'pokemon' || !a.ficha) continue;
        p.especies[a.ficha.speciesId] ??= a.ficha.nome;
        linhas.set(a.id, linhaDoAnuncio(a));
      }
      if ((pg + 1) * 24 >= (Number(r.total) || 0)) break;
      await espera(1200);
    }
  }
  p.raros = { em: Date.now(), moeda, linhas: [...linhas.values()] };
  return '';
}

// ---------- Dados do jogo: golpes, tipos e stats-base de cada espécie, e os ícones ----------
// O catálogo de espécies é montado no CLIENTE do jogo, a partir de vários arquivos públicos e ajustes
// (as planilhas de golpes, os golpes de 600, as megas…) — o creatures.json cru do Glaceon nem tem os
// golpes que a ficha mostra. Para ver os mesmos golpes, o app roda essa montagem com o código do próprio
// jogo (dados-jogo.js) numa janela escondida aberta no robots.txt do site: mesma origem dos arquivos,
// sem jogo, sem login e sem socket. Junto vêm os retratos do atlas de marcadores, numa folha de 32 px.
// Fica em jogo-especies.json + jogo-icones.png e é refeito a cada 3 dias ou pelo botão da janela.
// Versão 2 (Pokédex de consulta): + evoluções e "tem Mega" por espécie e jogo-sprites.png, os retratos em
// tamanho real. Dados de versão antiga são refeitos na próxima montagem (5 min depois de abrir o app).
const JOGO_VERSAO = 3; // 3 (26/11/2026): + a passiva de PvP de cada espécie (pv) e as passivas
const jogoEspPath = () => path.join(app.getPath('userData'), 'jogo-especies.json');
const jogoIcoPath = () => path.join(app.getPath('userData'), 'jogo-icones.png');
const jogoSprPath = () => path.join(app.getPath('userData'), 'jogo-sprites.png');
let jogoDados, jogoMontando = false, jogoErro = '';
function jogoLer() {
  if (jogoDados !== undefined) return jogoDados;
  try { jogoDados = JSON.parse(fs.readFileSync(jogoEspPath(), 'utf8')); } catch { jogoDados = null; }
  return jogoDados;
}
async function jogoMontar(forcar = false) {
  const d = jogoLer();
  const valem = d?.v === JOGO_VERSAO && Date.now() - d.em < 3 * 864e5 && fs.existsSync(jogoIcoPath()) && fs.existsSync(jogoSprPath());
  if (jogoMontando || (!forcar && valem)) return;
  jogoMontando = true;
  pkmEnviar();
  pdEnviar();
  const w = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:dados-jogo', sandbox: true, contextIsolation: true } });
  try {
    await w.loadURL('https://pokeidle.io/robots.txt');
    const r = await w.webContents.executeJavaScript(fs.readFileSync(path.join(__dirname, 'dados-jogo.js'), 'utf8'));
    const { png, ...icones } = r.icones, { png: sprPng, ...sprites } = r.sprites;
    fs.writeFileSync(jogoIcoPath(), Buffer.from(png.split(',')[1], 'base64'));
    fs.writeFileSync(jogoSprPath(), Buffer.from(sprPng.split(',')[1], 'base64'));
    jogoDados = { ...r, icones, sprites };
    fs.writeFileSync(jogoEspPath(), JSON.stringify(jogoDados));
    jogoErro = '';
    appLog(`dados do jogo: ${Object.keys(r.especies).length} espécies, ${icones.n} ícones`);
  } catch (e) {
    jogoErro = e.message;
    appLog(`dados do jogo: não montei (${e.message})`);
  } finally {
    if (!w.isDestroyed()) w.destroy();
    jogoMontando = false;
    pkmJogoEnviar();
    pdEnviar();
    huJogoEnviar();
    pkmEnviar();
  }
}
// Vai para a janela uma vez ao abrir e depois de cada montagem (a folha de ícones vai como data URL)
function pkmJogoEnviar() {
  if (!pkmWin || pkmWin.isDestroyed()) return;
  const d = jogoLer();
  let png = null;
  try { if (d) png = `data:image/png;base64,${fs.readFileSync(jogoIcoPath()).toString('base64')}`; } catch {}
  pkmWin.webContents.send('pkjogo', d ? { em: d.em, especies: d.especies, icones: png ? { ...d.icones, png } : null } : null);
}

// Uma coleta por vez; a cada minuto vê o que está vencido
async function pkmTalvezColetar(forcar = null) {
  if (pkmOcupado || (!forcar && (semJogo() || !cfg.pokemonsUsado))) return;
  const o = pkmOpcoes(), agora = Date.now();
  const venc = k => forcar === k || forcar === 'tudo' || agora - pkmUlt[k] >= o[`${k}Min`] * 60000 - 5000;
  if (!venc('vendas') && !venc('grade') && !(venc('avaliar') && o.observadas.length)) return;
  pkmOcupado = true;
  pkmEnviar();
  try {
    // Mercado agitado (muitas páginas, ou a leitura não chegou nas guardadas): a próxima coleta vem em 5 min
    if (venc('vendas')) { pkmUlt.vendas = agora; if (await pkmColetarVendas() > 8) pkmUlt.vendas = agora - Math.max(0, o.vendasMin - 5) * 60000; }
    if (venc('grade')) { const r = await pkmColetarGrade(); if (!r) pkmUlt.grade = agora; else appLog(`pokémons: grade ${r}`); }
    if (venc('avaliar') && o.observadas.length) { const r = await pkmAvaliarObservadas(); if (!r) pkmUlt.avaliar = agora; else appLog(`pokémons: avaliação ${r}`); }
    pkmGravar();
  } catch (e) {
    appLog(`pokémons: erro (${e.message})`);
  } finally {
    pkmOcupado = false;
    pkmEnviar();
    ecEnviar();
    pkmRodarPendente(); // um pedido da janela que chegou durante a coleta
    prEnviar();
  }
}

// As janelas do Monitor e da Economia leem só as 15 primeiras posições de cada venda (as do Precificador ficam aqui)
const pkmCurta = v => (v.length > 15 ? v.slice(0, 15) : v);
// A janela recebe as vendas inteiras uma vez, ao abrir; depois, só as que chegaram e as marcas que mudaram (20/12/2026: eram
// 385 mil linhas copiadas a cada aviso, duas vezes por coleta)
const pkmDelta = { cheia: false, novas: [], marcas: [] };
function pkmEnviar(foco) {
  if (!pkmWin || pkmWin.isDestroyed()) { pkmDelta.cheia = false; pkmDelta.novas = []; pkmDelta.marcas = []; return; }
  const p = pkmLer(), o = pkmOpcoes();
  const vendas = pkmDelta.cheia ? { vendasNovas: pkmDelta.novas.map(pkmCurta), marcas: pkmDelta.marcas } : { vendas: p.vendas.map(pkmCurta) };
  pkmDelta.cheia = true; pkmDelta.novas = []; pkmDelta.marcas = [];
  pkmWin.webContents.send('pkstate', {
    especies: p.especies, ...vendas, contas: p.contas, buracos: p.buracos, gradeAtual: p.gradeAtual, gradeDia: p.gradeDia,
    ofertas: p.ofertas, atacantes: p.atacantes ?? null, raros: p.raros ?? null, alertas: p.alertas, opcoes: o, ocupado: pkmOcupado, ult: pkmUlt, foco: foco ?? null,
    aviso: pkmAviso, jogo: { em: jogoLer()?.em ?? 0, montando: jogoMontando }
  });
}

function abrirPokemons(foco) {
  if (!cfg.pokemonsUsado) { cfg.pokemonsUsado = true; saveCfg(); }
  if (pkmWin && !pkmWin.isDestroyed()) {
    if (pkmWin.isMinimized()) pkmWin.restore();
    pkmWin.focus();
    if (foco) pkmEnviar(foco);
    return;
  }
  pkmWin = new BrowserWindow({
    width: 1250, height: 830, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Monitor de Pokémons',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  pkmWin.on('page-title-updated', e => e.preventDefault());
  pkmWin.loadFile(path.join(__dirname, 'pokemons.html'));
  pkmWin.webContents.on('did-finish-load', () => { pkmDelta.cheia = false; pkmJogoEnviar(); pkmEnviar(foco); shinyEnviar(); });
  pkmWin.on('closed', () => { pkmWin = null; });
  if (!jogoLer()) jogoMontar();
}

function pkmSalvarOpcoes(novo) {
  const o = pkmOpcoes();
  for (const k of ['vendasMin', 'gradeMin', 'avaliarMin', 'alertaPct', 'minVendas']) if (k in (novo ?? {})) o[k] = Number(novo[k]);
  if ('alertas' in (novo ?? {})) o.alertas = !!novo.alertas;
  if (Array.isArray(novo?.observadas)) o.observadas = novo.observadas;
  pkmOpcoes();
  saveCfg();
  pkmEnviar();
}

// ---------- 📡 Radar do Mercado: cada anúncio de pokémon avaliado pelas vendas reais (21/11/2026, pedido do dono) ----------
// A conta (veredito, oportunidade, lucro) mora em radar.js; aqui ficam os dados e o caminho até a tela.
// De onde vêm os anúncios: TODA vitrine de pokémon que passa pelo socket de qualquer conta (a pessoa navegando no Mercado,
// o Sniper, o Monitor de Pokémons) cai na fila do RADAR_SCRIPT da página; ela avisa pelo console e o app vem buscar,
// avalia e devolve as avaliações, que a página desenha como etiqueta em cada card. Para os alertas, a VARREDURA pergunta
// pela Conta 1, a cada `varrerMin` minutos, as 2 primeiras páginas dos anúncios mais recentes (48 anúncios, 2 pedidos com
// 1,2 s entre eles): bem menos que o Sniper. Nada vai para servidor nenhum além do próprio jogo.
// O valor de referência: em gemas, o do 💲 Precificador (vendas parecidas pela força, com os Adicionais); sem os 6 IVs,
// em coins ou quando o Precificador não acha nada, a mediana das vendas mais parecidas do Monitor (pkmAvaliar).
const RD = require('./radar.js');
const RD_MAX = 2500;                  // anúncios guardados para a janela (os vistos há mais tempo saem primeiro)
const RD_VALIDADE = 3 * 3600e3;       // anúncio não visto há 3 h sai da lista (pode ter sido vendido)
const RD_RETENCAO = 120e3;            // a retenção do anúncio novo: ele foi posto ~2 min antes do `compravelEm`
let rdWin = null, rdCtxCache = null, rdUltVarredura = 0, rdVarrendo = false, rdAviso = '';
const rdAnuncios = new Map();         // id -> { visto, a (o anúncio compacto), av (a avaliação), precoAv }
const rdAvisados = new Map();         // id -> preço avisado (o mesmo anúncio só avisa de novo se baixar o preço)

const rdOpcoes = () => {
  cfg.radar ??= {};
  const o = cfg.radar;
  return Object.assign(o, {
    etiquetas: o.etiquetas !== false,
    alertas: o.alertas !== false,
    alertaMin: RD.NIVEL[o.alertaMin] >= RD.NIVEL.bom ? o.alertaMin : 'otimo',
    varrer: o.varrer !== false,
    varrerMin: Math.min(30, Math.max(2, Number(o.varrerMin) || 3)),
    minVendas: Math.min(20, Math.max(2, Number(o.minVendas) || 4)),
    semOutland: o.semOutland === true,
    soPassiva: o.soPassiva === true,
    pots: Array.isArray(o.pots) ? [...new Set(o.pots.map(Number).filter(p => p >= 1 && p <= 5))].sort() : [],
    favAuto: o.favAuto === true,
    favMin: o.favMin === 'otimo' ? 'otimo' : 'excepcional',
    favConta: Number.isInteger(o.favConta) && o.favConta >= 0 && o.favConta < TOTAL ? o.favConta : 0
  });
};
// 🛡 Passivas do PvP (26/11/2026, pedido do dono): a passiva da espécie (jogo-especies.json, `pv`, do
// shared/pvp-passivas.mjs) ou, se ela ainda evolui, a das últimas evoluções dela (o jogo dá a passiva à última).
// Uma espécie que se ramifica pode chegar a mais de uma passiva.
let pvCache = null;
function pvDe(sp) {
  const d = jogoLer();
  if (!d?.especies || !d.passivas) return [];
  if (pvCache?.em !== d.em) pvCache = { em: d.em, m: new Map() };
  sp = Number(sp);
  if (pvCache.m.has(sp)) return pvCache.m.get(sp);
  const out = new Set(), visto = new Set();
  const ir = id => {
    if (visto.has(id)) return;
    visto.add(id);
    const e = d.especies[id];
    if (!e) return;
    const filhos = (e.e || []).filter(k => k !== id && d.especies[k]);
    if (!filhos.length) { if (e.pv) out.add(e.pv); return; }
    filhos.forEach(ir);
  };
  ir(sp);
  const r = [...out];
  pvCache.m.set(sp, r);
  return r;
}
// Com "Só com passiva de PvP", a lista e os avisos do Radar ficam só com elas (as etiquetas no jogo continuam)
const rdForaDaPassiva = a => rdOpcoes().soPassiva && !pvDe(a?.especie).length;
// 💪 Só as potências marcadas (17/12/2026, pedido do dono: "opção de escolher somente P4 P3"). Nenhuma marcada = todas.
// Vale para a lista, os avisos e o favoritar, como a passiva.
const rdForaDaPotencia = a => { const p = rdOpcoes().pots; return p.length > 0 && !p.includes(Number(a?.potencia)); };
const rdForaDoFiltro = a => rdForaDaPassiva(a) || rdForaDaPotencia(a);
// Pokémon de Outland (shared/outland.mjs: isOutlandPokeId, e os ids antigos de antes do remapeamento). Com "Sem Outland"
// (26/11/2026, pedido do dono) eles saem da lista, dos avisos e das etiquetas no Mercado.
const rdOutland = sp => (sp >= 2001 && sp < 2059) || (sp >= 10501 && sp < 10548);
const rdEscondido = a => rdOpcoes().semOutland && rdOutland(Number(a?.especie));

// O contexto das vendas, refeito quando chega venda nova: por espécie, moeda e shiny, as notas vendidas (a raridade), as
// vendas dos 7 dias (se vende rápido), as dos 30 dias (vendas parecidas e a venda recente perto do preço) e a tendência
// (a mediana dos 3 últimos dias contra a dos 27 de antes); e a força (⚔ Nv100) de tudo o que foi vendido em gemas (a régua).
function rdCtx() {
  const p = pkmLer(), d = jogoLer();
  const chave = `${p.vendas.length}|${p.vendas.at(-1)?.[0]}|${d?.em ?? 0}`;
  if (rdCtxCache?.chave === chave && Date.now() - rdCtxCache.em < 15 * 60000) return rdCtxCache;
  const agora = Date.now(), c30 = agora - 30 * 864e5, c7 = agora - 7 * 864e5, c3 = agora - 3 * 864e5;
  const grupos = new Map(), notas = new Map();
  for (const v of p.vendas) {
    if (v[14] || v[1] < c30 || !(v[3] > 0)) continue;
    const k = `${v[2]}|${v[4]}|${v[7] ? 1 : 0}`;
    let g = grupos.get(k);
    if (!g) grupos.set(k, g = { v7: 0, vendas: [], recentes: [], antes: [] });
    if (v[1] >= c7) g.v7++;
    g.vendas.push([v[1], v[3], v[5], v[6], v[8]]); // em, preço, nota, nível, potência
    (v[1] >= c3 ? g.recentes : g.antes).push(v[3]);
    if (v[5] != null) {
      const kn = `${v[2]}|${v[7] ? 1 : 0}`;
      if (!notas.has(kn)) notas.set(kn, []);
      notas.get(kn).push(Number(v[5]));
    }
  }
  for (const g of grupos.values()) {
    const r = RD.mediana(g.recentes), a = RD.mediana(g.antes);
    g.tendencia = g.recentes.length >= 5 && g.antes.length >= 5 && a > 0 ? r / a : null;
    delete g.recentes; delete g.antes;
  }
  for (const l of notas.values()) l.sort((x, y) => x - y);
  const pc = prCtx();
  const pves = pc.erro ? [] : pc.rows.map(r => r.pve).filter(Number.isFinite).sort((x, y) => x - y);
  rdCtxCache = { chave, em: Date.now(), grupos, notas, pves, cat: pc.erro ? null : pc.cat };
  return rdCtxCache;
}

// As vendas PARECIDAS com o anúncio: mesma espécie, moeda e shiny, nota a até 0,6, potência igual e nível entre a metade e o dobro
const rdParecida = (s, a) => s[2] != null && Math.abs(s[2] - a.nota) <= 0.6 && s[4] === a.potencia && s[3] >= a.nivel / 2 && s[3] <= a.nivel * 2;

function rdReferencia(a, c) {
  const moedaN = a.moeda === 'orb' ? 1 : 0;
  const g = c.grupos.get(`${a.especie}|${moedaN}|${a.shiny ? 1 : 0}`);
  const parecidas = g ? g.vendas.filter(s => rdParecida(s, a)).length : 0;
  let ref = null, pve = null;
  const ivs = Array.isArray(a.ivs) && a.ivs.length === 6 && a.ivs.every(x => x >= 1 && x <= 32) ? Object.fromEntries(PR.STATS.map((k, i) => [k, a.ivs[i]])) : null;
  if (a.moeda === 'orb' && ivs && a.qualidade > 0 && a.potencia >= 1) {
    const r = prPrecificar({ speciesId: a.especie, level: a.nivel, potencia: a.potencia, quality: a.qualidade, shiny: a.shiny, ivs,
      tmElemental: a.z || null, tmAoe: a.aoe, nota: a.nota }, true);
    if (!r.erro) pve = r.pve ?? null;
    if (!r.erro && r.available && r.median > 0) ref = { valor: r.median, low: r.low, high: r.high, n: parecidas, conf: r.confidence?.percent ?? null };
  }
  if (pve == null && ivs && c.cat) { try { pve = c.cat.avaliar({ ivs, quality: a.qualidade, potencia: a.potencia, shiny: a.shiny }, a.especie)?.pve ?? null; } catch {} }
  if (!ref && a.nota != null) {
    const av = pkmAvaliar(pkmLer().vendas, a.especie, moedaN, { nota: a.nota, nivel: a.nivel, shiny: a.shiny, potencia: a.potencia, tm: a.tm }, 3);
    if (av) ref = { valor: av.valor, low: null, high: null, n: Math.max(parecidas, av.n), conf: null };
  }
  return { ref, pve, g };
}

// Um anúncio cru da vitrine (com a ficha), no formato que o Radar guarda
function rdCompactar(l) {
  const f = l.ficha || {};
  return { id: Number(l.id), preco: Number(l.preco) || 0, moeda: l.moeda === 'orb' ? 'orb' : 'gold', compravelEm: Number(l.compravelEm) || 0,
    vendedor: String(l.vendedor ?? ''), especie: Number(f.speciesId) || 0, nome: String(f.nome || ''), nota: f.nota != null ? Number(f.nota) : null,
    nivel: Number(f.level) || 0, shiny: !!f.shiny, potencia: Number(f.potencia) || 0, ivTotal: f.ivTotal != null ? Number(f.ivTotal) : null,
    qualidade: Number(f.quality ?? f.qualidade) || 0, ivs: f.ivs && typeof f.ivs === 'object' ? IV_CHAVES.map(k => Number(f.ivs[k]) || 0) : null,
    z: f.tmElemental ? String(f.tmElemental) : '', aoe: !!(f.tmAoe ?? f.tm_aoe), tm: !!(f.tmElemental || f.tmAoe || f.tm_aoe) };
}

function rdAvaliarUm(a, c, outros) {
  const { ref, pve, g } = rdReferencia(a, c);
  const agora = Date.now(), o = rdOpcoes();
  const motivos = {};
  // Outro anúncio igual (espécie, moeda, shiny, potência, nota a até 0,2) por até 10% a mais: a pechincha não é única
  motivos.duplicado = outros.some(b => b.id !== a.id && b.especie === a.especie && b.moeda === a.moeda && b.shiny === a.shiny && b.potencia === a.potencia
    && b.nota != null && a.nota != null && Math.abs(b.nota - a.nota) <= 0.2 && b.preco <= a.preco * 1.1);
  motivos.queda = g?.tendencia != null && g.tendencia < 0.8;
  motivos.parado = a.compravelEm > 0 && agora - (a.compravelEm - RD_RETENCAO) > 2 * 864e5;
  // Um parecido vendido nas últimas 24 h por até 15% acima deste preço: o mercado paga mesmo por volta disto
  motivos.vendaPerto = !!g && g.vendas.some(s => s[0] >= agora - 864e5 && rdParecida(s, a) && s[1] <= a.preco * 1.15);
  const regua = pve != null && c.pves.length >= 30 ? Math.round(RD.fracaoAbaixo(c.pves, pve) * 100) : null;
  const av = RD.avaliar(a, ref, { minVendas: o.minVendas, vendas7d: g?.v7 ?? 0, regua, motivos });
  const ln = c.notas.get(`${a.especie}|${a.shiny ? 1 : 0}`);
  const rar = a.nota != null && ln?.length >= 10 ? Math.max(1, Math.round((1 - RD.fracaoAbaixo(ln, a.nota + 1e-9)) * 100)) : null;
  return { ...av, rar, reg: regua, f: pve != null ? Math.round(pve) : null, ppf: pve > 0 ? Math.round(a.preco / pve * 100) / 100 : null,
    iu: RD.ivUtil(jogoLer()?.especies?.[a.especie], a.ivs), v7: g?.v7 ?? 0 };
}

// A chave com que a página acha o card do anúncio: o que o card mostra (nível, IV total e nota com 2 casas)
const rdChaveCard = a => `${a.nivel}|${a.ivTotal}|${Math.round((a.nota ?? 0) * 100)}`;

// Os anúncios que uma conta mandou: avalia (cada um uma vez por preço, refeito a cada 10 min), guarda para a janela,
// avisa as pechinchas e devolve as etiquetas para a página daquela conta
const rdColhendo = new Set();
async function rdColher(i) {
  if (rdColhendo.has(i)) return;
  rdColhendo.add(i);
  try {
    await espera(250); // junta as vitrines que chegam em sequência
    const wc = views[i]?.webContents;
    if (!wc || wc.isDestroyed()) return;
    const lista = await wc.executeJavaScript('window.__pkmRadar ? window.__pkmRadar.tirar() : []').catch(() => []);
    if (!Array.isArray(lista) || !lista.length) return;
    if (!jogoLer()) { if (!jogoMontando) jogoMontar(); }
    const c = rdCtx(), agora = Date.now(), novos = [], marcas = [], paraFav = [];
    const chegaram = lista.map(rdCompactar).filter(a => a.id > 0 && a.especie > 0 && a.preco > 0);
    const outros = [...chegaram, ...[...rdAnuncios.values()].map(x => x.a)];
    let feitos = 0;
    for (const a of chegaram) {
      const ja = rdAnuncios.get(a.id);
      let av = ja?.av;
      if (!ja || ja.precoAv !== a.preco || agora - ja.avEm > 10 * 60000 || ja.ctx !== c.chave) {
        av = rdAvaliarUm(a, c, outros);
        if (++feitos % 8 === 0) await new Promise(r => setImmediate(r)); // cede a vez ao resto do app
      }
      rdAnuncios.set(a.id, { visto: agora, a, av, precoAv: a.preco, avEm: ja && av === ja.av ? ja.avEm : agora, ctx: c.chave, desde: ja?.desde ?? agora });
      if (rdEscondido(a)) continue; // Sem Outland: nem etiqueta nem aviso
      marcas.push({ k: rdChaveCard(a), p: a.preco, av: { v: av.v, vs: av.vs, med: av.med, n: av.n, rar: av.rar, iu: av.iu, f: av.f, op: av.op, lucro: av.lucro, aprox: av.aprox, motivos: av.motivos } });
      if (!rdForaDoFiltro(a) && RD.atende(av.v, rdOpcoes().alertaMin) && !(rdAvisados.get(a.id) <= a.preco)) { rdAvisados.set(a.id, a.preco); novos.push({ a, av }); }
      const of = rdOpcoes();
      if (of.favAuto && !rdForaDoFiltro(a) && RD.atende(av.v, of.favMin) && !rdFavoritados.has(a.id)) paraFav.push({ a, av });
    }
    if (paraFav.length) await rdFavoritar(paraFav);
    // Lista e avisos que já não servem: o que não é visto há 3 h, e o que passou do limite
    for (const [id, x] of rdAnuncios) if (agora - x.visto > RD_VALIDADE) { rdAnuncios.delete(id); rdAvisados.delete(id); }
    if (rdAnuncios.size > RD_MAX) for (const [id] of [...rdAnuncios].sort((x, y) => x[1].visto - y[1].visto).slice(0, rdAnuncios.size - RD_MAX)) rdAnuncios.delete(id);
    if (rdOpcoes().etiquetas) wc.executeJavaScript(`window.__pkmRadar && window.__pkmRadar.marcas(${JSON.stringify(marcas)})`).catch(() => {});
    if (novos.length) rdAvisar(novos);
    rdEnviarLogo();
  } catch (e) {
    appLog(`radar: erro (${e.message})`);
  } finally {
    rdColhendo.delete(i);
    const wc = views[i]?.webContents;
    if (wc && !wc.isDestroyed()) wc.executeJavaScript('window.__pkmRadar && window.__pkmRadar.pendentes ? window.__pkmRadar.pendentes() : 0')
      .then(n => { if (n > 0) rdColher(i); }).catch(() => {});
  }
}

const rdFmt = v => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 });

// ⭐ Favoritar automático (26/11/2026, pedido do dono): o anúncio com o veredito escolhido (ÓTIMO ou só EXCEPCIONAL) vai
// para os favoritos do Mercado da conta escolhida, o mesmo pedido do botão ⭐ do jogo (market.favoritar). O jogo guarda
// até 60 por conta: cheio, o app para e avisa uma vez. Um anúncio é favoritado uma vez só (mesmo que a pessoa tire).
const rdFavoritados = new Map(); // id -> quando
let rdFavCheioAvisado = 0;
async function rdFavoritar(lista) {
  const o = rdOpcoes(), i = o.favConta, wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const ids = lista.map(x => x.a.id);
  const r = await wc.executeJavaScript(`(ids => {
    const eu = window.__pkmEu, au = eu && eu.automation;
    if (!au || !window.__pkmEnviar || !(window.__pkmSock && window.__pkmSock.readyState === 1)) return { erro: 'a conta não está conectada ao jogo' };
    const fav = (au.mercadoFavoritos = Array.isArray(au.mercadoFavoritos) ? au.mercadoFavoritos : []);
    const feitos = [], ja = [];
    let cheio = false;
    for (const id of ids) {
      if (fav.includes(id)) { ja.push(id); continue; }
      if (fav.length >= 60) { cheio = true; break; }
      window.__pkmEnviar({ t: 'market.favoritar', id: id, ativo: true });
      fav.push(id);
      feitos.push(id);
    }
    return { feitos, ja, cheio, total: fav.length };
  })(${JSON.stringify(ids)})`).catch(e => ({ erro: e.message }));
  const nome = cfg.names[i] || `Conta ${i + 1}`;
  if (r?.erro) { appLog(`radar: não favoritei na ${nome} (${r.erro})`); return; }
  const agora = Date.now();
  for (const id of [...(r.feitos || []), ...(r.ja || [])]) rdFavoritados.set(id, agora);
  for (const { a, av } of lista) if ((r.feitos || []).includes(a.id)) {
    appLog(`radar: ⭐ favoritei na ${nome}: ${RD.ROTULO[av.v]} ${a.shiny ? 'shiny ' : ''}${a.nome} Nv ${a.nivel} N${a.nota} a ${a.preco} ${a.moeda === 'orb' ? 'gemas' : 'coins'}`);
  }
  if (r.cheio && agora - rdFavCheioAvisado > 3600e3) {
    rdFavCheioAvisado = agora;
    appLog(`radar: os favoritos do Mercado da ${nome} estão cheios (60)`);
    if (Notification.isSupported()) {
      const n = new Notification({ title: '⭐ Favoritos do Mercado cheios', body: `A ${nome} já tem 60 favoritos, o limite do jogo. Tire alguns na aba Favoritos do Mercado para o Radar continuar favoritando.` });
      n.on('click', () => abrirRadar());
      n.show();
    }
  }
}

function rdAvisar(novos) {
  for (const { a, av } of novos) appLog(`radar: ${RD.ROTULO[av.v]} ${a.shiny ? 'shiny ' : ''}${a.nome} Nv ${a.nivel} N${a.nota} a ${a.preco} ${a.moeda === 'orb' ? 'gemas' : 'coins'} (mercado ${av.med}, ${av.vs}%)`);
  const o = rdOpcoes();
  if (!o.alertas || !Notification.isSupported()) return;
  novos.sort((x, y) => RD.NIVEL[y.av.v] - RD.NIVEL[x.av.v] || y.av.op - x.av.op);
  const n = new Notification({
    title: novos.length === 1 ? `📡 ${RD.ROTULO[novos[0].av.v]} no Mercado` : `📡 ${novos.length} oportunidades no Mercado`,
    body: novos.slice(0, 4).map(({ a, av }) => `${rdFavoritados.has(a.id) ? '⭐ ' : ''}${RD.ROTULO[av.v]} · ${a.shiny ? '✨ ' : ''}${a.nome} Nv ${rdFmt(a.nivel)}: ${rdFmt(a.preco)} ${a.moeda === 'orb' ? 'gemas' : 'coins'} (mercado ~${rdFmt(av.med)}, ${av.vs}%)`).join('\n')
  });
  dcAviso('mercado', n.title, n.body);
  n.on('click', () => abrirRadar());
  n.show();
}

// A VARREDURA dos anúncios novos (pela Conta 1). As respostas passam pela página dela e voltam pela fila, como as outras.
// Espera o Monitor de Pokémons (usa o mesmo canal de pedido e resposta) e o Mercado aberto na tela da Conta 1.
async function rdVarrer(forcar = false) {
  const o = rdOpcoes();
  if (rdVarrendo || !cfg.radarUsado || (!forcar && semJogo())) return;
  if (!forcar && (!o.varrer || Date.now() - rdUltVarredura < o.varrerMin * 60000 - 5000)) return;
  if (pkmOcupado) return;
  if (await pkmMercadoAberto()) { rdAviso = 'Varredura esperando: o Mercado está aberto na Conta 1 (os anúncios que você vê lá já são avaliados).'; return rdEnviarLogo(); }
  rdVarrendo = pkmOcupado = true;
  rdUltVarredura = Date.now();
  rdAviso = '';
  try {
    for (let pg = 0; pg < 2; pg++) {
      const r = await pkmPedir({ t: 'market.listar', tipo: 'pokemon', moeda: '', busca: '', ordem: 'recentes', criterios: [], elementos: [], pagina: pg, especieId: 0 }, 'vitrine');
      if (r?.erro) { rdAviso = `Varredura: ${pkmErroDaConta(r.erro)}`; break; }
      if ((pg + 1) * 24 >= (Number(r.total) || 0)) break;
      await espera(1200);
    }
  } finally {
    rdVarrendo = pkmOcupado = false;
    rdEnviarLogo();
  }
}

// A janela recebe tudo de uma vez, no máximo 1 vez por segundo
let rdEnvioRelogio = null;
function rdEnviarLogo() {
  if (!rdWin || rdWin.isDestroyed() || rdEnvioRelogio) return;
  rdEnvioRelogio = setTimeout(() => { rdEnvioRelogio = null; rdEnviar(); }, 1000);
}
function rdEnviar() {
  if (!rdWin || rdWin.isDestroyed()) return;
  const o = rdOpcoes();
  rdWin.webContents.send('rdstate', {
    anuncios: [...rdAnuncios.values()].filter(x => !rdEscondido(x.a) && !rdForaDoFiltro(x.a)).map(x => ({ ...x.a, ...x.av, pv: pvDe(x.a.especie), fav: rdFavoritados.has(x.a.id), visto: x.visto, desde: x.desde })),
    passivas: jogoLer()?.passivas || {}, nomes: cfg.names.slice(0, TOTAL),
    opcoes: o, rotulos: RD.ROTULO, motivos: RD.MOTIVOS, ultVarredura: rdUltVarredura, varrendo: rdVarrendo, aviso: rdAviso,
    vendas: pkmLer().vendas.length, agora: Date.now()
  });
}

function abrirRadar() {
  // O Radar precisa das vendas do Monitor de Pokémons: abrir um liga a coleta das vendas (pela Conta 1)
  let mudou = false;
  if (!cfg.radarUsado) { cfg.radarUsado = true; mudou = true; }
  if (!cfg.pokemonsUsado) { cfg.pokemonsUsado = true; mudou = true; }
  if (mudou) saveCfg();
  if (rdWin && !rdWin.isDestroyed()) { if (rdWin.isMinimized()) rdWin.restore(); return rdWin.focus(); }
  rdWin = new BrowserWindow({
    width: 1280, height: 840, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Radar do Mercado',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  rdWin.on('page-title-updated', e => e.preventDefault());
  rdWin.loadFile(path.join(__dirname, 'radar.html'));
  rdWin.webContents.on('did-finish-load', rdEnviar);
  rdWin.on('closed', () => { rdWin = null; });
  if (!jogoLer()) jogoMontar();
  setTimeout(() => rdVarrer(true), 2000);
}

function rdSalvarOpcoes(novo) {
  const o = rdOpcoes();
  for (const k of ['etiquetas', 'alertas', 'varrer', 'semOutland', 'soPassiva', 'favAuto']) if (k in (novo ?? {})) o[k] = !!novo[k];
  if (typeof novo?.favMin === 'string') o.favMin = novo.favMin;
  if (Number.isInteger(novo?.favConta)) o.favConta = novo.favConta;
  for (const k of ['varrerMin', 'minVendas']) if (k in (novo ?? {})) o[k] = Number(novo[k]);
  if (typeof novo?.alertaMin === 'string') o.alertaMin = novo.alertaMin;
  if (Array.isArray(novo?.pots)) o.pots = novo.pots;
  rdOpcoes();
  saveCfg();
  // Etiquetas desligadas: tira as que estão nos cards das 4 contas
  if ('etiquetas' in (novo ?? {})) for (const v of views) v?.webContents && !v.webContents.isDestroyed() && v.webContents.executeJavaScript(`window.__pkmRadar && window.__pkmRadar.ligar(${o.etiquetas})`).catch(() => {});
  if ('minVendas' in (novo ?? {})) for (const x of rdAnuncios.values()) x.ctx = ''; // reavalia na próxima vitrine
  rdEnviar();
}
ipcMain.on('rd:abrir', () => abrirRadar());
ipcMain.on('rd:opcoes', (_e, novo) => rdSalvarOpcoes(novo));
ipcMain.on('rd:agora', () => rdVarrer(true));
ipcMain.on('rd:limpar', () => { rdAnuncios.clear(); rdAvisados.clear(); rdEnviar(); });

// ---------- 🛡 Preços das passivas do PvP (26/11/2026, pedido do dono) ----------
// As vendas que o Monitor de Pokémons guardou, das espécies com passiva (ou que evoluem para uma): a mediana antes do
// anúncio (os 7 dias antes de 26/11) e depois dele, por espécie e por passiva, e a de cada dia. O mais barato que o
// Radar viu à venda agora entra junto. Só lê o que já está guardado: nenhum pedido ao jogo.
const PV_ANUNCIO = Date.UTC(2026, 10, 26, 3, 0, 0); // 26/11/2026 00:00 em Brasília (a atualização v1.491.0)
let pvWin = null;
const pvMed = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function pvPainel(shiny = false) {
  const d = jogoLer();
  if (!d?.passivas || !Object.keys(d.passivas).length) return { erro: 'O app ainda está montando os dados do jogo com as passivas (leva uns segundos).' };
  const antesDe = PV_ANUNCIO - 7 * 864e5, diaDe = t => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
  const esp = new Map(), pas = new Map(), dias = new Set();
  for (const v of pkmLer().vendas) {
    if (v[4] !== 1 || !!v[7] !== shiny || !(v[3] > 0) || v[1] < antesDe) continue;
    const pv = pvDe(v[2]);
    if (!pv.length) continue;
    const depois = v[1] >= PV_ANUNCIO, dia = diaDe(v[1]);
    dias.add(dia);
    let e = esp.get(v[2]);
    if (!e) esp.set(v[2], e = { sp: v[2], nome: d.especies[v[2]]?.n || String(v[2]), pv, antes: [], depois: [] });
    (depois ? e.depois : e.antes).push(v[3]);
    for (const id of pv) {
      let p = pas.get(id);
      if (!p) pas.set(id, p = { id, antes: [], depois: [], dia: new Map() });
      (depois ? p.depois : p.antes).push(v[3]);
      if (!p.dia.has(dia)) p.dia.set(dia, []);
      p.dia.get(dia).push(v[3]);
    }
  }
  // O mais barato à venda que o Radar viu (o anúncio ainda valendo), na mesma moeda e shiny
  const menor = new Map();
  for (const x of rdAnuncios.values()) {
    const a = x.a;
    if (a.moeda !== 'orb' || a.shiny !== shiny) continue;
    if (!menor.has(a.especie) || a.preco < menor.get(a.especie).preco) menor.set(a.especie, { preco: a.preco, nivel: a.nivel, nota: a.nota, id: a.id });
  }
  const varia = (a, b) => (a > 0 && b > 0 ? Math.round((b / a - 1) * 100) : null);
  const linhas = [...esp.values()].map(e => {
    const ma = pvMed(e.antes), md = pvMed(e.depois);
    return { sp: e.sp, nome: e.nome, pv: e.pv, nAntes: e.antes.length, nDepois: e.depois.length, medAntes: ma, medDepois: md, varia: varia(ma, md), menor: menor.get(e.sp) || null };
  });
  const listaDias = [...dias].sort();
  const porPassiva = [...pas.values()].map(p => {
    const ma = pvMed(p.antes), md = pvMed(p.depois);
    return { id: p.id, nAntes: p.antes.length, nDepois: p.depois.length, medAntes: ma, medDepois: md, varia: varia(ma, md),
      dias: listaDias.map(dd => { const l = p.dia.get(dd) || []; return [dd, l.length, pvMed(l)]; }) };
  });
  return { passivas: d.passivas, linhas, porPassiva, dias: listaDias, anuncio: PV_ANUNCIO, valeEm: Number(d.passivasDesde) || 0,
    vendas: pkmLer().vendas.length, shiny, agora: Date.now() };
}
function abrirPassivas() {
  if (pvWin && !pvWin.isDestroyed()) { if (pvWin.isMinimized()) pvWin.restore(); return pvWin.focus(); }
  pvWin = new BrowserWindow({
    width: 1180, height: 820, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Preços das passivas do PvP',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  pvWin.on('page-title-updated', e => e.preventDefault());
  pvWin.loadFile(path.join(__dirname, 'passivas.html'));
  pvWin.on('closed', () => { pvWin = null; });
  const d = jogoLer();
  if (d?.v !== JOGO_VERSAO || !d?.passivas) jogoMontar(true); // o catálogo antigo não tem as passivas
}
ipcMain.on('pv:abrir', () => abrirPassivas());
ipcMain.handle('pv:dados', (_e, shiny) => pvPainel(!!shiny));

// ---------- ✨ Monitor de Shiny: quem capturou cada shiny do jogo e quando (26/11/2026, pedido do dono) ----------
// De onde vem: o jogo anuncia no chat Mundo toda captura de shiny ("O JOGADOR x ACABA DE CAPTURAR UM SHINY y", ou "CHOCOU
// UM OVO SHINY"), com o nick, o nome e o id do pokémon (m.shinyCaptura), e o lendário/mítico shiny (m.lendarioCaptura
// com shiny). A escuta das 4 contas pega esses anúncios e o histórico do chat que chega na entrada (chat.historico); o
// mesmo anúncio visto por várias contas entra uma vez só. Registrar não pede nada ao jogo: só lê o que já chega.
// A ficha: um pedido por clique, o mesmo do jogo (chat.verPokemon), com `dica: true` para o jogo não abrir a ficha na
// tela da conta (a resposta, ranking.ficha, cai no cache de dicas da guerra de guilds, que só desenha se pedida lá).
// "Abrir no jogo" manda o pedido sem a dica: aí o próprio jogo abre a ficha dele na conta.
const SH_MAX = 30000;
const shPath = () => path.join(app.getPath('userData'), 'shiny-capturas.json');
let shDados = null, shWin = null, shSalvarRelogio = null, shCatCache = null, shEspCache = null;
function shLer() {
  if (shDados) return shDados;
  try { shDados = JSON.parse(fs.readFileSync(shPath(), 'utf8')); } catch {}
  if (!Array.isArray(shDados?.lista)) shDados = { lista: [] };
  return shDados;
}
function shSalvar() {
  clearTimeout(shSalvarRelogio);
  shSalvarRelogio = setTimeout(() => {
    try { gravarInteiro(shPath(), JSON.stringify(shLer())); } catch (e) { appLog(`shiny: não consegui salvar (${e.message})`); }
  }, 3000);
}
const shOpcoes = () => {
  cfg.shiny ??= {};
  const o = cfg.shiny;
  o.avisar = ['nada', 'lista', 'todos'].includes(o.avisar) ? o.avisar : 'nada';
  o.lista = typeof o.lista === 'string' ? o.lista.slice(0, 500) : '';
  return o;
};
// A espécie pelo nome do anúncio (o nome do jogo, como na Pokédex): para o retrato
function shEspecie(nome) {
  const d = jogoLer();
  if (!d?.especies) return 0;
  if (shEspCache?.em !== d.em) {
    const m = new Map();
    for (const [id, e] of Object.entries(d.especies).sort((a, b) => a[0] - b[0])) { const k = String(e?.n || '').toLowerCase(); if (k && !m.has(k)) m.set(k, Number(id)); }
    shEspCache = { em: d.em, m };
  }
  return shEspCache.m.get(String(nome || '').toLowerCase().trim()) || 0;
}
const shChave = c => c.pk ? `${String(c.nick).toLowerCase()}|${c.pk}` : `${String(c.nick).toLowerCase()}|${c.nome}|${Math.round(c.em / 60000)}`;
const shColhendo = new Set();
async function shColher(i) {
  if (shColhendo.has(i)) return;
  shColhendo.add(i);
  try {
    await espera(300); // junta o que chega em sequência (o histórico vem de uma vez)
    const wc = views[i]?.webContents;
    if (!wc || wc.isDestroyed()) return;
    const lista = await wc.executeJavaScript('window.__pkmShinyTirar ? window.__pkmShinyTirar() : []').catch(() => []);
    if (!Array.isArray(lista) || !lista.length) return;
    const d = shLer(), vistos = new Set(d.lista.map(shChave)), novos = [];
    for (const c of lista) {
      if (!c?.nick || !c.nome) continue;
      const k = shChave(c);
      if (vistos.has(k)) continue;
      vistos.add(k);
      const x = { em: Number(c.em) || Date.now(), nick: String(c.nick).slice(0, 40), pk: Number(c.pk) || 0, nome: String(c.nome).slice(0, 60),
        ovo: !!c.ovo, lend: !!c.lend, mit: !!c.mit, sp: shEspecie(c.nome), conta: i };
      d.lista.push(x);
      novos.push(x);
    }
    if (!novos.length) return;
    d.lista.sort((a, b) => a.em - b.em);
    if (d.lista.length > SH_MAX) d.lista.splice(0, d.lista.length - SH_MAX);
    shSalvar();
    const recentes = novos.filter(x => Date.now() - x.em < 10 * 60000);
    shAvisar(recentes); // o histórico antigo entra calado
    for (const x of recentes) shPedirFichaDepois(x);
    shEnviarLogo();
  } catch (e) {
    appLog(`shiny: erro (${e.message})`);
  } finally {
    shColhendo.delete(i);
  }
}
function shAvisar(novos) {
  dcShinyMeu(novos).catch(() => {});
  const o = shOpcoes();
  if (o.avisar === 'nada' || !novos.length || !Notification.isSupported()) return;
  const quero = o.lista.split(/[,;\n]/).map(s => s.trim().toLowerCase()).filter(Boolean);
  const vale = o.avisar === 'todos' ? novos : novos.filter(x => quero.some(q => x.nome.toLowerCase().includes(q)));
  if (!vale.length) return;
  const n = new Notification({
    title: vale.length === 1 ? `✨ Shiny ${vale[0].nome}` : `✨ ${vale.length} shinies capturados`,
    body: vale.slice(0, 4).map(x => `${x.nick} ${x.ovo ? 'chocou' : 'capturou'} ${x.lend ? (x.mit ? 'o mítico ' : 'o lendário ') : ''}${x.nome}`).join('\n')
  });
  dcAviso('shiny', n.title, n.body);
  n.on('click', () => abrirShiny());
  n.show();
}

// A conta que faz o pedido da ficha: a que viu o anúncio, se ainda estiver no jogo; senão a primeira conectada
async function shContaConectada(preferida) {
  const ordem = [preferida, ...views.map((_, k) => k)].filter((k, n, a) => Number.isInteger(k) && k >= 0 && k < TOTAL && a.indexOf(k) === n);
  for (const k of ordem) {
    const wc = views[k]?.webContents;
    if (!wc || wc.isDestroyed() || wc.isLoading()) continue;
    const ok = await wc.executeJavaScript('!!(window.__pkmSock && window.__pkmSock.readyState === 1 && window.__pkmShinyFicha)').catch(() => false);
    if (ok) return k;
  }
  return -1;
}
function shCat() {
  const d = jogoLer();
  if (!d?.especies) return null;
  if (shCatCache?.em !== d.em) shCatCache = { em: d.em, cat: PR.catalogo(d.especies) };
  return shCatCache.cat;
}
// O que as contas do precificador pedem de um pokémon (null se faltar um IV, a qualidade ou a potência)
function shGenes(pk) {
  const ivs = pk?.ivs && typeof pk.ivs === 'object' ? Object.fromEntries(IV_CHAVES.map(k => [k, Number(pk.ivs[k])])) : null;
  const quality = Number(pk?.quality ?? pk?.qualidade), potencia = Number(pk?.potencia);
  if (!ivs || !IV_CHAVES.every(k => Number.isInteger(ivs[k])) || !(quality > 0) || !(potencia >= 1 && potencia <= 5)) return null;
  return { ivs, quality, potencia, shiny: !!pk.shiny };
}
function shNota(pk) {
  const cat = shCat(), g = shGenes(pk);
  if (!cat || !g) return null;
  try { return cat.nota(Number(pk.speciesId), g); } catch { return null; }
}
// 📈 A Nota média de cada shiny (22/12/2026, pedido do dono: a seta em quem está acima da média), entre os da mesma
// espécie que o Monitor viu e guardou a ficha. Com menos de 5 não há média que valha: fica sem seta. Refeita a cada minuto.
const SH_MEDIA_MIN = 5;
let shMediaCache = null;
function shMedia(sp) {
  const cat = shCat();
  if (!cat) return null;
  if (!shMediaCache || Date.now() - shMediaCache.em > 60000 || shMediaCache.cat !== cat) {
    const m = new Map();
    for (const x of shLer().lista) {
      if (x.f?.nota == null) continue;
      const k = cat.numero(x.f.speciesId || x.sp), a = m.get(k) || { soma: 0, n: 0 };
      a.soma += x.f.nota; a.n++;
      m.set(k, a);
    }
    shMediaCache = { em: Date.now(), cat, m };
  }
  const a = shMediaCache.m.get(cat.numero(sp));
  return a ? { n: a.n, media: a.n >= SH_MEDIA_MIN ? Math.round(a.soma / a.n * 1000) / 1000 : null } : { n: 0, media: null };
}
// Acima da média dos shinies dessa espécie? (true, false, ou null quando não dá para dizer)
const shAcima = (sp, nota) => { const m = nota != null ? shMedia(sp)?.media : null; return m == null ? null : nota > m; };
// Na ficha, o HP é o de combate (o hp × 12, o `maxHp` que o jogo mostra)
const shStatus = st => ({ ...st, hp: Math.max(24, Math.round(st.hp * 12)) });
// 🏁 A forma final já calculada (22/12/2026, pedido do dono): cada última evolução com os MESMOS IVs, qualidade, potência
// e nível, com a Nota e os atributos do jogo; e as Megas dela. A 1ª é a mais forte para este pokémon (a do Poder no PvE).
function shFinais(pk, nivel, refino) {
  const cat = shCat(), g = shGenes(pk);
  if (!cat || !g) return null;
  const sp = cat.numero(pk.speciesId);
  if (!cat.species.has(sp)) return null;
  const forma = (id, mega) => { const e = cat.species.get(id); return { sp: id, nome: String(e.n), tipos: (e.t || []).map(String), mega, nota: cat.nota(id, g), stats: shStatus(cat.atributos(g, e, nivel, refino)) }; };
  const melhor = cat.avaliar(g, sp)?.family, base = cat.megaBase.get(sp) ?? sp;
  const fins = cat.megaBase.has(sp) ? [] : cat.finais(sp).filter(id => id !== sp).sort((a, b) => (b === melhor) - (a === melhor) || a - b);
  const megas = [...cat.megaBase].filter(([m, b]) => m !== sp && !cat.megaBase.has(sp) && (b === base || fins.includes(b))).map(([m]) => m);
  return [...fins.map(id => forma(id, false)), ...megas.map(id => forma(id, true))];
}
// O retrato shiny de verdade (o mesmo do Monitor de Shiny); o que faltar é pedido e aparece na próxima vez
function shRetratoDe(ids) {
  const d = shinyLer(), r = {};
  shinyPedir(ids);
  for (const id of ids) { const img = d.img[d.looks[id]]; if (img) r[id] = img; }
  return r;
}
async function shFicha(nick, pk, conta) {
  if (typeof nick !== 'string' || !nick || !(Number(pk) > 0)) return { erro: 'Esse anúncio não trouxe o número do pokémon.' };
  const i = await shContaConectada(conta);
  if (i < 0) return { erro: 'Nenhuma conta conectada ao jogo agora: a ficha é pedida por uma conta aberta.' };
  const r = await views[i].webContents.executeJavaScript(`window.__pkmShinyFicha(${JSON.stringify(nick)}, ${Number(pk)})`).catch(e => ({ erro: e.message }));
  if (!r?.pokemon) return { erro: r?.erro || 'O jogo não mandou a ficha.' };
  const p = r.pokemon;
  if (Number(p.speciesId) > 0) shinyPedir([Number(p.speciesId)]); // o retrato shiny, se ainda não estiver guardado
  const notaJogo = p.nota != null && Number.isFinite(Number(p.nota)) ? Number(p.nota) : null;
  const nota = notaJogo ?? shNota(p);
  const guardada = shGuardarFicha(nick, pk, p, nota);
  return { pokemon: p, nota, conta: i, em: Date.now(), guardada };
}
// A ficha fica guardada no registro (x.f) a cada pedido que dá certo: se o pokémon for vendido, solto ou trocado
// depois, a janela mostra como ele era (29/11/2026, pedido do dono)
function shGuardarFicha(nick, pk, p, nota) {
  const ivs = p.ivs && typeof p.ivs === 'object' ? Object.fromEntries(IV_CHAVES.map(k => [k, Number(p.ivs[k]) || 0])) : null;
  const f = { em: Date.now(), speciesId: Number(p.speciesId) || 0, nome: String(p.nome || '').slice(0, 60), apelido: String(p.apelido || '').slice(0, 40),
    level: Number(p.level) || 0, potencia: Number(p.potencia) || 0, quality: Number(p.quality ?? p.qualidade) || 0, ivs,
    ivTotal: p.ivTotal != null ? Number(p.ivTotal) : null, tmElemental: p.tmElemental ? String(p.tmElemental) : '', tmAoe: !!(p.tmAoe ?? p.tm_aoe),
    nota: nota != null && Number.isFinite(Number(nota)) ? Math.round(Number(nota) * 1000) / 1000 : null };
  const n = String(nick).toLowerCase();
  const x = shLer().lista.find(y => y.pk === Number(pk) && y.nick.toLowerCase() === n);
  if (x) { x.f = f; shSalvar(); shEnviarLogo(); }
  return f;
}
// Logo depois da captura, enquanto o pokémon ainda é do dono: a ficha de cada shiny novo, um de cada vez, com 3 s entre
// um e outro (o mesmo pedido de quem clica no nome dele no chat; uns 300 por dia)
const shFilaFicha = [];
let shFilaRodando = false;
function shPedirFichaDepois(x) {
  if (!x.pk || x.f || shFilaFicha.length > 200) return;
  shFilaFicha.push({ nick: x.nick, pk: x.pk, conta: x.conta, em: Date.now() });
  shRodarFila();
}
async function shRodarFila() {
  if (shFilaRodando) return;
  shFilaRodando = true;
  try {
    await espera(5000); // o pokémon acabou de entrar na conta do dono
    while (shFilaFicha.length) {
      const c = shFilaFicha.shift();
      if (Date.now() - c.em > 30 * 60000) continue; // ficou para trás (sem conta conectada)
      const r = await shFicha(c.nick, c.pk, c.conta).catch(e => ({ erro: e.message }));
      if (r?.erro && /Nenhuma conta conectada/.test(r.erro)) { shFilaFicha.unshift(c); await espera(60000); continue; }
      await espera(3000);
    }
  } finally {
    shFilaRodando = false;
  }
}
async function shAbrirNoJogo(nick, pk, conta) {
  const i = await shContaConectada(conta);
  if (i < 0) return false;
  select(i);
  win?.focus();
  return views[i].webContents.executeJavaScript(`window.__pkmEnviar && window.__pkmEnviar(${JSON.stringify({ t: 'chat.verPokemon', nick, pokemonId: Number(pk) })})`).catch(() => false);
}

let shEnvioRelogio = null;
function shEnviarLogo() {
  if (!shWin || shWin.isDestroyed() || shEnvioRelogio) return;
  shEnvioRelogio = setTimeout(() => { shEnvioRelogio = null; shEnviar(); }, 800);
}
function shEnviar() {
  if (!shWin || shWin.isDestroyed()) return;
  const d = shLer();
  // Espécie que entrou antes de o catálogo do jogo estar pronto: acha agora
  if (jogoLer()?.especies) for (const x of d.lista) if (!x.sp) x.sp = shEspecie(x.nome);
  shWin.webContents.send('shstate', { lista: d.lista, opcoes: shOpcoes(), nomes: cfg.names.slice(0, TOTAL), agora: Date.now() });
}
function shRetratos() {
  if (!shWin || shWin.isDestroyed()) return;
  const d = shinyLer();
  shWin.webContents.send('shretratos', { looks: d.looks, img: d.img });
}
function abrirShiny() {
  if (shWin && !shWin.isDestroyed()) { if (shWin.isMinimized()) shWin.restore(); return shWin.focus(); }
  shWin = new BrowserWindow({
    width: 1240, height: 820, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Monitor de Shiny',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  shWin.on('page-title-updated', e => e.preventDefault());
  shWin.loadFile(path.join(__dirname, 'shiny.html'));
  shWin.webContents.on('did-finish-load', () => { shEnviar(); shRetratos(); });
  shWin.on('closed', () => { shWin = null; });
  if (!jogoLer()) jogoMontar();
}
ipcMain.on('sh:abrir', () => abrirShiny());
ipcMain.on('sh:retratos', (_e, ids) => shinyPedir(Array.isArray(ids) ? ids.slice(0, 600) : []));
ipcMain.handle('sh:ficha', (_e, nick, pk, conta) => shFicha(nick, pk, conta));
ipcMain.handle('sh:abrirNoJogo', (_e, nick, pk, conta) => shAbrirNoJogo(nick, pk, conta));
ipcMain.on('sh:opcoes', (_e, novo) => {
  const o = shOpcoes();
  if (typeof novo?.avisar === 'string') o.avisar = novo.avisar;
  if (typeof novo?.lista === 'string') o.lista = novo.lista;
  shOpcoes();
  saveCfg();
  shEnviar();
});

// Na página de cada conta: junta os anúncios de shiny que a escuta (WS_ESCUTA) entrega e faz o pedido da ficha
const SHINY_SCRIPT = `(() => {
  if (window.__pkmShinyChat) return;
  const F = [];
  const um = (x, canal) => {
    const s = x && x.shinyCaptura, l = x && x.lendarioCaptura;
    const c = s || (l && l.shiny ? l : null);
    if (!c || !c.nick || !c.nome) return;
    F.push({ id: String(x.id || ''), em: Number(x.ts) || Date.now(), nick: String(c.nick), pk: Number(c.pokemonId) || 0, nome: String(c.nome),
      ovo: !!c.ovo, lend: !!l, mit: !!(l && l.mitico), canal: String(canal || x.canal || '') });
  };
  window.__pkmShinyChat = m => {
    if (m.t === 'chat') um(m);
    else if (m.t === 'chat.historico' && Array.isArray(m.mensagens)) for (const x of m.mensagens) um(x, m.canal);
    else return;
    if (F.length > 600) F.splice(0, F.length - 600);
    if (F.length) console.debug('__pkmShinyFila');
  };
  window.__pkmShinyTirar = () => F.splice(0);
  let pedido = null;
  window.__pkmShinyFicha = (nick, pid) => new Promise(ok => {
    if (!window.__pkmEnviar) return ok({ erro: 'a conta ainda não conectou ao jogo' });
    if (pedido) pedido.ok({ erro: 'outro pedido de ficha passou na frente' });
    const eu = { pid: Number(pid), ok };
    pedido = eu;
    window.__pkmEnviar({ t: 'chat.verPokemon', nick: nick, pokemonId: Number(pid), dica: true });
    setTimeout(() => { if (pedido === eu) { pedido = null; ok({ erro: 'o jogo não respondeu (o pokémon pode ter sido vendido, solto ou trocado)' }); } }, 8000);
  });
  window.__pkmShinyFichaResp = m => {
    const pid = Number((m.pokemon && m.pokemon.id) || m.pokemonId);
    if (!pedido || pid !== pedido.pid) return;
    const p = pedido;
    pedido = null;
    p.ok(m.pokemon ? { pokemon: m.pokemon } : { erro: 'o pokémon não existe mais (vendido, solto ou trocado)' });
  };
})();`;

// Na página de cada conta: a fila das vitrines (a escuta WS_ESCUTA chama `vitrine`) e as etiquetas nos cards do Mercado.
// O card é achado pelo que ele mostra: o botão "Ver ficha" (sobe do botão até o maior bloco que tem só ele), e no texto
// o nível, o IV total, a nota e o preço. Dois anúncios com o mesmo nível, IV e nota: vale o de preço mais perto.
const RADAR_SCRIPT = `(() => {
  if (window.__pkmRadar) return;
  const R = window.__pkmRadar = { fila: [], porChave: new Map(), ligado: true };
  const CAMPOS = ['speciesId', 'nome', 'nota', 'level', 'shiny', 'potencia', 'ivTotal', 'quality', 'qualidade', 'ivs', 'tmElemental', 'tmAoe', 'tm_aoe', 'tmFisico'];
  R.vitrine = m => {
    const ls = (Array.isArray(m.linhas) ? m.linhas : []).filter(l => l && l.tipo === 'pokemon' && l.ficha);
    if (!ls.length) return;
    for (const l of ls) {
      const f = {};
      for (const k of CAMPOS) if (l.ficha[k] !== undefined) f[k] = l.ficha[k];
      R.fila.push({ id: l.id, preco: l.preco, moeda: l.moeda, compravelEm: l.compravelEm, vendedor: l.vendedor, ficha: f });
    }
    if (R.fila.length > 400) R.fila.splice(0, R.fila.length - 400);
    console.debug('__pkmRadarFila');
  };
  R.tirar = () => R.fila.splice(0);
  R.marcas = lista => {
    for (const x of lista || []) {
      const l = R.porChave.get(x.k) || [];
      const i = l.findIndex(y => y.p === x.p);
      if (i >= 0) l[i] = x; else l.push(x);
      if (l.length > 6) l.shift();
      R.porChave.set(x.k, l);
    }
    if (R.porChave.size > 3000) for (const k of [...R.porChave.keys()].slice(0, R.porChave.size - 3000)) R.porChave.delete(k);
    passar();
  };
  R.ligar = sim => { R.ligado = !!sim; passar(); };
  R.pendentes = () => R.fila.length;

  const COR = { excepcional: '#b8860b', otimo: '#1d8a45', bom: '#2f7d55', justo: '#55505e', caro: '#9c2f3a', poucas: '#3d3848' };
  const ROT = { excepcional: '★ EXCEPCIONAL', otimo: 'ÓTIMO', bom: 'BOM', justo: 'JUSTO', caro: 'CARO', poucas: 'POUCAS REFERÊNCIAS' };
  const fmt = n => Math.round(n).toLocaleString('pt-BR');
  const numero = t => {
    const m = /^(\\d+(?:[.,]\\d+)*)\\s*([KkMmBb])?$/.exec(String(t).trim());
    if (!m) return null;
    if (m[2]) return Number(m[1].replace(/\\./g, '').replace(',', '.')) * ({ k: 1e3, m: 1e6, b: 1e9 })[m[2].toLowerCase()];
    return Number(m[1].replace(/[.,]/g, ''));
  };
  const ler = card => {
    const t = card.innerText || '';
    const nv = /Nv\\s*([\\d.]+)/.exec(t), iv = /(?:^|[^A-Za-z])IV\\s*(\\d+)/m.exec(t), n = /(?:^|[^A-Za-z])N\\s*(\\d+[.,]\\d+)/m.exec(t);
    const linhas = t.split('\\n').map(x => x.trim()).filter(Boolean), iVer = linhas.indexOf('Ver ficha');
    let preco = null;
    for (const x of iVer >= 0 ? linhas.slice(iVer + 1) : []) { const v = numero(x); if (v != null) { preco = v; break; } }
    if (!nv || !iv || !n) return null;
    return { k: Number(nv[1].replace(/\\./g, '')) + '|' + Number(iv[1]) + '|' + Math.round(Number(n[1].replace(',', '.')) * 100), preco };
  };
  const cards = lista => {
    const out = [], it = document.evaluate(".//*[normalize-space(text())='Ver ficha']", lista, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    const botoes = [];
    for (let i = 0; i < it.snapshotLength; i++) { const b = it.snapshotItem(i); b.setAttribute('data-pkm-ver', '1'); botoes.push(b); }
    for (const b of botoes) {
      let el = b;
      while (el.parentElement && el.parentElement !== lista && el.parentElement.querySelectorAll('[data-pkm-ver]').length === 1) el = el.parentElement;
      out.push(el);
    }
    return out;
  };
  // A etiqueta (05/12/2026, pedido do dono: "fica aparecendo e sumindo"): uma faixa DENTRO do card, logo abaixo das marcas
  // do pokémon (P, IV, Q e N), com o veredito, quanto acima ou abaixo do mercado e o valor de mercado. Antes era uma caixa
  // por cima do retrato, reposta a cada 1,5 s e refeita inteira a cada vez: o jogo redesenha os cards do Mercado e ela
  // sumia até a próxima volta. Agora: um MutationObserver repõe no mesmo instante em que o jogo redesenha, e a faixa só é
  // mexida quando o valor muda (a assinatura em data-sig).
  const marcasDo = card => {
    // O bloco das marcas: o menor elemento do card que tem o "IV ..." e o "N ..." juntos
    const el = [...card.querySelectorAll('*')].find(e => /^N\\s*\\d/.test((e.textContent || '').trim()) && e.children.length === 0);
    let g = el;
    while (g && g !== card && !/IV\\s*\\d/.test(g.textContent || '')) g = g.parentElement;
    return g && g !== card ? g : null;
  };
  const etiqueta = (card, x) => {
    const a = x && x.av;
    const sig = a ? [a.v, a.vs, a.rar, a.med, a.n, a.aprox ? 1 : 0].join('|') : 'avaliando';
    let s = card.querySelector('.pkm-radar');
    if (s && s.dataset.sig === sig) return;
    if (!s) {
      s = document.createElement('div');
      s.className = 'pkm-radar';
      s.style.cssText = 'margin:4px 0 2px;border-radius:5px;padding:2px 6px;font:600 10px/1.35 system-ui,sans-serif;color:#fff;text-align:center;cursor:help;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      const m = marcasDo(card);
      if (m) m.after(s);
      else {
        // Sem achar as marcas: por cima do retrato, como antes
        if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
        s.style.cssText += ';position:absolute;left:5px;right:5px;top:26px;z-index:6;margin:0';
        card.appendChild(s);
      }
    }
    s.dataset.sig = sig;
    if (!a) { s.style.background = '#3d3848'; s.textContent = '📡 avaliando…'; s.title = 'O app ainda não avaliou este anúncio.'; return; }
    s.style.background = COR[a.v] || '#3d3848';
    const vs = a.vs != null ? ' ' + (a.vs > 0 ? '+' : '') + a.vs + '%' : '';
    s.textContent = '';
    for (const [t, peso] of [[(ROT[a.v] || '?') + vs, 800], [a.med ? 'mercado ' + fmt(a.med) : 'sem vendas parecidas', 500]]) {
      const d = document.createElement('div'); d.textContent = t; d.style.fontWeight = peso; d.style.overflow = 'hidden'; d.style.textOverflow = 'ellipsis'; s.appendChild(d);
    }
    s.title = [a.rar != null ? 'Raridade: top ' + a.rar + '% dos parecidos' : '',
      a.med ? 'Mercado: ' + fmt(a.med) + (a.n ? ' (' + a.n + ' vendas' + (a.aprox ? ', aproximado' : '') + ')' : '') : '',
      a.op ? 'Oportunidade: ' + a.op + '/100' : '', a.lucro != null ? 'Lucro revendendo pelo mercado, já sem a taxa: ' + fmt(a.lucro) : '',
      a.f != null ? '⚔ Nv100: ' + fmt(a.f) : '', a.iu != null ? 'IV útil: ' + a.iu + '%' : '',
      (a.motivos || []).length ? 'Rebaixado por cautela: ' + a.motivos.length + ' motivo(s) (veja no 📡 Radar)' : '',
      '📡 Radar do PokeMulti: estimativa pelas vendas reais guardadas no seu PC, não garantia de lucro.'].filter(Boolean).join('\\n');
  };
  const lidos = new WeakMap(); // card -> { txt, c }: o texto do card só é relido quando muda
  function passar() {
    agendado = 0;
    vigiar(); // a lista do Mercado é nova (abriu agora): passa a ser vigiada já
    const lista = document.querySelector('#cm-lista');
    const vivos = new Set();
    if (R.ligado && lista && lista.offsetParent && !document.hidden) {
      for (const card of cards(lista)) {
        const txt = card.textContent;
        let l = lidos.get(card);
        if (!l || l.txt !== txt) { l = { txt, c: ler(card) }; lidos.set(card, l); }
        const c = l.c;
        if (!c) continue;
        const ls = R.porChave.get(c.k);
        const x = !ls ? null : ls.length === 1 || c.preco == null ? ls[0] : [...ls].sort((a, b) => Math.abs(a.p - c.preco) - Math.abs(b.p - c.preco))[0];
        etiqueta(card, x);
        vivos.add(card);
      }
    }
    for (const s of document.querySelectorAll('.pkm-radar')) if (!vivos.has(s.closest('[data-pkm-card]') || s.parentElement) && !vivos.has(s.parentElement?.parentElement) && ![...vivos].some(v => v.contains(s))) s.remove();
  }
  // Repõe assim que o jogo mexe na lista (num quadro só, juntando as mudanças); a volta de 3 s é só a rede de segurança
  let agendado = 0, olhando = null;
  const agendar = () => { if (!agendado) agendado = requestAnimationFrame(passar); };
  const vigiar = () => {
    const lista = document.querySelector('#cm-lista');
    if (!lista || olhando === lista) return;
    if (R.obs) R.obs.disconnect();
    olhando = lista;
    R.obs = new MutationObserver(ms => { if (ms.some(m => ![...m.addedNodes, ...m.removedNodes].every(n => n.classList && n.classList.contains('pkm-radar')) || m.type === 'characterData')) passar(); }); // na hora, antes de a tela ser pintada: o card nunca aparece sem a faixa
    R.obs.observe(lista, { childList: true, subtree: true, characterData: true });
    agendar();
  };
  setInterval(() => { vigiar(); passar(); }, 3000);
})();`;

// 💲 NA FICHA DO JOGO (07/11/2026, pedido do usuário): ao lado do "Copiar p/ ChatGPT" de qualquer ficha (a sua, a de um
// anúncio, a do ranking), um "💲 Precificar". Ele aperta o botão do próprio jogo, que copia a ficha em texto, e avisa o
// app pelo console; o app lê a área de transferência e abre o Precificador com a ficha colada. O Z-Move e o AoE não vêm
// no texto: saem dos selos da ficha (o cristal /img/itens/zmove/<tipo>.png e o selo .tm-selo.aoe).
const FICHA_PRECO_SCRIPT = `(() => {
  if (window.__pkmFichaPreco) return;
  window.__pkmFichaPreco = true;
  let espera = null;
  const pegar = texto => {
    if (!espera || typeof texto !== 'string') return;
    const p = espera;
    espera = null;
    console.debug('__pkmPrecoFicha:' + JSON.stringify({ ...p, texto }));
  };
  try {
    const cb = navigator.clipboard, orig = cb.writeText.bind(cb);
    cb.writeText = t => { pegar(t); return orig(t); };
  } catch (e) {}
  document.addEventListener('copy', () => { const el = document.activeElement; if (el && el.tagName === 'TEXTAREA') pegar(el.value); }, true);
  const por = () => {
    const gpt = document.getElementById('fi-gpt');
    if (!gpt || document.getElementById('pkm-preco')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'pkm-preco';
    b.className = gpt.className.replace('btn-apagado', '').replace(/ +/g, ' ').trim();
    b.title = 'Mostra aqui o preço em gemas desta ficha: Vender rápido, Preço justo e Esperar (copia a ficha, como o botão ao lado)';
    b.innerHTML = '<span>💲 Precificar</span>';
    b.onclick = ev => {
      ev.stopPropagation();
      const caixa = gpt.closest('[role="dialog"], .dlg, .modal, .fi-ficha, .ficha') || document;
      const img = caixa.querySelector('.tm-selo img[src*="/zmove/"]');
      const z = img ? ((img.getAttribute('src') || '').split('/zmove/')[1] || '').split('.')[0] || 'sim' : '';
      const aoe = !!caixa.querySelector('.tm-selo.aoe');
      caixaRes('<div style="opacity:.8">Calculando o preço…</div>');
      // O texto é pego na hora em que o jogo copia (a leitura da área de transferência pelo app falhava no jogo de verdade)
      const pedido = { z: z.toUpperCase(), aoe };
      espera = pedido;
      gpt.click();
      setTimeout(() => { if (espera === pedido) { espera = null; console.debug('__pkmPrecoFicha:' + JSON.stringify(pedido)); } }, 2500);
    };
    gpt.after(b);
  };
  // A caixa do resultado, logo abaixo dos botões, ocupando a linha inteira
  const caixaRes = html => {
    const b = document.getElementById('pkm-preco');
    if (!b) return null;
    let box = document.getElementById('pkm-preco-res');
    if (!box) {
      box = document.createElement('div');
      box.id = 'pkm-preco-res';
      box.style.cssText = 'flex-basis:100%;grid-column:1/-1;width:100%;box-sizing:border-box;margin:6px 0;padding:10px 12px;border-radius:10px;' +
        'background:rgba(30,18,40,.92);border:2px solid #b07ad8;color:#f3e9ff;font-size:13px;line-height:1.35;text-align:left';
      b.after(box);
    }
    box.innerHTML = html;
    const det = box.querySelector('[data-pkm-det]');
    if (det) det.onclick = e => { e.stopPropagation(); console.debug('__pkmPrecoDetalhe:1'); };
    return box;
  };
  const fmt = n => Math.round(n).toLocaleString('pt-BR');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  window.__pkmPrecoMostrar = r => {
    const det = '<span data-pkm-det style="cursor:pointer;text-decoration:underline;color:#d9b8ff;white-space:nowrap">Ver detalhes ›</span>';
    let h = '<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><b style="font-size:14px">💲 Preço em gemas</b>' +
      (r.conf != null ? '<span style="opacity:.85">· Confiança ' + r.conf + '%</span>' : '') + '<span style="flex:1"></span>' + det + '</div>';
    if (r.erro) { caixaRes(h + '<div>' + esc(r.erro) + '</div>'); return; }
    if (r.sem) h += '<div>Ainda não há vendas suficientes para comparar este pokémon.</div>';
    else {
      const col = (rot, v, destaque) => '<div style="flex:1;text-align:center;padding:6px 4px;border-radius:8px;' +
        (destaque ? 'background:rgba(255,215,90,.16);border:1px solid #ffd75a' : 'background:rgba(255,255,255,.06)') + '">' +
        '<div style="font-size:11px;opacity:.85">' + rot + '</div><div style="font-size:' + (destaque ? 19 : 16) + 'px;font-weight:800;color:' + (destaque ? '#ffd75a' : '#fff') + '">' + fmt(v) + '</div></div>';
      h += '<div style="display:flex;gap:6px">' + col('Vender rápido', r.low) + col('Preço justo', r.median, true) + col('Esperar', r.high) + '</div>';
    }
    const notas = [];
    if (r.adicionais) notas.push('Inclui ' + esc(r.adicionais) + '.');
    if (r.refino) notas.push('Não conta o refino.');
    if (r.fora) notas.push('O Mercado só aceita anúncio com Nv 50 e Nota 3,5 para cima: é só uma referência.');
    if (notas.length) h += '<div style="margin-top:6px;font-size:12px;opacity:.85">' + notas.join(' ') + '</div>';
    caixaRes(h);
  };
  setInterval(por, 700);
})();`;
// A leitura do texto do "Copiar p/ ChatGPT" (a mesma do lerFicha de precificar.html)
function prLerFicha(texto) {
  const linhas = String(texto || '').split(/\r?\n/);
  const campo = nome => { const re = new RegExp('^\\s*[-*]?\\s*(?:' + nome + ')\\s*:\\s*(.+)$', 'i'); for (const l of linhas) { const m = l.match(re); if (m) return m[1].trim(); } return null; };
  const inteiro = s => { const m = String(s ?? '').match(/\d[\d.,]*/); return m ? Number(m[0].replace(/[.,]/g, '')) : null; };
  const decimal = s => { const m = String(s ?? '').match(/\d+(?:[.,]\d+)?/); return m ? Number(m[0].replace(',', '.')) : null; };
  const esp = campo('esp[ée]cie|species');
  const idTxt = esp?.match(/\(#(\d+)\)/)?.[1];
  const nome = esp ? esp.replace(/\s*\(#\d+\).*$/, '').replace(/\s+[—–-]\s+[A-Z /]+$/, '').replace(/✨/g, '').trim() : null;
  const ST = { HP: 'hp', ATK: 'atk', DEF: 'def', SPATK: 'spAtk', SPDEF: 'spDef', SPD: 'speed', SPEED: 'speed', SPE: 'speed' };
  const ivs = {};
  let cols = null, refino = false;
  for (const l of linhas) {
    if (!l.trim().startsWith('|')) continue;
    const row = l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
    if (/^stat$/i.test(row[0])) { cols = { base: row.findIndex(c => /^(?:species )?base/i.test(c)), iv: row.findIndex(c => /^iv\b/i.test(c)), refino: row.findIndex(c => /refino|refine/i.test(c)) }; continue; }
    const k = ST[row[0].toUpperCase().replace(/[^A-Z]/g, '')];
    if (!cols || !k || cols.iv < 0) continue;
    const iv = inteiro(row[cols.iv]);
    if (Number.isInteger(iv)) ivs[k] = iv;
    const rf = cols.refino >= 0 ? inteiro(row[cols.refino]) : inteiro(String(row[cols.base] ?? '').match(/\+\s*([\d.,]+)/)?.[1]);
    if (rf > 0) refino = true;
  }
  const especies = jogoLer()?.especies;
  let speciesId = idTxt ? Number(idTxt) : null;
  if ((!speciesId || especies?.[speciesId]?.n?.toLowerCase() !== nome?.toLowerCase()) && nome && especies) {
    const alvo = nome.toLowerCase();
    speciesId = Number(Object.keys(especies).find(id => especies[id].n.toLowerCase() === alvo)) || (especies[speciesId] ? speciesId : null);
  }
  return { speciesId, nome, level: inteiro(campo('n[íi]vel|level')), potencia: inteiro(campo('pot[êe]ncia|potency')), quality: decimal(campo('qualidade|quality')),
    nota: decimal(campo('nota(?: da calculadora)?|calculator score')), shiny: /^(sim|yes|true)\b/i.test(campo('shiny') || ''), ivs, refino };
}
// Atualizado em 07/11/2026 (pedido do usuário): o preço aparece na própria ficha do jogo; a janela só abre no "Ver detalhes"
async function prFichaDoJogo(i, json) {
  if (!cfg.pokemonsUsado) { cfg.pokemonsUsado = true; saveCfg(); }
  let f = {};
  try { f = JSON.parse(json); } catch {}
  const wc = views[i]?.webContents;
  const mostrar = r => { if (wc && !wc.isDestroyed()) wc.executeJavaScript(`window.__pkmPrecoMostrar && window.__pkmPrecoMostrar(${JSON.stringify(r)})`).catch(() => {}); };
  const texto = typeof f.texto === 'string' && f.texto ? f.texto : clipboard.readText();
  if (!/esp[ée]cie|species|especie/i.test(texto)) {
    appLog(`precificador: a ficha da ${cfg.names[i]} não chegou (${f.texto ? 'texto do jogo' : 'área de transferência'}: ${JSON.stringify(String(texto).slice(0, 80))})`);
    return mostrar({ erro: 'A ficha não chegou ao app. Tente de novo.' });
  }
  prFichaUltima[i] = { texto, z: f.z || '', aoe: !!f.aoe, conta: cfg.names[i] };
  const especies = jogoLer()?.especies;
  if (!especies) { if (!jogoMontando) jogoMontar(); return mostrar({ erro: 'O app ainda está montando os dados do jogo. Tente de novo em alguns segundos.' }); }
  const fi = prLerFicha(texto), falta = [];
  if (!fi.speciesId || !especies[fi.speciesId]) falta.push('a espécie');
  if (!(fi.level > 0)) falta.push('o nível');
  if (!(fi.potencia >= 1)) falta.push('a potência');
  if (!(fi.quality > 0)) falta.push('a qualidade');
  if (PR.STATS.some(k => !Number.isInteger(fi.ivs[k]))) falta.push('os 6 IVs');
  if (falta.length) return mostrar({ erro: `Não achei ${falta.join(', ')} na ficha.` });
  const r = prPrecificar({ speciesId: fi.speciesId, level: fi.level, potencia: fi.potencia, quality: fi.quality, shiny: fi.shiny, ivs: fi.ivs,
    tmElemental: f.z ? true : null, tmAoe: !!f.aoe, nota: fi.nota });
  if (r.erro) return mostrar({ erro: r.erro });
  const out = { conf: r.confidence?.percent ?? null, refino: fi.refino, fora: fi.level < 50 || r.nota == null || r.nota < 3.5 - 1e-9,
    adicionais: (r.parts || []).map(p => p.label).join(', ').replace(/, ([^,]*)$/, ' e $1') };
  if (r.available) Object.assign(out, { low: r.low, median: r.median, high: r.high }); else out.sem = true;
  mostrar(out);
  appLog(`precificador: ficha na ${cfg.names[i]}: ${r.name} Nv ${fi.level} → ${r.available ? `${r.low}/${r.median}/${r.high} gemas` : 'sem vendas'}`);
}
// "Ver detalhes" na ficha: abre a janela com a última ficha daquela conta
function prFichaDetalhe(i) {
  const d = prFichaUltima[i];
  if (!d) return abrirPrecificador();
  if (prWin && !prWin.isDestroyed()) prWin.webContents.send('prficha', d); else prFichaPendente = d;
  abrirPrecificador();
}
let prFichaPendente = null;
const prFichaUltima = {};

// ---------- 💲 Precificador: quanto pedir, em gemas, por um pokémon ----------
// Pedido do usuário em 06/11/2026, depois de ver o "Precificador de Pokémon" de briaoAle (site de um jogador). O
// cálculo mora em precificador.js: o do site, licença MIT, refeito com os dados do app. Aqui fica o contexto (as
// vendas em gemas dos últimos 30 dias do Monitor, o preço dos fragmentos do Monitor de Preços, o catálogo do jogo e a
// curva do mercado, refeitos quando chega coisa nova), a calibração (o teste com as vendas recentes: correção, pesos
// da confiança e os números de acerto; refeita a cada 12 h, aos poucos, para não travar o app), os pokémon das 4
// contas (lidos do estado de cada uma, ver __pkmMeusPokemons) e a janela precificar.html.
const prCalibPath = () => path.join(app.getPath('userData'), 'precificador.json');
const PR_CALIB_MS = 12 * 3600e3;
let prWin = null, prCtxCache = null, prCat = null, prCalib, prCalibrando = false, prCalibProg = '';
function prCalibLer() {
  if (prCalib === undefined) { try { prCalib = JSON.parse(fs.readFileSync(prCalibPath(), 'utf8')); } catch { prCalib = null; } }
  return prCalib;
}
function prCtx() {
  const d = jogoLer();
  if (!d?.especies) return { erro: 'O app ainda está montando os dados do jogo (leva uns segundos depois de abrir).' };
  const p = pkmLer(), regs = precosLer().registros || [];
  const chave = `${d.em}|${p.vendas.length}|${p.vendas.at(-1)?.[0]}|${p.completar?.linhas ?? 0}|${regs.length}|${regs.at(-1)?.em}`;
  if (prCtxCache?.chave === chave && Date.now() - prCtxCache.em < 30 * 60000) return prCtxCache;
  const t0 = Date.now();
  if (prCat?.em !== d.em) prCat = { em: d.em, cat: PR.catalogo(d.especies) };
  const cat = prCat.cat, itemPrices = PR.cotacoesDosRegistros(regs);
  const { rows, pulou } = PR.linhas(p.vendas, cat, itemPrices);
  const fits = [false, true].map(sh => { const same = rows.filter(r => r.shiny === sh); return same.length >= 3 ? PR.marketFit(same) : null; });
  prCtxCache = { chave, em: Date.now(), cat, itemPrices, rows, pulou, fits, ms: Date.now() - t0 };
  return prCtxCache;
}
// 🧠 O modelo de preço (19/12/2026, pedido do dono: avaliar melhor, com os status que mais pesam no PvP e no dano). Vem de
// preco-modelo.js, treinado com as vendas num processo à parte (prioridade baixa, 2 a 5 min), a cada 12 h: um preço de
// dias atrás já erra mais. Vale para a janela, o Radar e a ficha do jogo.
const prModeloPath = () => path.join(app.getPath('userData'), 'precificador-modelo.json');
const PR_MODELO_MS = 12 * 3600e3;
let prModeloCache, prTreino = null, prTreinoTentou = 0;
function prModelo() {
  if (prModeloCache === undefined) {
    try { const m = JSON.parse(fs.readFileSync(prModeloPath(), 'utf8')); prModeloCache = m.v === PM.VERSAO && m.q?.length === 3 ? m : null; } catch { prModeloCache = null; }
  }
  return prModeloCache;
}
function prTreinar(forcar = false) {
  const m = prModelo(), agora = Date.now();
  if (prTreino || pkmOcupado || !jogoLer() || (!forcar && ((m && agora - m.em < PR_MODELO_MS) || agora - prTreinoTentou < 3600e3))) return;
  prTreinoTentou = agora;
  let fim = false;
  const acabou = erro => {
    if (fim) return;
    fim = true; prTreino = null; prCalibrando = false; prCalibProg = '';
    if (erro) appLog(`precificador: o modelo não treinou (${erro})`);
    else {
      prModeloCache = undefined;
      const n = prModelo();
      if (n) appLog(`precificador: modelo treinado com ${n.usadas} vendas em ${Math.round(n.ms / 1000)} s (${n.fora} fora do normal; no teste, a até 25%: ${Math.round(n.teste.ate25 * 100)}%, na faixa: ${Math.round(n.teste.dentroDaFaixa * 100)}%)`);
    }
    prEnviar();
    if (erro && !prModelo() && prWin && !prWin.isDestroyed()) prCalibrar(); // sem modelo nenhum: o cálculo de antes, calibrado
  };
  try {
    prTreino = utilityProcess.fork(path.join(__dirname, 'preco-modelo.js'), ['--treinar-preco', app.getPath('userData')], { serviceName: 'Precificador' });
  } catch (e) { return acabou(e.message); }
  prCalibrando = true; prCalibProg = ''; prEnviar();
  const limite = setTimeout(() => { try { prTreino?.kill(); } catch {} acabou('passou de 30 min'); }, 30 * 60000);
  prTreino.on('message', x => { if (x.fase) { prCalibProg = x.fase; prEnviar(); } else if (x.pronto) acabou(''); else if (x.erro) acabou(x.erro); });
  prTreino.on('exit', c => { clearTimeout(limite); acabou(`o processo saiu, código ${c}`); });
}
const prOpcoes = () => { cfg.precificador ??= {}; cfg.precificador.unidades ??= {}; return cfg.precificador; };

// alvo: { speciesId, level, potencia, quality, shiny, ivs: {hp…} ou 6 letras, tmElemental, tmAoe, nota? }
function prPrecificar(alvo, leve = false) {
  const c = prCtx();
  if (c.erro) return { erro: c.erro };
  if (!c.rows.length) return { erro: 'Ainda não há vendas em gemas guardadas. O app começa a ler as vendas do Mercado (pela Conta 1) alguns minutos depois que você abre o Precificador ou o Monitor de Pokémons.' };
  const cal = prCalibLer();
  try {
    const ivs = typeof alvo?.ivs === 'string' ? PR.ivsDeTexto(alvo.ivs) : alvo?.ivs;
    return PR.precificar({ ...alvo, ivs }, { cat: c.cat, rows: c.rows, itemPrices: c.itemPrices, unidades: prOpcoes().unidades, agora: Date.now(),
      motor: prModelo() ? { PM, M: prModelo() } : null, pesos: cal?.pronto ? cal.pesos : undefined, bias: cal?.pronto ? cal.bias : undefined, fits: c.fits, leve });
  } catch (e) {
    return { erro: e.message };
  }
}
// Vários de uma vez (a lista da conta): só os três preços e a confiança, cedendo a vez ao resto do app entre um e outro
async function prPrecificarLote(alvos) {
  const out = {};
  for (const a of (Array.isArray(alvos) ? alvos : []).slice(0, 400)) {
    const r = prPrecificar(a, true);
    out[a.chave] = r.erro ? { erro: r.erro } : r.available ? { low: r.low, median: r.median, high: r.high, conf: r.confidence?.percent ?? null } : { sem: true };
    await new Promise(res => setImmediate(res));
  }
  return out;
}
// Os pokémon das 4 contas, com a Nota (a mesma conta do jogo) e se o Mercado aceita o anúncio (Nv 50 e nota 3,5)
async function prContas() {
  const c = prCtx();
  const out = [];
  for (let i = 0; i < TOTAL; i++) {
    const wc = views[i]?.webContents;
    let lista = null, erro = '';
    try { lista = wc && !wc.isDestroyed() ? await wc.executeJavaScript('window.__pkmMeusPokemons ? window.__pkmMeusPokemons() : null') : null; } catch (e) { erro = e.message; }
    if (Array.isArray(lista) && !c.erro) {
      for (const p of lista) {
        const ivs = PR.ivsDeTexto(p.ivs);
        p.nota = ivs && p.pot >= 1 ? c.cat.nota(p.sp, { ivs, quality: Number(p.q), potencia: Number(p.pot), shiny: !!p.sh }) : null;
        p.ivt = ivs ? PR.STATS.reduce((s, k) => s + ivs[k], 0) : null;
      }
    }
    out.push({ conta: i, nome: cfg.names[i], lista: Array.isArray(lista) ? lista : null,
      erro: Array.isArray(lista) ? '' : erro || (wc ? 'a conta ainda não entrou no jogo' : 'conta fechada') });
  }
  if (!prContasLogou) {
    prContasLogou = true;
    appLog(`precificador: pokémon das contas: ${out.map(c => `${c.nome} ${c.lista ? `${c.lista.length} (${c.lista.filter(p => p.ivs).length} com IVs)` : `– (${c.erro})`}`).join(', ')}`);
  }
  return out;
}
let prContasLogou = false;

// A calibração: o teste do precificador com as nossas vendas (cada venda dos últimos 7 dias precificada só com as de
// antes dela). Dá a correção (o desvio médio), os pesos da confiança e os números da tela. Roda aos poucos.
async function prCalibrar(forcar = false) {
  if (prCalibrando) return;
  const cal = prCalibLer();
  // Calibração guardada só com as 4 notas (de antes de 14/11/2026, sem a faixa de preço): refaz já
  if (!forcar && cal?.em && Date.now() - cal.em < PR_CALIB_MS && (cal.pesos?.length ?? 0) >= 9) return;
  const c = prCtx();
  if (c.erro || c.rows.length < 500) return;
  prCalibrando = true; prCalibProg = ''; prEnviar();
  const t0 = Date.now();
  try {
    const megaUnit = PR.megaUnitDe(c.itemPrices);
    const r = await PR.calibrar(c.rows, { cat: c.cat, megaUnit, agora: Date.now(), ceder: () => new Promise(res => setImmediate(res)),
      progresso: (n, total) => { prCalibProg = `${n} de ${total}`; prEnviar(); } });
    prCalib = { ...r, ms: Date.now() - t0 };
    fs.writeFileSync(prCalibPath(), JSON.stringify(prCalib));
    appLog(`precificador: calibrado com ${r.vendas} vendas em ${Math.round((Date.now() - t0) / 1000)} s` + (r.teste ? ` (a até 25%: ${Math.round(r.teste.ate25 * 100)}%, na faixa: ${Math.round(r.teste.dentroDaFaixa * 100)}%)` : ''));
  } catch (e) {
    appLog(`precificador: calibração falhou (${e.message})`);
  } finally {
    prCalibrando = false; prCalibProg = ''; prEnviar();
  }
}

function prEnviar() {
  if (!prWin || prWin.isDestroyed()) return;
  const c = prCtx(), m = prModelo(), p = pkmLer();
  const cal = m ? { pronto: true, modelo: true, em: m.em, dias: m.dias, vendas: m.vendas, usadas: m.usadas, fora: m.fora, teste: m.teste, conferencia: m.conferencia } : prCalibLer();
  const corte = Date.now() - 30 * 864e5;
  const faltam = p.vendas.reduce((n, v) => n + (v[4] === 1 && v[1] >= corte && v[15] == null ? 1 : 0), 0);
  prWin.webContents.send('prstate', {
    erro: c.erro || '', vendas: c.rows?.length ?? 0, aprox: c.rows?.filter(r => r.aprox).length ?? 0, pulou: c.pulou ?? {},
    primeira: c.rows?.length ? Math.min(...c.rows.map(r => r.at)) : null, ultima: c.rows?.length ? Math.max(...c.rows.map(r => r.at)) : null,
    calib: cal, calibrando: prCalibrando, calibProg: prCalibProg, unidades: prOpcoes().unidades,
    completar: { faltam, feitas: p.completar?.linhas ?? 0, rodando: pkmCompletando, desligado: 'edição de venda' }
  });
}
function prJogoEnviar() {
  if (!prWin || prWin.isDestroyed()) return;
  const d = jogoLer();
  let ico = null, spr = null;
  try { if (d) ico = `data:image/png;base64,${fs.readFileSync(jogoIcoPath()).toString('base64')}`; } catch {}
  try { if (d?.v === JOGO_VERSAO) spr = `data:image/png;base64,${fs.readFileSync(jogoSprPath()).toString('base64')}`; } catch {}
  const especies = {};
  for (const [id, e] of Object.entries(d?.especies ?? {})) especies[id] = { n: e.n, t: e.t, i: e.i, ...(e.e ? { e: e.e } : {}) };
  prWin.webContents.send('prjogo', d ? { em: d.em, especies, icones: ico ? { ...d.icones, png: ico } : null, sprites: spr ? { ...d.sprites, png: spr } : null } : null);
}
function abrirPrecificador() {
  if (!cfg.pokemonsUsado) { cfg.pokemonsUsado = true; saveCfg(); }
  if (prWin && !prWin.isDestroyed()) { if (prWin.isMinimized()) prWin.restore(); return prWin.focus(); }
  prWin = new BrowserWindow({
    width: 1280, height: 860, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Precificador de Pokémon',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  prWin.on('page-title-updated', e => e.preventDefault());
  prWin.loadFile(path.join(__dirname, 'precificar.html'));
  prWin.webContents.on('did-finish-load', () => {
    prJogoEnviar(); prEnviar(); setTimeout(() => prTreinar(), 3000);
    if (prFichaPendente) { prWin.webContents.send('prficha', prFichaPendente); prFichaPendente = null; }
  });
  prWin.on('closed', () => { prWin = null; });
  if (!jogoLer()) jogoMontar();
}

// ---------- Economia (cotação gema ⇄ coin, rotas, ciclos, flips) ----------
// Só lê o que os monitores já coletaram (precos.json e as vendas de vendas-arquivo.js): nenhuma consulta a mais ao jogo.
// As contas moram em economia.html; aqui só se manda os dados, e de novo a cada coleta.
let ecWin = null;
function ecEnviar() {
  if (!ecWin || ecWin.isDestroyed()) return;
  const p = precosLer(), k = pkmLer();
  const corte = Date.now() - 8 * 864e5;
  const dias = Object.keys(p.diario ?? {}).sort().slice(-8); // o diário dos itens: o porquê das stones ficarem fora
  ecWin.webContents.send('ecstate', {
    precos: { atual: p.atual ?? null, nomes: p.nomes, diario: Object.fromEntries(dias.map(d => [d, p.diario[d]])) },
    pk: { vendas: k.vendas.filter(v => v[1] >= corte).map(pkmCurta), especies: k.especies, gradeAtual: k.gradeAtual }
  });
}
function abrirEconomia() {
  if (ecWin && !ecWin.isDestroyed()) { if (ecWin.isMinimized()) ecWin.restore(); return ecWin.focus(); }
  ecWin = new BrowserWindow({
    width: 1200, height: 820, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Economia do RMT',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  ecWin.on('page-title-updated', e => e.preventDefault());
  ecWin.loadFile(path.join(__dirname, 'economia.html'));
  ecWin.webContents.on('did-finish-load', ecEnviar);
  ecWin.on('closed', () => { ecWin = null; });
}

// ---------- 🧾 Gastos dos jogadores (20/12/2026, pedido do dono) ----------
// Quanto cada jogador gasta no Mercado, e cada compra. A conta e o banco moram em gastos.js e gastos-db.js; as compras chegam
// das leituras que o Monitor de Pokémons e o Monitor de Preços já fazem (pkmColetarVendas, vendLerNovas, vendLerFila).
const GT = require('./gastos.js');
function abrirGastos(nome) { if (!cfg.pokemonsUsado) { cfg.pokemonsUsado = true; saveCfg(); } GT.abrir(nome); }
// O mesmo nome tirando números, símbolos e sufixo de conta reserva (a 1ª regra de pkmMarcarTransferencias)
const mesmaPessoa = (a, b) => { const ra = raizConta(a), rb = raizConta(b); return a === b || (ra.length >= 4 && ra === rb); };
function gastosLigar() {
  GT.ligar({ cfg, saveCfg, appLog, janelaPrincipal: () => win, pkmLer, pkmPedir, mesmaPessoa, qtdDe: vendQtd,
    // O histórico dos itens só anda com a Conta 1 no jogo e os dois monitores parados
    podeHistorico: () => !vendOcupado && !pkmOcupado && !precoColetando && !vendEstado(precosLer()).fila.length && !semJogo(), seq: () => ++pkmSeq, nicks: async () => [...await dcNossos()], marcasAoLer: () => pkmMarcasAoLer.splice(0),
    // [item, moeda] do que mais movimenta para o que menos, sem as pedras
    itensDoHistorico: () => {
      const p = precosLer(), l = [];
      for (const [id, x] of Object.entries(p.atual?.itens ?? {})) {
        if (ehStone(p.nomes[id])) continue;
        for (const [moeda, c] of Object.entries(COL_PRECO)) if (x[c.uni]) l.push([Number(id), moeda, (x[c.med] || 0) * x[c.uni] * (moeda === 'orb' ? 6e6 : 1)]);
      }
      return l.sort((a, b) => b[2] - a[2]).map(x => [x[0], x[1]]);
    },
    // Os nomes e os desenhos, para a janela: espécies (com o lugar na folha de ícones) e itens
    nomes: () => {
      const d = jogoLer(), p = precosLer(), esp = { ...pkmLer().especies }, lugar = {};
      for (const [id, e] of Object.entries(d?.especies ?? {})) { esp[id] = e.n || esp[id]; if (e.i != null) lugar[id] = e.i; }
      let png = null;
      try { if (d) png = `data:image/png;base64,${fs.readFileSync(jogoIcoPath()).toString('base64')}`; } catch {}
      return { especies: esp, lugar, folha: png ? { png, cols: d.icones.cols } : null, itens: { ...p.nomes, ...itensJogoLer().rotulos },
        icones: Object.fromEntries(Object.entries(itensJogoLer().icones).filter(([, x]) => x.d).map(([id, x]) => [id, x.d])) };
    } });
}

// ---------- Pokédex de consulta (para o Mini Games) ----------
// As espécies do jogo com a sombra de cada uma, filtradas pelas pistas que QUEM JOGA marca (tipos, região,
// atributos, evolução, selos, 1ª letra e tamanho do nome). Só usa os dados do jogo que o app já guarda
// (jogo-especies.json + jogo-sprites.png): a janela não conversa com o jogo nem lê a rodada. É filha da janela
// principal: fica por cima dela sem esconder o jogo (com a aba escondida por 30 s o Mini Games pausa a sala).
let pdWin = null;
function pdEnviar() {
  if (!pdWin || pdWin.isDestroyed()) return;
  const d = jogoLer();
  let png = null;
  try { if (d?.v === JOGO_VERSAO) png = `data:image/png;base64,${fs.readFileSync(jogoSprPath()).toString('base64')}`; } catch {}
  const especies = {};
  if (png) for (const [id, e] of Object.entries(d.especies)) especies[id] = { n: e.n, t: e.t, b: e.b, l: e.l, m: e.m, e: e.e, i: e.i };
  pdWin.webContents.send('pdjogo', png ? { em: d.em, especies, sprites: { ...d.sprites, png } } : { montando: jogoMontando, erro: jogoErro }, { cores: !!cfg.pokedex?.cores });
}
function abrirPokedex() {
  if (pdWin && !pdWin.isDestroyed()) { if (pdWin.isMinimized()) pdWin.restore(); return pdWin.focus(); }
  // Onde ficou da última vez (se ainda cabe numa tela); na primeira, encostada à direita da janela do app
  const b = cfg.pokedex?.bounds, wb = win.getBounds();
  const cabe = b && screen.getAllDisplays().some(({ workArea: a }) =>
    b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);
  const largura = 560;
  pdWin = new BrowserWindow({
    ...(cabe ? b : { width: largura, height: Math.min(880, wb.height - 60), x: wb.x + wb.width - largura - 16, y: wb.y + 50 }),
    minWidth: 420, minHeight: 420, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Pokédex de consulta',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  const w = pdWin, guardar = () => { if (!w.isDestroyed()) { (cfg.pokedex ??= {}).bounds = w.getNormalBounds(); saveCfg(); } };
  w.on('moved', guardar);
  w.on('resized', guardar);
  pdWin.on('page-title-updated', e => e.preventDefault());
  pdWin.loadFile(path.join(__dirname, 'pokedex.html'));
  pdWin.webContents.on('did-finish-load', pdEnviar);
  pdWin.on('closed', () => { pdWin = null; });
  const d = jogoLer();
  if (d?.v !== JOGO_VERSAO || !fs.existsSync(jogoSprPath())) jogoMontar(true);
}

// ---------- 🗺 Melhor hunt (o pokémon em campo de cada conta) ----------
// Pedido do usuário (29/10/2026, depois de ver o site "PokeIdle Ferramentas"): recomendar a hunt pelo pokémon
// principal da conta. Os dados vêm AO VIVO da conta (HUNT_ESCUTA: pokémon em campo, nível, boosts, a lista de hunts
// de hoje), as espécies selvagens do catálogo que o app já monta (stats base, tipos, golpes) e a luta é simulada na
// janela com as regras da Pokepédia (capítulos Combate, Stats e Tipos). Só calcula quando a janela pede, e nada é
// mandado ao jogo; com ela fechada, só as corridas medidas são juntadas (ritmoColetar, a cada 5 min).
let huWin = null;
function huJogoEnviar() {
  if (!huWin || huWin.isDestroyed()) return;
  const d = jogoLer();
  if (!d?.especies) return huWin.webContents.send('hujogo', null);
  const especies = {};
  for (const [id, e] of Object.entries(d.especies)) especies[id] = { n: e.n, t: e.t, b: e.b, g: e.g, e: e.e };
  huWin.webContents.send('hujogo', { em: d.em, especies });
}
// ✨ Shiny para vender (18/12/2026, pedido do dono: "os melhores pokémon para vender shiny, quais os mais caros pelo
// relatório"): o preço de cada espécie shiny pelas vendas em gemas que o Monitor de Pokémons guardou. Só as de até o Nv
// 150: o shiny recém-capturado vem no Nv 20, 40 ou 100, e o de nível alto vende por bem mais. Ficam de fora as vendas entre as
// mesmas contas. O número antigo de Hoenn (13xxx) é a mesma espécie de hoje (shared/hoenn-numero-antigo.mjs).
const HU_SHINY_DIAS = 45, HU_SHINY_NIVEL = 150;
function huShinyPrecos(vendas = pkmLer().vendas, agora = Date.now()) {
  const desde = agora - HU_SHINY_DIAS * 864e5, por = new Map();
  for (const v of vendas) {
    if (!v[7] || v[4] !== 1 || !(v[3] > 0) || v[1] < desde || !(v[6] <= HU_SHINY_NIVEL) || v[14] === 1) continue;
    const sp = v[2] >= 13000 && v[2] < 14000 ? v[2] - 13000 : v[2];
    if (!por.has(sp)) por.set(sp, []);
    por.get(sp).push(v);
  }
  const precos = {};
  for (const [sp, L] of por) {
    const p = L.map(v => v[3]).sort((a, b) => a - b), q = f => p[Math.round((p.length - 1) * f)];
    const u = L.reduce((a, b) => (b[1] > a[1] ? b : a));
    precos[sp] = { n: p.length, med: Math.round(pvMed(p)), de: q(0.25), ate: q(0.75), nota: pvMed(L.map(v => Number(v[5])).filter(x => x > 0)), ultPreco: u[3], ultEm: u[1] };
  }
  return { dias: HU_SHINY_DIAS, nivel: HU_SHINY_NIVEL, precos };
}
function huShinyEnviar() {
  if (!huWin || huWin.isDestroyed()) return;
  try { huWin.webContents.send('hushiny', huShinyPrecos()); } catch (e) { appLog(`melhor hunt: preços de shiny, erro (${e.message})`); }
}
async function huCalcular(i) {
  if (!huWin || huWin.isDestroyed() || !(i >= 0 && i < TOTAL)) return;
  const wc = views[i]?.webContents;
  let d = null;
  try { d = wc && !wc.isDestroyed() ? await wc.executeJavaScript('window.__pkmHuntDados ? window.__pkmHuntDados() : null') : null; } catch (e) { d = { erro: e.message }; }
  huShinyEnviar();
  if (huWin && !huWin.isDestroyed()) huWin.webContents.send('hudados', { conta: i, d: d ?? { erro: 'a conta ainda não carregou o jogo' } });
  ritmoColetar();
}

// O RITMO das hunts desde o jogo 1.377 (28/10/2026, hunts "em bandos"): o tempo entre um abate e outro é a caminhada
// entre os bandos, e ela depende do MAPA (2,3 a 5,6 s por abate para quem mata de um golpe). Duas fontes:
//   · a tabela por mapa do site PokéIdle Hub (de um jogador, medida pela telemetria do PokeIdle Launcher), baixada no
//     máximo 1x por dia quando a 🗺 abre — só leitura, nada nosso vai para lá; guardada limpa (só números e nomes de
//     mapa) em ritmo-site.json, e a última boa fica se o site sair do ar;
//   · as corridas medidas nas 4 contas (HUNT_ESCUTA), juntadas a cada 5 min em ritmo-medido.json: as 3 últimas de
//     cada hunt, de 14 dias para cá (o ritmo muda quando o jogo muda).
// Desde 14/11/2026 o site não tem mais a tabela medida (ritmo-mapas.json: o endereço devolve a página inicial dele).
// No lugar, ritmo-do-jogo.json: o tempo por mapa calculado pelo simulador do próprio jogo para quem mata de um golpe a
// pé (o mesmo "s" de antes; nos 142 mapas das duas tabelas, a mediana bate), com o mapa de cada hunt de hoje.
const RITMO_SITE_URL = 'https://pokeidle-gg.pages.dev/data/jogo/ritmo-do-jogo.json';
const RITMO_TENTA_MS = process.env.PKM_RITMO_TESTE === '1' ? 2000 : 10 * 60000; // entre duas tentativas que falharam
const ritmoSitePath = () => path.join(app.getPath('userData'), 'ritmo-site.json');
const ritmoMedPath = () => path.join(app.getPath('userData'), 'ritmo-medido.json');
let ritmoSite, ritmoMed, ritmoBaixando = false, ritmoTentou = 0, ritmoErro = '', ritmoColetando = false;
function ritmoSiteLer() {
  if (ritmoSite === undefined) { try { ritmoSite = JSON.parse(fs.readFileSync(ritmoSitePath(), 'utf8')); } catch { ritmoSite = null; } }
  return ritmoSite;
}
// Arquivo de fora: passa só o que a conta usa, com cada número na faixa e cada nome de mapa no formato dos slugs do jogo
function ritmoLimpar(j) {
  const num = (v, a, b) => (typeof v === 'number' && v >= a && v <= b ? v : null);
  const slug = v => (typeof v === 'string' && /^[a-z0-9_]{1,60}$/.test(v) ? v : null);
  const mapas = {}, hunts = {}, biomas = {};
  for (const [k, m] of Object.entries(j?.mapas ?? {})) {
    const s = num(m?.s, 0.5, 30);
    if (slug(k) && s) mapas[k] = { s, medidas: num(m.medidas, 0, 1e6) ?? 0, ...(m.indireto ? { indireto: true } : {}) };
  }
  for (const [k, v] of Object.entries(j?.hunts ?? {})) if (slug(k) && slug(v)) hunts[k] = v;
  for (const [k, b] of Object.entries(j?.biomas ?? {})) if (/^[A-Z]{3,10}$/.test(k) && slug(b?.mapa)) biomas[k] = { mapa: b.mapa, acertos: num(b.acertos, 0, 1e6) ?? 0, de: num(b.de, 0, 1e6) ?? 0 };
  const f = j?.faixa ?? {}, faixa = { p10: num(f.p10, 0.5, 30), mediana: num(f.mediana, 0.5, 30), p90: num(f.p90, 0.5, 30) };
  if (!Object.keys(mapas).length || !faixa.mediana || !faixa.p10 || !faixa.p90) return null;
  const gerado = /^\d{4}-\d\d-\d\d/.exec(String(j.geradoEm ?? ''))?.[0] || '';
  const versao = /^\d{1,4}(\.\d{1,4}){0,3}$/.test(String(j.versaoDoJogo ?? '')) ? String(j.versaoDoJogo) : '';
  return { geradoEm: gerado, versaoJogo: j.fonte === 'jogo' ? versao || '?' : '', mapas, hunts, fontes: (Array.isArray(j.fontes) ? j.fontes : []).filter(slug), biomas, faixa };
}
async function ritmoBaixar() {
  return;
  const s = ritmoSiteLer();
  if (ritmoBaixando || (s && Date.now() - s.em < 864e5) || Date.now() - ritmoTentou < RITMO_TENTA_MS) return;
  ritmoBaixando = true;
  ritmoTentou = Date.now();
  huRitmoEnviar();
  try {
    const r = await net.fetch(RITMO_SITE_URL, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const txt = await r.text();
    if (txt.length > 3e6) throw new Error('arquivo grande demais');
    if (/html/i.test(r.headers.get('content-type') || '') || /^\s*</.test(txt)) throw new Error('o site devolveu uma página e não a tabela: o endereço dela mudou');
    const t = ritmoLimpar(JSON.parse(txt));
    if (!t) throw new Error('formato que o app não conhece');
    ritmoSite = { em: Date.now(), t };
    fs.writeFileSync(ritmoSitePath(), JSON.stringify(ritmoSite));
    ritmoErro = '';
    appLog(`ritmo das hunts: tabela do site com ${Object.keys(t.mapas).length} mapas e ${Object.keys(t.hunts).length} hunts (gerada em ${t.geradoEm || '?'}${t.versaoJogo ? `, simulador do jogo ${t.versaoJogo}` : ''})`);
  } catch (e) {
    ritmoErro = e.message;
    appLog(`ritmo das hunts: não baixei a tabela do site (${e.message})`);
  } finally {
    ritmoBaixando = false;
    huRitmoEnviar();
  }
}
function ritmoMedLer() {
  if (!ritmoMed) { try { ritmoMed = JSON.parse(fs.readFileSync(ritmoMedPath(), 'utf8')); } catch {} }
  if (!Array.isArray(ritmoMed?.corridas)) ritmoMed = { v: 1, corridas: [] };
  return ritmoMed;
}
async function ritmoColetar() {
  if (ritmoColetando) return;
  ritmoColetando = true;
  const m = ritmoMedLer();
  let mudou = false;
  try {
    for (let i = 0; i < TOTAL; i++) {
      const wc = views[i]?.webContents;
      if (!wc || wc.isDestroyed()) continue;
      let lista = null;
      // Página travada não segura a coleta das outras (nem a próxima)
      try { lista = await Promise.race([wc.executeJavaScript('window.__pkmRitmosTirar ? window.__pkmRitmosTirar() : []'), new Promise(r => setTimeout(r, 5000, null))]); } catch {}
      for (const c of Array.isArray(lista) ? lista : []) {
        if (typeof c?.slug !== 'string' || !c.slug || !(c.abates >= 21) || !c.heroi?.stats) continue;
        const id = `${i}:${c.inicio}:${c.slug}`, k = m.corridas.findIndex(x => x.id === id);
        const nova = { id, conta: i, pk: c.pk ?? null, slug: c.slug, inicio: c.inicio, ultimo: c.ultimo, abates: c.abates, golpes: c.golpes || 0, saz: c.saz || '', esc: !!c.esc, heroi: c.heroi };
        if (k >= 0) m.corridas[k] = nova; else m.corridas.push(nova);
        mudou = true;
      }
    }
    if (!mudou) return;
    const corte = Date.now() - 14 * 864e5, porHunt = new Map();
    m.corridas = m.corridas.filter(c => c.ultimo >= corte).sort((a, b) => b.ultimo - a.ultimo)
      .filter(c => { const n = (porHunt.get(c.slug) || 0) + 1; porHunt.set(c.slug, n); return n <= 3; });
    try { gravarInteiro(ritmoMedPath(), JSON.stringify(m)); } catch (e) { appLog(`ritmo das hunts: não gravei as medidas (${e.message})`); }
    huRitmoEnviar();
  } finally {
    ritmoColetando = false;
  }
}
function huRitmoEnviar() {
  if (!huWin || huWin.isDestroyed()) return;
  const s = ritmoSiteLer();
  huWin.webContents.send('huritmo', { site: s?.t ?? null, siteEm: s?.em ?? 0, baixando: ritmoBaixando, erro: ritmoErro, corridas: ritmoMedLer().corridas });
}
function abrirHunts({ oculta = false } = {}) {
  if (huWin && !huWin.isDestroyed()) {
    if (oculta) return;
    if (!huWin.isVisible()) huWin.show(); // estava aberta escondida pela Caça do Top Catch
    if (huWin.isMinimized()) huWin.restore();
    return huWin.focus();
  }
  huWin = new BrowserWindow({
    width: 1180, height: 900, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019', show: !oculta,
    title: 'Melhor hunt',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  huWin.on('page-title-updated', e => e.preventDefault());
  huWin.loadFile(path.join(__dirname, 'hunts.html'));
  huWin.webContents.on('did-finish-load', () => {
    huWin.webContents.send('huinicio', { nomes: cfg.names, ativa: active });
    huJogoEnviar();
    huShinyEnviar();
    huRitmoEnviar();
    huAutoEnviar();
    ritmoBaixar();
  });
  huWin.on('closed', () => { huWin = null; });
  const d = jogoLer();
  if (d?.v !== JOGO_VERSAO) jogoMontar(true);
}
// O "Ir" da Melhor hunt (20/11/2026, pedido do usuário): leva a conta escolhida na janela para a hunt, pelo MESMO
// caminho da 🏆 Caça do Top Catch: a foto da conta (__pkmTc: conexão, nível, trava do combate, tempo entre trocas) e o
// pedido do botão "Caçar" do mapa (hunt.select). Uma troca só, na mão da pessoa: com uma trava valendo, não pede nada
// e diz quanto falta. Espera o jogo confirmar (a conta aparece na hunt) ou o erro que ele mandar.
const HU_TESTE = process.env.PKM_HU_TESTE === '1';
const HU_CONFIRMA_MS = HU_TESTE ? 2500 : 20000;
const HU_ESPERA_MS = HU_TESTE ? 3000 : 60000;
const huIndo = new Set();
async function huIr(i, slug) {
  if (!(Number.isInteger(i) && i >= 0 && i < TOTAL) || typeof slug !== 'string' || !slug) return { ok: false, msg: 'pedido inválido' };
  const nome = cfg.names[i] || `Conta ${i + 1}`;
  if (huIndo.has(i)) return { ok: false, msg: `a ${nome} já está indo para uma hunt; espere a resposta` };
  const c = tcCfg();
  if (c.ligado && c.conta === i) return { ok: false, msg: `a Caça do Top Catch está ligada na ${nome} e troca de hunt sozinha; desligue a caça antes` };
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed() || wc.isLoading()) return { ok: false, msg: `a ${nome} ainda está carregando o jogo` };
  const foto = () => Promise.race([wc.executeJavaScript('window.__pkmTc ? window.__pkmTc() : null'), espera(8000).then(() => null)]).catch(() => null);
  huIndo.add(i);
  try {
    const r = await foto();
    if (!r?.pronto) return { ok: false, msg: `a ${nome} ainda não entrou no jogo` };
    if (!r.con) return { ok: false, msg: `a ${nome} está sem conexão com o jogo` };
    const h = r.hunts.find(x => x.slug === slug);
    if (!h) return { ok: false, msg: 'essa hunt não está na lista de hoje do jogo' };
    if (h.nivel > r.nivel) return { ok: false, msg: `${h.nome} pede treinador Nv ${h.nivel.toLocaleString('pt-BR')} e a ${nome} é Nv ${r.nivel.toLocaleString('pt-BR')}` };
    if (r.huntSlug === slug && !r.noCentro) return { ok: true, msg: `a ${nome} já está em ${h.nome}` };
    if (r.ocupada) return { ok: false, msg: `a ${nome} está em ${r.ocupada}; saia de lá antes` };
    // A trava do combate renova a cada luta (sempre "falta 2 s"): em vez de recusar, espera a brecha entre uma luta e a
    // outra, como a Caça do Top Catch faz, por até HU_ESPERA_MS (22/11/2026: o Ir recusava sempre).
    const desde = Date.now();
    let f = r;
    while (f.travaMs > 0 || f.trocaLivreMs > 0) {
      if (Date.now() - desde > HU_ESPERA_MS) {
        return { ok: false, msg: f.travaMs > 0 ? `a ${nome} ficou em batalha sem parar por ${HU_ESPERA_MS / 1000} s; tente de novo`
          : `o jogo ainda pede um tempo entre trocas de hunt: faltam ${Math.ceil(f.trocaLivreMs / 1000)} s` };
      }
      await espera(HU_TESTE ? 50 : 250); // a brecha entre lutas é curta: olha a cada 250 ms
      const n = await foto();
      if (!n?.pronto || !n.con) return { ok: false, msg: `a ${nome} perdeu a conexão com o jogo` };
      if (n.ocupada) return { ok: false, msg: `a ${nome} está em ${n.ocupada}; saia de lá antes` };
      if (n.huntSlug === slug && !n.noCentro) return { ok: true, msg: `a ${nome} já está em ${h.nome}` };
      f = n;
    }
    const em = Date.now();
    const foi = await wc.executeJavaScript(`!window.__pkmEu?.torre && window.__pkmEnviar(${JSON.stringify({ t: 'hunt.select', slug })})`).catch(() => false);
    if (!foi) return { ok: false, msg: `não consegui falar com o jogo da ${nome}` };
    appLog(`melhor hunt: ${nome} pediu para ir a ${h.nome}`);
    while (Date.now() - em < HU_CONFIRMA_MS) {
      await espera(HU_TESTE ? 150 : 500);
      const s = await foto();
      if (s?.huntSlug === slug && !s.noCentro) {
        appLog(`melhor hunt: ${nome} entrou em ${h.nome}`);
        return { ok: true, msg: `a ${nome} foi para ${h.nome}` };
      }
      if (s?.erro && s.erro.em >= em - 500) {
        appLog(`melhor hunt: ${nome} não entrou em ${h.nome} (${s.erro.msg || s.erro.chave})`);
        return { ok: false, msg: `o jogo recusou: ${s.erro.msg || s.erro.chave}` };
      }
    }
    appLog(`melhor hunt: ${nome} não entrou em ${h.nome} em ${HU_CONFIRMA_MS / 1000} s`);
    return { ok: false, msg: `o jogo não trocou a ${nome} de hunt em ${HU_CONFIRMA_MS / 1000} s` };
  } finally {
    huIndo.delete(i);
    if (huWin && !huWin.isDestroyed()) huCalcular(i);
  }
}
ipcMain.handle('hu:ir', (_e, i, slug) => huIr(i, slug));
// 📖 Abre a ficha de uma espécie na Pokédex do jogo, na tela da conta (11/12/2026, pedido do dono). O mesmo caminho do link
// de Pokédex do chat (um `.m-dex-link` clicado dentro de #chat-msgs, que o jogo trata abrindo a ficha da espécie). Só abre
// a tela do jogo: não pede nada ao servidor. A janela do Melhor hunt minimiza para a ficha aparecer (ela fica por cima).
ipcMain.handle('hu:dex', async (_e, i, sp) => {
  i = Number(i); sp = Number(sp);
  const wc = views[i]?.webContents;
  if (!Number.isSafeInteger(sp) || sp <= 0) return { ok: false, msg: 'espécie desconhecida' };
  if (!wc || wc.isDestroyed()) return { ok: false, msg: 'a conta não está aberta' };
  const ok = await wc.executeJavaScript(`(() => {
    const box = document.querySelector('#chat-msgs');
    if (!box) return false;
    const a = document.createElement('span');
    a.className = 'm-dex-link'; a.dataset.especie = '${sp}'; a.style.display = 'none';
    box.appendChild(a); a.click(); a.remove();
    return true;
  })()`).catch(() => false);
  if (!ok) return { ok: false, msg: 'a conta ainda não carregou o jogo' };
  select(i);
  if (win.isMinimized()) win.restore();
  if (huWin && !huWin.isDestroyed()) huWin.minimize();
  win.focus();
  return { ok: true };
});
// Onde a conta está agora (leve, a cada 4 s com a janela aberta): se mudou desde a última leitura, a janela refaz a conta.
// 30/11/2026: depois de sair da hunt pelo jogo, o Ir dela ficava desligado ("já está aqui") até o próximo recálculo.
ipcMain.handle('hu:onde', async (_e, i) => {
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed() || wc.isLoading()) return null;
  return Promise.race([wc.executeJavaScript("window.__pkmEu ? { slug: window.__pkmEu.huntSlug || '', centro: !!window.__pkmEu.noCentro } : null"), espera(3000).then(() => null)]).catch(() => null);
});

// ---------- ⚔ Equipes de torneio (02/12/2026, pedido do dono) ----------
// Lê as regras do torneio (ou as marcadas à mão), separa os pokémon da conta que cabem, monta a melhor equipe por lutas
// simuladas na janela (equipes.html) e aponta os anúncios do Radar que a melhorariam. Só recomenda: não inscreve, não
// muda equipe e não compra.
let eqWin = null;
async function eqDados() {
  const d = jogoLer();
  if (!d?.especies) { jogoMontar(); return { erro: 'O app está montando os dados do jogo. Clique em Atualizar em um minuto.', nomes: cfg.names.slice(0, TOTAL), contas: [] }; }
  const ids = JSON.stringify(Object.entries(d.especies).map(([id, e]) => [Number(id), e.n]));
  const contas = await Promise.all(Array.from({ length: TOTAL }, async (_, i) => {
    const wc = views[i]?.webContents;
    if (!wc || wc.isDestroyed() || wc.isLoading()) return { erro: 'a conta ainda está carregando o jogo' };
    return (await Promise.race([wc.executeJavaScript(`window.__pkmEquipes ? window.__pkmEquipes(${ids}) : null`), espera(12000).then(() => null)]).catch(e => ({ erro: e.message }))) || { erro: 'a conta ainda não entrou no jogo' };
  }));
  const boa = contas.find(c => c.matriz) || {};
  for (const c of contas) for (const p of c.lista || []) p.nota = shNota({ speciesId: p.sp, ivs: p.ivs, quality: p.q, potencia: p.pot, shiny: p.shiny });
  const especies = Object.fromEntries(Object.entries(d.especies).map(([id, e]) => [id, { n: e.n, t: e.t, b: e.b, g: e.g, e: e.e }]));
  const desde = Date.now() - 3 * 3600e3, anuncios = [];
  for (const x of rdAnuncios.values()) {
    const a = x.a;
    if (x.visto < desde || !a.ivs || !(a.qualidade > 0)) continue;
    anuncios.push({ id: a.id, preco: a.preco, moeda: a.moeda, sp: a.especie, lv: a.nivel, shiny: a.shiny, pot: a.potencia || 1, q: a.qualidade, ivs: Object.fromEntries(IV_CHAVES.map((k, j) => [k, a.ivs[j]])), z: a.z, aoe: a.aoe, ref: null, temRef: false, nota: a.nota });
  }
  return { nomes: cfg.names.slice(0, TOTAL), especies, anuncios, reais: etTodos(), flags: boa.flags, matriz: boa.matriz, passivas: boa.passivas, regras: boa.regras,
    contas: contas.map(c => ({ erro: c.erro || '', nick: c.nick || '', lista: c.lista || null, torneios: c.torneios || [] })),
    passados: [...etOficiais(), ...(contas.find(c => c.passados?.length)?.passados || [])].map(t => { let n = 0; try { n = fs.readdirSync(etPasta(t.id)).filter(f => f.endsWith('.json.gz')).length; } catch {} return { ...t, guardadas: n }; }) };
}
function abrirEquipes() {
  if (eqWin && !eqWin.isDestroyed()) { if (eqWin.isMinimized()) eqWin.restore(); return eqWin.focus(); }
  eqWin = new BrowserWindow({
    width: 1080, height: 880, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019', title: 'Equipes de torneio',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  eqWin.on('page-title-updated', e => e.preventDefault());
  eqWin.loadFile(path.join(__dirname, 'equipes.html'));
  eqWin.on('closed', () => { eqWin = null; });
}
ipcMain.on('eq:abrir', () => abrirEquipes());
// 🏟 PvP ranqueado (14/12/2026, pedido do dono: "uma ferramenta de PvP Arena, para a gente sempre buscar melhorar o PvP,
// posições e tudo mais"). Os times DE VERDADE do ranqueado vêm do tracker público do jogo (pokeidle.io/tracker/api, o mesmo
// JSON da página do tracker): o perfil da conta (rank, quem mais a vence, temporadas) e as últimas 20 lutas dela e dos 30
// primeiros do ranking. Cada luta dá dois times: o do dono e o do adversário, com quem venceu. O HP de cada pokémon é o dano
// que ele levou nas lutas em que caiu (o tracker não manda o HP na lista). Um pedido a cada 0,7 s; guardado por 3 horas.
const PVP_TRACKER = 'https://pokeidle.io/tracker/api/', PVP_TOPO = 30, PVP_VALE_MS = 3 * 3600e3;
const pvpPath = () => path.join(app.getPath('userData'), 'pvp-ranqueado.json');
let pvpBuscando = null;
async function pvpApi(rota, q) {
  const u = new URL(rota, PVP_TRACKER);
  for (const [k, v] of Object.entries(q || {})) if (v != null) u.searchParams.set(k, String(v));
  const r = await fetch(u, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`o tracker respondeu ${r.status}`);
  return r.json();
}
function pvpAviso(txt, feito, total) { if (eqWin && !eqWin.isDestroyed()) eqWin.webContents.send('eqpvp', { txt, feito, total }); }
async function pvpDados(nick, forcar) {
  nick = String(nick || '').trim();
  if (!nick) return { erro: 'não sei o apelido desta conta no jogo (ela entrou?)' };
  let cache = null;
  try { cache = JSON.parse(fs.readFileSync(pvpPath(), 'utf8')); } catch {}
  const topoOk = cache?.topo && Date.now() - cache.topo.em < PVP_VALE_MS && !forcar;
  const meuOk = cache?.contas?.[nick] && Date.now() - cache.contas[nick].em < PVP_VALE_MS && !forcar;
  if (topoOk && meuOk) return { ...cache.contas[nick], topo: cache.topo };
  if (pvpBuscando) return pvpBuscando;
  pvpBuscando = (async () => {
    const c = cache && typeof cache === 'object' ? cache : {};
    c.contas ||= {};
    if (!meuOk) {
      pvpAviso(`lendo o perfil de ${nick} no tracker`, 0, 1);
      const j = await pvpApi('jogador', { nick });
      if (!j?.jogador) throw new Error(`o tracker não achou ${nick}`);
      c.contas[nick] = { em: Date.now(), jogador: j.jogador, rank: j.rank, counters: (j.counters || []).slice(0, 12), vitimas: (j.vitimas || []).slice(0, 12),
        pokemons: (j.pokemons || []).slice(0, 20), temporadas: j.temporadas || [], partidas: j.partidas || [] };
    }
    if (!topoOk) {
      pvpAviso('lendo o topo do ranking', 0, PVP_TOPO + 1);
      const l = await pvpApi('ladder', { pagina: 0, limite: 50 });
      const linhas = (l.linhas || []).slice(0, PVP_TOPO), jogadores = [];
      for (let k = 0; k < linhas.length; k++) {
        const x = linhas[k];
        pvpAviso(`lendo as lutas de ${x.nick} (${k + 1}º do ranking)`, k + 1, linhas.length + 1);
        try { const p = await pvpApi('partidas', { nick: x.nick }); jogadores.push({ nick: x.nick, posicao: x.posicao, pontos: x.pontos, winrate: x.winrate, partidas: p.partidas || [] }); } catch (e) { appLog(`pvp: ${x.nick} no tracker: ${e.message}`); }
        await espera(700);
      }
      c.topo = { em: Date.now(), temporada: l.temporada, jogadores };
    }
    try { fs.writeFileSync(pvpPath(), JSON.stringify(c)); } catch {}
    appLog(`pvp: tracker lido para ${nick} (${c.topo.jogadores.length} do topo)`);
    pvpAviso('', 1, 1);
    return { ...c.contas[nick], topo: c.topo };
  })().catch(e => ({ erro: e.message })).finally(() => { pvpBuscando = null; });
  return pvpBuscando;
}
ipcMain.handle('eq:pvp', (_e, nick, forcar) => pvpDados(nick, !!forcar));
ipcMain.handle('eq:dados', () => eqDados());
// 🛒 Só à venda (11/12/2026, pedido do dono): os anúncios de uma espécie AGORA no Mercado, pela Conta 1 (as 24 mais baratas
// que passam nos filtros do próprio servidor: potência e shiny). A janela pede uma espécie de cada vez, com 1,2 s entre elas.
ipcMain.handle('eq:vendaDe', async (_e, especie, f) => {
  especie = Number(especie);
  if (!(especie > 0)) return { erro: 'espécie inválida' };
  for (let k = 0; pkmOcupado && k < 30; k++) await espera(1000);
  if (pkmOcupado) return { erro: 'o Monitor de Pokémons está usando o Mercado agora; tente de novo em instantes' };
  if (await pkmMercadoAberto()) return { erro: 'o Mercado está aberto na tela da Conta 1; feche para a busca não trocar a página que você está vendo' };
  const fs_ = {};
  if (f?.potMin > 1) fs_.potenciaMin = Math.round(f.potMin);
  if (f?.potMax < 5) fs_.potenciaMax = Math.round(f.potMax);
  if (f?.soShiny) fs_.soShiny = true;
  pkmOcupado = true;
  try {
    const r = await pkmPedir({ t: 'market.listar', tipo: 'pokemon', moeda: '', busca: '', ordem: 'baratos', criterios: [], elementos: [], pagina: 0, especieId: especie, ...fs_ }, 'vitrine');
    if (r?.erro) return { erro: pkmErroDaConta(r.erro) };
    const lista = [];
    for (const l of r.linhas || []) {
      if (l.tipo !== 'pokemon' || !l.ficha) continue;
      const a = rdCompactar(l);
      if (a.especie !== especie || !a.ivs || !(a.qualidade > 0) || !(a.preco > 0)) continue;
      lista.push({ id: a.id, preco: a.preco, moeda: a.moeda, sp: a.especie, lv: a.nivel, shiny: a.shiny, pot: a.potencia || 1, q: a.qualidade, ivs: Object.fromEntries(IV_CHAVES.map((k, j) => [k, a.ivs[j]])), z: a.z, aoe: a.aoe, ref: null, temRef: false, nota: a.nota, compravelEm: a.compravelEm });
    }
    return { lista, total: Number(r.total) || lista.length };
  } finally { await espera(1200); pkmOcupado = false; }
});
// O preço do meio, em gemas, das vendas de P3 e P4 sem shiny nem TM de 14 dias para cá, de cada espécie pedida
ipcMain.handle('eq:precos', (_e, ids) => {
  const quer = new Set((Array.isArray(ids) ? ids : []).slice(0, 10).map(Number)), desde = Date.now() - 14 * 864e5, g = {};
  for (const v of pkmLer().vendas) if (quer.has(v[2]) && v[1] >= desde && v[4] === 1 && !v[7] && !v[11] && (v[8] === 3 || v[8] === 4) && v[3] > 0) (g[v[2]] ??= []).push(v[3]);
  return Object.fromEntries(Object.entries(g).map(([id, l]) => [id, { med: l.sort((a, b) => a - b)[l.length >> 1], n: l.length }]));
});

// ---- 📚 Estudo dos torneios (03/12/2026, pedido do dono): guarda no PC a chave, os times do pódio e os replays dos torneios da
// comunidade que já acabaram (o jogo os mostra a qualquer um por 1 dia). Um pedido a cada 2 s, só quando a pessoa clica; o que
// já foi baixado não é pedido de novo. Fica em torneios/<id>/ na pasta de dados.
// Desde 07/12/2026 também os campeonatos oficiais (Amador e Mundial), de id = a data: as mesmas lutas do PvP Ranqueado
const ET_ENTRE_MS = 2000, ET_ID = /^(?:tc-[1-9]\d{0,11}|20\d\d-[01]\d-[0-3]\d)$/, ET_PARTIDA = /^(?:[VP]\d{1,2}-\d{1,4}|GF\d?)$/;
const etOficial = id => /^\d/.test(id);
const etPasta = id => path.join(app.getPath('userData'), 'torneios', id);
let etRodando = null;
const etEnviar = () => { if (eqWin && !eqWin.isDestroyed()) eqWin.webContents.send('etestado', etRodando ? { ...etRodando, parar: undefined } : null); };
async function etPedir(msg, tipo, chave) {
  const i = await shContaConectada();
  if (i < 0) return { erro: 'nenhuma conta conectada' };
  return Promise.race([views[i].webContents.executeJavaScript(`window.__pkmEstudoPedir ? window.__pkmEstudoPedir(${JSON.stringify(msg)}, ${JSON.stringify(tipo)}, ${JSON.stringify(chave)}) : null`), espera(20000).then(() => null)])
    .then(r => r || { erro: 'a página do jogo não respondeu' }, e => ({ erro: e.message }));
}
async function etBaixar(id) {
  if (!ET_ID.test(id) || etRodando) return;
  const p = etPasta(id), zlib = require('zlib');
  fs.mkdirSync(p, { recursive: true });
  etRodando = { id, feito: 0, total: 0, txt: 'lendo a chave…', parar: false };
  etEnviar();
  let fim = '';
  try {
    const tp = etOficial(id) ? 'campeonato' : 'comunidade';
    const r = await etPedir({ t: tp + '.info', id }, 'info', id);
    if (!r.ok) throw new Error(r.erro);
    const { lista, eu, criador, ...info } = r.ok;
    fs.writeFileSync(path.join(p, 'info.json'), JSON.stringify(info));
    const L = (info.partidas || []).filter(x => x.temReplay && ET_PARTIDA.test(x.id)), falta = L.filter(x => !fs.existsSync(path.join(p, x.id + '.json.gz')));
    Object.assign(etRodando, { total: L.length, feito: L.length - falta.length, txt: 'baixando as lutas' });
    etEnviar();
    let erros = 0;
    // As finais primeiro: se parar no meio, ficam as lutas dos melhores
    falta.sort((a, b) => (b.onda || 0) - (a.onda || 0));
    for (const x of falta) {
      if (etRodando.parar) { fim = 'parado'; break; }
      await espera(ET_ENTRE_MS);
      const f = await etPedir({ t: tp + '.fita', id, partida: x.id }, 'fita', x.id);
      if (!f.ok) { if (++erros >= 5) throw new Error(f.erro); await espera(5000); continue; }
      erros = 0;
      const arq = path.join(p, x.id + '.json.gz');
      fs.writeFileSync(arq + '.novo', zlib.gzipSync(JSON.stringify(f.ok)));
      fs.renameSync(arq + '.novo', arq);
      etRodando.feito++;
      etEnviar();
    }
    if (!L.length && info.campeonato?.replaysAbertos === false) fim = 'os replays deste já fecharam (o jogo só mostra até fecharem as inscrições do campeonato seguinte); a chave ficou guardada';
    fim ||= `pronto: ${etRodando.feito} de ${L.length} lutas guardadas`;
  } catch (e) { fim = `parou: ${e.message}`; }
  appLog(`estudo: ${id} ${fim}`);
  etRodando = { ...etRodando, acabou: true, txt: fim };
  etEnviar();
  etRodando = null;
}
// Os times de um torneio baixado, com as vitórias de cada um, num arquivo só (times.json): ler 400 replays toda vez demora
function etTimes(id) {
  const p = etPasta(id), zlib = require('zlib');
  let fitas = [], info = null;
  try { fitas = fs.readdirSync(p).filter(f => f.endsWith('.json.gz')); info = JSON.parse(fs.readFileSync(path.join(p, 'info.json'), 'utf8')); } catch { return null; }
  if (!fitas.length) return null;
  try { const t = JSON.parse(fs.readFileSync(path.join(p, 'times.json'), 'utf8')); if (t.v === 1 && t.n === fitas.length) return t; } catch {}
  const J = new Map();
  for (const f of fitas) {
    try {
      const o = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(p, f))));
      if (o.vencedor !== o.a?.seed && o.vencedor !== o.b?.seed) continue;
      [o.a, o.b].forEach((lado, g) => {
        let x = J.get(lado.seed);
        if (!x) J.set(lado.seed, x = { nick: String(lado.nick || ''), v: 0, d: 0, pks: o.replay.atores.filter(a => !a.tr && a.g === g && a.mhp).map(a => ({ sp: a.e, hp: a.mhp, alc: a.alc, cs: a.cs, nv: a.nv, sh: a.sh ? 1 : 0 })) });
        x[o.vencedor === lado.seed ? 'v' : 'd']++;
      });
    } catch {}
  }
  const c = info.campeonato || {}, nome = c.nome || (c.tipo ? `Campeonato ${c.tipo === 'amador' ? 'Amador' : 'Mundial'} #${c.numero || '?'}` : id);
  const t = { v: 1, n: fitas.length, id, nome: String(nome), regras: c.regras || {}, times: [...J.values()] };
  try { fs.writeFileSync(path.join(p, 'times.json'), JSON.stringify(t)); } catch {}
  return t;
}
function etTodos() {
  let l = [];
  try { l = fs.readdirSync(path.join(app.getPath('userData'), 'torneios')).filter(x => ET_ID.test(x)); } catch {}
  return l.map(id => { try { return etTimes(id); } catch { return null; } }).filter(Boolean);
}
// Os campeonatos oficiais que já acabaram: Amador todo dia 15 (desde 10/2026) e Mundial no último dia do mês (desde 09/2026), à meia-noite de Brasília
function etOficiais() {
  const out = [], agora = Date.now(), d2 = n => String(n).padStart(2, '0');
  for (let k = 0; k < 4; k++) {
    const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - k);
    const a = d.getUTCFullYear(), m = d.getUTCMonth() + 1, ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    for (const [tipo, dia, desde] of [['Amador', 15, 2026 * 12 + 10], ['Mundial', ultimo, 2026 * 12 + 9]]) {
      const n = a * 12 + m - desde + 1, id = `${a}-${d2(m)}-${d2(dia)}`, lutasEm = Date.parse(`${id}T03:00:00Z`);
      if (n >= 1 && lutasEm < agora - 36e5) out.push({ id, nome: `Campeonato ${tipo} #${n}`, lutasEm, inscritos: 0, replays: true, campeao: '', regras: {} });
    }
  }
  return out.sort((x, y) => y.lutasEm - x.lutasEm);
}
ipcMain.on('et:baixar', (_e, id) => { etBaixar(String(id)); });
ipcMain.on('et:parar', () => { if (etRodando) etRodando.parar = true; });

// ---------- 🗼 Painel da Torre Eterna (02/12/2026, pedido do dono) ----------
// Chefes de hoje e de amanhã, até que andar a equipe de cada conta deve aguentar (simulado na janela, torre.html), o ganho
// esperado com os preços do Monitor de Preços e quem ainda não entrou. Só consulta: quem entra na Torre é a pessoa.
let trWin = null, trAvisou = 0, trConferindo = false;
async function trColher(i, pedir) {
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed() || wc.isLoading()) return { erro: 'a conta ainda está carregando o jogo' };
  const r = await Promise.race([wc.executeJavaScript(`window.__pkmTorre ? window.__pkmTorre(${!!pedir}) : null`), espera(10000).then(() => null)]).catch(e => ({ erro: e.message }));
  return r || { erro: 'a conta ainda não entrou no jogo' };
}
async function trDados(pedir) {
  const contas = await Promise.all(Array.from({ length: TOTAL }, (_, i) => trColher(i, pedir)));
  const p = precosLer(), itens = p.atual?.itens || p.registros.at(-1)?.itens || {}, precos = {}, nomes = {};
  for (const c of contas) for (const l of Object.values(c.drops || {})) for (const d of l) nomes[d.itemId] = d.nome;
  for (const c of contas) if (c.tokenId) nomes[c.tokenId] = 'Boss Token';
  for (const id of Object.keys(nomes)) precos[id] = Number(itens[id]?.[0]) || 0;
  const d = jogoLer(), especies = {};
  const quer = new Set();
  for (const c of contas) {
    for (const x of c.equipe || []) quer.add(x.speciesId);
    for (const r of [c.hoje, c.amanha]) for (const a of r?.andares || []) for (const id of [...a.especies, ...a.chefes, ...a.acompanhantes]) quer.add(id);
  }
  for (const id of quer) { const e = d?.especies?.[id]; if (e) especies[id] = { n: e.n, t: e.t, b: e.b, g: e.g, l: e.l }; }
  return { nomes: cfg.names.slice(0, TOTAL), contas, precos, especies, avisar: cfg.torre?.avisar !== false };
}
function abrirTorre() {
  if (trWin && !trWin.isDestroyed()) { if (trWin.isMinimized()) trWin.restore(); return trWin.focus(); }
  trWin = new BrowserWindow({
    width: 1080, height: 860, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019', title: 'Painel da Torre Eterna',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  trWin.on('page-title-updated', e => e.preventDefault());
  trWin.loadFile(path.join(__dirname, 'torre.html'));
  trWin.on('closed', () => { trWin = null; });
}
ipcMain.on('tr:abrir', () => abrirTorre());
ipcMain.handle('tr:dados', (_e, pedir) => trDados(!!pedir));
ipcMain.on('tr:avisar', (_e, liga) => { (cfg.torre ??= {}).avisar = !!liga; saveCfg(); });
// 🔴 Beast Ball na Torre (14/12/2026): por conta, em cfg.torre.beast[i]; soFalta em cfg.torre.beastSoFalta (padrão: só as que
// faltam no Top Catch da semana). A cada 3 s olha as contas ligadas (window.__pkmBeast decide e manda o auto.set); desligar o modo com a
// Beast Ball ligada devolve as bolas de antes na hora.
const bbTxt = Array.from({ length: TOTAL }, () => ''), bbVisto = Array.from({ length: TOTAL }, () => '');
let bbRodando = false;
const bbLigada = i => !!cfg.torre?.beast?.[i];
const bbSoFalta = () => cfg.torre?.beastSoFalta !== false;
function bbEnviar() {
  if (trWin && !trWin.isDestroyed()) trWin.webContents.send('trbeast', { ligada: Array.from({ length: TOTAL }, (_, i) => bbLigada(i)), soFalta: bbSoFalta(), txt: bbTxt.slice() });
}
async function bbConta(i, desligar) {
  const wc = views[i]?.webContents, nome = cfg.names[i] || `Conta ${i + 1}`;
  if (!wc || wc.isDestroyed() || wc.isLoading()) { bbTxt[i] = 'esperando o jogo carregar'; return; }
  const r = await Promise.race([wc.executeJavaScript(`window.__pkmBeast ? window.__pkmBeast(${bbSoFalta()}, ${!!desligar}) : null`), espera(8000).then(() => null)]).catch(e => ({ erro: e.message }));
  if (!r?.pronto) { bbTxt[i] = r?.erro ? `erro: ${r.erro}` : 'esperando a conta entrar no jogo'; return; }
  const nm = id => jogoLer()?.especies?.[id]?.n || `#${id}`;
  const alvos = (r.alvos || []).map(a => nm(a.id) + (a.tem ? ' (já pegou na semana)' : '')).join(', ');
  if (r.acao === 'ligou') {
    appLog(`beast ball: ${nome} no andar ${r.andar} da Torre, liguei só a Beast Ball (${alvos}); antes: bolas ${r.antes.join(',') || 'nenhuma'}`);
    if (Notification.isSupported()) new Notification({ title: `🔴 Beast Ball ligada na ${nome}`, body: `Andar ${r.andar}: ${alvos}.${r.lancando ? '' : ' O Lançar até Capturar e o Lançar sem Parar estão desligados.'}` }).show();
  } else if (r.acao === 'desligou') appLog(`beast ball: ${nome} ${r.motivo}, voltei as bolas ${r.antes.join(',') || 'nenhuma'}`);
  if (r.erro) bbTxt[i] = `erro: ${r.erro}`;
  else if (desligar) bbTxt[i] = '';
  else if (r.ligada) bbTxt[i] = `🔴 Beast Ball ligada no andar ${r.andar}: ${alvos || '…'}${r.lancando ? '' : ' · ⚠ o lançamento automático está desligado'}`;
  else if (r.andar == null) bbTxt[i] = 'fora da Torre: esperando entrar';
  else if (r.esperaLista) bbTxt[i] = `andar ${r.andar}: pedindo ao jogo a lista do Top Catch da semana`;
  else if (r.semBola) bbTxt[i] = `andar ${r.andar}: ${alvos}, mas a conta não tem Beast Ball`;
  else bbTxt[i] = `andar ${r.andar}: nenhum pokémon fora do seu alcance`;
  // Por que cada um dos outros ficou de fora (14/12/2026: no andar 16 o Wiglett e o Wugtrio não ligaram e não dava para saber)
  const fora = (r.fora || []).map(f => `${nm(f.id)} ${f.hunt ? `aparece em ${f.hunt}` : 'já pegou no Top Catch da semana'}`).join('; ');
  if (fora && r.andar != null && !r.erro) bbTxt[i] += ` · fora: ${fora} · treinador Nv ${r.nivel}`;
  const chaveAndar = `${r.andar}|${fora}`;
  if (fora && r.andar != null && bbVisto[i] !== chaveAndar) { bbVisto[i] = chaveAndar; appLog(`beast ball: ${nome} andar ${r.andar}, não ligou para: ${fora} (treinador Nv ${r.nivel})`); }
}
async function bbTick() {
  if (bbRodando || !cfg.torre?.beast?.some(Boolean)) return;
  bbRodando = true;
  try { for (let i = 0; i < TOTAL; i++) if (bbLigada(i)) await bbConta(i, false); } finally { bbRodando = false; bbEnviar(); }
}
setInterval(() => { bbTick().catch(e => appLog(`beast ball: ${e.message}`)); }, 3000);
ipcMain.on('tr:beast', async (_e, i, liga) => {
  i = Number(i);
  if (!(Number.isInteger(i) && i >= 0 && i < TOTAL)) return;
  const t = (cfg.torre ??= {});
  t.beast = Array.from({ length: TOTAL }, (_, k) => k === i ? !!liga : !!t.beast?.[k]);
  saveCfg();
  appLog(`beast ball: ${cfg.names[i] || `Conta ${i + 1}`} ${liga ? 'ligou' : 'desligou'} o modo da Torre`);
  if (!liga) { while (bbRodando) await espera(100); bbRodando = true; try { await bbConta(i, true); } finally { bbRodando = false; } }
  bbEnviar();
});
ipcMain.on('tr:beastSoFalta', (_e, v) => { (cfg.torre ??= {}).beastSoFalta = !!v; saveCfg(); bbEnviar(); });
ipcMain.on('tr:beastPedir', () => bbEnviar());
// O aviso: uma vez por dia, entre 60 e 10 min antes da virada, com as contas que ainda não entraram. Fora dessa
// faixa não pede nada ao jogo. A virada é às 18:00 de Brasília (21:00 UTC).
async function trTalvezAvisar() {
  if (cfg.torre?.avisar === false || trConferindo || !Notification.isSupported()) return;
  const DIA = 864e5, virada = Math.ceil((Date.now() - 21 * 3600e3) / DIA) * DIA + 21 * 3600e3, falta = virada - Date.now();
  if (trAvisou === virada || falta > 60 * 60000 || falta < 10 * 60000) return;
  trConferindo = true;
  try {
    const contas = [];
    for (let i = 0; i < TOTAL; i++) {
      const c = await trColher(i, true);
      if (c.info?.ligada && !c.info.usada && !c.info.ativa && !c.dentro && c.tokens > 0) contas.push(cfg.names[i]);
    }
    trAvisou = virada;
    if (!contas.length) return;
    appLog(`torre: avisei que falta entrar: ${contas.join(', ')}`);
    const n = new Notification({ title: '🗼 A Torre renova às 18:00', body: `Ainda não entrou hoje: ${contas.join(', ')}.` });
    dcAviso('lembretes', n.title, n.body);
    n.on('click', () => abrirTorre());
    n.show();
  } finally { trConferindo = false; }
}

// ---------- 🎟 Passe de Batalha automático (07/12/2026, pedido do dono) ----------
// Com a caixa marcada na janela 🛒, a cada 10 min o app lê o passe de cada conta (window.__pkmPasse) e, se o dia ainda
// não foi resgatado (ou se o Premium do dia ficou pendente, para quem já tem o Premium), manda o mesmo resgate do botão
// "Resgatar o dia". O dia do passe vira à meia-noite de Brasília. Só resgata: não compra o Premium nem gasta nada.
// No máximo 3 tentativas por conta e por dia, 20 min entre elas. Liga por conta em cfg.passe.contas[i].
const psTentou = new Map(); // "conta|dia|free/vip" -> { n, em }
const psUlt = [];           // o último resgate de cada conta, para a janela
let psRodando = false;
function psCfg() { const p = (cfg.passe ??= {}); if (!Array.isArray(p.contas)) p.contas = []; return p; }
const psLer = (wc, js, ms) => Promise.race([wc.executeJavaScript(js), espera(ms).then(() => null)]).catch(e => ({ erro: e.message }));
async function psRodar() {
  const P = psCfg();
  if (psRodando || !P.contas.some(Boolean)) return;
  psRodando = true;
  try {
    for (let i = 0; i < TOTAL; i++) {
      const wc = views[i]?.webContents;
      if (!P.contas[i] || !wc || wc.isDestroyed() || wc.isLoading()) continue;
      const st = await psLer(wc, 'window.__pkmPasse ? window.__pkmPasse() : null', 10000);
      if (!st || st.erro || st.nivel < st.nivelMin) continue;
      const tipo = !st.jaPegouHoje ? 'free' : st.vipPendenteHoje ? 'vip' : '';
      if (!tipo) continue;
      const k = `${i}|${st.dia}|${tipo}`, t = psTentou.get(k) || { n: 0, em: 0 };
      if (t.n >= 3 || Date.now() - t.em < 20 * 60000) continue;
      psTentou.set(k, { n: t.n + 1, em: Date.now() });
      const r = await psLer(wc, 'window.__pkmPasseResgatar ? window.__pkmPasseResgatar() : null', 15000);
      const dia = r?.ok?.degrau ?? st.degrau;
      const txt = r?.ok ? `resgatei o dia ${dia} do passe${tipo === 'vip' ? ' (Premium)' : ''}` : `o resgate do passe não saiu (${r?.erro || 'sem resposta'})`;
      if (r?.ok) psTentou.set(k, { n: 3, em: Date.now() });
      psUlt[i] = { em: Date.now(), txt, ok: !!r?.ok };
      appLog(`passe: ${cfg.names[i] || 'conta ' + (i + 1)} ${txt}`);
      repEnviar();
      await espera(3000);
    }
  } finally { psRodando = false; }
}
ipcMain.on('passe:salvar', (_e, i, ligado) => {
  i = Number(i);
  if (!(i >= 0 && i < TOTAL)) return;
  psCfg().contas[i] = !!ligado;
  saveCfg();
  repEnviar();
  if (ligado) setTimeout(() => psRodar().catch(e => appLog(`passe: ${e.message}`)), 1500);
});

// ---------- 🔔 Avisos no Discord (09/12/2026, pedido do dono, ideia vinda do Hubzy) ----------
// A pessoa cria um webhook num canal do Discord dela (Editar canal → Integrações → Webhooks), cola o link na janela 🔔
// e escolhe quais avisos quer. O app manda para lá os mesmos avisos que mostra no Windows (cada tipo ligado à parte) e
// três que só existem aqui: shiny pego pelas suas contas, mensagem privada recebida e compra do Sniper. Sem servidor
// nosso: o PC fala direto com o Discord. Um envio a cada 2,5 s no máximo (o Discord aceita 30 por minuto por webhook),
// e menção nenhuma (@everyone escrito numa mensagem privada não chama ninguém).
const DC_TIPOS = [
  ['shinyMeu', '✨ Shiny pego pelas suas contas', true],
  ['dm', '💬 Mensagem privada recebida', true],
  ['sniper', '🎯 Compra do Sniper', true],
  ['voto', '🗳 Voto liberado no IdleHub', true],
  ['parou', '🛟 Conta caiu ou travou', true],
  ['lembretes', '🗼 Lembretes da Torre, da Prey e do Top Catch', true],
  ['mercado', '📡 Oportunidades do Mercado (Radar, Pechinchas e Preços)', false],
  ['shiny', '✨ Shinies do servidor (o filtro do Monitor de Shiny)', false],
  ['caixa', '🏦 Alarmes da Caixa do projeto', false]
];
const DC_URL = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,25}\/[\w-]{20,120}$/;
const DC_COR = { shinyMeu: 0xf2c94c, dm: 0x8b5cf6, sniper: 0x3fb950, voto: 0x5865f2, parou: 0xe5484d, lembretes: 0xd9a441, mercado: 0x2f81f7, shiny: 0xf2c94c, caixa: 0xe5484d, teste: 0x8b5cf6 };
function dcCfg() {
  const c = (cfg.discord ??= {});
  if (typeof c.url !== 'string') c.url = '';
  if (!c.tipos || typeof c.tipos !== 'object') c.tipos = {};
  for (const [k, , pad] of DC_TIPOS) if (typeof c.tipos[k] !== 'boolean') c.tipos[k] = pad;
  if (!Array.isArray(c.log)) c.log = [];
  return c;
}
const dcFila = [];
let dcEnviando = false, dcWin = null;
function dcAviso(tipo, titulo, texto) {
  const c = dcCfg();
  if (!DC_URL.test(c.url) || (tipo !== 'teste' && !c.tipos[tipo])) return;
  if (dcFila.length >= 25) dcFila.shift();
  dcFila.push({ tipo, titulo: String(titulo || '').slice(0, 250), texto: String(texto || '').slice(0, 1800), em: Date.now() });
  if (!dcEnviando) dcEsvaziar().catch(e => appLog(`discord: ${e.message}`));
}
async function dcEsvaziar() {
  dcEnviando = true;
  try {
    while (dcFila.length) {
      const a = dcFila.shift(), c = dcCfg();
      if (!DC_URL.test(c.url)) { dcFila.length = 0; break; }
      let st = 0, erro = '';
      try {
        const r = await fetch(c.url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
          body: JSON.stringify({ username: 'PokeMulti', allowed_mentions: { parse: [] },
            embeds: [{ title: a.titulo, description: a.texto, color: DC_COR[a.tipo] ?? 0x8b5cf6, timestamp: new Date(a.em).toISOString() }] })
        });
        st = r.status;
        if (st === 429) { const j = await r.json().catch(() => ({})); dcFila.unshift(a); await espera(Math.min(60000, (Number(j.retry_after) || 5) * 1000)); continue; }
        if (!r.ok) erro = `o Discord respondeu ${st}`;
      } catch (e) { erro = e.name === 'TimeoutError' ? 'o Discord não respondeu' : e.message; }
      c.log.push({ em: Date.now(), tipo: a.tipo, titulo: a.titulo, ok: !erro, erro });
      if (c.log.length > 30) c.log.splice(0, c.log.length - 30);
      if (st === 401 || st === 404) c.erro = 'O Discord recusou o link: o webhook foi apagado ou o link está errado. Crie outro e cole aqui.';
      else if (!erro) c.erro = '';
      if (erro) appLog(`discord: não mandou "${a.titulo}" (${erro})`);
      saveCfg();
      dcEnviar();
      await espera(2500);
    }
  } finally { dcEnviando = false; }
}
// Os nicks das contas, para saber se o shiny anunciado no chat foi de uma delas (lidos a cada 5 min no máximo)
let dcNicks = { em: 0, set: new Set() };
async function dcNossos() {
  if (Date.now() - dcNicks.em < 300000 && dcNicks.set.size) return dcNicks.set;
  const s = new Set();
  for (let i = 0; i < TOTAL; i++) {
    const wc = views[i]?.webContents;
    if (!wc || wc.isDestroyed()) continue;
    const n = await Promise.race([wc.executeJavaScript('(window.__pkmEu && window.__pkmEu.nick) || ""').catch(() => ''), espera(3000).then(() => '')]);
    if (n) s.add(String(n).toLowerCase());
  }
  dcNicks = { em: Date.now(), set: s };
  return s;
}
async function dcShinyMeu(novos) {
  const c = dcCfg();
  if (!c.tipos.shinyMeu || !DC_URL.test(c.url)) return;
  const eu = await dcNossos();
  for (const x of novos) {
    if (!eu.has(String(x.nick).toLowerCase())) continue;
    dcAviso('shinyMeu', `✨ ${x.nick} ${x.ovo ? 'chocou' : 'capturou'} ${x.lend ? (x.mit ? 'o mítico ' : 'o lendário ') : 'um '}${x.nome} shiny!`,
      'A ficha dele (nível, nota e IVs) fica no ✨ Monitor de Shiny do PokeMulti.');
  }
}
// As mensagens privadas que as contas RECEBEM (a escuta do jogo guarda em window.__pkmDms), conferidas a cada minuto.
// Só as de até 30 min atrás: as que já estavam na conta quando o app abriu não viram aviso.
const dcDmVistos = Array.from({ length: TOTAL }, () => new Set());
async function dcDms() {
  const c = dcCfg();
  if (!c.tipos.dm || !DC_URL.test(c.url)) return;
  for (let i = 0; i < TOTAL; i++) {
    const wc = views[i]?.webContents;
    if (!wc || wc.isDestroyed() || wc.isLoading()) continue;
    const r = await Promise.race([wc.executeJavaScript('(() => { const e = window.__pkmEu; return e ? { nick: String(e.nick || ""), lista: (window.__pkmDms || []).slice(-50) } : null; })()').catch(() => null), espera(5000).then(() => null)]);
    if (!r || !Array.isArray(r.lista)) continue;
    const vistos = dcDmVistos[i], eu = r.nick.toLowerCase();
    for (const x of r.lista) {
      const k = `${x.id ?? ''}|${x.ts}`;
      if (vistos.has(k)) continue;
      vistos.add(k);
      if (!eu || String(x.de).toLowerCase() === eu || Date.now() - Number(x.ts) > 30 * 60000) continue;
      const tx = x.tp === 1 ? `💰 Enviou ${Math.max(0, Math.floor(Number(x.v) || 0)).toLocaleString('pt-BR')} coins` : x.tp === 3 ? '⚔ Convite para PvP amistoso' : x.tp === 2 ? '📦 Mandou um pokémon' : String(x.tx || '').slice(0, 500);
      dcAviso('dm', `💬 ${String(x.de).slice(0, 30)} → ${cfg.names[i] || 'Conta ' + (i + 1)}`, tx);
    }
    if (vistos.size > 600) dcDmVistos[i] = new Set([...vistos].slice(-300));
  }
}
function dcEnviar() {
  if (!dcWin || dcWin.isDestroyed()) return;
  const c = dcCfg();
  dcWin.webContents.send('dcstate', { url: c.url, valido: DC_URL.test(c.url), tipos: c.tipos, lista: DC_TIPOS.map(([k, nome]) => ({ k, nome })), log: c.log.slice(-15).reverse(), erro: c.erro || '' });
}
function abrirAvisos() {
  if (dcWin && !dcWin.isDestroyed()) { if (dcWin.isMinimized()) dcWin.restore(); return dcWin.focus(); }
  dcWin = new BrowserWindow({
    width: 760, height: 820, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Avisos no Discord',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  dcWin.on('page-title-updated', e => e.preventDefault());
  dcWin.loadFile(path.join(__dirname, 'avisos.html'));
  dcWin.webContents.on('did-finish-load', dcEnviar);
  dcWin.on('closed', () => { dcWin = null; });
}
ipcMain.on('dc:abrir', () => abrirAvisos());
ipcMain.handle('dc:salvar', (_e, novo) => {
  const c = dcCfg();
  if (novo && typeof novo.url === 'string') {
    const u = novo.url.trim();
    if (u && !DC_URL.test(u)) return { erro: 'Esse não parece um link de webhook do Discord. Ele começa com https://discord.com/api/webhooks/' };
    if (u !== c.url) { c.url = u; c.erro = ''; }
  }
  if (novo && novo.tipos && typeof novo.tipos === 'object') for (const [k] of DC_TIPOS) if (typeof novo.tipos[k] === 'boolean') c.tipos[k] = novo.tipos[k];
  saveCfg();
  dcEnviar();
  return { ok: true };
});
ipcMain.on('dc:teste', () => dcAviso('teste', '🔔 Teste do PokeMulti', `Os avisos do PokeMulti vão chegar aqui. Contas: ${cfg.names.slice(0, TOTAL).join(', ')}.`));

// ---------- 🏠 Início (09/12/2026, pedido do dono, no estilo do Hubzy) ----------
// Uma camada por cima da área das contas (que seguem caçando por baixo), aberta pela aba 🏠 da barra: o resumo de cada
// conta (onde está, pokémon em campo, saldos, abates e shinies de hoje, drops raros), as lives (pontos e baús de hoje), o
// monitor de CPU e memória por parte, e "Meus jogos". Só lê:
// a cada 5 s com a aba aberta, nada com ela fechada.
let inicioView = null, inicioTimer = null;
const INICIO_RAROS = [[70000, 'Boss Token'], [70011, 'Fragmento de Chave'], [70012, 'Fragmento de Shiny Stone'], [70013, 'Fragmento de Bicicleta'], [70018, 'Osso do Sacrifício']];
const INICIO_JS = `(() => {
  const e = window.__pkmEu;
  if (!e) { const a = document.querySelector('#app'); return a && !a.classList.contains('hidden') ? { semLeitura: true } : null; } // o jogo está aberto, o app é que não lê
  const n = v => Number(v) || 0, p = (e.pokemons || []).find(x => x.id === e.activeId), h = (window.__pkmHuntBase?.hunts || []).find(x => x.slug === e.huntSlug);
  const xb = Number(e.xpNivel), xp = Number(e.xpProximo), xa = Number(e.xp), pct = xp > xb && Number.isFinite(xa) ? Math.max(0, Math.min(100, (xa - xb) / (xp - xb) * 100)) : null;
  return { con: window.__pkmSock?.readyState === 1, nick: String(e.nick || ''), nivel: n(e.level), pct, coins: n(e.gold), gemas: n(e.orbs), diamantes: n(e.diamonds),
    raros: ${JSON.stringify(INICIO_RAROS.map(x => x[0]))}.map(id => n(e.items?.[id])),
    onde: e.torre && !e.noCentro ? 'Torre, andar ' + n(e.torre.andar) : e.noCentro ? 'Centro Pokémon' : h ? String(h.nome || h.name || h.slug) + (h.nivel ? ' · nível ' + n(h.nivel) : '') : e.boss?.arena ? 'Boss' : e.huntSlug || 'Fora de hunt',
    pk: p ? { nome: String(p.nome || ''), nivel: n(p.level), shiny: !!p.shiny, sp: n(p.speciesId) } : null,
    // 14/12/2026: a Pokédex (por espécie: k = abates, c = capturas, sv = shinies vistos, sc = shinies capturados), a coleção,
    // a equipe, a guild e o Top Catch da semana
    dex: (() => { const o = { vistas: 0, pegas: 0, abates: 0, capturas: 0, shVistos: 0, shPegos: 0 }; for (const v of Object.values(e.pokedex || {})) { if (n(v?.k) > 0) o.vistas++; if (n(v?.c) > 0) o.pegas++; o.abates += n(v?.k); o.capturas += n(v?.c); o.shVistos += n(v?.sv); o.shPegos += n(v?.sc); } return o; })(),
    colecao: (() => { const L = e.pokemons || [], sh = L.filter(x => x.shiny); return { total: L.length, shinies: sh.length, p5: L.filter(x => n(x.potencia) >= 5).length,
      topo: [...L].sort((a, b) => n(b.level) - n(a.level)).slice(0, 3).map(x => ({ sp: n(x.speciesId), nome: String(x.nome || ''), nivel: n(x.level), shiny: !!x.shiny })),
      shRecentes: [...sh].sort((a, b) => n(b.id) - n(a.id)).slice(0, 8).map(x => ({ sp: n(x.speciesId), nome: String(x.nome || ''), nivel: n(x.level) })) }; })(),
    equipe: (() => { const m = new Map((e.pokemons || []).map(x => [x.id, x])); return (e.equipeIds || []).map(id => m.get(id)).filter(Boolean).map(x => ({ sp: n(x.speciesId), nome: String(x.nome || ''), nivel: n(x.level), shiny: !!x.shiny })); })(),
    guild: e.guild ? { nome: String(e.guild.nome || ''), tag: String(e.guild.tag || '') } : null,
    topCatch: e.topCatch ? n(e.topCatch.n) : null,
    // 15/12/2026: os pokémon que a própria conta capturou hoje (o caughtAt de cada um; os trocados ficam de fora)
    capHoje: (() => { const d0 = new Date(); d0.setHours(0, 0, 0, 0); const nk = String(e.nick || '').toLowerCase(), K = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
      const t = v => { const x = v == null || v === '' ? 0 : Number.isFinite(Number(v)) ? Number(v) : Date.parse(v) || 0; return x > 0 && x < 1e11 ? x * 1000 : x; };
      return (e.pokemons || []).filter(x => { const por = x.caughtBy; return t(x.caughtAt ?? x.capturadoEm) >= d0.getTime() && (por == null || por === '' || por === true || String(por).toLowerCase() === nk); })
        .slice(0, 3000).map(x => ({ id: n(x.id), sp: n(x.speciesId), nome: String(x.nome || ''), nivel: n(x.level), shiny: !!x.shiny, pot: n(x.potencia) || 1, q: n(x.quality ?? x.qualidade),
          ivs: x.ivs && typeof x.ivs === 'object' ? Object.fromEntries(K.map(k => [k, n(x.ivs[k])])) : null })); })() };
})()`;
const inicioNotas = new Map();                 // a nota de cada pokémon capturado hoje (conta:id), calculada uma vez
let inicioCpu = { em: 0, por: new Map() };        // o tempo de CPU de cada processo na leitura anterior
function criarInicio() {
  inicioView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true } });
  inicioView.setBackgroundColor('#0d0d12');
  inicioView.setVisible(false);
  inicioView.webContents.loadFile(path.join(__dirname, 'inicio.html'));
  inicioView.webContents.on('before-input-event', (e, input) => handleKeys(e, input, false));
  inicioView.webContents.on('did-finish-load', () => { inicioSprites(); inicioEnviar().catch(() => {}); });
  win.contentView.addChildView(inicioView);
  if (cfg.inicio) inicioTimer = setInterval(() => inicioEnviar().catch(() => {}), 5000); // fechou o app com o Início aberto
}
function abrirInicio(abrir = !cfg.inicio) {
  cfg.inicio = !!abrir;
  saveCfg();
  applyVisibility(false);
  clearInterval(inicioTimer);
  if (cfg.inicio) { inicioEnviar().catch(() => {}); inicioTimer = setInterval(() => inicioEnviar().catch(() => {}), 5000); }
}
async function inicioDados() {
  const dia0 = new Date(); dia0.setHours(0, 0, 0, 0);
  const contas = await Promise.all(Array.from({ length: TOTAL }, async (_, i) => {
    const wc = views[i]?.webContents, base = { i, nome: String(cfg.names[i] || `Conta ${i + 1}`), con: false, carregando: !!wc && !wc.isDestroyed() && wc.isLoading() };
    if (!wc || wc.isDestroyed() || wc.isLoading()) return base;
    const r = await Promise.race([wc.executeJavaScript(INICIO_JS).catch(() => null), espera(4000).then(() => null)]);
    return r ? { ...base, ...r } : base;
  }));
  // Abates e shinies de hoje
  const ab = abLer(), hoje = abDia(), sh = shLer().lista;
  // 🏅 As melhores capturas de hoje das contas todas juntas (17/12/2026, pedido do dono: "1 área só com os melhores
  // pokémon capturados de todas as contas junto"): as 12 primeiras de cada conta entram, e ficam as 12 melhores no geral.
  const topHoje = [];
  for (const c of contas) {
    const a = ab.contas[c.i];
    c.abates = a?.ult ? abEntre(a, hoje).n : null;
    const nick = String(c.nick || '').toLowerCase();
    c.shinies = nick ? sh.filter(s => s.em >= dia0.getTime() && String(s.nick).toLowerCase() === nick).map(s => String(s.nome || '')) : [];
    c.voto = !!votos[c.i]?.pode;
    c.shHoje = c.dex ? abShHoje(a, { sv: c.dex.shVistos, sc: c.dex.shPegos }, hoje) : null;
    // 🎯 As melhores de hoje: shiny primeiro, depois a nota (a mesma da Calculadora), depois a potência e o nível
    const cap = Array.isArray(c.capHoje) ? c.capHoje : null;
    delete c.capHoje;
    if (cap) {
      for (const p of cap) { const k = c.i + ':' + p.id; if (!inicioNotas.has(k)) inicioNotas.set(k, shNota({ speciesId: p.sp, ivs: p.ivs, quality: p.q, potencia: p.pot, shiny: p.shiny })); p.nota = inicioNotas.get(k); if (p.shiny) { p.acima = shAcima(p.sp, p.nota); p.media = shMedia(p.sp); } delete p.ivs; }
      cap.sort((x, y) => (y.shiny - x.shiny) || ((y.nota ?? -1) - (x.nota ?? -1)) || (y.pot - x.pot) || (y.nivel - x.nivel));
      c.capturas = { n: abCapHoje(a, c.dex?.capturas, hoje) ?? cap.length, melhores: cap.slice(0, 6) };
      for (const p of cap.slice(0, 12)) topHoje.push({ ...p, conta: c.i, dono: c.nome });
    }
  }
  if (inicioNotas.size > 20000) inicioNotas.clear();
  topHoje.sort((x, y) => (y.shiny - x.shiny) || ((y.nota ?? -1) - (x.nota ?? -1)) || (y.pot - x.pot) || (y.nivel - x.nivel));
  const melhoresHoje = { n: contas.reduce((s, c) => s + (c.capturas?.n || 0), 0), lista: topHoje.slice(0, 12) };
  // 🏟 O rank do PvP, do que a janela de Equipes já leu do tracker (sem pedido novo daqui)
  let pvp = null;
  try { pvp = JSON.parse(fs.readFileSync(pvpPath(), 'utf8')); } catch {}
  for (const c of contas) { const r = pvp?.contas?.[c.nick]?.rank; c.pvp = r ? { rotulo: String(r.rotulo || ''), pontos: Number(r.pontos) || 0, posicao: Number(r.posicao) || 0 } : null; }
  // ✨ Os shinies que o Monitor viu hoje no servidor (todos os jogadores)
  const shHoje = sh.filter(s => s.em >= dia0.getTime());
  const shServidor = { hoje: shHoje.length, raros: shHoje.filter(s => s.lend || s.mit).length, ultimos: shHoje.slice(-10).reverse().map(s => ({ sp: Number(s.sp) || 0, nome: String(s.nome || ''), nick: String(s.nick || ''), em: s.em, lend: !!(s.lend || s.mit),
    pk: Number(s.pk) || 0, nota: s.f?.nota ?? null, acima: shAcima(s.f?.speciesId || s.sp, s.f?.nota), media: shMedia(s.f?.speciesId || s.sp) })) };
  // As lives: cada canal, se está tocando, os pontos e o ganho de hoje
  const lives = [];
  const gd = twGanhoAnotar(), ganho = { twitch: gd.twitch, kick: gd.kick };
  for (let i = 0; i < TOTAL; i++) for (const c of cfg.twitch.canais[i] || []) {
    const id = canalId(c), plat = c.plat === 'kick' ? 'kick' : 'twitch', pts = twAutos[i].pontos[id] ?? null;
    const aberta = !!twViews[i]?.has(id) && !cfg.twitch.pausado; // só com vídeo dá pontos: a que está só no chat não conta como tocando
    lives.push({ conta: i, nome: cfg.names[i], login: c.login, plat, tocando: aberta && c.video !== false, chat: aberta && c.video === false, fixo: !!c.fixo, pontos: pts });
  }
  // CPU (o tempo acumulado entre duas leituras) e memória, por parte
  const met = app.getAppMetrics(), porPid = new Map(met.map(m => [m.pid, m]));
  const de = wc => (!wc || wc.isDestroyed() ? null : porPid.get(wc.getOSProcessId()) ?? null);
  const mb = m => (m?.memory?.workingSetSize ?? 0) / 1024;
  const agora = Date.now(), seg = (agora - inicioCpu.em) / 1000;
  const cpuDe = m => { const c = m?.cpu?.cumulativeCPUUsage, a = inicioCpu.por.get(m?.pid); return c != null && a != null && seg > 0 ? Math.max(0, (c - a) / seg * 100) : 0; };
  const pidsContas = new Set(views.map(v => de(v.webContents)?.pid).filter(Boolean));
  const pidsPlat = { twitch: new Set(), kick: new Set() };
  twViews.forEach(m => m.forEach((v, id) => { const p = de(v.webContents)?.pid; if (p) pidsPlat[String(id).startsWith('kick:') ? 'kick' : 'twitch'].add(p); }));
  const soma = (pids, f) => [...pids].reduce((s, p) => s + f(porPid.get(p)), 0);
  const total = met.reduce((s, m) => s + mb(m), 0), cpuTotal = met.reduce((s, m) => s + cpuDe(m), 0);
  // A placa de vídeo em parte própria (10/12/2026): antes, ia para "PokeMulti"
  const pidsGpu = new Set(met.filter(m => m.type === 'GPU').map(m => m.pid));
  const parte = { contas: soma(pidsContas, mb), twitch: soma(pidsPlat.twitch, mb), kick: soma(pidsPlat.kick, mb), gpu: soma(pidsGpu, mb) };
  parte.app = Math.max(0, total - parte.contas - parte.twitch - parte.kick - parte.gpu);
  for (const c of contas) c.mem = Math.round(mb(de(views[c.i]?.webContents)));
  inicioCpu = { em: agora, por: new Map(met.map(m => [m.pid, m.cpu?.cumulativeCPUUsage])) };
  const nucleos = os.cpus().length;
  return {
    em: agora, contas, lives, ganho, shServidor, melhoresHoje, baus: twBauHoje(), pausado: !!cfg.twitch.pausado, ultra: !!cfg.ultra,
    raros: INICIO_RAROS.map(x => x[1]),
    monitor: { cpu: Math.round(cpuTotal / nucleos * 10) / 10, nucleos, ram: Math.round(total), ramPc: Math.round(os.totalmem() / 1048576),
      parte: Object.fromEntries(Object.entries(parte).map(([k, v]) => [k, Math.round(v)])) },
    jogos: [{ id: 'pokeidle', nome: 'PokeIdle', on: contas.filter(c => c.con).length, total: TOTAL }]
  };
}
// 🖼 Os retratos dos pokémon (a folha jogo-sprites.png que o app monta do jogo), mandados uma vez ao abrir a tela
function inicioSprites() {
  if (!inicioView || inicioView.webContents.isDestroyed()) return;
  const d = jogoLer();
  let png = null;
  try { if (d?.v === JOGO_VERSAO) png = `data:image/png;base64,${fs.readFileSync(jogoSprPath()).toString('base64')}`; } catch {}
  if (!png) return;
  const idx = {};
  for (const [id, e] of Object.entries(d.especies)) if (e.i != null) idx[id] = e.i;
  inicioView.webContents.send('iniciospr', { ...d.sprites, png, idx });
}
let inicioErro = '';
async function inicioEnviar() {
  if (!inicioView || inicioView.webContents.isDestroyed() || !cfg.inicio) return;
  // Um erro na leitura não pode deixar o Início em "Carregando…" para sempre sem rastro (11/12/2026): vai uma vez ao registro
  let d;
  try { d = await inicioDados(); inicioErro = ''; }
  catch (e) { const m = String(e?.stack || e).split('\n').slice(0, 2).join(' '); if (m !== inicioErro) appLog(`início: a leitura falhou (${m})`); inicioErro = m; return; }
  if (!inicioView.webContents.isDestroyed()) inicioView.webContents.send('inicio', d);
}
ipcMain.on('inicio:abrir', () => abrirInicio());
ipcMain.on('inicio:conta', (_e, i) => { i = Number(i); if (i >= 0 && i < TOTAL) select(i); });
// 🔎 A ficha de um pokémon do Início (17/12/2026, pedido do dono: clicar na captura e ver os status). Lê o estado que a
// conta já tem, sem pedir nada ao jogo; se ele não está mais lá (vendido, trocado ou solto), diz isso.
ipcMain.handle('inicio:pk', async (_e, i, id) => {
  i = Number(i); id = Number(id);
  const wc = views[i]?.webContents;
  if (!(i >= 0 && i < TOTAL) || !(id > 0) || !wc || wc.isDestroyed()) return { erro: 'A conta não está aberta.' };
  const r = await Promise.race([wc.executeJavaScript(`((id) => {
    const e = window.__pkmEu;
    if (!e || !Array.isArray(e.pokemons)) return { erro: 'A conta ainda não recebeu os pokémon do jogo.' };
    const p = e.pokemons.find(x => Number(x.id) === id);
    if (!p) return { erro: 'Esse pokémon não está mais na conta: foi vendido, trocado ou solto.' };
    const K = ${JSON.stringify(IV_CHAVES)}, so = o => o && typeof o === 'object' ? Object.fromEntries(K.map(k => [k, Number(o[k]) || 0])) : null;
    const t = v => { const x = v == null || v === '' ? 0 : Number.isFinite(Number(v)) ? Number(v) : Date.parse(v) || 0; return x > 0 && x < 1e11 ? x * 1000 : x; };
    const col = e.automation && e.automation.pokemonTravado;
    let ref = p.refino; if (typeof ref === 'string') { try { ref = JSON.parse(ref); } catch (_) { ref = null; } }
    return { pk: { id, sp: Number(p.speciesId) || 0, nome: String(p.nome || ''), apelido: String(p.apelido || ''), nivel: Number(p.level) || 0, shiny: !!p.shiny, pot: Number(p.potencia) || 1,
      q: Number(p.quality ?? p.qualidade) || 0, ivs: so(p.ivs), stats: so(p.stats), hpMax: Number(p.maxHp) || 0, tipos: Array.isArray(p.tipos) ? p.tipos.map(String) : [], zmove: String(p.tmElemental || ''), aoe: !!(p.tmAoe ?? p.tm_aoe),
      refino: ref && typeof ref === 'object' ? Object.values(ref).reduce((s, x) => s + (Number(x) || 0), 0) : 0, ref: ref && typeof ref === 'object' ? so(ref) : null, em: t(p.caughtAt ?? p.capturadoEm),
      onde: p.id === e.activeId ? 'Em campo' : p.slot != null ? 'Na equipe' : Array.isArray(col) ? (col.some(x => Number(x) === id) ? 'Coleção' : 'Depot') : '' } };
  })(${id})`).catch(() => null), espera(4000).then(() => null)]);
  if (!r) return { erro: 'A conta não respondeu agora. Tente de novo.' };
  if (!r.pk) return r;
  const p = r.pk, d = jogoLer();
  if (!p.tipos.length) p.tipos = (d?.especies?.[p.sp]?.t || []).map(String);
  inicioAnalise(p);
  return r;
});
// A Nota, a média dos shinies dessa espécie e a forma final, para a ficha
function inicioAnalise(p) {
  const x = { speciesId: p.sp, ivs: p.ivs, quality: p.q, potencia: p.pot, shiny: p.shiny };
  p.nota ??= shNota(x);
  p.finais = shFinais(x, p.nivel, p.ref);
  if (p.shiny) { p.media = shMedia(p.sp); p.acima = shAcima(p.sp, p.nota); p.retratos = shRetratoDe([p.sp, ...(p.finais || []).map(f => f.sp)]); }
}
// ✨ A ficha de um shiny do servidor (22/12/2026, pedido do dono: clicar nele no Início e ver os atributos): a que o Monitor
// guardou logo depois da captura; só quando não há nenhuma é que uma conta aberta pede ao jogo.
ipcMain.handle('inicio:shiny', async (_e, nick, id) => {
  id = Number(id); nick = String(nick || '');
  const acha = () => shLer().lista.find(y => y.pk === id && String(y.nick).toLowerCase() === nick.toLowerCase());
  let x = id > 0 ? acha() : null;
  if (!x) return { erro: 'Esse anúncio não trouxe o número do pokémon, então não dá para ver a ficha.' };
  if (!x.f) { const r = await shFicha(x.nick, x.pk, x.conta).catch(() => null); if (!r?.pokemon) return { erro: r?.erro || 'O jogo não mandou a ficha agora. Tente de novo.' }; x = acha() || x; }
  const f = x.f, cat = shCat();
  if (!f) return { erro: 'O jogo não mandou a ficha agora. Tente de novo.' };
  const sp = cat ? cat.numero(f.speciesId || x.sp) : Number(f.speciesId || x.sp), e = cat?.species.get(sp);
  const p = { id, sp, nome: f.nome || x.nome, apelido: f.apelido || '', nivel: f.level, shiny: true, pot: f.potencia || 1, q: f.quality, ivs: f.ivs, hpMax: 0, tipos: (e?.t || []).map(String),
    zmove: f.tmElemental || '', aoe: !!f.tmAoe, refino: 0, em: x.em, ovo: !!x.ovo, nick: x.nick, conta: x.conta, lidaEm: f.em, nota: f.nota ?? null };
  const g = shGenes({ ivs: p.ivs, quality: p.q, potencia: p.pot, shiny: true });
  p.stats = e && g ? shStatus(cat.atributos(g, e, p.nivel)) : null;
  inicioAnalise(p);
  return { pk: p };
});
ipcMain.on('inicio:ferramenta', (_e, qual) => {
  const f = { hunts: () => abrirHunts(), previsao: () => abrirPrevisao(), topcatch: () => abrirTopCatch(), torre: () => abrirTorre(), equipes: () => abrirEquipes(), pokedex: () => abrirPokedex(),
    precos: () => abrirPrecos(), pokemons: () => abrirPokemons(), precificar: () => abrirPrecificador(), economia: () => abrirEconomia(), gastos: () => abrirGastos(), sniper: () => abrirSniper(), caixa: () => abrirCaixa(),
    reposicao: () => abrirReposicao(), temas: () => abrirTemas(), radar: () => abrirRadar(), shiny: () => abrirShiny(), abates: () => abrirAbates(), avisos: () => abrirAvisos(), lives: () => { if (!cfg.twitch.open) toggleTwitch(); } }[qual];
  if (f) f();
});

// Edição de venda: um jogo só (o PokeIdle)
const naRo = () => false;
const contaAVista = () => views[active];
function selecionar(i) { select(i); }

// ---------- 🎯 Prey diária (04/12/2026, ideia do PokeIdle Multiview, MIT) ----------
// A roletada grátis da Prey renova às 18:00 de Brasília, junto com a Torre. A cada 5 min o app lê as cartelas de cada conta
// (window.__pkmPrey, só leitura) e avisa no Windows: uma vez quando o dia novo abre com alguma conta pendente, e de novo
// entre 60 e 10 min antes da virada se ainda faltar. Pendente = cartela liberada sem a roletada grátis ou sem o pokémon
// escolhido. Clicar no aviso mostra a primeira conta pendente. Desliga com cfg.prey.avisar = false.
const pyAvisou = new Set(); // "dia|abriu" e "dia|fim"
let pyConferindo = false;
async function pyColher(i) {
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed() || wc.isLoading()) return null;
  return Promise.race([wc.executeJavaScript('window.__pkmPrey ? window.__pkmPrey() : null'), espera(10000).then(() => null)]).catch(() => null);
}
const pyTexto = c => c.estado === 'rolar' ? 'falta a roletada grátis' : 'falta escolher o pokémon';
async function pyTalvezAvisar(agora = Date.now()) {
  if (cfg.prey?.avisar === false || pyConferindo || !Notification.isSupported()) return;
  const DIA = 864e5, virada = Math.ceil((agora - 21 * 3600e3) / DIA) * DIA + 21 * 3600e3, falta = virada - agora;
  pyConferindo = true;
  try {
    const pend = [];
    let dia = '';
    for (let i = 0; i < TOTAL; i++) {
      const r = await pyColher(i);
      if (!r || r.erro || !Array.isArray(r.cartelas)) continue;
      dia = r.dia || dia;
      const p = r.cartelas.map((c, k) => (c.estado === 'ok' ? null : `cartela ${k + 1}: ${pyTexto(c)}`)).filter(Boolean);
      if (p.length) pend.push({ i, txt: `${cfg.names[i]} (${p.join('; ')})` });
    }
    if (!dia || !pend.length) return;
    const fim = falta <= 60 * 60000 && falta >= 10 * 60000, chave = `${dia}|${fim ? 'fim' : 'abriu'}`;
    if (pyAvisou.has(chave) || (!fim && pyAvisou.has(`${dia}|abriu`))) return;
    pyAvisou.add(chave);
    appLog(`prey: avisei (${fim ? 'falta pouco para a virada' : 'dia novo'}): ${pend.map(x => x.txt).join(', ')}`);
    const n = new Notification({ title: fim ? '🎯 A Prey renova às 18:00' : '🎯 Prey do dia liberada', body: pend.map(x => x.txt).join('\n') });
    dcAviso('lembretes', n.title, n.body);
    n.on('click', () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); select(pend[0].i); });
    n.show();
  } finally { pyConferindo = false; }
}

// ---------- 🗡 Abates (05/12/2026, pergunta de um jogador no chat: "quantos pokes eu derrotei no mês?") ----------
// O jogo só guarda o TOTAL de derrotados de cada espécie desde sempre (a Pokédex: k). A cada 10 min o app lê esse total
// em cada conta (window.__pkmAbates, só leitura) e anota em abates.json: por dia, a 1ª e a última leitura; por mês, o
// total de cada espécie no começo dele. O que a conta derrotou num período = o total no fim dele − o total antes de ele
// começar (a última leitura de um dia anterior; sem ela, a 1ª leitura do período, e o período fica "desde dd/mm").
// Conta também o que foi derrotado com o app fechado (cai no 1º dia em que o app abrir de novo).
const abPath = () => path.join(app.getPath('userData'), 'abates.json');
let abDados = null, abWin = null, abLendo = false;
function abLer() {
  if (!abDados) { try { abDados = JSON.parse(fs.readFileSync(abPath(), 'utf8')); } catch {} }
  if (!abDados || !abDados.contas || typeof abDados.contas !== 'object') abDados = { v: 1, contas: {} };
  return abDados;
}
const abDia = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const abMesSeg = mes => { const [y, m] = mes.split('-').map(Number); return abDia(new Date(y, m, 1, 12).getTime()).slice(0, 7); };
async function abColher(i) {
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed() || wc.isLoading()) return null;
  return Promise.race([wc.executeJavaScript('window.__pkmAbates ? window.__pkmAbates() : null'), espera(10000).then(() => null)]).catch(() => null);
}
// Anota uma leitura da conta i (true se mudou algo)
function abAnotar(d, i, r, agora = Date.now()) {
  if (!r || !Number.isFinite(r.k) || r.k <= 0) return false;
  const c = (d.contas[i] ||= { dias: {}, meses: {}, ult: null });
  if (c.ult && r.k < c.ult.k) return false; // o total nunca desce: a Pokédex ainda está chegando (a conta entrando)
  const dia = abDia(agora), mes = dia.slice(0, 7), ponto = { k: r.k, c: Number(r.c) || 0, em: agora };
  if (Number.isFinite(r.sv)) { ponto.sv = r.sv; ponto.sc = Number(r.sc) || 0; }
  if (!c.dias[dia]) c.dias[dia] = { ini: ponto, fim: ponto };
  else { c.dias[dia].fim = ponto; if (ponto.sv != null && c.dias[dia].ini.sv == null) c.dias[dia].sv0 = { sv: ponto.sv, sc: ponto.sc, em: agora }; }
  if (!c.meses[mes]) c.meses[mes] = { base: c.ult?.por || r.por || {} };
  c.ult = { ...ponto, por: r.por || {} };
  for (const k of Object.keys(c.dias).sort().slice(0, -400)) delete c.dias[k];
  for (const k of Object.keys(c.meses).sort().slice(0, -24)) delete c.meses[k];
  return true;
}
// Derrotados de `ini` (dia, incluso) até `fim` (exclusivo); parcial = o app começou a anotar dentro do período
function abEntre(c, ini, fim = '9999', q = 'k') { // q: 'k' = derrotados, 'c' = capturas
  const dias = Object.keys(c?.dias || {}).sort();
  const ate = dias.filter(x => x < fim).pop(), antes = dias.filter(x => x < ini).pop(), dentro = dias.find(x => x >= ini && x < fim);
  if (!ate || !dentro) return { n: null, parcial: false }; // sem leitura dentro do período (app fechado): não sabe
  const base = antes ? c.dias[antes].fim[q] : c.dias[dentro].ini[q];
  return { n: c.dias[ate].fim[q] - base, parcial: !antes, desde: antes ? null : dentro };
}
// 👀 Shinies vistos e capturados hoje (15/12/2026): o total de agora menos o da última leitura de um dia anterior; sem ela,
// o da 1ª leitura de hoje (e aí "desde hh:mm"). null = ainda sem base (o app acabou de abrir com a versão nova).
function abShHoje(c, atual, hoje = abDia()) {
  if (!c || !atual || !Number.isFinite(atual.sv)) return null;
  const dias = Object.keys(c.dias || {}).sort(), antes = dias.filter(x => x < hoje).pop(), h = c.dias[hoje];
  let base = antes && c.dias[antes].fim.sv != null ? c.dias[antes].fim : null, desde = null;
  if (!base && h) { base = h.ini.sv != null ? h.ini : h.sv0 || null; desde = base?.em || null; }
  if (!base) return null;
  return { vistos: Math.max(0, atual.sv - base.sv), pegos: Math.max(0, (atual.sc || 0) - (base.sc || 0)), desde };
}
// 🎯 Capturas de hoje (24/12/2026): pelo contador da Pokédex, como os shinies acima. Contar os pokémon da coleção não serve
// mais: com a venda automática do jogo, a captura é vendida na hora e não chega a entrar nela.
function abCapHoje(c, total, hoje = abDia()) {
  if (!c || !Number.isFinite(total)) return null;
  const antes = Object.keys(c.dias || {}).filter(x => x < hoje).sort().pop(), base = antes ? c.dias[antes].fim : c.dias?.[hoje]?.ini;
  return base ? Math.max(0, total - base.c) : null;
}
// As capturas de cada conta nos 30 dias antes de hoje: { dia: [conta 1, ...] } (null = sem leitura naquele dia)
function abCapDias(agora = Date.now()) {
  const d = abLer(), o = {};
  for (let k = 1; k <= 30; k++) {
    const v = Array.from({ length: TOTAL }, (_, i) => abEntre(d.contas[i], abDia(agora - k * 864e5), abDia(agora - (k - 1) * 864e5), 'c').n);
    if (v.some(x => x !== null)) o[abDia(agora - k * 864e5)] = v;
  }
  return o;
}
function abResumo(agora = Date.now()) {
  const d = abLer(), hoje = abDia(agora), ontem = abDia(agora - 864e5), mes = hoje.slice(0, 7);
  const dt = new Date(agora), mesAnt = abDia(new Date(dt.getFullYear(), dt.getMonth() - 1, 1, 12).getTime()).slice(0, 7);
  const esp = jogoLer()?.especies || {};
  const contas = [];
  for (let i = 0; i < TOTAL; i++) {
    const c = d.contas[i];
    if (!c?.ult) { contas.push({ i, nome: cfg.names[i], vazio: true }); continue; }
    const serie = [];
    for (let k = 29; k >= 0; k--) { const dia = abDia(agora - k * 864e5); serie.push({ dia, ...abEntre(c, dia, abDia(agora - (k - 1) * 864e5)) }); }
    const meses = [...new Set(Object.keys(c.dias).map(x => x.slice(0, 7)))].sort().reverse()
      .map(m => ({ mes: m, ...abEntre(c, m + '-01', abMesSeg(m) + '-01') }));
    const base = c.meses[mes]?.base || {}, top = [];
    for (const [ch, n] of Object.entries(c.ult.por || {})) { const dif = n - (base[ch] || 0); if (dif > 0) top.push({ ch, n: dif, nome: esp[ch]?.n || `nº ${ch}` }); }
    top.sort((a, b) => b.n - a.n);
    contas.push({ i, nome: cfg.names[i], total: c.ult.k, capturas: c.ult.c, em: c.ult.em, desde: Object.keys(c.dias).sort()[0],
      hoje: abEntre(c, hoje), ontem: abEntre(c, ontem, hoje), sete: abEntre(c, abDia(agora - 6 * 864e5)),
      mes: abEntre(c, mes + '-01'), mesAnt: abEntre(c, mesAnt + '-01', mes + '-01'), serie, meses, top: top.slice(0, 20), nEsp: top.length });
  }
  return { contas, agora, mes, mesAnt };
}
function abEnviar() { if (abWin && !abWin.isDestroyed()) abWin.webContents.send('abstate', abResumo()); }
async function abColetar() {
  if (abLendo) return;
  abLendo = true;
  try {
    const d = abLer();
    let mudou = false;
    for (let i = 0; i < TOTAL; i++) if (abAnotar(d, i, await abColher(i))) mudou = true;
    if (mudou) { try { gravarInteiro(abPath(), JSON.stringify(d)); } catch (e) { appLog(`abates: não gravei (${e.message})`); } }
  } finally { abLendo = false; }
  abEnviar();
}
function abrirAbates() {
  if (abWin && !abWin.isDestroyed()) { if (abWin.isMinimized()) abWin.restore(); return abWin.focus(); }
  abWin = new BrowserWindow({
    width: 1100, height: 780, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Abates',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  abWin.on('page-title-updated', e => e.preventDefault());
  abWin.loadFile(path.join(__dirname, 'abates.html'));
  abWin.webContents.on('did-finish-load', () => { abEnviar(); abColetar().catch(e => appLog(`abates: ${e.message}`)); });
  abWin.on('closed', () => { abWin = null; });
  if (!jogoLer()) jogoMontar();
}
ipcMain.on('ab:abrir', () => abrirAbates());

// ---------- 📈 Previsão de nível (10/12/2026, pedido de um jogador no chat: "em 10 horas, nível ~1400?") ----------
// Para o treinador e o pokémon em campo de cada conta: o nível daqui a N horas no ritmo de agora. O ritmo é o XP medido
// na hunt atual (o mesmo __pkmRitmo do 🗺: recomeça ao trocar de hunt ou de pokémon); a curva de XP é a do jogo
// (xpTotalParaNivelCliente). A janela confere a curva com o xpNivel que o jogo manda e, se não bater, só mostra o próximo nível.
const NV_JS = `(() => {
  const e = window.__pkmEu;
  if (!e) return null;
  const n = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const p = (e.pokemons || []).find(x => x.id === e.activeId);
  const r = window.__pkmRitmo, prontos = window.__pkmRitmosProntos || [];
  const c = r && Date.now() - r.ultimo <= 120000 ? r : prontos.filter(x => x.pk === e.activeId).at(-1) || null;
  return { nick: String(e.nick || ''), onde: e.torre ? 'Torre' : String(e.huntSlug || ''),
    tr: { level: n(e.level), xp: n(e.xp), xpNivel: n(e.xpNivel), xpProximo: n(e.xpProximo) },
    pk: p ? { nome: String(p.apelido || p.nome || ''), shiny: !!p.shiny, level: n(p.level), xp: n(p.xp), xpNivel: n(p.xpNivel), xpProximo: n(p.xpProximo) } : null,
    ritmo: c ? { xpTr: n(c.xpTr), xpPk: n(c.xpPk), ms: c.ultimo - c.inicio, abates: c.abates, slug: c.slug, agora: c === r } : null };
})()`;
let nvWin = null, nvRelogio = null;
async function nvEnviar() {
  if (!nvWin || nvWin.isDestroyed()) return;
  const contas = await Promise.all(Array.from({ length: TOTAL }, async (_, i) => {
    const wc = views[i]?.webContents;
    const d = wc && !wc.isDestroyed() && !wc.isLoading() ? await sniperJs(wc, NV_JS, 5000) : null;
    return { nome: cfg.names[i] || `Conta ${i + 1}`, ...(d || {}) };
  }));
  if (nvWin && !nvWin.isDestroyed()) nvWin.webContents.send('nvstate', { contas, ativa: active, em: Date.now() });
}
function abrirPrevisao() {
  if (nvWin && !nvWin.isDestroyed()) { if (nvWin.isMinimized()) nvWin.restore(); return nvWin.focus(); }
  nvWin = new BrowserWindow({
    width: 760, height: 640, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019', title: 'Previsão de nível',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  nvWin.on('page-title-updated', e => e.preventDefault());
  nvWin.loadFile(path.join(__dirname, 'previsao.html'));
  nvWin.webContents.on('did-finish-load', () => nvEnviar());
  // Só lê as contas enquanto a janela está aberta
  nvRelogio = setInterval(() => nvEnviar().catch(() => {}), 15000);
  nvWin.on('closed', () => { nvWin = null; clearInterval(nvRelogio); nvRelogio = null; });
}
ipcMain.on('nv:abrir', () => abrirPrevisao());
ipcMain.on('nv:atualizar', () => nvEnviar().catch(() => {}));
ipcMain.on('ab:atualizar', () => abColetar().catch(e => appLog(`abates: ${e.message}`)));

// ---------- 🏆 Caça do Top Catch (19/11/2026, pedido do usuário; por enquanto só no app pessoal) ----------
// Numa conta escolhida, vai de hunt em hunt atrás das espécies que ainda faltam no Top Catch da semana. A lista da
// semana vem do próprio jogo (topcatch.pedir, a mesma da tela do Top Catch) e cada captura nova chega no evento
// topCatchNova. A fila são as hunts liberadas para o nível da conta com espécie faltando, primeiro as que têm MAIS
// espécies faltando (uma hunt costuma ter várias). Fica numa hunt até fechar o que falta ali ou até o tempo máximo;
// estourou, pula para a próxima e só volta a ela quando as outras acabarem.
// A TRAVA: depois de dano, o jogo não deixa sair da hunt por um tempo (o "Ir para o Centro Pokemon" fica desligado,
// com a contagem), e há um tempo mínimo entre trocas de hunt. A caça só pede a troca com as duas livres, e o pedido é
// o MESMO do botão "Caçar" do mapa (hunt.select). Se o jogo não trocar em 20 s, tenta de novo; na 3ª, pula a hunt.
// Se a conta voltar ao Centro sozinha (o pokémon caiu), pula aquela hunt. No boss, ou se a pessoa for à cidade, a caça
// PAUSA (ver tcPausa). Os Termos (seção 5) permitem automação que
// siga as regras de quem joga na mão: é uma troca de hunt de vez em quando, respeitando as travas do próprio jogo.
// Não captura: quem lança as bolas é o próprio jogo (o "Lançar sem parar" do VIP).
const TC_TESTE = process.env.PKM_TC_TESTE === '1'; // o teste isolado encurta as esperas
const TC_CADA_MS = TC_TESTE ? 300 : 5000;
const TC_CONFIRMA_MS = TC_TESTE ? 1500 : 20000;
const TC_LISTA_MS = TC_TESTE ? 3000 : 10 * 60000;   // pede a lista inteira de novo (as novas chegam no evento)
const TC_LISTA_FALTA_MS = TC_TESTE ? 800 : 30000;  // sem a lista ainda: pede de novo depois disto
const TC_CIDADE_MS = TC_TESTE ? 1500 : 60000;      // parada na cidade por este tempo: a caça volta sozinha
const tc = { semana: '', capt: new Set(), pulos: {}, tentativas: {}, voltou: new Set(), hunt: '', huntDesde: 0, pedida: null, listaEm: 0,
  espera: '', esperaDesde: 0, saiu: 0, fora: '', // ⏸ a pausa do boss e da cidade (ver tcPausa)
  situacao: 'desligada', fila: [], log: [], ocupado: false, minUnidade: TC_TESTE ? 1000 : 60000 };
const tcCfg = () => (cfg.topCatch = { ligado: false, conta: 0, minutos: 20, depois: true, ...(cfg.topCatch || {}) });
const tcNomeEsp = id => jogoLer()?.especies?.[id]?.n || `#${id}`;
let tcWin = null;
function tcLog(msg) {
  const linha = `${new Date().toLocaleString('pt-BR')}  ${msg}`;
  tc.log.push(linha);
  if (tc.log.length > 300) tc.log.shift();
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'topcatch.log'), linha + '\n'); } catch {}
}
function tcAvisar(corpo) {
  if (!Notification.isSupported()) return;
  const c = tcCfg(), n = new Notification({ title: `Top Catch: ${cfg.names[c.conta]}`, body: corpo });
  dcAviso('lembretes', n.title, n.body);
  n.on('click', () => abrirTopCatch());
  n.show();
}
// A luz do 🏆 na barra: '' (desligada), 'ligada' ou 'pausada' (no boss, na cidade ou noutra atividade)
const tcLuz = () => (!tcCfg().ligado ? '' : tc.espera || tc.fora ? 'pausada' : 'ligada');
let tcLuzAntes = '';
function tcEnviar() {
  const c = tcCfg(), luz = tcLuz() + c.conta;
  if (luz !== tcLuzAntes) { tcLuzAntes = luz; pushState(); }
  if (!tcWin || tcWin.isDestroyed()) return;
  tcWin.webContents.send('tcstate', { cfg: c, luz: tcLuz(), nomes: cfg.names, situacao: tc.situacao, hunt: tc.hunt, semana: tc.semana, capturadas: tc.capt.size,
    alcance: tc.alcance || null, fila: tc.fila.slice(0, 30).map(h => ({ ...h, faltam: h.faltam.map(tcNomeEsp) })), pulos: tc.pulos, log: tc.log.slice(-80) });
}
// A fila: hunts liberadas com espécie faltando. As puladas por TEMPO voltam quando não sobra outra; as outras (não
// entra, o pokémon caiu) ficam de fora até religar a caça.
function tcMontarFila(r) {
  const lista = [];
  for (const h of r.hunts) {
    if (h.nivel > r.nivel) continue;
    const vistos = new Set(), faltam = [];
    let total = 0, peso = 0;
    for (const e of h.especies) {
      total += e.pontos;
      if (tc.capt.has(e.chave) || vistos.has(e.chave)) continue;
      vistos.add(e.chave);
      faltam.push(e.id);
      peso += e.pontos;
    }
    if (faltam.length) lista.push({ slug: h.slug, nome: h.nome, nivel: h.nivel, faltam, peso: total ? peso / total : 0, pulo: tc.pulos[h.slug]?.motivo || '' });
  }
  return lista.sort((a, b) => b.faltam.length - a.faltam.length || b.peso - a.peso);
}
// O máximo da semana com o nível de agora (04/12/2026, pedido do dono): as espécies diferentes (a chave da Pokédex, a mesma
// do Top Catch) das hunts que o nível do treinador libera. Conta também as que só aparecem em hunts de nível maior, e o
// nível que falta para a próxima hunt que traria espécie nova.
function tcAlcance(r) {
  const libera = new Set(), acima = new Map(); // chave -> menor nível de hunt em que aparece
  for (const h of r.hunts) for (const e of h.especies) {
    if (h.nivel <= r.nivel) libera.add(e.chave);
    else if (!acima.has(e.chave) || h.nivel < acima.get(e.chave)) acima.set(e.chave, h.nivel);
  }
  for (const k of libera) acima.delete(k);
  let pegas = 0;
  for (const k of libera) if (tc.capt.has(k)) pegas++;
  const prox = [...acima.values()].sort((a, b) => a - b)[0] ?? null;
  return { nivel: r.nivel, maximo: libera.size, pegas, faltam: libera.size - pegas, acima: acima.size, proxNivel: prox,
    proxNovas: prox == null ? 0 : [...acima.values()].filter(n => n === prox).length };
}
// O fim da caça (04/12/2026, pedido do dono): a conta vai para a "Melhor para XP do pokémon" da 🗺 Melhor hunt, a mesma
// do cartão da janela (liberada, sem cair e, se houver, sem risco). O cálculo é o da janela (hunts.html): se ela estiver
// fechada, o app a abre escondida, pede a conta, lê o cartão e fecha. A troca é a do botão "Ir" (huIr: espera a trava).
async function tcIrParaMelhor(i) {
  const abri = !huWin || huWin.isDestroyed();
  if (abri) abrirHunts({ oculta: true });
  const w = huWin;
  try {
    for (let k = 0; k < 60 && w.webContents.isLoading(); k++) await espera(500);
    await espera(1500); // o huinicio chega depois do carregamento
    await w.webContents.executeJavaScript(`window.__pkmMelhorDe(${Number(i)}); true`);
    let m = null;
    for (let k = 0; k < 45; k++) {
      await espera(2000);
      if (w.isDestroyed()) return { ok: false, msg: 'a janela da Melhor hunt fechou' };
      m = await w.webContents.executeJavaScript('window.__pkmMelhor ? window.__pkmMelhor() : null').catch(() => null);
      if (m && m.conta === i && (m.slug || m.erro)) break;
      // O "huinicio" da janela recém-aberta pode chegar depois e voltar para a conta à vista: pede de novo
      if (m && m.conta !== i) await w.webContents.executeJavaScript(`window.__pkmMelhorDe(${Number(i)}); true`).catch(() => {});
      m = null;
    }
    if (!m) return { ok: false, msg: 'a Melhor hunt não terminou o cálculo em 90 s' };
    if (m.erro) return { ok: false, msg: m.erro };
    const r = await huIr(i, m.slug);
    return { ok: !!r?.ok, msg: r?.ok ? `${m.nome} (Nv ${Number(m.nivel).toLocaleString('pt-BR')})` : `${m.nome}: ${r?.msg || 'o jogo não trocou'}` };
  } catch (e) {
    return { ok: false, msg: e.message };
  } finally {
    if (abri && !w.isDestroyed() && !w.isVisible()) w.destroy();
  }
}
// 🔁 Parada na cidade, vai sozinha (13/12/2026, pedido do usuário: "acabei de fazer boss e o personagem ta parado na
// cidade"): com a caixa ligada na 🗺 Melhor hunt, a conta que fica HU_PARADA_MS no Centro Pokémon (ou fora de hunt) vai
// para a "Melhor para XP do pokémon", pelo mesmo caminho do fim da Caça do Top Catch (tcIrParaMelhor). Não mexe em quem
// está no boss, na Torre, no safari, na casa ou no místico, nem na conta da Caça do Top Catch, que troca de hunt sozinha.
// Uma conta de cada vez (o cálculo é o da janela). Se não conseguir, espera outros HU_PARADA_MS antes de tentar de novo.
const HU_PARADA_TESTE = process.env.PKM_HU_PARADA_TESTE === '1';
const HU_PARADA_MS = HU_PARADA_TESTE ? 6000 : 10 * 60000;
const huParada = Array.from({ length: TOTAL }, () => ({ desde: 0, txt: '' }));
let huParadaFila = Promise.resolve(), huParadaRodando = false;
const huAutoLigada = i => !!cfg.huAuto?.[i];
function huAutoEnviar() {
  if (huWin && !huWin.isDestroyed()) huWin.webContents.send('huauto', { ligada: Array.from({ length: TOTAL }, (_, i) => huAutoLigada(i)), txt: huParada.map(p => p.txt) });
}
async function huParadaTick() {
  if (huParadaRodando || !cfg.huAuto?.some(Boolean)) return;
  huParadaRodando = true;
  try {
    for (let i = 0; i < TOTAL; i++) {
      const p = huParada[i], nome = cfg.names[i] || `Conta ${i + 1}`;
      if (!huAutoLigada(i)) { p.desde = 0; p.txt = ''; continue; }
      const c = tcCfg();
      if (c.ligado && c.conta === i) { p.desde = 0; p.txt = 'a Caça do Top Catch está ligada nesta conta'; continue; }
      const wc = views[i]?.webContents;
      if (!wc || wc.isDestroyed() || wc.isLoading()) { p.desde = 0; p.txt = 'esperando o jogo carregar'; continue; }
      const r = await Promise.race([wc.executeJavaScript('window.__pkmTc ? window.__pkmTc() : null'), espera(8000).then(() => null)]).catch(() => null);
      if (!r?.pronto || !r.con) { p.desde = 0; p.txt = 'esperando a conta entrar no jogo'; continue; }
      const parada = !r.ocupada && (r.noCentro || !r.huntSlug);
      if (!parada) { p.desde = 0; p.txt = r.ocupada ? `em ${r.ocupada}: espero ela voltar` : 'caçando'; continue; }
      if (!p.desde) p.desde = Date.now();
      const falta = HU_PARADA_MS - (Date.now() - p.desde);
      if (falta > 0) { p.txt = `parada na cidade: vai em ${Math.ceil(falta / 60000)} min`; continue; }
      p.txt = 'indo para a melhor hunt…';
      huAutoEnviar();
      const res = await tcIrParaMelhor(i);
      p.desde = res.ok ? 0 : Date.now(); // não conseguiu: espera de novo antes da próxima tentativa
      p.txt = res.ok ? `foi para ${res.msg} às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : `não foi: ${res.msg}`;
      appLog(`parada na cidade: ${nome} ${res.ok ? 'foi para ' : 'não foi para a melhor hunt: '}${res.msg}`);
      if (Notification.isSupported()) new Notification({ title: res.ok ? `🔁 ${nome} voltou a caçar` : `🔁 ${nome} continua na cidade`,
        body: res.ok ? `Ficou 10 min parada na cidade e foi para ${res.msg}.` : `Não consegui mandar para a melhor hunt: ${res.msg}. Tento de novo em 10 min.` }).show();
    }
  } finally {
    huParadaRodando = false;
    huAutoEnviar();
  }
}
ipcMain.on('hu:auto', (_e, i, ligada) => {
  i = Number(i);
  if (!(Number.isInteger(i) && i >= 0 && i < TOTAL)) return;
  cfg.huAuto = Array.from({ length: TOTAL }, (_, k) => (k === i ? !!ligada : huAutoLigada(k)));
  huParada[i] = { desde: 0, txt: ligada ? 'olhando…' : '' };
  saveCfg();
  huAutoEnviar();
  if (ligada) huParadaFila = huParadaFila.then(huParadaTick).catch(() => {});
});
function tcEscolher(fila) {
  const livres = fila.filter(h => !tc.pulos[h.slug]);
  if (livres.length) return livres[0];
  // Cada hunt que estourou o tempo volta UMA vez (uma espécie que nunca aparece não prende a caça para sempre)
  const porTempo = fila.filter(h => tc.pulos[h.slug]?.tempo && !tc.voltou.has(h.slug));
  if (!porTempo.length) return null;
  for (const h of porTempo) { delete tc.pulos[h.slug]; tc.voltou.add(h.slug); }
  tcLog(`as outras hunts acabaram: volto uma vez às que estouraram o tempo (${porTempo.length})`);
  return porTempo[0];
}
const tcSituacao = s => { tc.situacao = s; };
// ⏸ Boss e cidade (22/12/2026, pedido do dono: "quando fizer boss, pausar o catch até acabar os boss token ou o boneco
// ficar 1 minuto parado na cidade"). Antes a caça só esperava com a luta aberta: no Centro, antes e depois de cada boss,
// achava que o pokémon tinha caído, pulava a hunt e puxava a conta para a próxima em 5 s. Agora o motivo vem do próprio
// jogo (o evento "centro"): só o nocaute ("morte") pula a hunt; qualquer outra ida à cidade pausa. A pausa acaba com os
// Boss Tokens no zero (fora da luta), com TC_CIDADE_MS seguidos na cidade, ou se a conta entrar numa hunt (a pessoa ou o
// "Voltar à hunt" do jogo mandou). Devolve true enquanto a caça deve esperar.
function tcPausa(r, agora) {
  const fim = msg => { tcLog(msg); Object.assign(tc, { espera: '', esperaDesde: 0, saiu: 0 }); return false; };
  const restam = r.tokens == null ? '' : r.tokens === 1 ? 'resta 1 Boss Token' : `restam ${r.tokens.toLocaleString('pt-BR')} Boss Tokens`;
  tc.fora = r.ocupada || '';
  if (r.ocupada) {
    if (r.ocupada === 'Torre') tc.espera = ''; // na volta da Torre segue na hora, como sempre foi
    else if (r.ocupada !== 'boss') tc.espera ||= 'cidade';
    else if (tc.espera !== 'boss') { tc.espera = 'boss'; tcLog(`boss: pausei a caça${restam ? ` (${restam})` : ''}`); }
    // Na volta, estar no Centro não é "o pokémon caiu", e a troca que estava pedida não conta como recusada
    Object.assign(tc, { hunt: '', pedida: null, esperaDesde: 0, saiu: 0 });
    tcSituacao(r.ocupada === 'boss' ? `pausada: a conta está no boss${restam ? ` (${restam})` : ''}` : `a conta está em ${r.ocupada}: espero ela sair`);
    return true;
  }
  if (!tc.espera) return false;
  if (!r.noCentro && r.huntSlug) {
    // Duas leituras seguidas: na saída da arena o estado pode passar um instante sem o Centro marcado
    if (++tc.saiu < 2) return true;
    return fim('a conta entrou numa hunt: a caça segue');
  }
  tc.saiu = 0;
  tc.esperaDesde ||= agora;
  if (tc.espera === 'boss' && r.tokens === 0) return fim('acabaram os Boss Tokens: a caça segue');
  const falta = TC_CIDADE_MS - (agora - tc.esperaDesde);
  if (falta <= 0) return fim('1 min parada na cidade: a caça segue');
  tcSituacao(`pausada: a conta está na cidade${tc.espera === 'boss' && restam ? ` (${restam})` : ''}; volto a caçar em ${Math.ceil(falta / 1000)} s se ela continuar parada`);
  return true;
}
async function tcTick() {
  const c = tcCfg();
  if (!c.ligado || tc.ocupado) return;
  tc.ocupado = true;
  try {
    const i = c.conta, wc = views[i]?.webContents;
    if (!wc || wc.isDestroyed() || wc.isLoading()) return tcSituacao('esperando a conta carregar');
    const r = await Promise.race([wc.executeJavaScript('window.__pkmTc ? window.__pkmTc() : null'), espera(8000).then(() => null)]).catch(() => null);
    if (!r?.pronto) return tcSituacao('esperando o jogo da conta (ela entrou no jogo?)');
    if (!r.con) return tcSituacao('a conta está sem conexão com o jogo');
    const agora = Date.now();
    if (r.semana && r.semana !== tc.semana) {
      if (tc.semana) tcLog(`virou a semana do Top Catch (${r.semana}): a lista recomeça`);
      Object.assign(tc, { semana: r.semana, capt: new Set(), pulos: {}, tentativas: {}, voltou: new Set(), listaEm: 0 });
    }
    for (const k of r.capturadas) tc.capt.add(k);
    for (const n of r.novas) {
      if (n.s && n.s !== tc.semana) continue;
      if (!tc.capt.has(n.chave)) {
        tc.capt.add(n.chave);
        const h = r.hunts.find(x => x.slug === r.huntSlug), e = h?.especies.find(x => x.chave === n.chave);
        tcLog(`capturou ${e ? tcNomeEsp(e.id) : 'a espécie ' + n.chave}${h ? ` em ${h.nome}` : ''} (${tc.capt.size} na semana)`);
      }
    }
    const enviar = obj => wc.executeJavaScript(`window.__pkmEnviar(${JSON.stringify(obj)})`).catch(() => false);
    const pausada = tcPausa(r, agora);
    if (!r.dadosOk || agora - tc.listaEm > TC_LISTA_MS) {
      if (agora - tc.listaEm > (r.dadosOk ? TC_LISTA_MS : TC_LISTA_FALTA_MS)) { tc.listaEm = agora; await enviar({ t: 'topcatch.pedir' }); }
      if (!r.dadosOk) return tcSituacao('pedindo ao jogo a lista do Top Catch da semana');
    }
    tc.fila = tcMontarFila(r);
    tc.alcance = tcAlcance(r);
    if (pausada) return;
    // A troca pedida apareceu?
    const p = tc.pedida;
    if (p) {
      const nomeP = tc.fila.find(h => h.slug === p.slug)?.nome || p.slug;
      if (r.huntSlug === p.slug && !r.noCentro) {
        tc.pedida = null;
        tc.hunt = p.slug;
        tc.huntDesde = agora;
        delete tc.tentativas[p.slug];
      } else if (agora - p.em > TC_CONFIRMA_MS) {
        tc.pedida = null;
        const n = (tc.tentativas[p.slug] = (tc.tentativas[p.slug] || 0) + 1);
        const motivo = r.erro && r.erro.em > p.em - 2000 ? (r.erro.msg || r.erro.chave) : 'o jogo não trocou';
        tcLog(`não entrou em ${nomeP} (${motivo}); tentativa ${n}`);
        if (n >= 3) { tc.pulos[p.slug] = { motivo: `não entra (${motivo})` }; tcLog(`pulei ${nomeP}: 3 tentativas sem entrar`); }
        return tcSituacao(`não entrou em ${nomeP}; tento de novo`);
      } else return tcSituacao(`indo para ${nomeP}…`);
    }
    // Mudou de hunt sem a caça pedir: voltou ao Centro (o pokémon caiu) ou a pessoa trocou
    if (r.huntSlug !== tc.hunt || (r.noCentro && tc.hunt)) {
      if (tc.hunt && r.noCentro) {
        const nomeV = r.hunts.find(h => h.slug === tc.hunt)?.nome || tc.hunt;
        if (!(r.centro?.motivo === 'morte' && r.centro.em >= tc.huntDesde)) {
          // Não foi nocaute: a pessoa foi à cidade (para o boss, a loja…). Pausa, sem pular a hunt
          Object.assign(tc, { hunt: '', espera: 'cidade', esperaDesde: agora, saiu: 0 });
          tcLog(`a conta foi à cidade (saiu de ${nomeV}): pausei a caça`);
          return tcSituacao(`pausada: a conta está na cidade; volto a caçar em ${Math.ceil(TC_CIDADE_MS / 1000)} s se ela continuar parada`);
        }
        tc.pulos[tc.hunt] = { motivo: 'o pokémon caiu ali' };
        tcLog(`a conta voltou ao Centro em ${nomeV} (o pokémon caiu?): pulei essa hunt`);
        tcAvisar(`A conta voltou ao Centro em ${nomeV}. Pulei essa hunt e sigo para a próxima.`);
      }
      tc.hunt = r.noCentro ? '' : r.huntSlug;
      tc.huntDesde = agora;
    }
    const limite = Math.max(1, Number(c.minutos) || 20) * tc.minUnidade;
    const atual = tc.fila.find(h => h.slug === tc.hunt && !tc.pulos[h.slug]);
    if (atual && agora - tc.huntDesde < limite) {
      const resta = Math.ceil((limite - (agora - tc.huntDesde)) / 60000);
      return tcSituacao(`caçando em ${atual.nome}: faltam ${atual.faltam.map(tcNomeEsp).join(', ')} (até ${resta} min)`);
    }
    if (atual) {
      tc.pulos[atual.slug] = { motivo: `${c.minutos} min sem fechar`, tempo: true };
      tcLog(`${atual.nome}: ${c.minutos} min e ainda faltam ${atual.faltam.map(tcNomeEsp).join(', ')}; vou para a próxima`);
    }
    const prox = tcEscolher(tc.fila);
    if (!prox) {
      c.ligado = false;
      saveCfg();
      tcLog(`acabou: não sobrou hunt liberada com espécie faltando (${tc.capt.size} espécies na semana). Desliguei.`);
      if (c.depois !== false) {
        tcSituacao('a fila acabou: calculando a Melhor hunt…');
        tcEnviar();
        const fim = await tcIrParaMelhor(c.conta);
        tcLog(fim.ok ? `fui para a Melhor hunt: ${fim.msg}` : `não fui para a Melhor hunt: ${fim.msg}`);
        tcAvisar(`Acabou a fila (${tc.capt.size} espécies na semana). ${fim.ok ? `Fui para a Melhor hunt de XP: ${fim.msg}.` : `Não fui para a Melhor hunt: ${fim.msg}.`}`);
        return tcSituacao(fim.ok ? `desligada: a fila acabou e fui para a Melhor hunt (${fim.msg})` : `desligada: a fila acabou (não fui para a Melhor hunt: ${fim.msg})`);
      }
      tcAvisar(`Acabou a fila: não sobrou hunt liberada com espécie faltando (${tc.capt.size} espécies na semana).`);
      return tcSituacao('desligada: a fila acabou');
    }
    if (prox.slug === tc.hunt) { tc.huntDesde = agora; return tcSituacao(`caçando em ${prox.nome}`); }
    if (r.travaMs > 0) return tcSituacao(`esperando a trava do combate (${(r.travaMs / 1000).toFixed(1)} s) para ir a ${prox.nome}`);
    if (r.trocaLivreMs > 0) return tcSituacao(`esperando o tempo entre trocas (${Math.ceil(r.trocaLivreMs / 1000)} s) para ir a ${prox.nome}`);
    if (!(await wc.executeJavaScript(`!window.__pkmEu?.torre && window.__pkmEnviar(${JSON.stringify({ t: 'hunt.select', slug: prox.slug })})`).catch(() => false))) return tcSituacao('não consegui falar com o jogo; tento de novo');
    tc.pedida = { slug: prox.slug, em: agora };
    tcLog(`indo para ${prox.nome} (nível ${prox.nivel}): faltam ${prox.faltam.map(tcNomeEsp).join(', ')}`);
    tcSituacao(`indo para ${prox.nome}…`);
  } finally {
    tc.ocupado = false;
    tcEnviar();
  }
}
function tcSalvar(novo) {
  const c = tcCfg(), antes = c.ligado, contaAntes = c.conta;
  if (Number.isInteger(novo?.conta) && novo.conta >= 0 && novo.conta < TOTAL) c.conta = novo.conta;
  if (Number(novo?.minutos) >= 1) c.minutos = Math.min(240, Math.round(Number(novo.minutos)));
  if (typeof novo?.ligado === 'boolean') c.ligado = novo.ligado;
  if (typeof novo?.depois === 'boolean') c.depois = novo.depois;
  if (c.ligado && (!antes || c.conta !== contaAntes)) {
    // Ligou (ou trocou de conta): começa do zero na conta escolhida
    Object.assign(tc, { semana: '', capt: new Set(), pulos: {}, tentativas: {}, voltou: new Set(), hunt: '', huntDesde: Date.now(), pedida: null, listaEm: 0, espera: '', esperaDesde: 0, saiu: 0, fora: '' });
    tcLog(`ligada na ${cfg.names[c.conta]}, ${c.minutos} min por hunt`);
  } else if (!c.ligado && antes) { Object.assign(tc, { pedida: null, espera: '', esperaDesde: 0, saiu: 0, fora: '' }); tcLog('desligada'); tcSituacao('desligada'); }
  saveCfg();
  tcEnviar();
}
function abrirTopCatch() {
  if (tcWin && !tcWin.isDestroyed()) { if (tcWin.isMinimized()) tcWin.restore(); return tcWin.focus(); }
  tcWin = new BrowserWindow({
    width: 760, height: 860, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Caça do Top Catch',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  tcWin.on('page-title-updated', e => e.preventDefault());
  tcWin.loadFile(path.join(__dirname, 'topcatch.html'));
  tcWin.webContents.on('did-finish-load', tcEnviar);
  tcWin.on('closed', () => { tcWin = null; });
}
ipcMain.on('tc:abrir', () => abrirTopCatch());
ipcMain.on('tc:salvar', (_e, novo) => tcSalvar(novo));

// ---------- 🎨 Temas: as cores do jogo em cada conta (20/11/2026, pedido do dono) ----------
// O visual do jogo sai quase todo de uma paleta de variáveis de CSS (no estilo.css, 223 cores e mais de 10 mil usos).
// O tema troca as famílias principais (o fundo, a madeira dos painéis, o destaque roxo e o xadrez do fundo da página)
// a partir de 3 cores, movendo cada cor da família junto com a cor-base dela (o tom e a saturação giram com a base; o
// claro e o escuro andam com ela, menos os textos claros, que ficam claros para continuar legíveis). Os tons escuros
// cor de vinho escritos direto no código (sem variável) também mudam: a página lê as regras do próprio estilo do jogo e
// sobrepõe só essas cores. Nada vai para o servidor: só muda o que aparece na tela, e "Original" tira tudo.
// Se o jogo renomear as variáveis, o tema para de pegar e volta o visual original, sem quebrar nada.
function temaInstalar() {
  if (window.__pkmTema) return;
  const FAM = {
    fundo: { base: '--vao', vars: ['--vao', '--vao2', '--vao-luz', '--vao-dim', '--barra-vazia'] },
    painel: { base: '--mad', vars: ['--mad-linha', '--mad-base', '--mad', '--mad-esc', '--mad-quente', '--mad-luz', '--mad-luz2', '--sobre-mad', '--sobre-mad-dim'] },
    destaque: { base: '--rx', vars: ['--rx', '--rx-esc', '--rx-clr', '--rx-rosa', '--rx-luz'] },
    xadrez: { base: '--xadrez-esc', vars: ['--xadrez-esc', '--xadrez-clr'] }
  };
  const lim = (x, a, b) => Math.min(b, Math.max(a, x));
  const deHex = h => {
    h = String(h || '').trim().replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    if (!/^[0-9a-f]{6}/i.test(h)) return null;
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  };
  const paraHsl = ([r, g, b]) => {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s, l };
  };
  const deHsl = ({ h, s, l }) => {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r + m, g + m, b + m].map(v => Math.round(lim(v, 0, 1) * 255));
  };
  const hexDe = rgb => '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
  // Move uma cor da família junto com a base dela (de -> para). O tom fica perto do escolhido: a diferença de tom de
  // cada cor para a base entra só em parte (a madeira vai do vinho ao laranja; girada inteira, sairia do tom escolhido)
  const mover = (cor, de, para) => {
    const dif = ((cor.h - de.h + 540) % 360) - 180;
    const h = (para.h + dif * 0.25 + 360) % 360;
    const s = lim(de.s > 0.04 ? cor.s * (para.s / de.s) : para.s, 0, 1);
    const l = cor.l >= 0.7 ? cor.l : lim(cor.l + para.l - de.l, 0.02, 0.9);
    return { h, s, l };
  };
  // As cores originais, lidas uma vez (antes de qualquer tema)
  let orig = null, fixas = null;
  const lerOrig = () => {
    const cs = getComputedStyle(document.documentElement);
    const o = {};
    for (const f of Object.values(FAM)) for (const v of f.vars) { const c = deHex(cs.getPropertyValue(v)); if (c) o[v] = paraHsl(c); }
    return o;
  };
  // As cores cor de vinho escuras escritas direto nas regras do jogo (sem variável): guarda onde estão
  const ehVinhoEscuro = c => c.l < 0.3 && c.s > 0.15 && (c.h >= 290 || c.h <= 25);
  const RGB = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)/g;
  const lerFixas = () => {
    const lista = [];
    const andar = (regras, midia) => {
      for (const r of regras) {
        if (r.cssRules && r.media) { andar(r.cssRules, r.media.mediaText); continue; }
        if (!r.style || !r.selectorText) continue;
        for (let k = 0; k < r.style.length; k++) {
          const p = r.style[k], v = r.style.getPropertyValue(p);
          if (!v || v.indexOf('rgb') < 0 || v.indexOf('var(') >= 0) continue;
          let tem = false;
          v.replace(RGB, (_t, a, b, c) => { if (ehVinhoEscuro(paraHsl([a / 255, b / 255, c / 255]))) tem = true; return _t; });
          if (tem) lista.push({ sel: r.selectorText, p, v, midia });
        }
      }
    };
    for (const folha of document.styleSheets) {
      if (folha.ownerNode?.id === 'pkm-tema') continue;
      try { andar(folha.cssRules, ''); } catch {}
    }
    return lista;
  };
  const montar = paleta => {
    const para = {};
    for (const [nome, cor] of Object.entries(paleta)) { const c = deHex(cor); if (c) para[nome] = paraHsl(c); }
    if (!para.fundo || !para.painel || !para.destaque) return '';
    // Fundo e painel ficam escuros, para os textos claros do jogo continuarem legíveis
    para.fundo.l = Math.min(para.fundo.l, 0.3);
    para.painel.l = Math.min(para.painel.l, 0.55);
    para.xadrez = { h: para.fundo.h, s: Math.min(1, para.fundo.s + 0.1), l: Math.min(para.fundo.l + 0.16, 0.5) };
    const linhas = [];
    for (const [nome, f] of Object.entries(FAM)) {
      const de = orig[f.base], alvo = para[nome];
      if (!de || !alvo) continue;
      for (const v of f.vars) if (orig[v]) linhas.push(`${v}: ${hexDe(deHsl(mover(orig[v], de, alvo)))};`);
    }
    let css = `:root:root { ${linhas.join(' ')} }\n`;
    const deF = orig[FAM.fundo.base];
    if (deF) for (const x of fixas) {
      const nv = x.v.replace(RGB, (t, a, b, c, al) => {
        const hsl = paraHsl([a / 255, b / 255, c / 255]);
        if (!ehVinhoEscuro(hsl)) return t;
        const [r, g, bb] = deHsl(mover(hsl, deF, para.fundo));
        return al != null ? `rgba(${r}, ${g}, ${bb}, ${al})` : `rgb(${r}, ${g}, ${bb})`;
      });
      const regra = `${x.sel} { ${x.p}: ${nv}; }`;
      css += x.midia ? `@media ${x.midia} { ${regra} }\n` : regra + '\n';
    }
    return css;
  };
  let pedido = null, esperando = false;
  window.__pkmTema = paleta => {
    pedido = paleta;
    if (document.readyState !== 'complete') {
      if (!esperando) { esperando = true; window.addEventListener('load', () => { esperando = false; window.__pkmTema(pedido); }, { once: true }); }
      return;
    }
    let el = document.getElementById('pkm-tema');
    if (!paleta) { el?.remove(); return; }
    if (!orig) { el?.remove(); orig = lerOrig(); fixas = lerFixas(); }
    if (!el) { el = document.createElement('style'); el.id = 'pkm-tema'; document.documentElement.appendChild(el); }
    el.textContent = montar(paleta);
    window.__pkmTemaInfo = { variaveis: Object.keys(orig).length, fixas: fixas.length };
  };
}
const TEMAS = [
  { id: 'original', nome: 'Original' },
  { id: 'grafite', nome: 'Grafite', fundo: '#202227', painel: '#5c616e', destaque: '#5b8def' },
  { id: 'azul', nome: 'Azul noite', fundo: '#131b2e', painel: '#3d5fa3', destaque: '#3fb6ff' },
  { id: 'verde', nome: 'Verde floresta', fundo: '#14231a', painel: '#4d8653', destaque: '#e0b03a' },
  { id: 'roxo', nome: 'Roxo', fundo: '#201630', painel: '#7550ad', destaque: '#ff7ac8' },
  { id: 'cobre', nome: 'Cobre', fundo: '#2a1a10', painel: '#b06a35', destaque: '#3fc1a5' },
  { id: 'meu', nome: 'Personalizado' }
];
const temasCfg = () => {
  const t = (cfg.temas ??= {});
  if (!Array.isArray(t.contas)) t.contas = [];
  for (let i = 0; i < TOTAL; i++) if (!TEMAS.some(x => x.id === t.contas[i])) t.contas[i] = 'original';
  t.personalizado = { fundo: '#162229', painel: '#3f7d8f', destaque: '#f0a03c', ...(t.personalizado || {}) };
  return t;
};
function temaPaleta(i) {
  const t = temasCfg(), id = t.contas[i];
  if (id === 'meu') return t.personalizado;
  const x = TEMAS.find(y => y.id === id);
  return x && x.fundo ? { fundo: x.fundo, painel: x.painel, destaque: x.destaque } : null;
}
function temaAplicar(i) {
  if (!licenca.contaLiberada(i)) return;
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed() || !/^https:\/\/pokeidle\.io\//.test(wc.getURL())) return;
  wc.executeJavaScript(`(${temaInstalar.toString()})(); window.__pkmTema(${JSON.stringify(temaPaleta(i))}); true`).catch(() => {});
}
let temaWin = null;
const temaEnviar = () => { if (temaWin && !temaWin.isDestroyed()) temaWin.webContents.send('temastate', { cfg: temasCfg(), temas: TEMAS, nomes: cfg.names }); };
function abrirTemas() {
  if (temaWin && !temaWin.isDestroyed()) { if (temaWin.isMinimized()) temaWin.restore(); return temaWin.focus(); }
  temaWin = new BrowserWindow({
    width: 620, height: 640, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Temas do jogo',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  temaWin.on('page-title-updated', e => e.preventDefault());
  temaWin.loadFile(path.join(__dirname, 'temas.html'));
  temaWin.webContents.on('did-finish-load', temaEnviar);
  temaWin.on('closed', () => { temaWin = null; });
}
function temaSalvar(novo) {
  const t = temasCfg();
  if (Array.isArray(novo?.contas)) for (let i = 0; i < TOTAL; i++) if (TEMAS.some(x => x.id === novo.contas[i])) t.contas[i] = novo.contas[i];
  const cor = x => (/^#[0-9a-f]{6}$/i.test(String(x || '')) ? String(x).toLowerCase() : null);
  if (novo?.personalizado) for (const k of ['fundo', 'painel', 'destaque']) { const c = cor(novo.personalizado[k]); if (c) t.personalizado[k] = c; }
  saveCfg();
  appLog(`temas: ${t.contas.map((id, i) => `${cfg.names[i]} ${TEMAS.find(x => x.id === id)?.nome}`).join(', ')}`);
  for (let i = 0; i < TOTAL; i++) temaAplicar(i);
  temaEnviar();
}
ipcMain.on('tema:abrir', () => abrirTemas());
ipcMain.on('tema:salvar', (_e, novo) => temaSalvar(novo));

// ---------- 🏦 Caixa do projeto: a carteira do jogo na rede Solana ----------
// Pedido de 31/10/2026: "quero saber quando tiver saindo muito capital, para eu me precaver de futura liquidação ou
// fim de projeto". O dinheiro das Gemas fica numa carteira pública da Solana, a "Carteira do projeto" do painel de
// Gemas do jogo: o depósito de cada jogador cai num endereço só dele e é recolhido para ela, e os saques saem dela.
// A cada 10 min o app lê as transações novas na RPC pública da Solana (só leitura de dados públicos; nada nosso vai
// para lá) e separa o que mexeu no USDT da carteira:
//   - recolha: entrou USDT (os depósitos dos jogadores);
//   - saque: saiu USDT com o número do pedido de saque no memo (todo saque pago leva um);
//   - troca: saiu USDT e entrou SOL ou outro token na mesma transação (as taxas viram SOL para pagar a rede);
//   - manual: saiu USDT sem número de pedido e sem nada em troca, ou seja, dinheiro saindo por outro motivo.
// Conferido nos 86 dias de 06/08 a 31/10/2026 (as 7.380 transações; o saldo fecha no centavo): só 2 trocas e 3
// manuais (154 dólares). Esse histórico vem pronto no caixa-historico.json, e é dele que saem os limites (CAIXA_LIM).
// De hora em hora a Conta 1 também pede o painel de Gemas do jogo (`orbs.painel`, o mesmo da tela de depósito), para
// o "aguardando recolha" e para saber se a carteira do projeto mudou. Só os números públicos do caixa ficam no app.
const CAIXA_CARTEIRA = 'HSuL31wGKDhnX7jx6zYWZ7azJmAUKt7atg4WxNUG5PRc';
const CAIXA_CONTA = '9Fy644E5oBAhNbzKbWpSM8n341VqeYgS2dS6jmKpUd8G'; // a conta de USDT da carteira
const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const CAIXA_RPC = 'https://api.mainnet-beta.solana.com';
// Teste isolado: PKM_CAIXA_TESTE=1 com a rede falsa (tudo rápido); =real com a rede de verdade, no ritmo normal
const CAIXA_TESTE = process.env.PKM_CAIXA_TESTE || '', CAIXA_RAPIDO = CAIXA_TESTE === '1';
const CAIXA_MS = 10 * 60000;
const CAIXA_PAINEL_MS = 60 * 60000;
// A RPC pública aguenta ~1 transação por segundo: 150 por verificação dão ~3 min (o normal são de 5 a 40 novas)
const CAIXA_POR_VEZ = CAIXA_RAPIDO ? 3000 : 150, CAIXA_ESPACO = CAIXA_RAPIDO ? 2 : 1100;
// Os limites, medidos no histórico de 06/08 a 31/10/2026 (entre parênteses, quantas vezes teriam tocado nele)
const CAIXA_LIM = {
  manual: 100,       // 🟡 uma saída manual de US$ 100 ou mais (1 vez: os 150 de 28/09)
  manual24: 1000,    // 🔴 saídas manuais somando US$ 1.000 em 24 h (0)
  trocas24: 2000,    // 🔴 trocas somando mais de US$ 2.000 em 24 h (0: foram 1.000 em 11/10 e 1.000 em 31/10)
  saqueGrande: 3000, // 🟡 um saque de US$ 3.000 ou mais (0: o maior foi de 1.530, em 18/10)
  queda24: 0.15,     // 🔴 15% abaixo do maior caixa das últimas 24 h (0 com o caixa acima de 5 mil: a pior foi 13,3%, em 18/10)
  queda7: 0.25,      // 🔴 25% abaixo do maior dos últimos 7 dias (0)
  corrida: 3,        // 🟠 saques em 24 h acima de 3× a média diária dos 14 dias antes, com o caixa caindo (0; sem a queda, 1: 21/10)
  corridaMin: 50,
  semRecolhaH: 12,   // 🟡 12 h sem recolha de depósito (0: a maior pausa desde 19/10 foi de 3,7 h)
  semSaqueH: 36,     // 🟠 36 h sem nenhum saque pago (0: o recorde foi de 25 h, de domingo para segunda)
  sol: 1,            // 🟡 menos de 1 SOL para as taxas (1 vez: 0,87 em 10/09, reposto no mesmo dia)
  solSaida: 1        // 🟡 1 SOL ou mais saindo da carteira sem ser taxa (0)
};
// Quantas horas cada alarme espera para avisar de novo no Windows (o registro da janela guarda todos os de eventos)
const CAIXA_ESPERA_H = { manual: 1, manual24: 2, trocas24: 6, saqueGrande: 1, permissao: 0, solSaida: 1, queda24: 6, queda7: 12, corrida: 12, semRecolha: 12, semSaque: 12, sol: 24, carteira: 24 };
const CAIXA_NIVEL = { amarelo: 1, laranja: 2, vermelho: 3 };
const CAIXA_DE_ESTADO = ['queda', 'corrida', 'semRecolha', 'semSaque', 'sol', 'carteira']; // os que valem enquanto durar a situação
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,90}$/;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const caixaPath = () => path.join(app.getPath('userData'), 'caixa.json');
let caixa = null, caixaWin = null, caixaVerificando = false, caixaErroLog = '', caixaRegrasUlt = [];
let caixaTimer = null, caixaProxima = 0, caixaTimerPainel = null;
const r2 = v => Math.round(v * 100) / 100;
const caixaDia = ms => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10); // o dia em Brasília
const caixaUsd = v => `US$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const caixaPct = v => `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const caixaHoras = h => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${h.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h`);
const caixaQuando = ms => { const d = new Date(ms); return `em ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`; };
const caixaCurto = s => String(s ?? '').split(', ').map(x => (x.length > 12 ? `${x.slice(0, 4)}…${x.slice(-4)}` : x)).join(', ');

function caixaLer() {
  if (caixa) return caixa;
  for (const f of [caixaPath(), path.join(__dirname, 'caixa-historico.json')]) {
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j?.v === 1 && j.cursor) { caixa = j; break; } } catch {}
  }
  caixa ??= { v: 1, cursor: {}, dias: {} };
  caixa.carteira ||= CAIXA_CARTEIRA;
  caixa.conta ||= CAIXA_CONTA;
  for (const k of ['fila', 'adiadas', 'lidas', 'horas', 'pontos', 'eventos', 'maiores', 'alertas']) if (!Array.isArray(caixa[k])) caixa[k] = [];
  caixa.avisados ??= {};
  return caixa;
}
function caixaGravar() {
  // Grava num arquivo à parte e troca: um fechamento no meio da gravação não estraga o caixa.json
  try { fs.writeFileSync(caixaPath() + '.tmp', JSON.stringify(caixa)); fs.renameSync(caixaPath() + '.tmp', caixaPath()); } catch (e) { appLog(`caixa: não gravei (${e.message})`); }
}

async function caixaRpc(method, params) {
  for (let t = 0; ; t++) {
    let r, j;
    try {
      r = await net.fetch(CAIXA_RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      j = await r.json();
    } catch (e) {
      if (t >= 3) throw new Error(`a rede Solana não respondeu (${e.message})`);
      await espera(CAIXA_RAPIDO ? 20 : 4000 * (t + 1));
      continue;
    }
    // Pedidos demais: a RPC pública responde 429, às vezes dentro do JSON e com HTTP 200
    if (r.status === 429 || j?.error?.code === 429 || r.status >= 500) {
      if (t >= 4) throw new Error('a rede Solana pediu para esperar (pedidos demais)');
      await espera(CAIXA_RAPIDO ? 20 : 5000 * (t + 1));
      continue;
    }
    if (j?.error) throw new Error(`a rede Solana recusou o pedido (${String(j.error.message ?? j.error.code).slice(0, 120)})`);
    return j?.result;
  }
}

// As assinaturas novas de um endereço, da mais nova para a mais velha, até a marca `ate` (a mais nova já vista)
async function caixaAssinaturas(end, ate) {
  const out = [];
  let antes = null;
  for (let pg = 0; pg < 20; pg++) {
    const opt = { limit: 1000, commitment: 'finalized' };
    if (ate) opt.until = ate;
    if (antes) opt.before = antes;
    const r = await caixaRpc('getSignaturesForAddress', [end, opt]);
    if (!Array.isArray(r)) throw new Error('a rede Solana respondeu algo que o app não conhece');
    out.push(...r);
    if (r.length < 1000 || !ate) break;
    if (pg === 19) appLog('caixa: mais de 20 mil transações novas de uma vez; as mais antigas ficaram de fora');
    antes = r.at(-1).signature;
  }
  return out;
}

// O que uma transação fez com a carteira (o formato `jsonParsed` da RPC; vale para as "versão 1" também)
function caixaClassificar(tx, c) {
  const msg = tx?.transaction?.message, m = tx?.meta;
  if (!msg || !m) return null;
  const ks = (msg.accountKeys || []).map(k => (typeof k === 'string' ? k : k.pubkey));
  const iW = ks.indexOf(c.carteira), iC = ks.indexOf(c.conta);
  const pre = m.preTokenBalances || [], pos = m.postTokenBalances || [];
  const tok = (l, i, mint) => Number(l.find(b => b.accountIndex === i && b.mint === mint)?.uiTokenAmount?.amount || 0);
  const usdt = iC >= 0 ? (tok(pos, iC, USDT_MINT) - tok(pre, iC, USDT_MINT)) / 1e6 : 0;
  const temSaldo = iC >= 0 && pos.some(b => b.accountIndex === iC && b.mint === USDT_MINT);
  const sol = iW >= 0 ? (m.postBalances[iW] - m.preBalances[iW] + (ks[0] === c.carteira ? m.fee : 0)) / 1e9 : 0; // sem a taxa da rede
  const ixs = [...(msg.instructions || []), ...(m.innerInstructions || []).flatMap(x => x.instructions || [])];
  const memo = (msg.instructions || []).some(i => i.program === 'spl-memo' && UUID_RE.test(String(i.parsed ?? '')));
  const ganhouToken = pos.some(b => b.owner === c.carteira && b.mint !== USDT_MINT && tok(pos, b.accountIndex, b.mint) > tok(pre, b.accountIndex, b.mint));
  const para = [...new Set(pos.filter(b => b.mint === USDT_MINT && b.accountIndex !== iC && tok(pos, b.accountIndex, USDT_MINT) > tok(pre, b.accountIndex, USDT_MINT))
    .map(b => b.owner).filter(o => B58.test(o || '')))].join(', ');
  // Mexeram nas permissões da conta de USDT: delegado (approve), novo dono (setAuthority), conta fechada ou congelada
  const perm = [...new Set(ixs.filter(i => i.program === 'spl-token' && /^(approve|approveChecked|setAuthority|closeAccount|freezeAccount)$/.test(i.parsed?.type || '')
    && [i.parsed.info?.account, i.parsed.info?.source].includes(c.conta)).map(i => i.parsed.type))].join(', ');
  const k = { em: (tx.blockTime || 0) * 1000, usdt: r2(Math.abs(usdt)), saldoUsdt: temSaldo ? tok(pos, iC, USDT_MINT) / 1e6 : null, perm };
  const quem = sinal => ks.filter((x, j) => x !== c.carteira && Math.sign(m.postBalances[j] - m.preBalances[j]) === sinal).join(', ');
  if (usdt > 0) k.tipo = 'recolha';
  else if (usdt < 0 && (sol > 0.01 || ganhouToken)) Object.assign(k, { tipo: 'troca', sol: Math.round(sol * 1e4) / 1e4 });
  else if (usdt < 0) Object.assign(k, { tipo: memo ? 'saque' : 'manual', para });
  else if (Math.abs(sol) >= 0.05) Object.assign(k, { tipo: 'sol', sol: Math.round(sol * 1e4) / 1e4, para: quem(sol < 0 ? 1 : -1) });
  else k.tipo = 'nada'; // poeira (o spam de 1 lamport), taxas, conta de token nova
  return k;
}

function caixaContar(c, k, sig, novos) {
  const d = (c.dias[caixaDia(k.em)] ||= [0, 0, 0, 0, 0, 0, 0, null, 0]);
  if (k.saldoUsdt != null && k.em >= (d[8] || 0)) { d[7] = r2(k.saldoUsdt); d[8] = k.em; }
  const hora = Math.floor(k.em / 3600e3) * 3600;
  let h = c.horas.find(x => x[0] === hora);
  if (!h && (k.tipo === 'recolha' || k.tipo === 'saque')) c.horas.push(h = [hora, 0, 0, 0, 0]);
  const ev = extra => { const e = { em: k.em, tipo: k.tipo, ...extra, sig }; c.eventos.push(e); novos.push(e); };
  if (k.tipo === 'recolha') {
    d[0] = r2(d[0] + k.usdt); d[1]++; h[1]++; h[2] = r2(h[2] + k.usdt);
    c.ultimaRecolha = Math.max(c.ultimaRecolha || 0, k.em);
  } else if (k.tipo === 'saque') {
    d[2] = r2(d[2] + k.usdt); d[3]++; h[3]++; h[4] = r2(h[4] + k.usdt);
    c.ultimoSaque = Math.max(c.ultimoSaque || 0, k.em);
    if (c.maiores.length < 15 || k.usdt > c.maiores.at(-1).usdt) { c.maiores.push({ em: k.em, usdt: k.usdt, para: k.para, sig }); c.maiores.sort((a, b) => b.usdt - a.usdt).splice(15); }
    if (k.usdt >= CAIXA_LIM.saqueGrande) novos.push({ em: k.em, tipo: 'saqueGrande', usdt: k.usdt, para: k.para, sig });
  } else if (k.tipo === 'troca') { d[6] = r2(d[6] + k.usdt); ev({ usdt: k.usdt, sol: k.sol }); }
  else if (k.tipo === 'manual') { d[4] = r2(d[4] + k.usdt); d[5]++; ev({ usdt: k.usdt, para: k.para }); }
  else if (k.tipo === 'sol') ev({ sol: k.sol, para: k.para });
  if (k.perm) { const e = { em: k.em, tipo: 'permissao', perm: k.perm, sig }; c.eventos.push(e); novos.push(e); }
}

// Lê as transações da fila, na ordem. A que a RPC ainda não tem volta na próxima verificação (até 3 vezes)
async function caixaLerFila(c, novos, tentativas) {
  for (let n = 0; c.fila.length && n < CAIXA_POR_VEZ; n++) {
    const sig = c.fila[0];
    const tx = await caixaRpc('getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized' }]);
    c.fila.shift();
    if (!tx) c.adiadas.push([sig, (tentativas.get(sig) || 0) + 1]);
    else {
      const k = caixaClassificar(tx, c);
      if (k) caixaContar(c, k, sig, novos);
      c.lidas.push([sig.slice(0, 24), Date.now()]);
    }
    if (CAIXA_ESPACO) await espera(CAIXA_ESPACO);
  }
}

function caixaPodar(c) {
  const agora = Date.now();
  c.pontos = c.pontos.filter(p => p[0] >= agora - 8 * 864e5);
  c.horas = c.horas.filter(h => h[0] * 1000 >= agora - 16 * 864e5);
  c.lidas = c.lidas.filter(x => x[1] >= agora - 2 * 864e5);
  if (c.eventos.length > 500) c.eventos.splice(0, c.eventos.length - 500);
  if (c.alertas.length > 200) c.alertas.splice(0, c.alertas.length - 200);
}

// Os números de agora, para os alarmes e para a janela
function caixaResumo(c) {
  const agora = Date.now(), DIA = 864e5;
  const ev24 = tipo => c.eventos.filter(e => e.tipo === tipo && e.em > agora - DIA);
  const soma = l => r2(l.reduce((s, e) => s + (e.usdt || 0), 0));
  const somaH = (l, i) => l.reduce((s, h) => s + h[i], 0);
  const h24 = c.horas.filter(h => h[0] * 1000 > agora - DIA);
  const hAntes = c.horas.filter(h => h[0] * 1000 <= agora - DIA && h[0] * 1000 > agora - 15 * DIA);
  const diasAntes = hAntes.length ? Math.min(14, (agora - DIA - Math.min(...hAntes.map(h => h[0] * 1000))) / DIA) : 0;
  const usdt = c.saldo?.usdt ?? null;
  const fins = Object.values(c.dias).filter(d => d[7] != null);
  // O maior caixa desde um momento: pelas leituras de cada verificação e pelo fim de cada dia
  const maior = desde => Math.max(usdt ?? 0, ...c.pontos.filter(p => p[0] >= desde).map(p => p[1]), ...fins.filter(d => d[8] >= desde).map(d => d[7]));
  // O caixa num momento do passado: a última leitura até 3 h antes dele
  const em = ms => { let v = null; for (const p of c.pontos) if (p[0] <= ms && p[0] >= ms - 3 * 3600e3) v = p[1]; return v; };
  const max24 = maior(agora - DIA), max7 = maior(agora - 7 * DIA), v24 = em(agora - DIA), v7 = em(agora - 7 * DIA);
  const man = ev24('manual');
  return {
    usdt, sol: c.saldo?.sol ?? null, saldoEm: c.saldo?.em ?? 0,
    manual24: soma(man), nManual24: man.length, maiorManual24: Math.max(0, ...man.map(e => e.usdt)),
    trocas24: soma(ev24('troca')), perm24: ev24('permissao').map(e => e.em),
    nSaq24: somaH(h24, 3), saq24: r2(somaH(h24, 4)), nRec24: somaH(h24, 1), rec24: r2(somaH(h24, 2)),
    media14: diasAntes >= 3 ? somaH(hAntes, 3) / diasAntes : null,
    max24, max7, queda24: max24 >= 5000 && usdt != null ? 1 - usdt / max24 : 0, queda7: max7 >= 5000 && usdt != null ? 1 - usdt / max7 : 0,
    var24: v24 && usdt != null ? usdt / v24 - 1 : null, var7: v7 && usdt != null ? usdt / v7 - 1 : null,
    caindo: v24 != null && usdt != null && usdt < v24,
    semRecolhaH: c.ultimaRecolha ? (agora - c.ultimaRecolha) / 3600e3 : null,
    semSaqueH: c.ultimoSaque ? (agora - c.ultimoSaque) / 3600e3 : null,
    saqueGrande24: c.maiores.filter(x => x.usdt >= CAIXA_LIM.saqueGrande && x.em > agora - DIA).length,
    // Tudo lido e a última leitura deu certo: só assim valem os alarmes de contagem e de tempo
    completo: !c.fila.length && !c.erro && !!c.verificadoEm
  };
}

function caixaRegras(c, R = caixaResumo(c)) {
  const L = CAIXA_LIM, regras = [];
  const add = (id, nome, valor, limite, nivel) => regras.push({ id, nome, valor, limite, nivel: nivel || null });
  add('manual', 'Saída que não é saque', R.nManual24 ? `${caixaUsd(R.manual24)} em 24 h (${R.nManual24})` : 'nenhuma em 24 h',
    `aviso a partir de ${caixaUsd(L.manual)}; alarme com ${caixaUsd(L.manual24)} em 24 h`,
    R.manual24 >= L.manual24 ? 'vermelho' : R.maiorManual24 >= L.manual ? 'amarelo' : null);
  add('trocas24', 'Trocas por SOL ou outro token', R.trocas24 ? `${caixaUsd(R.trocas24)} em 24 h` : 'nenhuma em 24 h', `alarme acima de ${caixaUsd(L.trocas24)} em 24 h`,
    R.trocas24 > L.trocas24 ? 'vermelho' : null);
  add('queda', 'Queda do caixa', R.usdt == null ? 'sem leitura ainda' : `${caixaPct(Math.max(0, R.queda24))} abaixo do maior de 24 h · ${caixaPct(Math.max(0, R.queda7))} do de 7 dias`,
    `alarme com ${caixaPct(L.queda24)} em 24 h ou ${caixaPct(L.queda7)} em 7 dias`, R.queda24 >= L.queda24 || R.queda7 >= L.queda7 ? 'vermelho' : null);
  add('corrida', 'Corrida de saques', `${R.nSaq24} saques em 24 h${R.media14 == null ? '' : ` (média de ${Math.round(R.media14)} por dia)`}`, `${L.corrida}× a média, com o caixa caindo`,
    R.completo && R.media14 != null && R.nSaq24 >= L.corridaMin && R.nSaq24 > L.corrida * R.media14 && R.caindo ? 'laranja' : null);
  add('semRecolha', 'Recolha dos depósitos', R.semRecolhaH == null ? 'sem dado' : `a última há ${caixaHoras(R.semRecolhaH)}`, `aviso com ${L.semRecolhaH} h sem nenhuma`,
    R.completo && R.semRecolhaH > L.semRecolhaH ? 'amarelo' : null);
  add('semSaque', 'Saques sendo pagos', R.semSaqueH == null ? 'sem dado' : `o último há ${caixaHoras(R.semSaqueH)}`, `aviso com ${L.semSaqueH} h sem nenhum`,
    R.completo && R.semSaqueH > L.semSaqueH ? 'laranja' : null);
  add('sol', 'SOL para as taxas da rede', R.sol == null ? 'sem leitura ainda' : `${R.sol.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} SOL`, `aviso abaixo de ${L.sol} SOL`,
    R.sol != null && R.sol < L.sol ? 'amarelo' : null);
  add('saqueGrande', 'Saque grande', c.maiores[0] ? `o maior já pago: ${caixaUsd(c.maiores[0].usdt)}, ${caixaQuando(c.maiores[0].em)}` : 'sem dado',
    `aviso a partir de ${caixaUsd(L.saqueGrande)}`, R.saqueGrande24 ? 'amarelo' : null);
  add('permissao', 'Permissões da conta de USDT', R.perm24.length ? `mudou ${caixaQuando(R.perm24.at(-1))}` : 'sem mudança', 'qualquer mudança', R.perm24.length ? 'vermelho' : null);
  const p = c.painel, outra = !!p?.carteira && p.carteira !== c.carteira;
  add('carteira', 'Carteira no painel do jogo', !p ? 'sem leitura ainda (a Conta 1 confere de hora em hora)' : outra ? `OUTRA: ${caixaCurto(p.carteira)}` : `a mesma (conferida ${caixaQuando(p.em)})`,
    'outra carteira', outra ? 'laranja' : null);
  return regras;
}

// Os alarmes que valem enquanto durar a situação (queda, corrida, pausas, SOL, carteira trocada)
function caixaAlarmesEstado(c) {
  const R = caixaResumo(c), out = [];
  for (const r of (caixaRegrasUlt = caixaRegras(c, R))) {
    if (!r.nivel || !CAIXA_DE_ESTADO.includes(r.id)) continue;
    if (r.id === 'queda') {
      if (R.queda24 >= CAIXA_LIM.queda24) out.push([r.nivel, 'queda24', `O caixa caiu ${caixaPct(R.queda24)} em 24 h: de ${caixaUsd(R.max24)} para ${caixaUsd(R.usdt)}.`]);
      else out.push([r.nivel, 'queda7', `O caixa caiu ${caixaPct(R.queda7)} em 7 dias: de ${caixaUsd(R.max7)} para ${caixaUsd(R.usdt)}.`]);
    } else if (r.id === 'corrida') out.push([r.nivel, 'corrida', `Corrida de saques: ${R.nSaq24} em 24 h (${caixaUsd(R.saq24)}), ${(R.nSaq24 / R.media14).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}× a média, e o caixa caindo.`]);
    else if (r.id === 'semRecolha') out.push([r.nivel, 'semRecolha', `Nenhuma recolha de depósito há ${caixaHoras(R.semRecolhaH)}.`]);
    else if (r.id === 'semSaque') out.push([r.nivel, 'semSaque', `Nenhum saque pago há ${caixaHoras(R.semSaqueH)}.`]);
    else if (r.id === 'sol') out.push([r.nivel, 'sol', `A carteira está com só ${R.sol.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} SOL para as taxas da rede.`]);
    else if (r.id === 'carteira') out.push([r.nivel, 'carteira', `O painel de Gemas do jogo agora mostra outra carteira do projeto (${caixaCurto(c.painel.carteira)}). O monitor continua lendo a de antes.`]);
  }
  return out;
}

// Os alarmes das transações que acabaram de ser lidas
function caixaAlarmesEventos(c, novos) {
  const out = [], DIA = 864e5, deAgora = new Set(novos), lidos = { manual: [], troca: [] };
  // A soma das 24 h até este evento: os de antes desta leitura e, desta, só os que vieram antes dele (dois no mesmo
  // segundo não se somam fora de ordem)
  const somaAte = e => {
    const s = [...c.eventos.filter(x => x.tipo === e.tipo && !deAgora.has(x)), ...lidos[e.tipo]].filter(x => x.em > e.em - DIA).reduce((t, x) => t + x.usdt, 0);
    lidos[e.tipo].push(e);
    return s + e.usdt;
  };
  for (const e of novos) {
    const q = caixaQuando(e.em), para = e.para ? ` para ${caixaCurto(e.para)}` : '';
    if (e.tipo === 'manual') {
      const s = somaAte(e);
      if (s >= CAIXA_LIM.manual24) out.push(['vermelho', 'manual24', `Saíram ${caixaUsd(s)} do caixa sem ser saque em 24 h. A última, de ${caixaUsd(e.usdt)}, ${q}${para}.`, e.sig, true]);
      else if (e.usdt >= CAIXA_LIM.manual) out.push(['amarelo', 'manual', `Saída manual de ${caixaUsd(e.usdt)}, sem número de pedido de saque, ${q}${para}.`, e.sig, true]);
    } else if (e.tipo === 'troca') {
      const s = somaAte(e);
      if (s > CAIXA_LIM.trocas24) out.push(['vermelho', 'trocas24', `Trocas de USDT por SOL ou outro token somam ${caixaUsd(s)} em 24 h. A última, de ${caixaUsd(e.usdt)}, ${q}.`, e.sig, true]);
    } else if (e.tipo === 'permissao') {
      out.push(['vermelho', 'permissao', `Mudaram a permissão da conta de USDT do caixa (${e.perm}) ${q}.`, e.sig, true]);
    } else if (e.tipo === 'sol' && e.sol <= -CAIXA_LIM.solSaida) {
      out.push(['amarelo', 'solSaida', `Saíram ${(-e.sol).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} SOL da carteira, sem ser taxa, ${q}${para}.`, e.sig, true]);
    } else if (e.tipo === 'saqueGrande') {
      out.push(['amarelo', 'saqueGrande', `Saque grande: ${caixaUsd(e.usdt)} ${q}${para}.`, e.sig, true]);
    }
  }
  return out;
}

// Registra os alarmes e avisa no Windows (um aviso só por vez, com até 3 linhas). O alarme de estado só volta a ser
// registrado depois da espera dele; o de evento fica sempre no registro, mesmo sem aviso novo no Windows.
function caixaAlertar(c, lista) {
  const agora = Date.now(), avisar = [];
  for (const [nivel, regra, txt, sig, deEvento] of lista) {
    const livre = agora - (c.avisados[regra] || 0) >= (CAIXA_ESPERA_H[regra] ?? 6) * 3600e3;
    if (!livre && !deEvento) continue;
    c.alertas.push({ em: agora, nivel, regra, txt, ...(sig ? { sig } : {}) });
    appLog(`caixa: ALARME ${nivel}: ${txt}`);
    if (livre) { c.avisados[regra] = agora; avisar.push({ nivel, txt }); }
  }
  if (!avisar.length || cfg.caixa?.avisos === false || !Notification.isSupported()) return;
  avisar.sort((a, b) => CAIXA_NIVEL[b.nivel] - CAIXA_NIVEL[a.nivel]);
  const ic = { vermelho: '🔴', laranja: '🟠', amarelo: '🟡' }[avisar[0].nivel];
  const n = new Notification({ title: `${ic} Caixa do projeto${avisar.length > 1 ? ` (${avisar.length} avisos)` : ''}`, body: avisar.slice(0, 3).map(a => a.txt).join('\n') });
  dcAviso('caixa', n.title, n.body);
  n.on('click', () => abrirCaixa());
  n.show();
}

function caixaAgendar(ms) {
  clearTimeout(caixaTimer);
  caixaProxima = Date.now() + ms;
  caixaTimer = setTimeout(() => caixaVerificar(), ms);
}

async function caixaVerificar(motivo = 'agendado') {
  if (caixaVerificando) return;
  const c = caixaLer();
  if (cfg.caixa?.ligado === false && motivo === 'agendado') return caixaAgendar(CAIXA_MS);
  caixaVerificando = true;
  caixaEnviar();
  const novos = [];
  try {
    const tentativas = new Map(c.adiadas);
    c.adiadas = [];
    for (const [sig, n] of [...tentativas].reverse()) {
      if (n < 3) c.fila.unshift(sig);
      else appLog(`caixa: a rede Solana não devolveu a transação ${sig.slice(0, 12)}… em 3 tentativas; ficou de fora`);
    }
    // 1. As assinaturas novas da conta de USDT (todo movimento de USDT) e da carteira (o SOL e o resto). A marca de
    //    cada lista só anda depois de as duas chegarem, para nada ficar para trás se a segunda falhar
    const listas = [];
    for (const k of ['conta', 'carteira']) listas.push([k, await caixaAssinaturas(c[k], c.cursor[k])]);
    const ja = new Set([...c.fila.map(s => s.slice(0, 24)), ...c.lidas.map(x => x[0])]), novas = [];
    for (const [k, l] of listas) {
      if (l.length) c.cursor[k] = l[0].signature;
      for (const s of l) if (!s.err && !ja.has(s.signature.slice(0, 24))) { ja.add(s.signature.slice(0, 24)); novas.push(s); }
    }
    c.fila.push(...novas.sort((a, b) => a.slot - b.slot).map(s => s.signature));
    // 2. As transações, na ordem; as que não couberem nesta vez ficam para a próxima
    await caixaLerFila(c, novos, tentativas);
    // 3. O saldo de agora
    const sol = await caixaRpc('getBalance', [c.carteira, { commitment: 'finalized' }]);
    const usdt = await caixaRpc('getTokenAccountBalance', [c.conta, { commitment: 'finalized' }]);
    const u = Number(usdt?.value?.amount), s = Number(sol?.value);
    if (!Number.isFinite(u) || !Number.isFinite(s)) throw new Error('a rede Solana não devolveu o saldo');
    c.saldo = { usdt: r2(u / 1e6), sol: Math.round(s / 1e5) / 1e4, em: Date.now() };
    c.pontos.push([c.saldo.em, c.saldo.usdt, c.saldo.sol]);
    c.erro = '';
    c.verificadoEm = Date.now();
    if (caixaErroLog) appLog('caixa: a leitura da rede Solana voltou ao normal');
    caixaErroLog = '';
    if (c.fila.length) appLog(`caixa: ${c.fila.length} transações ainda na fila (lidas ${CAIXA_POR_VEZ} por vez)`);
  } catch (e) {
    c.erro = e.message;
    if (e.message !== caixaErroLog) appLog(`caixa: ${e.message}`);
    caixaErroLog = e.message;
  } finally {
    caixaPodar(c);
    caixaAlertar(c, [...caixaAlarmesEventos(c, novos), ...(c.erro ? [] : caixaAlarmesEstado(c))]);
    caixaGravar();
    caixaVerificando = false;
    // Com fila (o app ficou fechado um tempo), volta em 2 min; senão, em 10
    caixaAgendar(c.fila.length && !c.erro ? CAIXA_MS / 5 : CAIXA_MS);
    caixaEnviar();
    pushState();
  }
}

// O painel público do caixa, como o jogo mostra na tela de depósito e de saque. Pedido pela Conta 1, pelo socket do
// próprio jogo. A resposta também passa pela tela do jogo (`aoReceberOrbs`), que atualiza o saldo de gemas e redesenha
// o depósito, o saque ou a loja se um deles estiver aberto. Por isso, com um deles aberto, não pede. Volta para o app
// só o bloco `caixa` (números públicos); o saldo, o extrato e o endereço de depósito da conta ficam na página.
const CAIXA_PAINEL_JS = `new Promise(res => {
  const s = window.__pkmSock;
  if (!s || s.readyState !== 1 || !window.__pkmEnviar) return res({ erro: 'sem conexão com o jogo' });
  if (document.querySelector('#orbs-corpo')?.offsetParent || document.querySelector('.loja-filtros')?.offsetParent) return res({ erro: 'a tela de gemas ou a loja estava aberta' });
  const fim = setTimeout(() => { s.removeEventListener('message', f); res({ erro: 'o jogo não respondeu' }); }, 12000);
  function f(ev) {
    if (typeof ev.data !== 'string' || ev.data.indexOf('"t":"orbs"') < 0) return;
    try {
      const m = JSON.parse(ev.data);
      if (m.t !== 'orbs') return;
      clearTimeout(fim); s.removeEventListener('message', f); res({ caixa: m.caixa || null });
    } catch {}
  }
  s.addEventListener('message', f);
  if (!window.__pkmEnviar({ t: 'orbs.painel' })) { clearTimeout(fim); s.removeEventListener('message', f); res({ erro: 'sem conexão com o jogo' }); }
})`;
async function caixaPainel() {
  clearTimeout(caixaTimerPainel);
  let prox = CAIXA_PAINEL_MS;
  try {
    const wc = views[PRECO_CONTA]?.webContents;
    if (cfg.caixa?.ligado === false || !wc || wc.isDestroyed() || wc.isLoading()) return;
    const c = caixaLer();
    const r = await wc.executeJavaScript(CAIXA_PAINEL_JS).catch(e => ({ erro: e.message }));
    const x = r?.caixa;
    if (!x || typeof x !== 'object') { c.painelErro = r?.erro || 'o jogo não respondeu'; prox = CAIXA_PAINEL_MS / 6; return caixaEnviar(); }
    const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : r2(Number(v)));
    const cart = String(x.carteira ?? '');
    c.painel = {
      em: Date.now(), carteira: B58.test(cart) ? cart : '', arrecadado: num(x.arrecadadoUsdt), sacado: num(x.sacadoUsdt), taxas: num(x.taxasMercadoUsdt),
      taxasUsadas: num(x.taxasUsadasUsdt), emCaixa: num(x.emCaixaUsdt), aguardando: num(x.aguardandoRecolhaUsdt)
    };
    c.painelErro = '';
    caixaAlertar(c, caixaAlarmesEstado(c).filter(a => a[1] === 'carteira'));
    if (!caixaVerificando) caixaGravar(); // no meio de uma verificação, quem grava é ela, no fim
    caixaEnviar();
    pushState();
  } finally {
    caixaTimerPainel = setTimeout(caixaPainel, prox);
  }
}

// A cor do 🏦 na barra: o pior aviso que ainda não foi visto na janela, ou um alarme de estado que continua valendo
function caixaNivelBarra() {
  if (!caixa || cfg.caixa?.ligado === false) return '';
  const visto = cfg.caixa?.vistoEm || 0;
  let n = 0;
  for (const a of caixa.alertas) if (a.em > visto) n = Math.max(n, CAIXA_NIVEL[a.nivel] || 0);
  for (const r of caixaRegrasUlt) if (r.nivel && CAIXA_DE_ESTADO.includes(r.id)) n = Math.max(n, CAIXA_NIVEL[r.nivel] || 0);
  return ['', 'amarelo', 'laranja', 'vermelho'][n];
}

function caixaEnviar() {
  if (!caixaWin || caixaWin.isDestroyed()) return;
  const c = caixaLer(), R = caixaResumo(c);
  caixaWin.webContents.send('cxstate', {
    ligado: cfg.caixa?.ligado !== false, avisos: cfg.caixa?.avisos !== false,
    lendo: caixaVerificando, verificadoEm: c.verificadoEm || 0, proximaEm: caixaProxima, erro: c.erro || '', fila: c.fila.length,
    carteira: c.carteira, conta: c.conta, origem: c.origem || '', lim: CAIXA_LIM,
    resumo: R, regras: caixaRegras(c, R), ultimaRecolha: c.ultimaRecolha || 0, ultimoSaque: c.ultimoSaque || 0,
    dias: Object.entries(c.dias).sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => [d, ...v.slice(0, 8)]),
    eventos: c.eventos.slice(-60).reverse(),
    maiores: c.maiores.slice(0, 10),
    alertas: c.alertas.slice(-50).reverse(),
    painel: c.painel || null, painelErro: c.painelErro || '',
    visto: cfg.caixa?.vistoEm || 0
  });
}

function caixaVisto() {
  (cfg.caixa ??= {}).vistoEm = Date.now();
  saveCfg();
  pushState();
}
function abrirCaixa() {
  if (caixaWin && !caixaWin.isDestroyed()) { if (caixaWin.isMinimized()) caixaWin.restore(); caixaWin.focus(); return caixaVisto(); }
  caixaWin = new BrowserWindow({
    width: 1040, height: 920, parent: win, autoHideMenuBar: true, backgroundColor: '#0f1019',
    title: 'Caixa do projeto',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  caixaWin.on('page-title-updated', e => e.preventDefault());
  caixaWin.loadFile(path.join(__dirname, 'caixa.html'));
  caixaWin.webContents.on('did-finish-load', caixaEnviar);
  caixaWin.on('focus', caixaVisto);
  caixaWin.on('closed', () => { caixaWin = null; });
  caixaVisto();
}
// Só no teste isolado (PKM_CAIXA_TESTE): o roteiro do teste chama a verificação e o painel quando quer
if (CAIXA_TESTE) global.__pkmCaixa = { verificar: caixaVerificar, painel: caixaPainel, ocupado: () => caixaVerificando, dados: () => caixa };

const twAutos = Array.from({ length: 4 }, () => ({ ultima: null, abertas: [], noAr: 0, erro: '', pontos: {} })); // por conta
const twAuto = twAutos[TW_AUTO_CONTA]; // a da Conta 1, com o que é só dela (próxima conferência)
const KICK_MAX = 2; // lives da Kick que a verificação mantém abertas (a Kick só pontua 2 por vez)
// Live da Kick travada (21/11/2026, pedido do usuário): aberta pelo app, no ar, e sem ganhar ponto. No log de 13 a 21/11
// a axt ficou 4 h 30 parada em 1130 e a tftoddy 1 h 30 em 730, ocupando uma das 2 vagas, enquanto a outra rendia os
// ~100/h de sempre. Na Twitch o app confere se o vídeo toca; na Kick, quem diz é o saldo. Então: 20 min sem ganhar,
// recarrega a live; mais 20 min sem ganhar depois disso, ela sai da vaga por 1 h e entra a próxima com mais pontos. Se
// voltar e travar de novo (a axt, em 16/11, travou a manhã toda), fica fora o dobro: 2 h, 4 h, até 6 h. Ganhou, zera.
// (Isso também tira a live sem pontos ligados, que fica no 0 para sempre.) Saldo que cai é resgate: conta de novo.
const KK_PARADA_MS = 20 * 60e3, KK_FORA_MS = 60 * 60e3, KK_FORA_MAX_MS = 6 * 3600e3;
const kkVezesConta = [{}, {}, {}, {}]; // por conta: slug -> quantas vezes seguidas saiu da vaga sem render
const kkVigiaConta = [{}, {}, {}, {}]; // por conta: slug -> { n, desde, recarregou } enquanto aberta; { foraAte } quando tirada da vaga
function kkConferirTravadas(i, abertas, pontos, agora = Date.now()) {
  const kkVezes = kkVezesConta[i], kkVigia = kkVigiaConta[i];
  const recarregar = [], tirar = [];
  for (const s of abertas) {
    const n = pontos[s];
    if (!Number.isFinite(n)) continue;
    const e = kkVigia[s];
    if (!e || e.n === undefined || n !== e.n) {
      if (e?.n !== undefined && n > e.n) delete kkVezes[s];
      kkVigia[s] = { n, desde: agora, recarregou: 0 };
      continue;
    }
    if (!e.recarregou) {
      if (agora - e.desde >= KK_PARADA_MS) { e.recarregou = agora; recarregar.push(s); }
    } else if (agora - e.recarregou >= KK_PARADA_MS) {
      kkVezes[s] = (kkVezes[s] ?? 0) + 1;
      kkVigia[s] = { foraAte: agora + Math.min(KK_FORA_MAX_MS, KK_FORA_MS * 2 ** (kkVezes[s] - 1)) };
      tirar.push(s);
    }
  }
  // A que fechou (saiu do ar ou perdeu a vaga) começa do zero quando abrir de novo; a tirada espera a 1 h dela
  for (const s of Object.keys(kkVigia)) {
    const e = kkVigia[s];
    if (e.foraAte ? e.foraAte <= agora : !abertas.includes(s)) delete kkVigia[s];
  }
  const fora = new Set(Object.keys(kkVigia).filter(s => kkVigia[s].foraAte > agora));
  return { recarregar, tirar, fora };
}
// Lives da Twitch com vídeo ao mesmo tempo, POR CONTA. Até 19/12/2026 eram 2 somando as 4 contas (dizia-se que a Twitch conta 2
// por rede). Nesse dia, com 3 abertas em duas contas (Conta 1 em rodil e faturetosl, Conta 2 em rodil), as três deram o baú a
// cada 15 min, das 22:06 às 22:28: o limite é por login.
const TW_MAX = 2;

// Pontos do canal na Twitch: lidos na própria página da live aberta, no número que fica junto do chat. O que ela
// escreve depende do idioma ("1,2 mil", "1.2K", "1.234"). Da live que não está aberta fica o último visto.
// E o número é animado: enquanto troca, o valor velho e o novo ficam lado a lado no elemento, e na janela escondida a
// animação não termina ("0" e "3,2 mil" viram "03,2 mil", medido em 04/11/2026). Vale o último número, sem o zero da frente.
function twPontosDoTexto(s) {
  const m = /(\d{1,3}(?:[.,]\d{1,3})*)\s*(mil|k|mi|m)?\D*$/i.exec(String(s ?? ''));
  if (!m) return null;
  const num = m[1].replace(/^0+(?=\d)/, ''), suf = (m[2] ?? '').toLowerCase(), mult = suf === 'mil' || suf === 'k' ? 1e3 : suf ? 1e6 : 1;
  const n = mult > 1 ? Number(num.replace(',', '.')) : Number(num.replace(/[.,]/g, ''));
  return Number.isFinite(n) ? { n: Math.round(n * mult), txt: m[2] ? `${num} ${m[2]}` : num } : null;
}
const TW_ESTADO_JS = `(() => {
  const v = document.querySelector('video');
  const p = document.querySelector('[data-test-selector="copo-balance-string"]') || document.querySelector('[data-test-selector="balance-string"]') || document.querySelector('.community-points-summary button');
  const aviso = document.querySelector('[data-a-target="content-classification-gate-overlay-start-watching-button"], [data-a-target="player-overlay-mature-accept"]');
  const codec = /codecs="?([a-z0-9]+)/i.exec((window.__pkmCodecs || []).filter(t => /^video/i.test(t)).at(-1) || '')?.[1] || '';
  const tocando = !!v && !v.paused && v.readyState >= 2;
  // Parada: o que está na tela, para o registro dizer a causa
  const tela = tocando ? '' : [location.pathname, v ? (v.paused ? 'vídeo em pausa' : 'vídeo sem imagem') : 'sem player', document.querySelector('[data-a-target="player-overlay-content-gate"], .content-overlay-gate__content, [data-test-selector="content-overlay-gate__text"]')?.textContent?.trim().slice(0, 90)].filter(Boolean).join(', ');
  return { tocando, altura: v?.videoHeight ?? 0, pontos: p?.textContent ?? null, aviso: !!aviso, codec, tela };
})()`;
// O formato do vídeo (AV1 e HEVC recusados, `__pkmCodecs`): ver twitch-preload.js
async function twLivesEstado(i) {
  const out = {};
  for (const c of cfg.twitch.canais[i]) {
    const v = twViews[i].get(canalId(c));
    if (c.plat !== 'twitch' || !c.video || !v || v.webContents.isDestroyed()) continue;
    const e = await sniperJs(v.webContents, TW_ESTADO_JS);
    if (e) out[c.login] = e;
  }
  return out;
}
// Os saldos da Twitch são de cada login: os da Conta 1 ficam onde sempre ficaram, os das outras em `porConta`
const twSaldos = i => (i === TW_AUTO_CONTA ? cfg.twitch : ((cfg.twitch.porConta ??= {})[i] ??= {}));
function twGuardarPontos(i, login, txt) {
  const p = twPontosDoTexto(txt);
  if (!p) return false;
  const tw = twSaldos(i);
  (tw.pontos ??= {})[login] = p.n;
  (tw.pontosTxt ??= {})[login] = p.txt;
  (tw.pontosEm ??= {})[login] = Date.now();
  return true;
}

// ---- Os pontos na tela do próprio jogo (pedido do usuário em 04/11/2026: "minha pontuação de cada canal nessa tela")
// Em cada conta (até 19/12/2026, só na Conta 1), um número ao lado de cada canal das telas Bônus Twitch e Bônus Kick. Só mexe na tela, nesta máquina: o jogo
// não fica sabendo. O jogo remonta a lista a cada mudança no bloco (a contagem de espectadores anda sozinha), daí o vigia,
// que repõe o número antes de a tela ser desenhada. E fechar só esconde o modal: #tw-corpo continua no documento até a
// próxima abertura, por isso quem diz se a tela está à vista é o .hidden do #modal.
// O canal que não está com vídeo tem o saldo lido na página do chat, que mostra os pontos e não abre vídeo (não ocupa as 2
// vagas da Twitch): um por vez, e de novo só depois de 6 h. O que está com vídeo é lido na própria página, a cada
// conferência e ao abrir a tela.
const TELA_PONTOS_SCRIPT = `(() => {
  if (window.__pkmTelaPontos) return;
  let d = { tw: {}, em: {}, kk: {} }, aVista = null;
  const vigiadas = new WeakSet();
  const vigiar = el => { if (el && !vigiadas.has(el)) { vigiadas.add(el); new MutationObserver(pintar).observe(el, { childList: true }); } };
  function chip(a, txt, em) {
    let el = a.querySelector('.pkm-pontos');
    if (txt == null) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('span');
      el.className = 'pkm-pontos';
      el.style.cssText = 'flex:none;padding:2px 8px;border-radius:999px;background:#0000004d;color:#fff;font-size:11.5px;white-space:nowrap';
      (a.querySelector('.kk-canal-pontos, .kk-canal-falta') ?? a.querySelector('.tw-canal-nome, .kk-canal-nome'))?.after(el);
      // Com a janela estreita (grade de 4 contas e o painel aberto), a linha quebra em vez de empurrar o modal para o lado
      a.style.flexWrap = 'wrap'; a.style.rowGap = '4px';
    }
    const t = txt + ' pts';
    if (el.textContent !== t) el.textContent = t;
    el.title = em ? 'Seus pontos neste canal, como a Twitch mostra (arredondado), lidos em ' + new Date(em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Seus pontos neste canal';
  }
  const canalDe = a => { try { return decodeURIComponent(new URL(a.href).pathname.split('/')[1] || '').toLowerCase(); } catch { return ''; } };
  function pintar() {
    vigiar(document.getElementById('modal-corpo'));
    const tw = document.getElementById('tw-corpo'), kk = document.getElementById('kk-corpo');
    const v = (tw || kk) && !document.getElementById('modal')?.classList.contains('hidden') ? tw || kk : null;
    if (v && v !== aVista) console.debug('__pkmTelaPontos:' + (tw ? 'tw' : 'kk'));
    aVista = v;
    if (!v) return;
    vigiar(v);
    for (const a of v.querySelectorAll('a.tw-canal, a.kk-canal')) {
      const c = canalDe(a);
      if (tw) chip(a, d.tw[c], d.em[c]); else chip(a, d.kk[c]);
    }
  }
  window.__pkmTelaPontos = x => { d = x; pintar(); };
  setInterval(pintar, 1000);
})();`;
function twTelaEnviar(i) {
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const kk = {};
  for (const [id, n] of Object.entries(twAutos[i].pontos)) if (id.startsWith('kick:')) kk[id.slice(5)] = n.toLocaleString('pt-BR');
  const dados = { tw: twSaldos(i).pontosTxt ?? {}, em: twSaldos(i).pontosEm ?? {}, kk };
  wc.executeJavaScript(`window.__pkmTelaPontos?.(${JSON.stringify(dados)}); 0`).catch(() => {});
}
const TW_SALDO_IDADE = 6 * 3600e3;
// Em 20/12/2026 a Twitch trocou balance-string por copo-balance-string. O botão inteiro junta os Bits na frente ("0" + "3,2 mil"), por isso fica por último
const TW_SALDO_JS = `(document.querySelector('[data-test-selector="copo-balance-string"]') || document.querySelector('[data-test-selector="balance-string"]') || document.querySelector('.community-points-summary button'))?.textContent ?? null`;
// A janela escondida da leitura em curso. Fecha junto com a principal (`win.on('close')`): o app só sai quando não sobra
// nenhuma janela, e com ela aberta ficaria rodando sem ninguém ver.
let twSaldoJanela = null;
// O texto do saldo; null se a página não mostrou número; undefined se o app fechou no meio
async function twSaldoLer(i, login) {
  const w = twSaldoJanela = new BrowserWindow({ show: false, webPreferences: { partition: `persist:conta${i + 1}`, sandbox: true, contextIsolation: true, backgroundThrottling: false, spellcheck: false } });
  w.webContents.setAudioMuted(true);
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.loadURL(`https://www.twitch.tv/popout/${encodeURIComponent(login)}/chat?popout=`).catch(() => {});
  try {
    // Só vale o número que parou de mudar: antes de o saldo chegar, a página pode mostrar um 0 que não é o saldo
    const fim = Date.now() + (VEND_TESTE ? 4000 : 25000);
    let visto = null, desde = 0;
    while (Date.now() < fim && !w.isDestroyed()) {
      const txt = await sniperJs(w.webContents, TW_SALDO_JS, 3000);
      if (txt && /\d/.test(txt)) {
        if (txt !== visto) { visto = txt; desde = Date.now(); } else if (Date.now() - desde >= 1500) return txt;
      }
      await espera(500);
    }
    return w.isDestroyed() ? undefined : visto;
  } finally { if (!w.isDestroyed()) w.destroy(); }
}
// Uma conta por vez (uma janela escondida só); a mesma conta não entra duas vezes na fila
let twSaldosFila = Promise.resolve();
const twSaldosNaFila = new Set();
function twSaldosAtualizar(i) {
  if (twSaldosNaFila.has(i)) return twSaldosFila;
  twSaldosNaFila.add(i);
  return twSaldosFila = twSaldosFila.then(() => twSaldosLer(i)).catch(() => {}).finally(() => twSaldosNaFila.delete(i));
}
async function twSaldosLer(i) {
  const lidos = [], semNumero = [];
  try {
    const wc = views[i]?.webContents;
    if (!wc || wc.isDestroyed() || !await twUsuario(i)) return;
    const tw = await sniperJs(wc, 'window.__pkmTwitch?.tw ?? null');
    const tentou = (twSaldos(i).saldoTentou ??= {});
    for (const o of Array.isArray(tw?.oficiais) ? tw.oficiais : []) {
      const login = minusculo(o.login);
      if (!o.ativo || cfg.twitch.canais[i].some(c => c.plat === 'twitch' && c.login === login && c.video) || Date.now() - (tentou[login] ?? 0) < TW_SALDO_IDADE) continue;
      if (!win || win.isDestroyed()) break;
      const txt = await twSaldoLer(i, login);
      if (txt === undefined) break;
      tentou[login] = Date.now();
      if (twGuardarPontos(i, login, txt)) lidos.push(`${login}=${twSaldos(i).pontosTxt[login]}`); else semNumero.push(login);
      twTelaEnviar(i);
      await espera(VEND_TESTE ? 50 : 2000);
    }
  } finally {
    if (lidos.length || semNumero.length) {
      saveCfg();
      twAutoLog(`Conta ${i + 1}: saldos da Twitch lidos na página do chat: ${lidos.join(', ') || 'nenhum'}${semNumero.length ? `; sem número: ${semNumero.join(', ')}` : ''}`);
    }
  }
}
// A tela do jogo abriu: o que dá para atualizar sem custo vai na hora. Na Kick é um pedido por canal, então no máximo uma
// rodada por minuto, por mais que a pessoa abra e feche a tela.
const kkTelaEm = [0, 0, 0, 0];
async function twTelaAberta(i, qual) {
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed()) return;
  if (qual === 'kk') {
    if (Date.now() - kkTelaEm[i] >= (VEND_TESTE ? 0 : 60000) && await kickLogado(i)) {
      kkTelaEm[i] = Date.now();
      const kk = await sniperJs(wc, 'window.__pkmKick?.kk ?? null');
      const p = await kickPontos(i, (kk?.oficiais ?? []).filter(o => o.ativo).map(o => minusculo(o.slug)));
      for (const [s, n] of Object.entries(p)) twAutos[i].pontos[`kick:${s}`] = n;
      twGanhoAnotar();
    }
  } else {
    for (const [l, e] of Object.entries(await twLivesEstado(i))) twGuardarPontos(i, l, e.pontos);
    twSaldosAtualizar(i).catch(() => {});
  }
  twTelaEnviar(i);
}

// ---- O baú dos pontos do canal na Twitch (pedido do usuário em 04/11/2026: "pode fazer, quero só resgatar os pontos")
// A Twitch dá +50 a cada 15 min de live assistida, mas só para quem clica no baú: sem ele são 120 pontos por hora em cada
// live, com ele 320. Só clica nas lives com vídeo, nunca em quem está só no chat nem nas janelas que leem o saldo, e nunca
// gasta pontos. Liga no 🎁 do painel e vem desligado em instalação nova: os termos da Twitch proíbem meios automáticos de
// forma geral (item xi de "Prohibited Conduct"), então quem decide é cada um. O seletor e o clique são os do BetterTTV.
const TW_BAU_MS = VEND_TESTE ? 300 : 60000;
const TW_BAU_ACHAR = `(() => {
  const el = document.querySelector('.claimable-bonus__icon');
  if (!el) return null;
  const b = el.closest('button') ?? el;
  return b.disabled || (b.getAttribute('class') + ' ' + el.getAttribute('class')).includes('ScCoreButtonDestructive') ? null : b;
})()`;
const TW_BAU_CLICAR_JS = `(() => {
  const b = ${TW_BAU_ACHAR};
  if (!b) return false;
  if (b.click) b.click(); else b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return true;
})()`;
const TW_BAU_TEM_JS = `!!${TW_BAU_ACHAR}`;
const TW_BAU_RESUMO_JS = `(() => {
  const el = document.querySelector('.community-points-summary');
  if (!el) return 'a página não tem o resumo de pontos';
  const c = el.cloneNode(true);
  c.querySelectorAll('svg, img').forEach(x => x.replaceWith('·'));
  return c.outerHTML.slice(0, 1500);
})()`;
let twBauRodando = false, twBauVisto = Date.now(), twBauAnotou = false;
const twBauEspera = new Map(); // "conta:login" -> não tenta antes disto: o clique não fez o baú sumir
// 📈 Pontos ganhos hoje, somados a cada leitura dos saldos (16/12/2026): só a subida conta, a queda é gasto (bônus, baú) e é ignorada.
// Fica no config, então sobrevive a reabrir o app. Na Twitch o saldo vem arredondado ("8,3 mil"), então quedas pequenas são ruído e não mexem na referência.
function twGanhoAnotar() {
  const dia = repHoje();
  let g = cfg.twitch.ganhoDia;
  if (!g || g.dia !== dia) g = cfg.twitch.ganhoDia = { dia, twitch: 0, kick: 0, ult: g?.ult || {} };
  let mudou = false;
  // Todas as contas: a Conta 1 com a chave de sempre, as outras com o número da conta na frente
  const todos = twAutos.flatMap((a, i) => Object.entries(a.pontos).map(([canal, v]) => [i ? `${i}|${canal}` : canal, v, canal.startsWith('kick:')]));
  for (const [id, v, kick] of todos) {
    const n = Number(v);
    if (!Number.isFinite(n)) continue;
    const a = g.ult[id];
    if (a == null) { g.ult[id] = n; mudou = true; continue; }
    if (n > a) { g[kick ? 'kick' : 'twitch'] += n - a; g.ult[id] = n; mudou = true; }
    else if (n < a && (kick || a - n > Math.max(100, a * 0.02))) { g.ult[id] = n; mudou = true; }
  }
  if (mudou) saveCfg();
  return g;
}
const twBauHoje = () => (cfg.twitch.bauDia?.dia === repHoje() ? cfg.twitch.bauDia.n : 0);
async function twBauConferir() {
  if (!cfg.twitch.bau || twBauRodando || cfg.twitch.pausado) return;
  twBauRodando = true;
  try {
    let comVideo = null;
    for (let i = 0; i < TOTAL; i++) for (const c of [...cfg.twitch.canais[i]]) {
      const wc = twViews[i].get(canalId(c))?.webContents, chave = `${i}:${c.login}`;
      if (c.plat !== 'twitch' || !c.video || !wc || wc.isDestroyed()) continue;
      comVideo ??= wc;
      if (Date.now() < (twBauEspera.get(chave) ?? 0) || !await sniperJs(wc, TW_BAU_CLICAR_JS)) continue;
      twBauVisto = Date.now();
      // A resposta passa pelo servidor da Twitch: dá uns segundos para o baú sair da tela
      let sumiu = false;
      for (let k = 0; k < 3 && !sumiu && !wc.isDestroyed(); k++) {
        await espera(VEND_TESTE ? 100 : 2000);
        sumiu = (await sniperJs(wc, TW_BAU_TEM_JS)) === false;
      }
      if (sumiu) {
        cfg.twitch.bauDia = { dia: repHoje(), n: twBauHoje() + 1 };
        saveCfg();
        twAutoLog(`Conta ${i + 1}: baú da Twitch em ${c.login} resgatado (${cfg.twitch.bauDia.n} hoje)`);
        pushTwitchState();
      } else {
        twBauEspera.set(chave, Date.now() + 15 * 60000);
        twAutoLog(`Conta ${i + 1}: baú da Twitch em ${c.login}: cliquei e ele não sumiu; tento de novo em 15 min`);
      }
    }
    // 20 min com vídeo e nenhum baú: a live não está contando ou a Twitch mudou a página. Anota como ela está, uma vez só.
    if (comVideo && !twBauAnotou && Date.now() - twBauVisto > (VEND_TESTE ? 4000 : 20 * 60000)) {
      twBauAnotou = true;
      twAutoLog(`Baú da Twitch: nenhum em 20 min com vídeo aberto. Como está o resumo de pontos: ${await sniperJs(comVideo, TW_BAU_RESUMO_JS)}`);
    }
  } finally { twBauRodando = false; }
}

// ---- ❤ Seguir o streamer (19/12/2026, pedido do dono: "ao abrir uma live, se ela for da lista e não estiver sendo seguida, seguir
// automaticamente"). Vale para os canais oficiais do jogo e os com 📌, com o login de cada conta. Usa o botão da própria página.
// Uma vez confirmado, o canal fica em `seguidos` e não é mexido de novo: quem deixar de seguir à mão não é seguido outra vez.
// Um por conta a cada rodada (1 min), só em página com vídeo aberta há 20 s: antes disso a Twitch pode mostrar "Seguir" num
// canal já seguido. Deu errado: tenta de novo em 30 min, no máximo 3 vezes até reabrir o app.
const twOficiais = new Set(); // ids (login ou kick:slug) da lista do jogo, no ar ou não
const TW_SEG_MS = 60000, TW_SEG_IDADE = VEND_TESTE ? 0 : 20000;
const twSegTent = new Map(); // `${conta}|${id}` -> { n, ate }
const twSeguidos = i => ((cfg.twitch.seguidos ??= {})[i] ??= {});
const TW_SEG_ESTADO_JS = `document.querySelector('[data-a-target="unfollow-button"]') ? 'segue' : document.querySelector('[data-a-target="follow-button"]') ? 'nao' : ''`;
const TW_SEG_CLICAR_JS = `(() => { const b = document.querySelector('[data-a-target="follow-button"]'); if (!b || b.disabled) return false; b.click(); return true; })()`;
const KK_SEG_CLICAR_JS = `(() => { const b = document.querySelector('button[data-testid="follow-button"]'); if (!b || b.disabled) return false; b.click(); return true; })()`;
// Na Kick o botão não diz se já segue: quem diz é a conta (o mesmo pedido que o site faz). true, false, ou null sem resposta
async function kkSegue(i, slug) {
  const ses = session.fromPartition(`persist:conta${i + 1}`), tok = await kickToken(ses);
  if (!tok) return null;
  try {
    const r = await ses.fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/me`, { headers: { accept: 'application/json', authorization: `Bearer ${tok}` } });
    const j = await r.json(), v = j?.is_following ?? j?.data?.is_following;
    return r.ok && typeof v === 'boolean' ? v : null;
  } catch { return null; }
}
let twSegRodando = false;
async function twSeguirConferir() {
  if (twSegRodando || cfg.twitch.pausado) return;
  twSegRodando = true;
  try {
    for (let i = 0; i < TOTAL; i++) {
      if (!twMarcas(i).seguir) continue;
      const log = { twitch: await twUsuario(i), kick: await kickLogado(i) };
      for (const c of [...cfg.twitch.canais[i]]) {
        const id = canalId(c), k = `${i}|${id}`, v = twViews[i].get(id), wc = v?.webContents, t = twSegTent.get(k) ?? { n: 0, ate: 0 };
        if (!c.video || !log[c.plat] || twSeguidos(i)[id] || !(c.fixo || twOficiais.has(id)) || t.n >= 3 || Date.now() < t.ate) continue;
        if (!wc || wc.isDestroyed() || wc.isLoading() || Date.now() - (v.pkmCarregouEm ?? Date.now()) < TW_SEG_IDADE) continue;
        const la = canalDaUrl(wc.getURL());
        if (!la || canalId(la) !== id) continue; // a pessoa foi para outro canal dentro da página
        const kick = c.plat === 'kick', estado = async () => (kick ? await kkSegue(i, c.login) : ({ segue: true, nao: false })[await sniperJs(wc, TW_SEG_ESTADO_JS)] ?? null);
        const antes = await estado();
        if (antes) { twSeguidos(i)[id] = Date.now(); saveCfg(); pushTwitchState(); continue; }
        twSegTent.set(k, { n: t.n + 1, ate: Date.now() + 30 * 60000 });
        if (antes === null) { twAutoLog(`❤ Conta ${i + 1}: não consegui ver se já segue ${id}; não mexi`); continue; }
        const clicou = await sniperJs(wc, kick ? KK_SEG_CLICAR_JS : TW_SEG_CLICAR_JS);
        let ok = false;
        for (let n = 0; clicou && n < 4 && !ok && !wc.isDestroyed(); n++) { await espera(VEND_TESTE ? 20 : 2500); ok = (await estado()) === true; }
        if (ok) { twSeguidos(i)[id] = Date.now(); twSegTent.delete(k); saveCfg(); pushTwitchState(); }
        twAutoLog(`❤ Conta ${i + 1}: ${ok ? `passou a seguir ${id}` : clicou ? `cliquei em seguir ${id} e a página não confirmou` : `não achei o botão de seguir em ${id}`}`);
        break; // um por conta em cada rodada
      }
    }
  } finally { twSegRodando = false; }
}

// ---- ⚡ Resgate automático das recompensas da Kick (10/12/2026, pedido do dono: "opção para resgatar recompensas da Kick
// automático"). O jogo vende 3 bônus de 1 h (XP, captura e shiny) por pontos do canal, resgatados numa recompensa do
// canal oficial na Kick; o jogo credita quando a Kick avisa (as horas acumulam). Ligado no ⚡ da barra de lives (vem
// desligado: gasta pontos, e os termos da Kick, como os da Twitch, não gostam de meios automáticos; quem decide é o
// dono). A cada 2 min, em cada conta com ele ligado e a Kick logada e vinculada no jogo (até 21/12/2026, só na Conta 1): o bônus desligado ou com menos
// de 10 min é resgatado no canal oficial com mais pontos que pague o custo. Ordem: shiny, captura, XP. Os pontos de cada
// canal são separados, então um canal pobre não segura os outros. O pedido é o mesmo que o site da Kick faz ao clicar
// em "Resgatar" (POST /api/v2/channels/<canal>/rewards/<id>/redeem com um transaction_id ULID), com o login da conta.
const KK_RES_MS = VEND_TESTE ? 300 : 2 * 60000;
const KK_RES_FOLGA = 10 * 60000;        // resgata quando falta menos que isto
const KK_RES_ORDEM = ['shiny', 'captura', 'xp'];
const KK_RES_TITULO = { xp: /\bxp\b/i, captura: /captur/i, shiny: /shiny/i };
let kkResRodando = false;
const kkRecompensasCache = new Map(); // slug -> { em, lista }
// Quantos resgates hoje: { dia, n, por: { conta: n } }. Sem a conta, o total
const diaQtd = (d, i) => (d?.dia !== repHoje() ? 0 : i === undefined ? d.n : d.por?.[i] ?? 0);
const diaMais = (d, i) => { const h = d?.dia === repHoje() ? d : { dia: repHoje(), n: 0 }; return { ...h, n: h.n + 1, por: { ...h.por, [i]: (h.por?.[i] ?? 0) + 1 } }; };
const kkResHoje = i => diaQtd(cfg.twitch.kickResDia, i);
function ulid(agora = Date.now()) {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let t = '', x = agora;
  for (let k = 0; k < 10; k++) { t = A[x % 32] + t; x = Math.floor(x / 32); }
  const r = require('crypto').randomBytes(16);
  for (let k = 0; k < 16; k++) t += A[r[k] % 32];
  return t;
}
// Quais resgatar agora: [{ tipo, slug, custo }]. `ate` junta o que o jogo diz (kk.bonus) com o que o app já resgatou e o
// jogo ainda não mostrou; `pontos` é o saldo de cada canal (gasta do saldo ao escolher, para não contar o mesmo duas vezes).
// As marcações do menu do ⚡ são de cada conta (21/12/2026, pedido do dono: "tá ficando a marcação para todas as contas, precisa ser
// separado"): cfg.twitch.marcas[conta]. A conta que ainda não tem as dela começa com as antigas, que valiam para todas. A exceção é
// o resgate da Kick: ele só rodava na Conta 1, então nas outras começa desligado, para não gastar pontos que ninguém mandou gastar.
const TW_SEGUIR_PADRAO = false;
const TW_PACOTE_PADRAO = false; // sem o bônus de 1 h da Twitch em nenhum canal, resgatar o pacote de 10 h
const bonusTipos = (lista, padrao) => (Array.isArray(lista) ? lista : padrao).filter(t => KK_RES_ORDEM.includes(t));
function twMarcas(i) {
  const m = (cfg.twitch.marcas ??= {}), t = cfg.twitch;
  if (!m[i]) {
    const kick = bonusTipos(t.kickResTipos, KK_RES_ORDEM);
    m[i] = {
      kickRes: i === TW_AUTO_CONTA && !!t.kickRes, kickResTipos: kick,
      twRes: !!t.twRes, twResTipos: bonusTipos(t.twResTipos, kick),
      kickDia: t.kickDia !== false, seguir: t.seguir ?? TW_SEGUIR_PADRAO
    };
  }
  m[i].twPacote ??= TW_PACOTE_PADRAO;
  return m[i];
}
const kkResTipos = i => bonusTipos(twMarcas(i).kickResTipos, KK_RES_ORDEM);
const twResTipos = i => bonusTipos(twMarcas(i).twResTipos, KK_RES_ORDEM);
// O preço de cada bônus, para o menu do ⚡: o último que o jogo mostrou, ou o de 20/12/2026
const bonusCustos = { kick: { shiny: 1000, captura: 500, xp: 200 }, twitch: { shiny: 1000, captura: 500, xp: 300 } };
const bonusCustosGuardar = (plat, b) => { for (const r of Array.isArray(b?.recompensas) ? b.recompensas : []) if (KK_RES_ORDEM.includes(r?.tipo) && Number(r.custo) > 0) bonusCustos[plat][r.tipo] = Number(r.custo); };
// Vale para as duas plataformas (o bloco `kick` e o `twitch` do jogo têm o mesmo formato): `canais` são os ids dos canais
// oficiais com as recompensas do jogo, e `slug` na saída é o canal escolhido (o login, na Twitch)
function bonusEscolher(b, canais, pontos, local = {}, agora = Date.now(), tipos = KK_RES_ORDEM) {
  if (!b || !(b.vinculado ?? !!b.login)) return [];
  const saldo = { ...pontos }, out = [];
  for (const tipo of KK_RES_ORDEM.filter(t => tipos.includes(t))) {
    const r = (b.recompensas ?? []).find(x => x.tipo === tipo), custo = Number(r?.custo) || 0;
    if (!custo) continue;
    const ate = Math.max(Number(b.bonus?.[tipo]) || 0, Number(local[tipo]) || 0);
    if (ate - agora >= KK_RES_FOLGA) continue;
    const slug = canais.filter(s => (saldo[s] ?? 0) >= custo).sort((x, y) => saldo[y] - saldo[x])[0];
    if (!slug) continue;
    saldo[slug] -= custo;
    out.push({ tipo, slug, custo });
  }
  return out;
}
function kkResEscolher(kk, pontos, local = {}, agora = Date.now(), tipos = KK_RES_ORDEM) {
  return bonusEscolher(kk, (kk?.oficiais ?? []).filter(o => o.ativo).map(o => minusculo(o.slug)).filter(s => !twBloqueada('kick:' + s)), pontos, local, agora, tipos);
}
async function kickToken(ses) {
  try {
    const cs = await ses.cookies.get({ name: 'session_token' });
    return decodeURIComponent(cs.find(c => /kick\.com$/.test(c.domain.replace(/^\./, '')))?.value ?? '');
  } catch { return ''; }
}
// A recompensa do jogo no canal: a de custo igual e com o nome do bônus (lista pública, guardada por 30 min)
async function kkRecompensaDo(ses, slug, tipo, custo) {
  let c = kkRecompensasCache.get(slug);
  if (!c || Date.now() - c.em > 30 * 60000) {
    const r = await ses.fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/rewards?is_enabled=true`, { headers: { accept: 'application/json' } });
    const j = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(j?.data)) return null;
    c = { em: Date.now(), lista: j.data };
    kkRecompensasCache.set(slug, c);
  }
  // Só a de 1 h, com o custo que o jogo mostra: os canais também têm pacotes de 3, 5 e 10 h ("(3h)"), bem mais caros
  const ok = x => x.is_enabled !== false && !x.is_paused && !x.is_user_input_required && KK_RES_TITULO[tipo].test(String(x.title ?? '')) && !/\(\s*\d+\s*h\s*\)/i.test(String(x.title ?? ''));
  return c.lista.find(x => ok(x) && Number(x.cost) === custo) ?? null;
}
async function kkResgatarConta(i) {
  const a = twAutos[i], wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed() || wc.isLoading()) return;
  const ses = session.fromPartition(`persist:conta${i + 1}`), tok = await kickToken(ses);
  if (!tok) { a.kickRes = 'sem login da Kick no app'; return; }
  const kk = await sniperJs(wc, 'window.__pkmKick?.kk ?? null');
  bonusCustosGuardar('kick', kk);
  if (!kk || !(kk.vinculado ?? !!kk.login)) { a.kickRes = 'a Kick não está vinculada no jogo'; return; }
  const local = (twSaldos(i).kickResAte ??= {}), tipos = kkResTipos(i);
  // Só pede os saldos quando algum bônus está para acabar
  const precisa = tipos.some(t => (kk.recompensas ?? []).some(r => r.tipo === t) && Math.max(Number(kk.bonus?.[t]) || 0, Number(local[t]) || 0) - Date.now() < KK_RES_FOLGA);
  if (!precisa) { a.kickRes = ''; return; }
  const pontos = await kickPontos(i, (kk.oficiais ?? []).filter(o => o.ativo).map(o => minusculo(o.slug)));
  for (const [s, n] of Object.entries(pontos)) a.pontos[`kick:${s}`] = n;
  twGanhoAnotar();
  const fila = kkResEscolher(kk, pontos, local, Date.now(), tipos);
  a.kickRes = fila.length ? '' : 'nenhum canal com pontos para o bônus que falta';
  for (const { tipo, slug, custo } of fila) {
    const rec = await kkRecompensaDo(ses, slug, tipo, custo);
    if (!rec) { twAutoLog(`Conta ${i + 1}: Kick: ${slug} não tem a recompensa de ${tipo} do jogo; pulei`); continue; }
    const r = await ses.fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/rewards/${encodeURIComponent(rec.id)}/redeem`, {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify({ transaction_id: ulid(), message: '' })
    });
    const txt = (await r.text().catch(() => '')).slice(0, 300);
    if (!r.ok) { twAutoLog(`Conta ${i + 1}: Kick: resgate de ${tipo} em ${slug} recusado (${r.status}: ${txt})`); a.kickRes = `a Kick recusou o resgate (${r.status})`; continue; }
    const minutos = Number(kk.minutos) || 60;
    local[tipo] = Math.max(Number(kk.bonus?.[tipo]) || 0, Number(local[tipo]) || 0, Date.now()) + minutos * 60000;
    cfg.twitch.kickResDia = diaMais(cfg.twitch.kickResDia, i);
    a.pontos[`kick:${slug}`] = (pontos[slug] ?? custo) - custo;
    saveCfg();
    twAutoLog(`Conta ${i + 1}: Kick: resgatei o bônus de ${tipo} em ${slug} por ${custo} pontos (${kkResHoje(i)} hoje nesta conta)`);
    appLog(`kick: conta ${i + 1} resgatou o bônus de ${tipo} em ${slug} (${custo} pontos)`);
  }
  pushTwitchState();
  twTelaEnviar(i);
}
async function kkResgatarConferir() {
  if (kkResRodando || cfg.twitch.pausado) return;
  kkResRodando = true;
  try {
    for (let i = 0; i < TOTAL; i++) {
      if (!twMarcas(i).kickRes) continue;
      try { await kkResgatarConta(i); } catch (e) { twAutoLog(`Conta ${i + 1}: Kick: o resgate automático deu erro (${e.message})`); }
    }
  } finally { kkResRodando = false; }
}

// ---- ⚡ Resgate automático dos bônus da Twitch (20/12/2026, pedido do dono: "preciso de uma opção para ativar recolha de
// bônus da Twitch automático"). O mesmo do ⚡ da Kick, com os pontos do canal na Twitch: o jogo vende os mesmos 3 bônus de 1 h
// numa recompensa dos canais oficiais (em 20/12/2026: XP 300, captura 500, shiny 1000; os pacotes de 3, 5 e 10 h custam o
// mesmo por hora, então o de 1 h não perde nada) e credita quando a Twitch avisa. Vale para cada conta com a Twitch logada no
// app e vinculada no jogo, cada uma com os pontos dela. Liga no menu do ⚡ e vem desligado (gasta pontos, e os termos da
// Twitch proíbem meios automáticos de forma geral: quem decide é o dono). Os bônus de cada uma são marcados à parte (twResTipos).
// A cada 2 min: o bônus desligado ou com menos de 10 min é resgatado no canal oficial com mais pontos que pague o custo.
// O canal nem sempre oferece o bônus de 1 h (na madrugada de 22/12/2026 o rodil ficou umas 3 h só com os pacotes, e o app insistia
// nele): o canal visto sem ele descansa 30 min e o app tenta o próximo. Sem o de 1 h em nenhum canal onde a conta tem pontos, vale o
// pacote de 10 h (autorizado pelo dono em 22/12/2026), que custa o mesmo por hora; desliga no menu do ⚡, por conta.
// O app faz o caminho da pessoa, numa janela escondida com o chat do canal (não abre vídeo nem ocupa vaga): "Saldos de Bits
// e Pontos", a recompensa de título e custo certos e "Resgatar". Os seletores foram lidos na página em 20/12/2026: na lista,
// cada recompensa tem o título em p[title] e o custo em [data-test-selector="cost"]; na confirmação, o botão é o que tem
// [data-test-selector="RequiredPoints"]; o saldo exato vem no rótulo do botão de pontos ("Você tem 3240 ...").
const TW_RES_MS = VEND_TESTE ? 300 : 2 * 60000;
let twResRodando = false, twResJanela = null;
const TW_RES_SEM_MS = 30 * 60000, TW_RES_TENTA = 6, TW_PACOTE_H = 10;
const twResEspera = new Map(); // `${conta}|${tipo}` -> não tenta antes disto (clicou e o resgate não se confirmou)
const twResCanal = new Map();  // `${conta}|${canal}|${tipo}` -> { ate, sem, pacote }: não tenta neste canal antes de `ate`; `sem` = visto sem o de 1 h; `pacote` = custo do de 10 h (0 = não tem)
const twResHoje = i => diaQtd(cfg.twitch.twResDia, i);
const twResPontos = i => Object.fromEntries(Object.entries({ ...(twSaldos(i).pontos ?? {}), ...twAutos[i].pontos }).filter(([k, n]) => !k.startsWith('kick:') && Number.isFinite(Number(n))).map(([k, n]) => [k, Number(n)]));
const twResCusto = (tw, tipo) => Number((tw?.recompensas ?? []).find(r => r.tipo === tipo)?.custo) || 0;
// Onde resgatar um bônus agora: { slug, custo, horas }, ou { nota } dizendo por que não dá
function twResProximo(i, tw, tipo, pontos, agora = Date.now()) {
  const custo = twResCusto(tw, tipo);
  if (!custo) return {};
  const visto = s => { const x = twResCanal.get(`${i}|${s}|${tipo}`); return x && agora < x.ate ? x : null; };
  const canais = (tw.oficiais ?? []).filter(o => o.ativo).map(o => minusculo(o.login)).filter(l => l && !twBloqueada(l) && (pontos[l] ?? 0) >= custo).sort((x, y) => pontos[y] - pontos[x]);
  if (!canais.length) return { nota: 'nenhum canal com pontos para o bônus que falta' };
  const livre = canais.find(s => !visto(s));
  if (livre) return { slug: livre, custo, horas: 1 };
  if (!canais.every(s => visto(s).sem)) return { nota: `o resgate de ${tipo} não abriu; tento de novo em até 30 min` };
  const nota = `nenhum canal tem o bônus de 1 h de ${tipo} agora`;
  if (!twMarcas(i).twPacote) return { nota };
  const pac = canais.find(s => visto(s).pacote > 0 && pontos[s] >= visto(s).pacote);
  return pac ? { slug: pac, custo: visto(pac).pacote, horas: TW_PACOTE_H } : { nota: `${nota}, e não deu para usar o de ${TW_PACOTE_H} h` };
}
// A lista de recompensas que a página mostrou vale para os três bônus: o canal sem o de 1 h não precisa ser aberto de novo para cada um
function twResAnotar(i, slug, tw, itens, agora = Date.now()) {
  for (const t of KK_RES_ORDEM) {
    const k = `${i}|${slug}|${t}`, custo = twResCusto(tw, t), meus = itens.filter(x => KK_RES_TITULO[t].test(x.t) && !x.off);
    if (!custo) continue;
    if (meus.some(x => x.h === 1 && x.c === custo)) { twResCanal.delete(k); continue; }
    // O pacote só vale se não sair mais caro por hora do que o de 1 h
    twResCanal.set(k, { ate: agora + TW_RES_SEM_MS, sem: true, pacote: meus.find(x => x.h === TW_PACOTE_H && x.c > 0 && x.c <= custo * TW_PACOTE_H)?.c ?? 0 });
  }
}
const TW_RES_ABRIR_JS = `(() => {
  if (document.querySelector('.reward-center__content')) return true;
  const bs = [...document.querySelectorAll('[data-test-selector="community-points-summary"] button')];
  const b = bs.find(x => x.querySelector('[data-test-selector="copo-balance-string"], [data-test-selector="balance-string"]')) || bs.find(x => !x.querySelector('.claimable-bonus__icon'));
  if (!b) return false;
  b.click();
  return true;
})()`;
// O saldo exato: o botão de pontos dentro da lista diz o número inteiro no rótulo
const TW_RES_SALDO_JS = `(() => {
  const c = document.querySelector('.reward-center__content');
  for (const b of c ? c.querySelectorAll('button[aria-label]') : []) {
    const m = /\\d[\\d.,\\s]*/.exec(b.getAttribute('aria-label'));
    if (m) return Number(m[0].replace(/\\D/g, ''));
  }
  return null;
})()`;
const twResItemJs = (tipo, custo, horas = 1) => `(() => {
  const c = document.querySelector('.reward-center__content');
  if (!c) return { espera: 'a lista não abriu' };
  const itens = [...c.querySelectorAll('[class*="rewardListItem"]')];
  if (!itens.length) return { espera: 'a lista está vazia' };
  const re = new RegExp(${JSON.stringify(KK_RES_TITULO[tipo]?.source ?? '$^')}, 'i');
  const tit = x => (x.querySelector('p[title]')?.getAttribute('title') ?? '').trim();
  const custo = x => Number((x.querySelector('[data-test-selector="cost"]')?.textContent ?? '').replace(/\\D/g, ''));
  const horas = x => Number(/\\(\\s*(\\d+)\\s*h\\s*\\)/i.exec(tit(x))?.[1] ?? 1); // "(10h)" no título é um pacote
  const off = x => { const b = x.querySelector('button'); return !b || b.disabled; };
  const lista = itens.slice(0, 60).map(x => ({ t: tit(x), c: custo(x), h: horas(x), off: off(x) }));
  if (${Number(horas) || 1} > 1 && itens.some(x => re.test(tit(x)) && horas(x) === 1 && !off(x))) return { erro: 'o de 1 h voltou', itens: lista };
  const it = itens.find(x => re.test(tit(x)) && horas(x) === ${Number(horas) || 1} && custo(x) === ${Number(custo) || 0});
  if (!it) return { erro: 'o canal não tem a recompensa', itens: lista };
  if (off(it)) return { erro: 'a recompensa está desligada', itens: lista };
  it.querySelector('button').click();
  return { titulo: tit(it) };
})()`;
const twResConfirmarJs = titulo => `(() => {
  const c = document.querySelector('.reward-center__content');
  if (!c) return { erro: 'a lista fechou' };
  const b = c.querySelector('[data-test-selector="RequiredPoints"]')?.closest('button');
  if (!b || ![...c.querySelectorAll('p')].some(p => p.textContent.trim() === ${JSON.stringify(String(titulo ?? ''))})) return { espera: true };
  if (b.disabled) return { erro: 'o botão Resgatar está desligado' };
  b.click();
  return { ok: true };
})()`;
const TW_RES_TEXTO_JS = `(document.querySelector('.reward-center__content')?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 300)`;
// Um resgate na página do chat. Devolve { ok, saldo, depois, texto } ou { erro } (undefined se o app fechou no meio)
async function twResgatarNaPagina(i, login, tipo, custo, horas = 1) {
  const w = twResJanela = new BrowserWindow({ show: false, width: 420, height: 800, webPreferences: { partition: `persist:conta${i + 1}`, sandbox: true, contextIsolation: true, backgroundThrottling: false, spellcheck: false } });
  w.webContents.setAudioMuted(true);
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.loadURL(`https://www.twitch.tv/popout/${encodeURIComponent(login)}/chat?popout=`).catch(() => {});
  const js = (c, ms = 3000) => w.isDestroyed() ? Promise.resolve(undefined) : sniperJs(w.webContents, c, ms);
  const ate = async (fn, ms) => {
    const fim = Date.now() + (VEND_TESTE ? Math.min(ms, 3000) : ms);
    let r;
    while (Date.now() < fim && !w.isDestroyed()) { r = await fn(); if (r) return r; await espera(VEND_TESTE ? 100 : 500); }
    return w.isDestroyed() ? undefined : r;
  };
  try {
    // A página mostra o botão de pontos quando o saldo chega
    if (!await ate(async () => /\d/.test((await js(TW_SALDO_JS)) ?? ''), 25000)) return w.isDestroyed() ? undefined : { erro: 'a página não mostrou os pontos' };
    await espera(VEND_TESTE ? 100 : 1500);
    let item = await ate(async () => {
      await js(TW_RES_ABRIR_JS);
      const r = await js(twResItemJs(tipo, custo, horas));
      return r && !r.espera ? r : null;
    }, 15000);
    if (!item) return w.isDestroyed() ? undefined : { erro: 'a lista de recompensas não abriu' };
    if (item.erro) return item;
    const saldo = await js(TW_RES_SALDO_JS);
    if (Number.isFinite(saldo) && saldo < custo) return { erro: `só ${saldo} pontos`, saldo };
    const conf = await ate(async () => { const r = await js(twResConfirmarJs(item.titulo)); return r && !r.espera ? r : null; }, 8000);
    if (!conf) return w.isDestroyed() ? undefined : { erro: 'a confirmação não abriu' };
    if (conf.erro) return conf;
    // A Twitch responde pelo servidor: confirmado quando o saldo cai
    const depois = await ate(async () => { const n = await js(TW_RES_SALDO_JS); return Number.isFinite(n) && Number.isFinite(saldo) && n <= saldo - custo ? n : null; }, 10000);
    return { ok: !!depois, saldo, depois: depois ?? null, texto: await js(TW_RES_TEXTO_JS) };
  } finally { if (!w.isDestroyed()) w.destroy(); }
}
// O jogo creditou as 10 h? Confere 15 min depois do resgate; se não entraram, desliga os pacotes nesta conta, para não gastar de novo
function twPacoteConferir(i, tw, local) {
  const meus = cfg.twitch.twPacotes?.[i];
  for (const [tipo, p] of Object.entries(meus ?? {})) {
    if (Date.now() - p.em < 15 * 60000) continue;
    const jogo = Number(tw.bonus?.[tipo]) || 0, limite = p.ate - 90 * 60000;
    delete meus[tipo];
    if (jogo >= limite) twAutoLog(`Conta ${i + 1}: Twitch: o jogo creditou as ${TW_PACOTE_H} h de ${tipo} (${p.slug})`);
    else if (Date.now() < limite) {
      local[tipo] = jogo;
      twMarcas(i).twPacote = false;
      twAutos[i].twPacote = `o jogo não creditou as ${TW_PACOTE_H} h de ${tipo}; desliguei os pacotes nesta conta`;
      twAutoLog(`Conta ${i + 1}: Twitch: ${twAutos[i].twPacote} (${p.custo} pontos em ${p.slug})`);
    }
    saveCfg();
  }
}
// Os bônus de uma conta. Devolve false se o app fechou no meio
async function twResgatarConta(i) {
  const a = twAutos[i], wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed() || wc.isLoading()) return true;
  const tw = await sniperJs(wc, 'window.__pkmTwitch?.tw ?? null');
  bonusCustosGuardar('twitch', tw);
  if (!tw || !(tw.vinculado ?? !!tw.login)) { a.twRes = 'a Twitch não está vinculada no jogo'; return true; }
  if (!await twUsuario(i)) { a.twRes = 'sem login da Twitch no app'; return true; }
  const local = ((cfg.twitch.twResAte ??= {})[i] ??= {}), notas = new Set();
  twPacoteConferir(i, tw, local);
  for (const tipo of KK_RES_ORDEM) {
    for (let n = 0; n < TW_RES_TENTA; n++) {
      // A marcação pode mudar no meio (cada página leva uns segundos)
      if (cfg.twitch.pausado || !twMarcas(i).twRes || !twResTipos(i).includes(tipo)) break;
      const agora = Date.now(), ate = Math.max(Number(tw.bonus?.[tipo]) || 0, Number(local[tipo]) || 0);
      if (ate - agora >= KK_RES_FOLGA || agora < (twResEspera.get(`${i}|${tipo}`) ?? 0)) break;
      const { slug, custo, horas, nota } = twResProximo(i, tw, tipo, twResPontos(i), agora);
      if (!slug) { if (nota) notas.add(nota); break; }
      if (!win || win.isDestroyed()) return false;
      const r = await twResgatarNaPagina(i, slug, tipo, custo, horas);
      if (r === undefined) return false;
      if (Number.isFinite(r.saldo)) a.pontos[slug] = r.depois ?? r.saldo;
      const nome = `${tipo}${horas > 1 ? ` de ${horas} h` : ''}`, canal = `${i}|${slug}|${tipo}`;
      if (r.ok) {
        local[tipo] = Math.max(ate, Date.now()) + (horas > 1 ? horas * 60 : Number(tw.minutos) || 60) * 60000;
        if (horas > 1) ((cfg.twitch.twPacotes ??= {})[i] ??= {})[tipo] = { em: Date.now(), ate: local[tipo], slug, custo };
        cfg.twitch.twResDia = diaMais(cfg.twitch.twResDia, i);
        saveCfg();
        twAutoLog(`Conta ${i + 1}: Twitch: resgatei o bônus de ${nome} em ${slug} por ${custo} pontos (${twResHoje(i)} hoje nesta conta)`);
        appLog(`twitch: conta ${i + 1} resgatou o bônus de ${nome} em ${slug} (${custo} pontos)`);
      } else if (r.erro) {
        // Nada foi gasto: este canal descansa 30 min e a volta seguinte tenta o próximo
        if (r.itens) twResAnotar(i, slug, tw, r.itens);
        if (horas > 1 && twResCanal.has(canal)) twResCanal.get(canal).pacote = 0;
        else if (horas === 1 && !twResCanal.has(canal)) twResCanal.set(canal, { ate: Date.now() + TW_RES_SEM_MS, sem: false, pacote: 0 });
        else if (horas === 1 && !r.itens) Object.assign(twResCanal.get(canal), { ate: Date.now() + TW_RES_SEM_MS, sem: false, pacote: 0 });
        twAutoLog(`Conta ${i + 1}: Twitch: resgate de ${nome} em ${slug} não feito (${r.erro})${r.itens ? `; recompensas do canal: ${r.itens.slice(0, 30).map(x => `${x.t} ${x.c}${x.off ? ' (desligada)' : ''}`).join(' · ')}` : ''}`);
      } else {
        // Clicou e o saldo não caiu: o jogo diz em 15 min se o bônus entrou, sem arriscar gastar duas vezes
        twResEspera.set(`${i}|${tipo}`, Date.now() + 15 * 60000);
        twAutoLog(`Conta ${i + 1}: Twitch: cliquei em Resgatar (${nome} em ${slug}) e o saldo não caiu; confiro em 15 min. A página: ${r.texto}`);
      }
      await espera(VEND_TESTE ? 50 : 3000);
    }
  }
  a.twRes = [...notas].join('; ');
  return true;
}
async function twResgatarConferir() {
  if (twResRodando || cfg.twitch.pausado || ![...Array(TOTAL).keys()].some(i => twMarcas(i).twRes)) return;
  twResRodando = true;
  try {
    for (let i = 0; i < TOTAL; i++) if (twMarcas(i).twRes && !await twResgatarConta(i)) return;
    twGanhoAnotar();
    pushTwitchState();
    for (let i = 0; i < TOTAL; i++) twTelaEnviar(i);
  } catch (e) {
    twAutoLog(`Twitch: o resgate automático deu erro (${e.message})`);
  } finally { twResRodando = false; }
}

// ---- 📦 Daily Reward da Kick sozinho (15/12/2026, pedido do dono: "preciso que tenha esse resgate da Kick automático").
// A caixa do dia (Daily Reward, com a sequência de dias) é um desafio diário da Kick: depois de assistir uns minutos ele
// fica "claimable" e o site mostra "Resgatar". Não gasta ponto. O app faz o mesmo pedido que o botão do site, com o login
// da Kick de cada conta que tem: lista os desafios do dia (GET web.kick.com/api/v1/gamification/challenges?recurrence=daily)
// e resgata os que estão prontos (POST .../challenges/<id>/claim). A cada 15 min. Vem ligado; desliga no menu do ⚡.
const KK_DIA_MS = VEND_TESTE ? 500 : 15 * 60000;
const KK_WEB = 'https://web.kick.com/api';
let kkDiaRodando = false;
const kkDiaVisto = new Map(); // conta -> último resumo posto no registro
const kkDiaRecusa = new Map(); // `${conta}:${id}` -> até quando não tentar de novo
const kkDiaHoje = i => diaQtd(cfg.twitch.kickDiaDia, i);
const kkDiaHeaders = tok => ({ accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${tok}`, referer: 'https://kick.com/', 'x-app-platform': 'web' });
async function kkDiariaConferir() {
  if (kkDiaRodando || cfg.twitch.pausado) return;
  kkDiaRodando = true;
  try {
    for (let i = 0; i < TOTAL; i++) {
      const a = twAutos[i];
      a.kickDia = '';
      if (!twMarcas(i).kickDia) continue;
      const ses = session.fromPartition(`persist:conta${i + 1}`), tok = await kickToken(ses);
      if (!tok) continue;
      const r = await ses.fetch(`${KK_WEB}/v1/gamification/challenges?recurrence=daily`, { headers: kkDiaHeaders(tok) });
      const j = await r.json().catch(() => null);
      if (!r.ok) { a.kickDia = `a Kick não mostrou a caixa (${r.status})`; continue; }
      const lista = Array.isArray(j?.data) ? j.data : Array.isArray(j?.data?.challenges) ? j.data.challenges : Array.isArray(j?.challenges) ? j.challenges : Array.isArray(j) ? j : [];
      // No registro só quando muda: o que a Kick mostrou (para saber se a caixa já está pronta ou falta assistir)
      const resumo = lista.map(c => `${c?.name ?? c?.title ?? c?.id}=${c?.status}${c?.condition ? ` ${c.condition.progress}/${c.condition.threshold}` : ''}`).join(', ') || `nada (${JSON.stringify(j).slice(0, 150)})`;
      if (kkDiaVisto.get(i) !== resumo) { kkDiaVisto.set(i, resumo); twAutoLog(`Kick: ${cfg.names[i]} — desafios do dia: ${resumo}`); }
      for (const c of lista.filter(c => c?.id && c.status === 'claimable')) {
        const chave = `${i}:${c.id}`;
        if ((kkDiaRecusa.get(chave) ?? 0) > Date.now()) continue;
        const p = await ses.fetch(`${KK_WEB}/v1/gamification/challenges/${encodeURIComponent(c.id)}/claim`, { method: 'POST', headers: kkDiaHeaders(tok), body: '{}' });
        const txt = (await p.text().catch(() => '')).slice(0, 300);
        const nome = String(c.name ?? c.title ?? 'caixa do dia');
        if (!p.ok) {
          kkDiaRecusa.set(chave, Date.now() + 60 * 60000);
          twAutoLog(`Kick: ${cfg.names[i]} — resgate do Daily Reward "${nome}" recusado (${p.status}: ${txt})`);
          a.kickDia = `a Kick recusou (${p.status})`;
          continue;
        }
        let premio = '';
        try { const w = JSON.parse(txt)?.data?.winner ?? JSON.parse(txt)?.winner; premio = w ? ` — ganhou ${w.name ?? w.title ?? w.type ?? 'um prêmio'}` : ''; } catch {}
        cfg.twitch.kickDiaDia = diaMais(cfg.twitch.kickDiaDia, i);
        saveCfg();
        twAutoLog(`Kick: ${cfg.names[i]} resgatou o Daily Reward "${nome}"${premio}`);
        appLog(`kick: ${cfg.names[i]} resgatou o daily reward ${c.id}${premio}`);
      }
    }
  } catch (e) {
    twAutoLog(`Kick: o Daily Reward automático deu erro (${e.message})`);
  } finally {
    kkDiaRodando = false;
    pushTwitchState();
  }
}


// A que ficou parada leva um empurrão; parada de novo na conferência seguinte, é aberta do zero. Até 20/12/2026 era só recarregada:
// nesse dia a rodil da Conta 3 ficou parada das 01:25 às 08:21, umas 15 recargas não adiantaram, e voltou ao reabrir o app.
const twParadas = new Map();
// A pessoa está com ela na frente e mexendo no PC: pode ter pausado ou estar navegando
const twMexendo = (i, login) => twAVista(i, login) && (twMax || !!twCheia || (win.isFocused() && powerMonitor.getSystemIdleTime() < 120));
function twReabrir(i, id) {
  const c = cfg.twitch.canais[i].find(x => canalId(x) === id), v = twViews[i].get(id);
  if (!c || !v) return;
  win.contentView.removeChildView(v);
  v.webContents.close();
  twViews[i].delete(id);
  twCreate(i, c);
  layout();
  applyTwitchVisibility();
}
function twDestravar(i, estados) {
  for (const [login, e] of Object.entries(estados)) {
    const wc = twViews[i].get(login)?.webContents;
    if (!wc || e.tocando || e.aviso) { twParadas.delete(`${i}:${login}`); continue; }
    const n = (twParadas.get(`${i}:${login}`) ?? 0) + 1;
    twParadas.set(`${i}:${login}`, n);
    if (n >= 2) {
      if (twMexendo(i, login)) continue;
      twParadas.delete(`${i}:${login}`);
      twAutoLog(`Conta ${i + 1}: ${login} seguia parada (${e.tela || 'sem detalhe'}); abri de novo`);
      twReabrir(i, login);
    } else wc.executeJavaScript(`document.querySelector('video')?.play().catch(() => {}); 0`).catch(() => {});
  }
}
// O player só lê a qualidade guardada ao iniciar: a live que abre pela primeira vez sobe no automático (720p medido em
// 04/11/2026, ~70% de um núcleo). Recarregada, já acha o 160p guardado. No máximo 2 vezes por live: canal sem as
// qualidades baixas fica no que tem. A que a pessoa está vendo ou ouvindo não é mexida.
const TW_ALTURA_MAX = 240;
const twRecargas = new Map();
async function twBaixarQualidade(i, estados) {
  for (const [login, e] of Object.entries(estados)) {
    const wc = twViews[i].get(login)?.webContents;
    const fixa = twAVista(i, login) || (cfg.twitch.ouvir?.conta === i && cfg.twitch.ouvir?.id === login);
    if (!wc || fixa || !e.tocando || e.altura <= TW_ALTURA_MAX || (twRecargas.get(`${i}:${login}`) ?? 0) >= 2) continue;
    twRecargas.set(`${i}:${login}`, (twRecargas.get(`${i}:${login}`) ?? 0) + 1);
    twAutoLog(`Conta ${i + 1}: ${login} estava em ${e.altura}p; recarregando para ficar em 160p`);
    await wc.executeJavaScript(`localStorage.setItem('video-quality', '{"default":"160p30"}'); 0`).catch(() => {});
    wc.reload();
  }
}

// Pontos do canal na Kick, por canal: o mesmo pedido que o site da Kick faz, com o login dela
// guardado na sessão da conta. O login não sai daqui; só o número volta.
async function kickPontos(i, slugs) {
  const ses = session.fromPartition(`persist:conta${i + 1}`);
  let tok = '';
  try {
    const cs = await ses.cookies.get({ name: 'session_token' });
    tok = decodeURIComponent(cs.find(c => /kick\.com$/.test(c.domain.replace(/^\./, '')))?.value ?? '');
  } catch {}
  const out = {};
  if (!tok) return out;
  for (const s of slugs) {
    try {
      const r = await ses.fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(s)}/points`, {
        headers: { accept: 'application/json', authorization: `Bearer ${tok}` }
      });
      const j = await r.json();
      const p = Number(j?.data?.points);
      if (r.ok && Number.isFinite(p)) out[s] = p;
    } catch {}
  }
  return out;
}
const twAutoLog = msg => {
  try {
    const f = path.join(app.getPath('userData'), 'twitch-auto.log');
    try { if (fs.statSync(f).size > 2 * 1024 * 1024) fs.renameSync(f, f + '.old'); } catch {}
    fs.appendFileSync(f, `${new Date().toLocaleString('pt-BR')}  ${msg}\n`);
  } catch {}
};

// O que a lista de lives do jogo diz que vale abrir: nas duas plataformas, as lives no ar com as recompensas do jogo
// no canal — a mesma regra do próprio jogo (`livesTwitchNoAr` e `livesKickNoAr`)
const minusculo = x => String(x ?? '').toLowerCase();
// 🚫 Menos as que a pessoa bloqueou (15/12/2026, pedido do dono: "tem live que tá sem loja para gastar o bônus"):
// cfg.twitch.bloqueadas, com o id do canal (login da Twitch ou kick:slug)
const twBloqueada = id => (cfg.twitch.bloqueadas || []).includes(id);
function livesDoJogo(tw, kk) {
  return {
    tw: (tw?.oficiais ?? []).filter(o => o.aoVivo && o.ativo).map(o => minusculo(o.login)).filter(l => !twBloqueada(l)),
    kk: (kk?.oficiais ?? []).filter(o => o.aoVivo && o.ativo).map(o => minusculo(o.slug)).filter(s => !twBloqueada('kick:' + s))
  };
}
const assinaturaLives = (tw, kk) => { const l = livesDoJogo(tw, kk); return `${[...l.tw].sort()}|${[...l.kk].sort()}`; };

// A LISTA MUDOU — uma live começou, acabou ou perdeu o bônus —: confere em ~1 min em vez de esperar os 30. O jogo
// manda o bloco `twitch`/`kick` inteiro a cada mudança (o WS_ESCUTA guarda o último); aqui, 1x por minuto, só a
// assinatura do que importa. A mudança tem de aparecer em duas leituras seguidas para valer: uma lista vazia por um
// instante não fecha tudo.
let twListaUlt = '', twListaPend = '';
async function twListaVigiar() {
  if (cfg.twitch.pausado) return;
  const wc = views[TW_AUTO_CONTA]?.webContents;
  if (!wc || wc.isDestroyed() || twAutoRodando) return;
  const d = await wc.executeJavaScript('({ tw: window.__pkmTwitch?.tw ?? null, kk: window.__pkmKick?.kk ?? null })').catch(() => null);
  if (!d?.tw && !d?.kk) return;
  const sig = assinaturaLives(d.tw, d.kk);
  if (!twListaUlt || sig === twListaUlt) { twListaUlt ||= sig; twListaPend = ''; return; }
  if (sig !== twListaPend) { twListaPend = sig; return; }
  twAutoLog(`Conta ${TW_AUTO_CONTA + 1}: a lista de lives do jogo mudou; conferindo agora`);
  twAutoVerificar();
}

// Uma conferência por vez: a agendada, a do botão 🔄 e a da lista que mudou podem coincidir
let twAutoRodando = false, twAutoDeNovo = false;
async function twAutoVerificar() {
  if (cfg.twitch.pausado) return;
  if (twAutoRodando) { twAutoDeNovo = true; return; } // pedido no meio de uma (📌, login): confere de novo no fim
  twAutoRodando = true;
  // Uma conta depois da outra. Cada login tem os próprios pontos e as próprias 2 vagas por plataforma; um erro numa conta
  // não impede as outras.
  try {
    for (let i = 0; i < TOTAL; i++) {
      try { await twAutoConferir(i); } catch (e) { twAutoLog(`Conta ${i + 1}: a conferência das lives deu erro (${e.message})`); }
    }
  } finally { twAutoRodando = false; }
  if (twAutoDeNovo) { twAutoDeNovo = false; return twAutoVerificar(); }
}

// Memória que a live nova das contas 2 a 4 tem de deixar livre no PC: abaixo disso ela não abre (~350 MB por live)
const TW_MEM_LIVRE = 1536, TW_MEM_LIVE = 350;
async function twAutoConferir(i) {
  const twAuto = twAutos[i];
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed()) return;
  let dado = null;
  const lerLista = w => w.executeJavaScript('({ tw: window.__pkmTwitch?.tw ?? null, kk: window.__pkmKick?.kk ?? null })').catch(() => null);
  if (i !== TW_AUTO_CONTA) {
    const [a, b] = await Promise.all([twUsuario(i), kickLogado(i)]);
    if (!a && !b) { twAuto.ultima = Date.now(); twAuto.noAr = 0; twAuto.abertas = []; twAuto.lista = []; twAuto.erro = 'esta conta não está logada na Twitch nem na Kick'; return; }
  }
  dado = await lerLista(wc);
  // A lista de lives é a mesma para todos: se a página desta conta ainda não a tem, vale a da Conta 1
  const wc1 = views[TW_AUTO_CONTA]?.webContents;
  if (!dado?.tw && !dado?.kk && i !== TW_AUTO_CONTA && wc1 && !wc1.isDestroyed()) dado = await lerLista(wc1);
  twAuto.ultima = Date.now();
  const { tw, kk } = dado ?? {};
  if (!tw && !kk) {
    twAuto.erro = 'o jogo ainda não mandou a lista de lives (a conta está logada?)';
    twAutoLog(`Conta ${i + 1}: sem dados de lives do jogo ainda`);
    pushTwitchState();
    return;
  }
  if (i === TW_AUTO_CONTA) { twListaUlt = assinaturaLives(tw, kk); twListaPend = ''; }
  const minus = minusculo;
  // Sem login na plataforma não adianta abrir: nenhuma das duas dá pontos. Então cada uma só entra
  // na conferência se a conta estiver logada nela.
  const [logTw, logKk] = await Promise.all([twUsuario(i), kickLogado(i)]);
  const lista = livesDoJogo(tw, kk);
  const noArTw = logTw ? lista.tw : [];
  const noArKk = logKk ? lista.kk : [];
  for (const o of tw?.oficiais ?? []) twOficiais.add(minus(o.login));
  for (const o of kk?.oficiais ?? []) twOficiais.add(`kick:${minus(o.slug)}`);
  twAuto.lista = [...noArTw, ...noArKk.map(s => `kick:${s}`)];
  if (!logTw && !logKk) {
    twAuto.noAr = 0; twAuto.abertas = [];
    twAuto.erro = 'pulei: a conta não está logada na Twitch nem na Kick';
    twAutoLog(`Conta ${i + 1}: pulei, sem login na Twitch e na Kick`);
    pushTwitchState();
    return;
  }
  // Kick: medido em 20/10/2026, a conta só ganha pontos em 2 lives por vez (~10 a cada 6 min em
  // cada), por mais que estejam abertas. E o resgate gasta pontos de UM canal. Então ficam só as
  // 2 lives no ar com mais pontos (as mais perto de um resgate); as outras da Kick são fechadas.
  // (os fora do ar só entram para a tela do jogo mostrar o saldo deles)
  const pontosKk = logKk ? await kickPontos(i, (kk?.oficiais ?? []).filter(o => o.ativo).map(o => minusculo(o.slug))) : {};
  const abertasKk = cfg.twitch.canais[i].filter(c => c.plat === 'kick' && noArKk.includes(c.login)).map(c => c.login);
  const trava = logKk ? kkConferirTravadas(i, abertasKk, pontosKk) : { recarregar: [], tirar: [], fora: new Set() };
  for (const s of trava.recarregar) {
    const v = twViews[i].get(`kick:${s}`);
    if (v?.webContents && !v.webContents.isDestroyed()) v.webContents.reload();
  }
  // As que ficam de qualquer jeito: a 📌 fixa, a do "ouvir" e a que está à vista no painel. Ocupam vaga, menos a que o jogo diz
  // que está fora do ar.
  const foraAr = { twitch: new Set((tw?.oficiais ?? []).filter(o => !o.aoVivo).map(o => minus(o.login))), kick: new Set((kk?.oficiais ?? []).filter(o => !o.aoVivo).map(o => minus(o.slug))) };
  const segura = c => !!c.fixo || twAVista(i, canalId(c)) || (cfg.twitch.ouvir?.conta === i && cfg.twitch.ouvir?.id === canalId(c));
  const fixasKk = cfg.twitch.canais[i].filter(c => c.plat === 'kick' && c.video !== false && segura(c) && !foraAr.kick.has(c.login)).map(c => c.login);
  const kickAlvo = noArKk.filter(s => !trava.fora.has(s) && !fixasKk.includes(s)).sort((a, b) => (pontosKk[b] ?? -1) - (pontosKk[a] ?? -1)).slice(0, Math.max(0, KICK_MAX - fixasKk.length));
  // Só mexe nas lives da Kick abertas se o jogo mandou a lista dela (sem lista, não fecha nada)
  const fechadas = logKk && kk
    ? cfg.twitch.canais[i].filter(c => c.plat === 'kick' && !kickAlvo.includes(c.login) && !segura(c)).map(canalId)
    : [];
  for (const id of fechadas) twRemove(i, id);
  // Twitch, desde 04/11/2026: igual à Kick. Ficam as lives no ar com mais pontos (as mais perto de um resgate; empate,
  // a que já está com vídeo e depois a mais assistida), e o resto fecha. Fecha só canal oficial do jogo ou que já
  // esteve na lista (`vistas`, pedido do usuário em 26/10/2026): o que a pessoa abriu e nunca esteve nela fica, e o que
  // está à vista no painel, no "ouvir" ou com o 📌 também. Só que tudo o que fica com vídeo nesta conta ocupa uma das 2 vagas
  // da Twitch dela. Sem a lista no bloco do jogo, não fecha nada.
  const vistas = new Set(cfg.twitch.vistas);
  const nVistas = vistas.size;
  noArTw.forEach(l => vistas.add(l));
  if (vistas.size !== nVistas) cfg.twitch.vistas = [...vistas];
  const oficiaisTw = new Set((tw?.oficiais ?? []).map(o => minus(o.login)));
  const estadosTw = logTw ? await twLivesEstado(i) : {};
  for (const [l, e] of Object.entries(estadosTw)) twGuardarPontos(i, l, e.pontos);
  const pontosTw = (twSaldos(i).pontos ??= {});
  const fechavel = c => c.plat === 'twitch' && (oficiaisTw.has(c.login) || vistas.has(c.login)) && !segura(c);
  const fixas = cfg.twitch.canais[i].filter(c => c.plat === 'twitch' && c.video && !fechavel(c) && !foraAr.twitch.has(c.login)).map(c => c.login);
  const comVideo = new Set(cfg.twitch.canais[i].filter(c => c.plat === 'twitch' && c.video).map(c => c.login));
  const espect = new Map((tw?.oficiais ?? []).map(o => [minus(o.login), Number(o.espectadores) || 0]));
  const twAlvo = noArTw.filter(l => !fixas.includes(l))
    .sort((a, b) => (pontosTw[b] ?? -1) - (pontosTw[a] ?? -1) || comVideo.has(b) - comVideo.has(a) || (espect.get(b) ?? 0) - (espect.get(a) ?? 0))
    .slice(0, Math.max(0, TW_MAX - fixas.length));
  const foraDoAr = logTw && Array.isArray(tw?.oficiais)
    ? cfg.twitch.canais[i].filter(c => fechavel(c) && !twAlvo.includes(c.login)).map(canalId)
    : [];
  for (const id of foraDoAr) twRemove(i, id);
  // A que ficou e era só o chat passa para o vídeo: é ele que dá os pontos
  for (const c of cfg.twitch.canais[i]) {
    if (c.plat !== 'twitch' || c.video || !twAlvo.includes(c.login)) continue;
    c.video = true;
    twViews[i].get(canalId(c))?.webContents.loadURL(twUrl(c));
  }
  const alvo = [...twAlvo.map(login => ({ login, plat: 'twitch' })), ...kickAlvo.map(login => ({ login, plat: 'kick' }))];
  const jaAbertas = new Set(cfg.twitch.canais[i].map(canalId));
  const querAbrir = alvo.filter(c => !jaAbertas.has(canalId(c)));
  const livreMb = os.freemem() / 1048576;
  const novas = i === TW_AUTO_CONTA ? querAbrir : querAbrir.filter((_c, k) => livreMb - (k + 1) * TW_MEM_LIVE >= TW_MEM_LIVRE);
  const semMem = querAbrir.filter(c => !novas.includes(c)).map(canalId);
  for (const c of novas) twAdd(i, c, { show: false });
  saveCfg();
  applyTwitchVisibility();
  twDestravar(i, estadosTw);
  twBaixarQualidade(i, estadosTw);
  // A que acabou de abrir só tem vídeo daqui a pouco: confere a qualidade dela em 1 min
  setTimeout(async () => { if (!win?.isDestroyed()) twBaixarQualidade(i, await twLivesEstado(i)); }, VEND_TESTE ? 800 : 60000);
  // Se o vídeo das que ficaram está mesmo rodando (é o que dá os pontos)
  const videoTxt = Object.entries(estadosTw).filter(([l]) => cfg.twitch.canais[i].some(c => c.plat === 'twitch' && c.login === l))
    .map(([l, e]) => `${l} ${e.aviso ? 'pede confirmação na página (clique nela no painel)' : e.tocando ? `tocando ${e.altura}p${e.codec ? ` ${e.codec}` : ''}` : 'parada'}`).join(', ');
  twAuto.noAr = alvo.length + fixas.length + fixasKk.length - semMem.length;
  twAuto.abertas = novas.map(canalId);
  twAuto.pontos = { ...Object.fromEntries(Object.entries(pontosKk).map(([s, n]) => [`kick:${s}`, n])), ...pontosTw };
  twGanhoAnotar();
  twAuto.erro = [!logTw ? 'Twitch pulada (sem login)' : !logKk ? 'Kick pulada (sem login)' : '', semMem.length ? `pouca memória livre no PC: não abri ${semMem.join(', ')}` : ''].filter(Boolean).join('; ');
  twAutoLog(`Conta ${i + 1}: Twitch ${logTw ? `${noArTw.length} no ar com pontos (${noArTw.map(l => `${l}=${pontosTw[l] ?? '?'}`).join(', ') || 'nenhuma'}), mantidas ${[...fixas.map(l => `${l} (fica)`), ...twAlvo].join(', ') || 'nenhuma'}` : 'pulada, sem login'}; ` +
    `Kick ${logKk ? `${noArKk.length} no ar com pontos (${noArKk.map(s => `${s}=${pontosKk[s] ?? '?'}`).join(', ') || 'nenhuma'}), mantidas ${[...fixasKk.map(l => `${l} (fica)`), ...kickAlvo].join(', ') || 'nenhuma'}` : 'pulada, sem login'}; ` +
    `abri ${novas.length ? novas.map(canalId).join(', ') : 'nenhuma nova'}${fechadas.length ? `; fechei ${fechadas.join(', ')}` : ''}${semMem.length ? `; pouca memória livre (${Math.round(livreMb)} MB), não abri ${semMem.join(', ')}` : ''}` +
    `${trava.recarregar.length ? `; Kick parada há 20 min, recarreguei: ${trava.recarregar.join(', ')}` : ''}` +
    `${trava.tirar.length ? `; Kick seguiu parada depois de recarregar, fora da vaga: ${trava.tirar.map(s => `${s} por ${Math.round((kkVigiaConta[i][s].foraAte - Date.now()) / 3600e3)} h`).join(', ')}` : ''}` +
    `${foraDoAr.length ? `; fechei da Twitch: ${foraDoAr.join(', ')}` : ''}${videoTxt ? `; vídeo: ${videoTxt}` : ''}`);
  layout();
  pushTwitchState();
  twTelaEnviar(i);
  twSaldosAtualizar(i).catch(() => {});
}

// ---------- Aviso de voto do IdleHub ----------
// Em 18/11/2026 o jogo trocou o TopIdle pelo IdleHub.io (tela "Vote & Ganhe": 1 diamante a cada 2 votos, um voto por
// dia por nick, e o diamante cai sozinho). A mesma consulta que o jogo faz para montar essa tela (`/idlehub/me`, com o
// token da sessão da conta) diz se o voto está liberado, quanto falta e o link com o nick. O app só AVISA e abre o link;
// o voto a pessoa faz numa janela do app, na sessão da conta (ver abrirJanelaVoto).
// (Até 17/11 era `/topidle/me`, e o app conferia a hora também no site do TopIdle; o IdleHub não tem essa consulta,
// então vale a hora do jogo.)
const VOTO_JS = `(async () => {
  try {
    const s = JSON.parse(localStorage.getItem('sessao') || 'null');
    if (!s?.token) return null;
    const r = await fetch('/idlehub/me', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: s.token }) });
    if (!r.ok) return null;
    const d = await r.json();
    return { ativo: !!d.ativo, esperaMs: Number(d.esperaMs) || 0, url: String(d.url || ''), nick: String(d.identificador || s.nick || '') };
  } catch { return null; }
})()`;
const votos = [null, null, null, null];
const votoTimers = [];

async function votoChecar(i) {
  clearTimeout(votoTimers[i]);
  if (!licenca.contaLiberada(i)) return;
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed()) return;
  let d = null;
  if (/^https:\/\/pokeidle\.io\//.test(wc.getURL())) d = await wc.executeJavaScript(VOTO_JS).catch(() => null);
  const antes = !!votos[i]?.pode, primeira = votos[i] === null && !votoTimers[`ok${i}`];
  votos[i] = d ? { ...d, pode: d.ativo && d.esperaMs <= 0 } : null;
  if (primeira || antes !== !!votos[i]?.pode) {
    votoTimers[`ok${i}`] = true;
    const h = Math.ceil((votos[i]?.esperaMs ?? 0) / 60000);
    twAutoLog(`Voto Conta ${i + 1}: ${!d ? 'sem resposta (conta logada?)' : !d.ativo ? 'voto desligado no jogo' : votos[i].pode ? 'liberado' : `falta ${Math.floor(h / 60)}h${String(h % 60).padStart(2, '0')}`}`);
  }
  if (votos[i]?.pode && !antes) avisarVoto(i);
  // Olha de novo logo depois de a recarga acabar, ou a cada 15 min
  const v = votos[i];
  const prox = v && !v.pode && v.esperaMs > 0 ? Math.min(v.esperaMs + 30000, 15 * 60000) : 15 * 60000;
  votoTimers[i] = setTimeout(() => votoChecar(i), prox);
  pushState();
}

// Voto em 1 clique (22/11/2026, pedido do usuário): quando o voto de uma conta libera, a janela do IdleHub dela já abre
// escondida, com a página carregada (a verificação do Cloudflare roda enquanto isso). As contas que liberam juntas viram
// um aviso só; o clique mostra a 1ª, e cada uma que vota fecha sozinha e mostra a próxima. O clique de votar é da pessoa:
// o app não clica no botão nem mexe na verificação, só prepara, confere no jogo se o voto entrou e passa para a próxima.
const votoFila = [];
let votoAvisoT = null;
function avisarVoto(i) {
  const v = votos[i];
  twAutoLog(`Voto liberado na Conta ${i + 1} (${v?.nick || cfg.names[i]})`);
  if (v?.url && /^https:\/\//i.test(v.url)) {
    abrirJanelaVoto(i, v.url, { escondida: true });
    if (!votoFila.includes(i)) votoFila.push(i);
  }
  clearTimeout(votoAvisoT);
  votoAvisoT = setTimeout(votoAvisar, 30000);
}
// Desde 08/12/2026 (pedido do dono) a janela da 1ª conta aparece sozinha na frente, já carregada: falta só o clique de
// votar, que continua sendo da pessoa (a página tem a verificação do Cloudflare). O aviso do Windows segue junto.
function votoAvisar() {
  const contas = votoFila.filter(i => votos[i]?.pode);
  if (!contas.length) return;
  if (!votoWins.some(w => w && !w.isDestroyed() && w.isVisible())) votoMostrarProxima();
  if (!Notification.isSupported()) return;
  const nomes = contas.map(i => cfg.names[i]).join(', ');
  const n = new Notification({
    title: contas.length > 1 ? `${contas.length} votos disponíveis no IdleHub` : 'Voto disponível no IdleHub',
    body: `${nomes}: ${contas.length > 1 ? 'a janela da primeira já abriu na frente. Depois de votar, a próxima abre sozinha.' : 'a janela já abriu na frente. É só clicar em votar.'}`
  });
  dcAviso('voto', n.title, n.body);
  n.on('click', () => votoMostrarProxima());
  n.show();
}
// Mostra a próxima conta da fila que ainda pode votar; as que não podem mais saem da fila e a janela fecha
function votoMostrarProxima() {
  while (votoFila.length) {
    const i = votoFila[0];
    const w = votoWins[i];
    if (votos[i]?.pode && w && !w.isDestroyed()) return abrirVoto(i);
    votoFila.shift();
    if (w && !w.isDestroyed()) w.close();
  }
}
// Com a janela à vista, confere no jogo a cada 20 s se o voto entrou: entrou, fecha e mostra a próxima
const votoVigias = [];
function votoVigiar(i) {
  clearInterval(votoVigias[i]);
  let voltas = 0;
  votoVigias[i] = setInterval(async () => {
    const w = votoWins[i];
    if (!w || w.isDestroyed() || ++voltas > 45) return clearInterval(votoVigias[i]); // 15 min no máximo
    await votoChecar(i);
    if (votos[i] && !votos[i].pode) {
      clearInterval(votoVigias[i]);
      twAutoLog(`Voto Conta ${i + 1}: entrou; fechei a janela`);
      const k = votoFila.indexOf(i);
      if (k >= 0) votoFila.splice(k, 1);
      if (!w.isDestroyed()) w.close();
      setTimeout(votoMostrarProxima, 1500);
    }
  }, VEND_TESTE ? 500 : 20000);
}

// O voto abre numa janela do app, na SESSÃO DA CONTA (18/11/2026, pedido do usuário): o IdleHub conta 1 voto a cada 24 h
// por conta de login, então cada conta do jogo precisa do próprio login lá, e a janela guarda o de cada uma. Dá para
// entrar com o Google ou com o Discord: o usuário testou os dois na janela do app em 18/11/2026 (no TopIdle, em 26/10,
// o Google tinha recusado). Links que não são do IdleHub, do Discord ou do Google vão para o navegador.
const isVotoHost = host => /(^|\.)idlehub\.io$/.test(host);
const isLoginVotoHost = host => isVotoHost(host) || /(^|\.)discord\.com$|(^|\.)google\.com$/.test(host);
const votoWins = [];
function abrirJanelaVoto(i, url, { escondida = false } = {}) {
  const part = `persist:conta${i + 1}`;
  let w = votoWins[i];
  if (w && !w.isDestroyed()) {
    if (escondida) return w;
    // A que foi preparada escondida já está na página do voto: só aparece, sem recarregar
    if (w.isVisible() || w.webContents.getURL() !== url) w.loadURL(url);
    if (w.isMinimized()) w.restore();
    w.show();
    return w.focus();
  }
  w = votoWins[i] = new BrowserWindow({
    width: 1100, height: 850, parent: win, autoHideMenuBar: true, backgroundColor: '#0e0e10', show: !escondida,
    title: `Votar no IdleHub · ${cfg.names[i]}${votos[i]?.nick ? ` (${votos[i].nick})` : ''}`,
    webPreferences: { partition: part, contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  w.on('page-title-updated', e => e.preventDefault());
  if (escondida) w.webContents.setAudioMuted(true);
  w.webContents.setWindowOpenHandler(({ url: u }) => {
    try {
      if (isLoginVotoHost(new URL(u).hostname)) {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 760, autoHideMenuBar: true, webPreferences: { partition: part } } };
      }
    } catch {}
    shell.openExternal(u);
    return { action: 'deny' };
  });
  w.on('closed', () => { clearInterval(votoVigias[i]); setTimeout(() => votoChecar(i), 5000); });
  w.loadURL(url);
  return w;
}
function abrirVoto(i, url = votos[i]?.url) {
  if (!url || !/^https:\/\//i.test(url)) return;
  abrirJanelaVoto(i, url);
  votoWins[i]?.webContents.setAudioMuted(false);
  // O IdleHub avisa o jogo em segundos: a vigia vê o voto entrar, fecha a janela e mostra a próxima da fila
  votoVigiar(i);
}

// ⏸ PAUSAR AS LIVES (06/11/2026, pedido do usuário depois de fechar as lives à mão às 15:35 e o app reabrir sozinho às
// 15:46): fecha as páginas de todas as lives, nas 4 contas, e o app para de abrir, conferir, trocar e clicar no baú até
// a pessoa retomar. A lista de canais fica guardada, e a pausa continua depois de fechar e abrir o app. Retomar recria
// as páginas e confere na hora (as 2 + 2 com mais pontos). Abrir um canal pelo + do painel ou pelo jogo também retoma.
function twPausar() {
  if (cfg.twitch.pausado) return;
  cfg.twitch.pausado = true;
  cfg.twitch.ouvir = null;
  for (const m of twViews) {
    for (const v of m.values()) { win.contentView.removeChildView(v); if (!v.webContents.isDestroyed()) v.webContents.close(); }
    m.clear();
  }
  saveCfg();
  layout();
  applyTwitchVisibility();
  pushState();
  twAutoLog('Lives PAUSADAS: fechei todas; o app não abre nenhuma até retomar');
  appLog('lives pausadas');
}
function twRetomar(motivo = '') {
  if (!cfg.twitch.pausado) return;
  cfg.twitch.pausado = false;
  saveCfg();
  for (let i = 0; i < TOTAL; i++) for (const c of cfg.twitch.canais[i]) if (!twViews[i].has(canalId(c))) twCreate(i, c);
  layout();
  applyTwitchVisibility();
  pushState();
  twAutoLog(`Lives retomadas${motivo ? ` (${motivo})` : ''}`);
  appLog('lives retomadas');
  twAutoVerificar();
}

function twRemove(i, id) {
  const lista = cfg.twitch.canais[i];
  const at = lista.findIndex(c => canalId(c) === id);
  if (at < 0) return;
  lista.splice(at, 1);
  if (cfg.twitch.ouvir?.conta === i && cfg.twitch.ouvir?.id === id) cfg.twitch.ouvir = null;
  const v = twViews[i].get(id);
  if (v) { win.contentView.removeChildView(v); v.webContents.close(); twViews[i].delete(id); }
  if (cfg.twitch.ativo[i] === id) { const c = lista[Math.min(at, lista.length - 1)]; cfg.twitch.ativo[i] = c ? canalId(c) : ''; }
  saveCfg();
  layout();
  applyTwitchVisibility();
  pushState();
}

function twToggleVideo(i, id) {
  const c = cfg.twitch.canais[i].find(x => canalId(x) === id);
  if (!c) return;
  c.video = !c.video;
  saveCfg();
  twViews[i].get(id)?.webContents.loadURL(twUrl(c));
  applyTwitchVisibility();
  pushState();
}

const twAVista = (i, id) => cfg.twitch.open && i === active && cfg.twitch.ativo[i] === id;
const ouvindoFora = (i, id) => cfg.twitch.ouvir?.conta === i && cfg.twitch.ouvir?.id === id && !twAVista(i, id);
// As que tocam fora da janela (ver `layout`): a do "ouvir" e a da Twitch com vídeo. A da Kick toca escondida mesmo.
const tocaFora = (i, id) => ouvindoFora(i, id) ||
  (!id.startsWith('kick:') && !twAVista(i, id) && cfg.twitch.canais[i].some(c => canalId(c) === id && c.video));

// A página da Twitch que toca fora da janela não precisa desenhar o que ninguém vê: o chat de uma live movimentada
// custava ~70% de um núcleo (107% contra 39% de uma live calma, medido em 04/11/2026). O saldo de pontos fica junto do
// campo do chat, que continua lá.
const TW_CSS_FORA = `.chat-scrollable-area__message-container, .chat-list__list-container, .side-nav, [data-a-target="side-nav-bar"],
  .channel-info-content, .about-section, .channel-panels { display: none !important; }`;
// Guarda TODAS as chaves: a live que abre fora da janela recebe o CSS duas vezes (ao ser criada, com a página carregando,
// e no dom-ready), e com uma chave só a outra cópia ficava para sempre, sem chat quando a pessoa fosse ver a live.
const twCssFora = new WeakMap(); // webContents -> { quer, chaves }
async function twAplicarCssFora(wc, fora, paginaNova = false) {
  if (wc.isDestroyed()) return;
  let e = twCssFora.get(wc);
  if (!e) twCssFora.set(wc, e = { quer: false, chaves: [] });
  if (!paginaNova && fora === e.quer) return;
  e.quer = fora;
  if (fora) {
    const k = await wc.insertCSS(TW_CSS_FORA).catch(() => null);
    if (k == null || wc.isDestroyed()) return;
    // Mudou de ideia enquanto o CSS entrava: ele sai na hora
    if (e.quer) e.chaves.push(k); else wc.removeInsertedCSS(k).catch(() => {});
  } else {
    for (const k of e.chaves.splice(0)) wc.removeInsertedCSS(k).catch(() => {});
  }
}

function applyTwitchVisibility() {
  const ouvir = cfg.twitch.ouvir; // { conta, id } da live escolhida para ficar ouvindo, ou null
  layout(); // reposiciona as lives que tocam fora da janela
  twViews.forEach((m, i) => m.forEach((v, id) => {
    const visible = twAVista(i, id);
    v.setVisible(visible || tocaFora(i, id));
    if (!visible && twAltas.has(`${i}|${id}`) && !(ouvir?.conta === i && ouvir?.id === id)) twQualidade(i, id, false);
    if (!id.startsWith('kick:')) twAplicarCssFora(v.webContents, !visible && tocaFora(i, id));
    // Com uma live no "ouvir", só ela tem som (esteja à vista ou não). Sem ela, o som é da live
    // à vista e com vídeo; as escondidas (que rodam com vídeo pelos pontos) ficam mudas.
    const c = cfg.twitch.canais[i].find(x => canalId(x) === id);
    const som = ouvir ? ouvir.conta === i && ouvir.id === id : visible && c?.video;
    v.webContents.setAudioMuted(!som);
    // Desacelerar a live (ver `desacelera`): só a que está só no chat — escondido, ele gastava ~4,5% de um núcleo
    // desenhando, e desacelerado 0,4% (teste de 26/10/2026). A com vídeo NUNCA: o bônus são pontos por assistir, e em
    // 26/10/2026 a Kick escondida e desacelerada seguiu tocando o vídeo mas parou de dar pontos (faturetosl e biscoitao
    // ficaram 24 min sem ganhar, contra ~10 a cada 6 min soltas); e a do "ouvir" tem que tocar com o app minimizado.
    v.webContents.setBackgroundThrottling(desacelera() && !c?.video);
  }));
}

// Liga/desliga o "ouvir" de uma live. Uma por vez: escolher outra troca o som de lugar.
function twOuvir(i, id) {
  const atual = cfg.twitch.ouvir;
  if (atual && atual.conta === i && atual.id === id) {
    cfg.twitch.ouvir = null;
  } else {
    const c = cfg.twitch.canais[i].find(x => canalId(x) === id);
    if (!c) return;
    cfg.twitch.ouvir = { conta: i, id };
    // O som vem do vídeo: a live que estava só no chat passa para o vídeo
    if (!c.video) { c.video = true; twViews[i].get(id)?.webContents.loadURL(twUrl(c)); }
    const v = twViews[i].get(id);
    if (!v) return;
    // O player pode ter guardado "mudo" ou volume zero; destrava quando o vídeo existir
    const destravar = () => v.webContents.executeJavaScript(
      `document.querySelectorAll('video').forEach(x => { x.muted = false; if (!x.volume) x.volume = 0.5; if (x.paused) x.play().catch(() => {}); })`).catch(() => {});
    setTimeout(destravar, 1500);
    setTimeout(destravar, 8000);
  }
  saveCfg();
  applyTwitchVisibility();
  pushState();
}

// Qual Twitch está logada nesta conta: a Twitch grava o nome do usuário no cookie "login"
async function twUsuario(i) {
  try {
    const cs = await session.fromPartition(`persist:conta${i + 1}`).cookies.get({ name: 'login' });
    return cs.find(c => /twitch\.tv$/.test(c.domain.replace(/^\./, '')))?.value ?? '';
  } catch { return ''; }
}

// A Kick logada deixa o cookie "session_token" no kick.com
async function kickLogado(i) {
  try {
    const cs = await session.fromPartition(`persist:conta${i + 1}`).cookies.get({ name: 'session_token' });
    return cs.some(c => /kick\.com$/.test(c.domain.replace(/^\./, '')) && c.value);
  } catch { return false; }
}

async function pushTwitchState() {
  if (!twbar || twbar.webContents.isDestroyed()) return;
  const conta = active;
  const [usuario, kick] = await Promise.all([twUsuario(conta), kickLogado(conta)]);
  if (twbar.webContents.isDestroyed()) return;
  const vendo = twVendo(conta);
  twbar.webContents.send('twstate', {
    conta,
    nome: cfg.names[conta],
    usuario,
    kick,
    canais: cfg.twitch.canais[conta].map(c => ({ ...c, id: canalId(c), pontos: twAutos[conta].pontos[canalId(c)] ?? null, segue: !!cfg.twitch.seguidos?.[conta]?.[canalId(c)] })),
    vendo: vendo ? { ...vendo, id: canalId(vendo), fixo: !!cfg.twitch.canais[conta].find(c => canalId(c) === canalId(vendo))?.fixo } : null,
    ativo: cfg.twitch.ativo[conta],
    lista: cfg.twitch.lista,
    // A live no "ouvir" (pode ser de outra conta: aí a barra mostra para dar para desligar)
    ouvir: cfg.twitch.ouvir ? {
      ...cfg.twitch.ouvir,
      nome: cfg.twitch.canais[cfg.twitch.ouvir.conta]?.find(c => canalId(c) === cfg.twitch.ouvir.id)?.login ?? '',
      contaNome: cfg.names[cfg.twitch.ouvir.conta]
    } : null,
    max: twMax, temVista: !!twVistaAtual(), noAr: twNoAr(conta), noArAberto: cfg.twitch.noAr !== false,
    auto: { ...twAutos[conta], proxima: twAuto.proxima },
    bau: { ligado: !!cfg.twitch.bau, hoje: twBauHoje() },
    kickRes: { ligado: twMarcas(conta).kickRes, hoje: kkResHoje(conta), aviso: twAutos[conta].kickRes || '' },
    twRes: { ligado: twMarcas(conta).twRes, hoje: twResHoje(conta), aviso: twAutos[conta].twRes || '' },
    kickDia: { ligado: twMarcas(conta).kickDia, hoje: kkDiaHoje(conta), aviso: twAutos[conta].kickDia || '' },
    pausado: !!cfg.twitch.pausado,
    total: cfg.twitch.canais.reduce((s, l) => s + l.length, 0)
  });
}

// Janela de login da Twitch, na sessão da conta. Fecha sozinha quando o login entra, e os
// chats daquela conta recarregam já logados.
// Na Kick o login é um pop-up dentro do site: a janela abre o kick.com e a pessoa clica em entrar.
const twLoginWins = {};
function twAbrirLogin(i, plat = 'twitch') {
  const chave = `${plat}${i}`;
  if (twLoginWins[chave] && !twLoginWins[chave].isDestroyed()) return twLoginWins[chave].focus();
  const part = `persist:conta${i + 1}`;
  const kick = plat === 'kick';
  const w = twLoginWins[chave] = new BrowserWindow({
    width: kick ? 1000 : 520, height: 780, parent: win, autoHideMenuBar: true, backgroundColor: '#0e0e10',
    title: `Entrar na ${kick ? 'Kick' : 'Twitch'} · ${cfg.names[i]}`,
    webPreferences: { partition: part, contextIsolation: true, sandbox: true }
  });
  w.webContents.setAudioMuted(true);
  w.on('page-title-updated', e => e.preventDefault());
  w.webContents.setWindowOpenHandler(abrirPopupNaSessao(part));
  w.webContents.on('did-create-window', x => twGuardarPopup(i, part, x));
  for (const ev of ['did-navigate', 'did-navigate-in-page']) w.webContents.on(ev, twVendoMudou);
  const ses = session.fromPartition(part);
  let entrouAgora = false;
  const aoMudarCookie = (_e, cookie, _cause, removed) => {
    const dom = cookie.domain.replace(/^\./, '');
    const entrou = kick ? cookie.name === 'session_token' && /kick\.com$/.test(dom) && cookie.value
      : cookie.name === 'login' && /twitch\.tv$/.test(dom);
    if (removed || !entrou) return;
    entrouAgora = true;
    setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 2000);
  };
  ses.cookies.on('changed', aoMudarCookie);
  w.on('closed', () => {
    ses.cookies.removeListener('changed', aoMudarCookie);
    for (const [id, v] of twViews[i]) {
      if ((id.startsWith('kick:') === kick) && !v.webContents.isDestroyed()) v.webContents.reload();
    }
    twVendoMudou();
    // Entrou agora: as lives desta conta abrem já, sem esperar os 30 min
    if (entrouAgora) twAutoVerificar();
  });
  w.loadURL(kick ? 'https://kick.com/' : 'https://www.twitch.tv/login');
}

function toggleTwitch() {
  twMax = false;
  cfg.twitch.open = !cfg.twitch.open;
  saveCfg();
  layout();
  applyTwitchVisibility();
  pushState();
}

function select(i, focus = true) {
  if (i < 0 || i >= TOTAL) return;
  if (cfg.inicio) { cfg.inicio = false; clearInterval(inicioTimer); }
  cfg.jogo = 'pokeidle';
  active = i;
  cfg.active = i;
  saveCfg();
  applyVisibility(focus);
}

function toggleGrid() {
  cfg.grid = !cfg.grid;
  saveCfg();
  applyVisibility();
}

// 🍃 Ultra leve: o desacelerar em tudo (contas e chats; as lives com vídeo não), o movimento reduzido do jogo e a faxina
// de memória.
function toggleUltra() {
  cfg.ultra = !cfg.ultra;
  saveCfg();
  appLog(`ultra leve ${cfg.ultra ? 'LIGADO' : 'desligado'}`);
  views.forEach(v => aplicarMovimento(v.webContents));
  applyVisibility(false);
}

// ---------- 🍃 Ultra leve: faxina de memória ----------
// Página ESCONDIDA que passa muito do normal em 3 leituras seguidas (15 min) é recarregada, no máximo 1x por
// hora cada. Na madrugada de 25 para 26/10/2026 o app foi de 6,1 para 9 GB em 9,5 h com as mesmas 13 lives.
// Uma conta do jogo recarregada volta em segundos (o servidor segura a caçada por 90 s numa reconexão); cada
// conta espera o sniper dela ficar livre (a Conta 1, também os monitores). Pela memória PRIVADA de cada página — o
// normal, em 26/10, era conta 250–550 MB, chat da Twitch ~190 MB e vídeo da Kick ~280 MB.
const FAXINA_MB = { conta: 1000, twitch: 800, kick: 800 };
const faxinaLeituras = new WeakMap(); // webContents -> leituras seguidas acima do limite
const faxinaFeita = new WeakMap();    // webContents -> quando a faxina recarregou
async function contaLivre(i) {
  if (i === PRECO_CONTA && (pkmOcupado || pkmPendente || precoColetando)) return false;
  const wc = views[i]?.webContents;
  if (!wc || wc.isDestroyed()) return false;
  return wc.executeJavaScript('(s => !s || (!Object.keys(s.agendados).length && !Object.keys(s.pendentes).length))(window.__pkmSniper)').catch(() => false);
}
async function faxina(de) {
  const ouvindo = (i, id) => cfg.twitch.ouvir?.conta === i && cfg.twitch.ouvir?.id === id;
  const paginas = [
    ...views.map((v, i) => ({ wc: v.webContents, tipo: 'conta', nome: cfg.names[i], i, escondida: !cfg.grid && i !== active })),
    ...twViews.flatMap((m, i) => [...m].map(([id, v]) => ({
      wc: v.webContents, tipo: id.startsWith('kick:') ? 'kick' : 'twitch', nome: `a live ${id}`, escondida: !twAVista(i, id) && !ouvindo(i, id)
    })))
  ];
  for (const p of paginas) {
    const m = de(p.wc);
    if (!m) continue;
    const mb = Math.round((m.memory.privateBytes ?? m.memory.workingSetSize) / 1024);
    const n = mb > FAXINA_MB[p.tipo] ? (faxinaLeituras.get(p.wc) ?? 0) + 1 : 0;
    faxinaLeituras.set(p.wc, n);
    if (n < 3 || !p.escondida || p.wc.isLoading() || Date.now() - (faxinaFeita.get(p.wc) ?? 0) < 60 * 60000) continue;
    if (p.tipo === 'conta' && !(await contaLivre(p.i))) continue;
    faxinaFeita.set(p.wc, Date.now());
    faxinaLeituras.set(p.wc, 0);
    appLog(`ultra leve: recarreguei ${p.nome}, escondida com ${mb} MB de memória privada há 15 min`);
    p.wc.reload();
  }
}

function changeGridZoom(delta) {
  if (!cfg.grid) return;
  cfg.gridZoom = delta === 0 ? defaults.gridZoom
    : Math.min(1, Math.max(0.3, Math.round((cfg.gridZoom + delta) * 100) / 100));
  saveCfg();
  views.forEach(v => applyZoom(v.webContents));
  pushState();
}

ipcMain.on('jogo:escuta', e => { e.returnValue = WS_ESCUTA + HUNT_ESCUTA; }); // pedida pelo jogo-preload.js
function createGameView(i) {
  const part = `persist:conta${i + 1}`; // sessão separada e salva em disco
  const ses = session.fromPartition(part);
  // O user agent fica o padrão do Electron: disfarçado de Chrome, a verificação da Cloudflare
  // (Turnstile) do login do jogo falhava.
  // Bloqueia pedidos de permissão desnecessários (câmera, mic, notificações...)
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(['clipboard-sanitized-write', 'fullscreen'].includes(perm)));

  const v = new WebContentsView({
    webPreferences: {
      partition: part,
      backgroundThrottling: false,
      spellcheck: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'jogo-preload.js') // a escuta entra antes do jogo (ver lá)
    }
  });
  v.setBackgroundColor('#111111');
  const wc = v.webContents;

  // Pop-ups (login etc.) abrem dentro do app, na MESMA sessão da conta.
  // Links para outros sites (Discord, wiki externa...) vão para o navegador padrão.
  wc.setWindowOpenHandler(({ url }) => {
    try {
      const host = new URL(url).hostname;
      // Canal da Twitch clicado no jogo (tela "Bônus Twitch"): abre no painel desta conta. Nunca no navegador (11/12/2026)
      if (isTwitchHost(host) || isKickHost(host)) {
        if (!twAdd(i, url)) appLog(`Conta ${i + 1}: o jogo pediu ${url} e não entrou nas lives do app; o navegador não foi aberto`);
        return { action: 'deny' };
      }
      // "Votar no IdleHub" do jogo: abre na janela de voto da conta, e o selo da barra volta a conferir em 3 min
      if (isVotoHost(host)) { abrirVoto(i, url); return { action: 'deny' }; }
      const authLike = /pokeidle\.io$|accounts\.google\.com|google\.com$|discord\.com$|facebook\.com$/.test(host);
      if (authLike) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520, height: 700, autoHideMenuBar: true,
            webPreferences: { partition: part }
          }
        };
      }
    } catch {}
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Se a página travar/crashar, recarrega sozinha
  wc.on('render-process-gone', () => setTimeout(() => wc.reload(), 3000));
  wc.on('unresponsive', () => setTimeout(() => { if (!wc.isDestroyed()) wc.reload(); }, 15000));
  ['did-start-loading', 'did-stop-loading'].forEach(ev => wc.on(ev, pushState));
  wc.on('did-finish-load', () => { applyZoom(wc); ecoJogoAgendar(i, cfg.ultra && !(cfg.grid || i === active)); }); // 🔋 a página recarregou
  wc.on('dom-ready', () => {
    applyFps(wc, i);
    aplicarMovimento(wc); // no Ultra leve; depois de uma queda do processo, prende o debugger de novo
    // A escuta vai nas 4 contas (a Reposição e a Melhor hunt usam em todas); o Sniper também (cada conta compra a
    // lista dela); o pedido-e-resposta dos monitores, só na Conta 1
    if (!licenca.contaLiberada(i)) return; // plano grátis: a conta 2, 3 ou 4 está sem o jogo
    wc.executeJavaScript(WS_ESCUTA + HUNT_ESCUTA + FICHA_PRECO_SCRIPT + RADAR_SCRIPT + SHINY_SCRIPT + `;window.__pkmRadar.ligar(${rdOpcoes().etiquetas})`).catch(() => {});
    wc.executeJavaScript((i === PRECO_CONTA ? PEDIR_SCRIPT : '') + SNIPER_SCRIPT).then(() => sniperEnviarConfig(i)).catch(() => {});
    wc.executeJavaScript(TELA_PONTOS_SCRIPT).then(() => twTelaEnviar(i)).catch(() => {});
    temaAplicar(i); // 🎨 o tema da conta (a página espera o estilo do jogo carregar)
  });
  // O Sniper da conta que olha o Mercado avisa pelo console quando tem anúncio para repassar às outras (sniperRepassar),
  // e a Conta 1 avisa quando a tela de bônus da Twitch ou da Kick abre (twTelaAberta)
  wc.on('console-message', e => {
    if (e.message === '__pkmSnRepasse' && i === sniperOlheiro) sniperRepassar();
    else if (e.message.startsWith('__pkmTelaPontos:')) twTelaAberta(i, e.message.slice(16)).catch(() => {});
    else if (e.message.startsWith('__pkmPrecoFicha:')) prFichaDoJogo(i, e.message.slice(16));
    else if (e.message.startsWith('__pkmPrecoDetalhe:')) prFichaDetalhe(i);
    else if (e.message === '__pkmRadarFila') rdColher(i);
    else if (e.message === '__pkmShinyFila') shColher(i);
  });

  // No modo grade, clicar dentro de um quadro torna aquela conta a selecionada
  wc.on('focus', () => { if (cfg.grid && active !== i) select(i, false); });

  // Atalhos dentro do jogo
  wc.on('before-input-event', (e, input) => handleKeys(e, input));

  if (!licenca.contaLiberada(i)) {
    // plano grátis: esta conta mostra o que o Premium libera, sem o jogo
    wc.on('will-navigate', (e, u) => { if (u.startsWith('https://pokemulti.app/premium')) { e.preventDefault(); licenca.pedirPremium('contas'); } });
    wc.loadFile(path.join(__dirname, 'conta-premium.html'), { query: { n: String(i + 1) } });
  } else wc.loadURL(GAME_URL);
  win.contentView.addChildView(v);
  return v;
}

// Tab e Ctrl+Tab vão para a próxima conta; com Shift, para a anterior. Segurar a tecla troca uma vez só. Com
// `tab` false fica só o Ctrl+Tab: nas páginas das lives o Tab completa nomes e emotes no chat, e a barra e a lista
// de lives tratam o Tab sozinhas (`proxima`), para não trocar de conta no meio de um nome ou canal sendo digitado.
function proximaConta(passo) { select((active + passo + TOTAL) % TOTAL); }

function handleKeys(e, input, tab = true) {
  if (input.type !== 'keyDown') return;
  // 🍎 No Mac, o Cmd faz o papel do Ctrl (11/12/2026, versão para Mac)
  const ctrl = input.control || (process.platform === 'darwin' && input.meta);
  if (ctrl && /^[1-4]$/.test(input.key)) { selecionar(Number(input.key) - 1); e.preventDefault(); }
  else if (input.key === 'Tab' && !input.alt && !(input.meta && process.platform !== 'darwin') && (ctrl || tab)) {
    e.preventDefault();
    if (!input.isAutoRepeat) proximaConta(input.shift ? -1 : 1);
  }
  else if (input.key === 'Escape' && twMax && !twCheia) { twMaximizar(false); e.preventDefault(); }
  else if (ctrl && input.key.toLowerCase() === 'g') { toggleGrid(); e.preventDefault(); }
  else if (ctrl && (input.key === '=' || input.key === '+')) { changeGridZoom(0.05); e.preventDefault(); }
  else if (ctrl && input.key === '-') { changeGridZoom(-0.05); e.preventDefault(); }
  else if (ctrl && input.key === '0') { changeGridZoom(0); e.preventDefault(); }
  else if (ctrl && input.key.toLowerCase() === 't') { toggleTwitch(); e.preventDefault(); }
  else if (input.key === 'F5' || (process.platform === 'darwin' && input.meta && input.key.toLowerCase() === 'r')) { contaAVista().webContents.reload(); e.preventDefault(); }
  else if (input.key === 'F12') { contaAVista().webContents.toggleDevTools(); e.preventDefault(); }
}

function createWindow() {
  win = new BrowserWindow({
    width: cfg.bounds.width,
    height: cfg.bounds.height,
    minWidth: 600,
    minHeight: 400,
    title: app.getName().includes('teste') ? 'PokeMulti (TESTE)' : 'PokeMulti',
    backgroundColor: '#111111',
    autoHideMenuBar: true,
    webPreferences: { backgroundThrottling: false }
  });
  // 🍎 No Mac, sem o menu do app não há Cmd+C, Cmd+V nem Cmd+Q: lá fica o menu padrão (o PokeMulti, Editar e Janela)
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
    { label: app.getName(), submenu: [{ role: 'about', label: `Sobre o ${app.getName()}` }, { type: 'separator' }, { role: 'hide', label: `Ocultar o ${app.getName()}` },
      { role: 'hideOthers', label: 'Ocultar os outros' }, { role: 'unhide', label: 'Mostrar tudo' }, { type: 'separator' }, { role: 'quit', label: `Sair do ${app.getName()}` }] },
    { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, { type: 'separator' }, { role: 'cut', label: 'Recortar' },
      { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] },
    { label: 'Janela', submenu: [{ role: 'minimize', label: 'Minimizar' }, { role: 'zoom', label: 'Zoom' }, { type: 'separator' }, { role: 'front', label: 'Trazer tudo para a frente' }] }
  ]) : null);

  bar = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  bar.webContents.loadFile(path.join(__dirname, 'toolbar.html'));
  licenca.ligarBarra(bar.webContents, win);
  bar.webContents.on('before-input-event', (e, input) => handleKeys(e, input, false));
  win.contentView.addChildView(bar);

  for (let i = 0; i < TOTAL; i++) views.push(createGameView(i));
  criarInicio(); // 🏠 por cima das contas
  // 🎮 O menu dos jogos à esquerda
  jogosView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true } });
  jogosView.setBackgroundColor('#111116');
  jogosView.webContents.loadFile(path.join(__dirname, 'jogos.html'));
  jogosView.webContents.on('before-input-event', (e, input) => handleKeys(e, input, false));
  jogosView.webContents.on('did-finish-load', pushState);
  win.contentView.addChildView(jogosView);

  // Barra das lives (fica por cima do painel da Twitch)
  twbar = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  twbar.webContents.loadFile(path.join(__dirname, 'twitchbar.html'));
  twbar.webContents.on('before-input-event', (e, input) => handleKeys(e, input, false));
  twbar.webContents.on('did-finish-load', pushTwitchState);
  win.contentView.addChildView(twbar);

  // Config antiga ou mexida à mão: garante a forma esperada, e reabre as lives salvas
  const tw = cfg.twitch = { ...defaults.twitch, ...(cfg.twitch || {}) };
  for (let i = 0; i < TOTAL; i++) {
    tw.canais[i] = (Array.isArray(tw.canais[i]) ? tw.canais[i] : []).map(normCanal).filter(Boolean);
    tw.ativo[i] = tw.canais[i].some(c => canalId(c) === tw.ativo[i]) ? tw.ativo[i] : (tw.canais[i][0] ? canalId(tw.canais[i][0]) : '');
  }
  const o = tw.ouvir;
  if (!o || !tw.canais[o.conta]?.some(c => canalId(c) === o.id)) tw.ouvir = null;
  // Os canais que já estiveram na lista de lives do jogo (para fechar a live quando ela sai da lista). Na primeira
  // vez, vêm do registro das conferências
  if (!Array.isArray(tw.vistas)) {
    const vistas = new Set();
    try {
      const reg = fs.readFileSync(path.join(app.getPath('userData'), 'twitch-auto.log'), 'utf8');
      for (const m of reg.matchAll(/no ar com bônus \(([^)]*)\)/g)) {
        for (const l of m[1].split(', ')) if (l !== 'nenhuma' && /^[a-z0-9_]{3,25}$/.test(l)) vistas.add(l);
      }
    } catch {}
    tw.vistas = [...vistas];
  }

  active = Math.min(Math.max(cfg.active || 0, 0), TOTAL - 1);
  // Com as lives pausadas (⏸ no painel), as páginas só voltam ao retomar
  if (!tw.pausado) for (let i = 0; i < TOTAL; i++) tw.canais[i].forEach(c => twCreate(i, c));
  applyVisibility();

  win.on('resize', layout);
  // Foco: a conta à vista volta ao limite normal; sem foco, cai para FPS_SEM_FOCO (ver fpsFor)
  const fpsDoFoco = () => views.forEach((v, i) => applyFps(v.webContents, i));
  win.on('focus', fpsDoFoco);
  win.on('blur', fpsDoFoco);
  win.on('unresponsive', () => appLog('janela principal sem resposta'));
  win.on('responsive', () => appLog('janela principal voltou a responder'));
  // ❓ Ajuda e o ícone perto do relógio (21/11/2026, iguais aos da venda). A Ajuda vem antes: o menu do ícone pergunta a ela
  // se há atualização pelo app (só na venda).
  ajuda.ligar({ janela: win, licenca, appLog });
  bandeja.ligar(win, { config: cfg, salvarConfig: saveCfg, appLog });
  win.on('close', e => {
    if (bandeja.segurarFechar(e)) return;
    appLog('janela principal fechando');
    clearInterval(metricsTimer);
    clearInterval(flushTimer);
    if (twSaldoJanela && !twSaldoJanela.isDestroyed()) twSaldoJanela.destroy();
    if (twResJanela && !twResJanela.isDestroyed()) twResJanela.destroy();
    flushAll(); // grava o login de cada conta antes de fechar
    const [width, height] = win.getSize();
    cfg.bounds = { width, height };
    saveCfg();
    // Fecha as páginas do jogo (e da Twitch) já, para as conexões caírem na hora. Antes, os
    // processos das contas às vezes sobreviviam alguns segundos ao app, ainda conectados: o
    // servidor seguia contando 4 contas online neste IP e, reabrindo logo, recusava as novas
    // ("rede cheia"), deixando o jogo parado na tela de entrada.
    for (const v of [...views, ...twViews.flatMap(m => [...m.values()])]) {
      try { if (!v.webContents.isDestroyed()) v.webContents.close(); } catch {}
    }
  });
  bar.webContents.on('did-finish-load', pushState);

  // Uso de memória (por conta) a cada 5s na barra (minimizado, ninguém vê a barra)
  const metricsTimer = setInterval(() => {
    if (!bar || bar.webContents.isDestroyed() || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return; // ao sair, a janela pode já ter ido
    const metrics = app.getAppMetrics();
    const proc = v => {
      if (v.webContents.isDestroyed()) return null;
      const pid = v.webContents.getOSProcessId();
      return metrics.find(x => x.pid === pid) ?? null;
    };
    const mem = views.map(v => { const m = proc(v); return m ? Math.round(m.memory.workingSetSize / 1024) : null; }); // MB
    const cpu = views.map(v => { const m = proc(v); return m ? Math.round(m.cpu.percentCPUUsage) : null; });
    bar.webContents.send('metrics', { mem, cpu });
  }, 5000);

  // O Chromium grava o localStorage (onde fica o login do jogo) no disco só de vez em quando.
  // Forçar a cada 30s garante que o login sobrevive mesmo a um fechamento brusco.
  const flushTimer = setInterval(flushAll, 30000);

  // Memória a cada 5 min: do app (soma dos processos), de cada conta, das lives e da GPU, e livre no PC.
  // No Ultra leve a faxina usa a mesma leitura.
  const memLog = () => {
    const met = app.getAppMetrics();
    const porPid = new Map(met.map(m => [m.pid, m]));
    const de = wc => (wc.isDestroyed() ? null : porPid.get(wc.getOSProcessId()) ?? null);
    const mb = kb => Math.round((kb ?? 0) / 1024);
    const total = mb(met.reduce((s, m) => s + (m.memory?.workingSetSize ?? 0), 0));
    const contas = views.map(v => { const m = de(v.webContents); return m ? mb(m.memory.workingSetSize) : '?'; });
    const lv = twViews.flatMap(m => [...m.values()]);
    const pidsLives = new Set(lv.map(v => de(v.webContents)?.pid).filter(Boolean));
    const lives = mb([...pidsLives].reduce((s, pid) => s + porPid.get(pid).memory.workingSetSize, 0));
    const gpu = met.find(m => m.type === 'GPU');
    // 🔋 CPU dos últimos 5 min (04/12/2026, para medir a economia do jogo): o tempo de CPU acumulado de cada processo, em % de
    // um núcleo. Processo que mudou de pid (recarregou) entra na próxima leitura.
    const agoraCpu = Date.now(), seg = (agoraCpu - (memLog.em || 0)) / 1000, ant = memLog.cpu || new Map();
    const usoDe = m => { const c = m?.cpu?.cumulativeCPUUsage, a = ant.get(m?.pid); return c != null && a != null && seg > 0 ? Math.max(0, (c - a) / seg * 100) : null; };
    const cpuContas = views.map(v => { const u = usoDe(de(v.webContents)); return u == null ? '?' : Math.round(u); });
    const cpuTotal = met.reduce((t, m) => { const u = usoDe(m); return u == null ? t : t + u; }, 0);
    // A CPU das lives, da GPU e do processo principal (10/12/2026)
    const somaCpu = pids => Math.round([...pids].reduce((t, pid) => t + (usoDe(porPid.get(pid)) ?? 0), 0));
    const pidsDe = lista => new Set(lista.map(v => de(v.webContents)?.pid).filter(Boolean));
    const cpuMais = cpuContas.some(x => x !== '?') ? `, lives ${somaCpu(pidsLives)}%, GPU ${gpu ? Math.round(usoDe(gpu) ?? 0) : '?'}%, principal ${Math.round(usoDe(met.find(m => m.type === 'Browser')) ?? 0)}%` +
      '' : '';
    memLog.cpu = new Map(met.map(m => [m.pid, m.cpu?.cumulativeCPUUsage])); memLog.em = agoraCpu;
    appLog(`memória: app ${total} MB, livre no PC ${Math.round(os.freemem() / 1048576)} MB, ${lv.length} lives abertas` +
      ` (contas ${contas.join('/')} MB, lives ${lives} MB, GPU ${gpu ? mb(gpu.memory.workingSetSize) : '?'} MB` +
      `${cfg.ultra ? ', ultra leve' : ''})` +
      (cpuContas.some(x => x !== '?') ? `; CPU 5 min: app ${Math.round(cpuTotal)}%, contas ${cpuContas.join('/')}%${cpuMais} (100% = 1 núcleo)` : ''));
    if (cfg.ultra) faxina(de);
  };
  appLog(`abriu (versão ${app.getVersion()}, Electron ${process.versions.electron})`);
  setTimeout(memLog, 60000);
  setInterval(memLog, 5 * 60000);

  gastosLigar(); // 🧾
  setTimeout(() => GT.comecar(), 100000);
  // Monitor de Preços: primeira conferência 2,5 min depois de abrir (o jogo já logou), depois a cada 10 min
  setTimeout(precoColetar, 150000);
  setInterval(precoTalvezColetar, 60000);
  setInterval(() => trTalvezAvisar().catch(e => appLog(`torre: aviso (${e.message})`)), 60000); // 🗼
  setInterval(() => pyTalvezAvisar().catch(e => appLog(`prey: aviso (${e.message})`)), 5 * 60000); // 🎯
  setTimeout(() => { psRodar().catch(() => {}); setInterval(() => psRodar().catch(e => appLog(`passe: ${e.message}`)), 10 * 60000); }, 120000); // 🎟
  setInterval(() => dcDms().catch(e => appLog(`discord: mensagens (${e.message})`)), 60000); // 🔔
  setTimeout(() => { abColetar().catch(() => {}); setInterval(() => abColetar().catch(e => appLog(`abates: ${e.message}`)), 10 * 60000); }, 90000); // 🗡
  // Monitor de Pokémons: começa 3,5 min depois de abrir (depois do de itens), e confere a cada minuto
  setTimeout(() => { pkmTalvezColetar(); setInterval(pkmTalvezColetar, 60000); }, 210000);
  setTimeout(() => { prTreinar(); setInterval(prTreinar, 10 * 60000, false); }, 10 * 60000); // 🧠 o modelo do 💲 Precificador
  // 📡 A varredura do Radar confere a cada 30 s se já passou o intervalo dela (e espera o Monitor de Pokémons)
  setTimeout(() => setInterval(() => rdVarrer().catch(e => appLog(`radar: varredura (${e.message})`)), 30000), 240000);
  // As fichas das vendas de antes do 💲 Precificador (uma vez só; ver pkmCompletarFichas)
  setTimeout(() => {
    const ir = () => pkmCompletarFichas().catch(e => appLog(`pokémons: completar fichas: erro (${e.message})`));
    ir(); setInterval(ir, 5 * 60000);
  }, process.env.PKM_COMPLETAR_TESTE === '1' ? 3000 : 330000);
  // Vendidos por dia: começa 4,5 min depois de abrir (depois dos dois), e confere a cada minuto
  setTimeout(() => { vendTick(); setInterval(vendTick, VEND_TESTE ? 200 : 60000); }, VEND_TESTE ? 1500 : 270000);
  // Dados do jogo (golpes e ícones das espécies): 5 min depois de abrir, se os guardados tiverem mais de 3 dias
  setTimeout(() => jogoMontar(), 300000);
  // O ritmo medido nas hunts (🗺): as corridas das 4 contas a cada 5 min, mesmo com a janela fechada
  setInterval(ritmoColetar, 5 * 60000);
  // 🔁 Parada na cidade, vai sozinha: olha as contas ligadas a cada 30 s
  setInterval(() => { huParadaFila = huParadaFila.then(huParadaTick).catch(e => appLog(`parada na cidade: ${e.message}`)); }, HU_PARADA_TESTE ? 1000 : 30000);

  // Sniper: guarda as compras e o registro mesmo com a janela dele fechada; e confere o repasse da conta que olha a
  // cada 5 s, para o caso de o aviso pelo console falhar
  sniperTimer = setTimeout(sniperLer, 30000);
  setInterval(() => { if (sniperOutrasComAlvo()) sniperRepassar(); }, 5000);
  // Reposição (bolas, poções e revives): as contas ligadas conferem o estoque a cada 20 s (a cada 3 s enquanto compram)
  setInterval(repTick, 3000);
  // 🛟 Vigia de conexão: a conta que cai é recarregada sozinha (ver vigiaTick)
  setInterval(() => vigiaTick().catch(e => appLog(`vigia: erro (${e.message})`)), VIGIA_CADA_MS);
  // 🏆 Caça do Top Catch (só age ligada; ver tcTick)
  setInterval(() => tcTick().catch(e => { tc.ocupado = false; tcLog(`erro: ${e.message}`); }), TC_CADA_MS);
  // 🏦 Caixa do projeto: a carteira do jogo na rede Solana a cada 10 min (a cada 2 enquanto houver fila); o painel de
  // Gemas do jogo, pela Conta 1, de hora em hora
  caixaAgendar(CAIXA_TESTE ? 3000 : 45000);
  caixaTimerPainel = setTimeout(caixaPainel, CAIXA_TESTE ? 8000 : 4 * 60000);

  // Voto do IdleHub: primeira consulta de cada conta ~1,5 min depois de abrir (o jogo já logou)
  for (let i = 0; i < TOTAL; i++) votoTimers[i] = setTimeout(() => votoChecar(i), 90000 + i * 5000);

  // Lives com bônus da Conta 1: primeira conferência 2 min depois de abrir (dá tempo do jogo
  // logar e receber a lista), depois a cada 30 min — e em ~1 min quando a lista do jogo muda
  const agendar = ms => { twAuto.proxima = Date.now() + ms; };
  agendar(2 * 60 * 1000);
  setTimeout(() => {
    twAutoVerificar();
    agendar(TW_AUTO_MS);
    setInterval(() => { twAutoVerificar(); agendar(TW_AUTO_MS); }, TW_AUTO_MS);
    setInterval(twListaVigiar, 60000);
  }, 2 * 60 * 1000);
  setInterval(() => twBauConferir().catch(() => {}), TW_BAU_MS);
  setInterval(() => twSeguirConferir().catch(e => twAutoLog(`❤ seguir: erro (${e.message})`)), TW_SEG_MS);
  setInterval(() => kkResgatarConferir().catch(() => {}), KK_RES_MS);
  setInterval(() => twResgatarConferir().catch(() => {}), TW_RES_MS);
  setTimeout(() => kkDiariaConferir().catch(() => {}), 3 * 60000);
  setInterval(() => kkDiariaConferir().catch(() => {}), KK_DIA_MS);
}

// ---------- 🛟 Vigia de conexão: a conta que perde a conexão com o jogo é recarregada sozinha ----------
// Em 08/11 e 11/11/2026 a Conta 1 ficou ~6 h sem conexão de madrugada (02h–08h51 e 05h–11h39) e só voltou quando
// alguém recarregou. Agora, a cada minuto, cada conta diz se o WebSocket do jogo está aberto. A conta que JÁ esteve
// conectada nesta abertura do app e fica 3 min sem conexão é recarregada; se não voltar, de novo depois de 3, 10 e
// 30 min e, daí em diante, de hora em hora. Não mexe: na conta que nunca conectou (tela de login), sem internet no PC,
// e quando o jogo fechou a conexão com o código 4001 (a conta entrou em outro lugar: recarregar derrubaria quem
// entrou, e os dois ficariam se derrubando). Avisa pelo Windows quando a 1ª recarga não resolve e quando a conta volta.
// Desliga com "vigia": { "ligado": false } no config.json (só a da sessão zumbi, mais abaixo: "zumbi": false).
const VIGIA_TESTE = process.env.PKM_VIGIA_TESTE === '1'; // o teste isolado encurta as esperas
const VIGIA_CADA_MS = VIGIA_TESTE ? 300 : 60000;
const VIGIA_FORA_MS = VIGIA_TESTE ? 1500 : 3 * 60000;
const VIGIA_ESPERAS_MS = VIGIA_TESTE ? [1500, 3000, 6000] : [3 * 60000, 10 * 60000, 30 * 60000, 60 * 60000];
const VIGIA_LOGIN_EXTERNO = 4001;
const vigiaNovo = () => ({ jaConectou: false, foraDesde: 0, tentativas: 0, proxima: 0, avisou: false, externo: false });
const vigia = Array.from({ length: TOTAL }, vigiaNovo);

// ---- A sessão zumbi (20/11/2026): o WebSocket continua aberto e a conta está numa hunt, mas o jogo parou de mandar o
// combate (a conta "caça" na tela e não ganha nada). O vigia de conexão não pegava, porque a conexão parece boa. Agora,
// a conta que JÁ recebeu combate nesta abertura do app e fica 5 min numa hunt sem nenhum pedaço dele é recarregada; se
// não voltar, de novo depois de 5, 10 e 30 min e, daí em diante, de hora em hora. Não conta o tempo no Centro Pokémon
// nem fora de hunt (aí o jogo não manda combate mesmo), e a conta que nunca recebeu combate não é mexida (um modo do
// jogo que não mande combate não vira recarga a cada 5 min). Avisa pelo Windows na 2ª recarga e quando volta.
const ZUMBI_MS = VIGIA_TESTE ? 1500 : 5 * 60000;
const ZUMBI_ESPERAS_MS = VIGIA_TESTE ? [1500, 3000, 6000] : [5, 10, 30, 60].map(m => m * 60000);
const zumbiNovo = () => ({ viuCombate: false, cacaDesde: 0, tentativas: 0, proxima: 0, avisou: false });
const zumbi = Array.from({ length: TOTAL }, zumbiNovo);
function vigiaZumbi(i, wc, r, agora) {
  const z = zumbi[i];
  if (r.bat) z.viuCombate = true;
  if (!r.caca) { z.cacaDesde = 0; return; }
  if (!z.cacaDesde) z.cacaDesde = agora;
  const quieto = agora - Math.max(r.bat || 0, r.entrou || 0, z.cacaDesde);
  if (quieto < ZUMBI_MS) {
    if (z.tentativas && r.bat > agora - ZUMBI_MS) {
      appLog(`vigia: ${cfg.names[i]} voltou a receber o combate depois de ${z.tentativas} recarga(s) (sessão zumbi)`);
      if (z.avisou) vigiaAvisar(i, 'O combate voltou nesta conta.');
      Object.assign(z, { tentativas: 0, proxima: 0, avisou: false });
    }
    return;
  }
  if (!z.viuCombate || agora < z.proxima) return;
  z.tentativas++;
  z.proxima = agora + ZUMBI_ESPERAS_MS[Math.min(z.tentativas, ZUMBI_ESPERAS_MS.length) - 1];
  const min = Math.max(1, Math.round(quieto / 60000));
  appLog(`vigia: ${cfg.names[i]} conectada e numa hunt, mas sem combate há ${min} min (sessão zumbi); recarreguei (tentativa ${z.tentativas})`);
  if (z.tentativas === 2 && !z.avisou) {
    z.avisou = true;
    vigiaAvisar(i, `A conta está conectada mas parou de caçar há ${min} min. Já recarreguei uma vez e não voltou; continuo tentando.`);
  }
  z.cacaDesde = 0;
  wc.reload();
}

// ---- O jogo que não abre (18/11/2026, ideia do PokeIdle Deck): a página carrega, mas o jogo fica na tela de abertura
// (a barra de carga), sem conectar nem chegar ao login; ou a página nem carregou (site fora, erro de rede). O vigia de
// conexão não pegava esse caso, porque só age na conta que JÁ conectou. Agora, a conta presa assim por 1 min é
// recarregada; se não abrir, de novo depois de 2, 3, 4 e 5 min, e daí de 5 em 5. Da 2ª vez em diante, recarrega LIMPO:
// apaga o cache do jogo (o de disco, o Cache Storage e os service workers do pokeidle.io), mas o login fica (o jogo o
// guarda no localStorage). Não mexe: na tela de login, de confirmar o e-mail ou de escolher o nick; com um aviso do
// jogo à vista (conta aberta em outro lugar, limite de contas na rede, sessão inválida); sem internet no PC; e na
// página que não é a do jogo. Cada recarga vai para o app.log com onde o jogo parou (a % da carga).
const ABRIR_ESPERA_MS = VIGIA_TESTE ? 1000 : 60000;
const ABRIR_ESPERAS_MS = VIGIA_TESTE ? [1000, 1500, 2000] : [2, 3, 4, 5].map(m => m * 60000);
const ABRIR_JS = `(() => {
  const vis = s => { const e = document.querySelector(s); return !!e && !e.classList.contains('hidden'); };
  if (!document.querySelector('#portal') && !document.querySelector('#app')) return { pagina: false };
  return {
    pagina: true,
    abriu: vis('#app') || vis('#login') || vis('#confirmar-email') || vis('#escolher-nick'),
    aviso: !!document.querySelector('[role=alertdialog]:not(.hidden)'),
    pct: vis('#carregando') ? (document.querySelector('#carga-pct')?.textContent || '0') + '%' : 'sem a barra de carga'
  };
})()`;
const abrirNovo = () => ({ travadaDesde: 0, tentativas: 0, proxima: 0, avisou: false });
const abrir = Array.from({ length: TOTAL }, abrirNovo);
async function vigiaAbertura(i, wc) {
  const a = abrir[i];
  if (!/^https:\/\/pokeidle\.io\//.test(wc.getURL())) return;
  let r = null;
  try { r = await Promise.race([wc.executeJavaScript(ABRIR_JS), new Promise(res => setTimeout(res, 5000, null))]); } catch {}
  if (!r) return; // não respondeu: não dá para saber
  const agora = Date.now();
  if (r.pagina && (r.abriu || r.aviso)) {
    if (a.tentativas) {
      appLog(`vigia: ${cfg.names[i]} abriu depois de ${a.tentativas} recarga(s)${r.aviso && !r.abriu ? ' (com um aviso do jogo na tela)' : ''}`);
      if (a.avisou) vigiaAvisar(i, 'O jogo abriu de novo nesta conta.');
    }
    Object.assign(a, abrirNovo());
    return;
  }
  if (!a.travadaDesde) { a.travadaDesde = agora; return; }
  if (agora - a.travadaDesde < ABRIR_ESPERA_MS || agora < a.proxima) return;
  a.tentativas++;
  a.proxima = agora + ABRIR_ESPERAS_MS[Math.min(a.tentativas, ABRIR_ESPERAS_MS.length) - 1];
  const limpo = a.tentativas >= 2;
  const min = Math.max(1, Math.round((agora - a.travadaDesde) / 60000));
  appLog(`vigia: ${cfg.names[i]} ${r.pagina ? `presa na abertura do jogo (${r.pct})` : 'sem a página do jogo (não carregou)'} há ${min} min; recarreguei${limpo ? ' limpo' : ''} (tentativa ${a.tentativas})`);
  if (a.tentativas === 3 && !a.avisou) {
    a.avisou = true;
    vigiaAvisar(i, `O jogo não abre nesta conta há ${min} min. Já recarreguei 2 vezes, limpando o cache; continuo tentando.`);
  }
  if (limpo) {
    const ses = wc.session;
    await Promise.all([
      ses.clearCache().catch(() => {}),
      ses.clearStorageData({ origin: 'https://pokeidle.io', storages: ['cachestorage', 'serviceworkers'] }).catch(() => {})
    ]);
    if (!wc.isDestroyed()) wc.reloadIgnoringCache();
  } else wc.reload();
}
// ---- A conta que joga sem o app ler (27/12/2026): o jogo está na tela e conectado, mas a escuta não pegou o socket (entrou
// tarde) ou não remontou o estado. Para os outros vigias parecia "tela de login" ou "conectada", e ninguém mexia. Agora, 1
// min assim e a conta é recarregada; se continuar, de novo depois de 3, 10, 30 e 60 min. Não mexe com um aviso do jogo à vista.
const LEITURA_MS = VIGIA_TESTE ? 1500 : 60000;
const LEITURA_ESPERAS_MS = VIGIA_TESTE ? [1500, 3000, 6000] : [3, 10, 30, 60].map(m => m * 60000);
const LEITURA_JS = `(() => {
  const a = document.querySelector('#app'), s = window.__pkmSock;
  return { cega: !!a && !a.classList.contains('hidden') && !document.querySelector('[role=alertdialog]:not(.hidden)') && (!s || (s.readyState === 1 && !window.__pkmEu)), porque: s ? 'sem o estado' : 'sem o socket' };
})()`;
const leituraNovo = () => ({ desde: 0, tentativas: 0, proxima: 0 });
const leitura = Array.from({ length: TOTAL }, leituraNovo);
async function vigiaLeitura(i, wc) {
  const l = leitura[i];
  if (!/^https:\/\/pokeidle\.io\//.test(wc.getURL())) return false;
  let r = null;
  try { r = await Promise.race([wc.executeJavaScript(LEITURA_JS), new Promise(res => setTimeout(res, 5000, null))]); } catch {}
  if (!r) return false; // não respondeu: não dá para saber
  const agora = Date.now();
  if (!r.cega) {
    l.desde = 0;
    if (l.tentativas && vigia[i].jaConectou && !vigia[i].foraDesde) {
      appLog(`vigia: ${cfg.names[i]} voltou a ser lida depois de ${l.tentativas} recarga(s)`);
      Object.assign(l, leituraNovo());
    }
    return false;
  }
  if (!l.desde) { l.desde = agora; return false; }
  if (agora - l.desde < LEITURA_MS || agora < l.proxima) return false;
  l.tentativas++;
  l.proxima = agora + LEITURA_ESPERAS_MS[Math.min(l.tentativas, LEITURA_ESPERAS_MS.length) - 1];
  appLog(`vigia: ${cfg.names[i]} está jogando, mas o app não consegue ler a conta (${r.porque}); recarreguei (tentativa ${l.tentativas})`);
  l.desde = 0;
  wc.reload();
  return true;
}
function vigiaAvisar(i, corpo) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: `PokeMulti: ${cfg.names[i]}`, body: corpo });
  dcAviso('parou', n.title, n.body);
  n.on('click', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); select(i); } });
  n.show();
}
let vigiaOcupado = false;
async function vigiaTick() {
  if (vigiaOcupado || cfg.vigia?.ligado === false || !net.isOnline()) return;
  vigiaOcupado = true;
  try {
    for (let i = 0; i < TOTAL; i++) {
      const wc = views[i]?.webContents, v = vigia[i];
      if (!wc || wc.isDestroyed() || wc.isLoading() || !licenca.contaLiberada(i)) continue;
      // Conta que ainda não conectou nesta abertura do app: confere se o jogo abriu
      if (!v.jaConectou) await vigiaAbertura(i, wc);
      if (wc.isDestroyed() || wc.isLoading()) continue;
      if (await vigiaLeitura(i, wc) || wc.isDestroyed()) continue;
      let r = null;
      try {
        r = await Promise.race([
          wc.executeJavaScript('window.__pkmWs ? { con: window.__pkmSock?.readyState === 1, code: window.__pkmFechou?.code ?? 0, bat: window.__pkmBatalhaEm || 0, entrou: window.__pkmEntrouEm || 0, caca: !!(window.__pkmEu && window.__pkmEu.huntSlug && !window.__pkmEu.noCentro) } : null'),
          new Promise(res => setTimeout(res, 5000, null))
        ]);
      } catch {}
      if (!r) continue; // página sem a escuta ou que não respondeu: não dá para saber
      const agora = Date.now(), min = () => Math.max(1, Math.round((agora - v.foraDesde) / 60000));
      if (r.con) {
        if (v.tentativas || v.externo) appLog(`vigia: ${cfg.names[i]} voltou a conectar depois de ${min()} min${v.tentativas ? ` (${v.tentativas} recarga(s))` : ''}`);
        if (v.avisou) vigiaAvisar(i, `Voltou a conectar depois de ${min()} min.`);
        Object.assign(v, vigiaNovo(), { jaConectou: true });
        if (cfg.vigia?.zumbi !== false) vigiaZumbi(i, wc, r, agora);
        continue;
      }
      if (!v.jaConectou) continue;
      if (!v.foraDesde) { v.foraDesde = agora; continue; }
      if (r.code === VIGIA_LOGIN_EXTERNO) {
        if (!v.externo) {
          v.externo = true;
          appLog(`vigia: ${cfg.names[i]} saiu porque a conta entrou em outro lugar (código 4001); não recarrego`);
          vigiaAvisar(i, 'Esta conta entrou em outro lugar e saiu daqui. Para voltar a jogar aqui, recarregue a conta.');
        }
        continue;
      }
      if (agora - v.foraDesde < VIGIA_FORA_MS || agora < v.proxima) continue;
      v.tentativas++;
      v.proxima = agora + VIGIA_ESPERAS_MS[Math.min(v.tentativas, VIGIA_ESPERAS_MS.length) - 1];
      appLog(`vigia: ${cfg.names[i]} sem conexão com o jogo há ${min()} min${r.code ? ` (código ${r.code})` : ''}; recarreguei (tentativa ${v.tentativas})`);
      if (v.tentativas === 2 && !v.avisou) {
        v.avisou = true;
        vigiaAvisar(i, `Sem conexão com o jogo há ${min()} min. Já recarreguei uma vez e não voltou; continuo tentando.`);
      }
      wc.reload();
    }
  } finally { vigiaOcupado = false; }
}

function flushAll() {
  for (let i = 0; i < TOTAL; i++) {
    try { session.fromPartition(`persist:conta${i + 1}`).flushStorageData(); } catch {}
  }
}

// ---------- IPC vindo da barra de abas ----------
ipcMain.on('select', (_e, i) => select(i));
ipcMain.on('proxima', (_e, passo) => proximaConta(passo < 0 ? -1 : 1));
ipcMain.on('reload', (_e, i) => (i == null ? contaAVista() : views[i])?.webContents.reload());
// ⋯ O menu dos botões que não couberam na barra (toolbar.html): o clique volta para a barra, que aperta o botão
ipcMain.on('bar:mais', (e, lista) => {
  if (!Array.isArray(lista) || !lista.length) return;
  Menu.buildFromTemplate(lista.slice(0, 40).map(x => ({ label: String(x?.rot || x?.id || '').slice(0, 90), type: x?.on ? 'checkbox' : 'normal', checked: !!x?.on,
    click: () => { if (!e.sender.isDestroyed()) e.sender.send('bar:clicar', String(x?.id || '')); } }))).popup({ window: win });
});
ipcMain.on('reloadAll', () => views.forEach(v => v.webContents.reload()));
ipcMain.on('rename', (_e, { i, name }) => {
  if (typeof name === 'string' && name.trim()) { cfg.names[i] = name.trim().slice(0, 24); saveCfg(); pushState(); }
});
ipcMain.on('toggle', (_e, key) => {
  if (key === 'muteHidden' || key === 'throttleHidden') { cfg[key] = !cfg[key]; saveCfg(); applyVisibility(); }
  else if (key === 'grid') toggleGrid();
  else if (key === 'ultra') toggleUltra();
});
ipcMain.on('gridZoom', (_e, delta) => changeGridZoom(Number(delta) || 0));
ipcMain.on('tw:toggle', () => toggleTwitch());
ipcMain.on('tw:pausa', () => (cfg.twitch.pausado ? twRetomar('pelo botão') : twPausar()));
ipcMain.on('fpsVista', () => {
  cfg.fpsVista = (cfg.fpsVista ?? 30) ? 0 : 30;
  saveCfg();
  applyVisibility(false);
  appLog(`conta à vista: ${cfg.fpsVista ? cfg.fpsVista + ' quadros/s' : 'sem limite de quadros'}`);
  pushState();
});
ipcMain.on('sn:abrir', () => abrirSniper());
// O Sniper abre o Monitor de Preços já no item escolhido (21/12/2026)
ipcMain.on('pc:abrir', (_e, foco) => abrirPrecos(Number(foco?.item) > 0 ? { item: Number(foco.item), moeda: foco.moeda === 'gold' ? 'gold' : 'orb' } : undefined));
// Vendas reais de um item (09/11/2026, pedido do usuário: "qual o valor máximo vendido nos últimos 3 dias" do AoE TM):
// a Tabela de preços do jogo filtrada pelo item e pela moeda (Conta 1). Lê da mais nova para trás até passar do período
// (o jogo para na 41ª página, ~1.230 vendas), e tenta também a ordem das mais caras para achar o máximo mesmo quando o
// período não cabe nas 41 páginas. Uma página a cada 0,6 s, esperando as coletas automáticas.
async function pcVendasReais(id, moeda, dias = 3) {
  const corte = Date.now() - dias * 864e5, vistas = new Map();
  let paginas = 0, maisVelha = Infinity, chegou = false, erro = '';
  const ler = async (pg, ordem) => {
    while (pkmOcupado) await espera(1500);
    const msg = { t: 'market.historicoGlobal', tipo: 'item', itemId: Number(id), moeda, pagina: pg, seq: ++pkmSeq };
    if (ordem) msg.ordem = ordem;
    const r = await pkmPedir(msg, 'historicoGlobal');
    paginas++;
    await espera(600);
    if (r?.erro) { erro = r.erro; return null; }
    const linhas = r.linhas || [];
    for (const l of linhas) {
      if (l.em >= corte && Number(l.bruto) > 0) vistas.set(l.id ?? `${l.em}:${l.bruto}`, { em: l.em, qtd: vendQtd(l), un: Number(l.bruto) / vendQtd(l) });
    }
    return { linhas, temMais: !!r.temMais };
  };
  for (let pg = 0; pg < 41; pg++) {
    const r = await ler(pg);
    if (!r) break;
    for (const l of r.linhas) maisVelha = Math.min(maisVelha, l.em);
    // A 41ª página sempre vem com temMais falso (o jogo para ali): só é o fim de verdade antes dela ou com página incompleta
    if (r.linhas.some(l => l.em < corte) || (!r.temMais && (pg < 40 || r.linhas.length < 30))) { chegou = true; break; }
  }
  // Não coube: as mais caras primeiro (se o jogo aceitar a ordem), até achar algumas do período
  let porCaras = false;
  if (!chegou && !erro) {
    // A ordem pode ser pelo total do lote: o preço por unidade nunca passa do total, então quando o menor total da página
    // já fica abaixo da maior unidade achada no período, nenhuma venda adiante pode ser mais cara
    for (let pg = 0; pg < 15; pg++) {
      const r = await ler(pg, 'caros');
      if (!r) break;
      const tot = r.linhas.map(l => Number(l.bruto));
      if (pg === 0 && tot.some((v, k) => k && v > tot[k - 1])) break; // o jogo ignorou a ordem
      porCaras = true;
      const maiorUn = Math.max(0, ...[...vistas.values()].map(x => x.un));
      if (!r.temMais || !tot.length || Math.min(...tot) < maiorUn) break;
    }
  }
  const v = [...vistas.values()], uns = v.map(x => x.un).sort((a, b) => a - b), unid = v.reduce((s, x) => s + x.qtd, 0);
  const top = [...v].sort((a, b) => b.un - a.un).slice(0, 5);
  const res = { id, moeda, dias, n: v.length, unid, max: top[0] ?? null, top, min: uns[0] ?? null, mediana: uns.length ? uns[Math.floor((uns.length - 1) / 2)] : null,
    chegou, desde: chegou ? corte : maisVelha, porCaras, paginas, erro };
  appLog(`preços: vendas reais de ${precosLer().nomes?.[id] ?? id} em ${moeda === 'orb' ? 'gemas' : 'coins'}, ${dias} dias: ${v.length} vendas, maior ${res.max ? Math.round(res.max.un) : '–'} (${paginas} páginas${chegou ? '' : ', não coube'}${erro ? `, erro: ${erro}` : ''})`);
  return res;
}
ipcMain.handle('pc:vendasReais', (_e, id, moeda, dias) => pcVendasReais(id, moeda === 'gold' ? 'gold' : 'orb', Math.min(30, Math.max(1, Number(dias) || 3))));
ipcMain.on('pc:agora', async () => { await precoColetar('pedido na janela'); precosEnviar(); vendUlt = 0; vendTick(); });
ipcMain.on('pc:opcoes', (_e, novo) => precoSalvarOpcoes(novo));
ipcMain.on('pk:abrir', () => abrirPokemons());
ipcMain.on('pr:abrir', () => abrirPrecificador());
ipcMain.handle('pr:precificar', (_e, alvo) => prPrecificar(alvo));
ipcMain.handle('pr:lote', (_e, alvos) => prPrecificarLote(alvos));
ipcMain.handle('pr:contas', () => prContas());
ipcMain.on('pr:calibrar', () => prTreinar(true));
// O preço por unidade de um fragmento (Z-Move, AoE, Mega), escolhido na janela; vazio volta à cotação do dia
ipcMain.on('pr:unidades', (_e, id, valor) => {
  const u = prOpcoes().unidades, v = Number(valor);
  if (![59194, 40530, 70014, 70015].includes(Number(id))) return;
  if (v > 0 && v < 1e9) u[id] = v; else delete u[id];
  saveCfg();
  prEnviar();
});
ipcMain.on('ec:abrir', () => { if (!cfg.pokemonsUsado) { cfg.pokemonsUsado = true; saveCfg(); } abrirEconomia(); });
ipcMain.on('pd:abrir', () => abrirPokedex());
ipcMain.on('rep:abrir', () => abrirReposicao());
ipcMain.on('hu:abrir', () => abrirHunts());
ipcMain.on('cx:abrir', () => abrirCaixa());
ipcMain.on('cx:agora', () => caixaVerificar('pedido na janela'));
ipcMain.on('cx:opcoes', (_e, novo) => {
  const o = (cfg.caixa ??= {});
  for (const k of ['ligado', 'avisos']) if (typeof novo?.[k] === 'boolean') o[k] = novo[k];
  saveCfg();
  caixaEnviar();
  pushState();
});
// Abre a transação ou o endereço no Solscan, no navegador (só endereços e assinaturas da Solana)
ipcMain.on('cx:solscan', (_e, tipo, id) => {
  const s = String(id ?? '');
  if (B58.test(s)) shell.openExternal(`https://solscan.io/${tipo === 'tx' ? 'tx' : 'account'}/${s}`);
});
ipcMain.on('hu:calcular', (_e, i) => huCalcular(Number(i)));
ipcMain.on('rep:salvar', (_e, i, novo) => repSalvar(Number(i), novo));
ipcMain.on('rep:agora', (_e, i) => repAgora(Number(i)));
ipcMain.on('pd:montar', () => jogoMontar(true));
ipcMain.on('pd:copiar', (_e, nome) => clipboard.writeText(String(nome ?? '').slice(0, 40)));
ipcMain.on('pd:cfg', (_e, novo) => { (cfg.pokedex ??= {}).cores = !!novo?.cores; saveCfg(); });
ipcMain.on('pk:agora', () => pkmTalvezColetar('tudo'));
ipcMain.on('pk:opcoes', (_e, novo) => pkmSalvarOpcoes(novo));
// "Ver anúncios agora" de uma espécie, observada ou não (a janela também pede sozinha ao escolher uma)
// Com o app ocupado numa coleta, o pedido da janela ESPERA na fila (antes era descartado, e a janela
// ficava em "Buscando os anúncios…") e roda assim que a coleta acaba
let pkmPendente = null;
ipcMain.on('pk:avaliar', (_e, especie, filtros) => {
  especie = Number(especie);
  if (!especie) return;
  pkmPendente = { especie, filtros };
  pkmRodarPendente();
});
// ⚔ Atacantes de todas as espécies, na moeda da janela (gold = coins, orb = gemas)
ipcMain.on('pk:atacantes', (_e, moeda, filtros) => {
  pkmPendente = { atacantes: true, moeda: moeda === 'gold' ? 'gold' : 'orb', filtros };
  pkmRodarPendente();
});
// ✨ Shiny e P5 de todas as espécies, na moeda da janela
ipcMain.on('pk:raros', (_e, moeda) => {
  pkmPendente = { raros: true, moeda: moeda === 'gold' ? 'gold' : 'orb' };
  pkmRodarPendente();
});
// ---------- ✨ Retratos de SHINY (13/11/2026): as cores de shiny nos ícones do Monitor de Pokémons ----------
// Cada desenho do jogo é um arquivo à parte (o índice tem 6 mil), então nada de baixar todos: a janela pede só os
// pokémons que mostra como shiny, e cada retrato fica guardado para sempre em jogo-shiny.json (o desenho de um
// looktype não muda). Até 60 por vez, um a cada 150 ms, numa janela escondida no robots.txt do jogo (shiny-jogo.js).
// Qual looktype é o shiny de cada espécie vem do servidor, na entrada de uma conta (WS_ESCUTA → __pkmShinyLooks).
const shinyPath = () => path.join(app.getPath('userData'), 'jogo-shiny.json');
let shinyDados = null;
function shinyLer() {
  if (shinyDados) return shinyDados;
  try { shinyDados = JSON.parse(fs.readFileSync(shinyPath(), 'utf8')); } catch {}
  if (shinyDados?.v !== 1) shinyDados = { v: 1, looks: {}, img: {} };
  return shinyDados;
}
const shinyFila = new Set();
let shinyRodando = false, shinyEspera = null, shinyFalhas = 0;
async function shinyLooksDoJogo() {
  for (const v of views) {
    const wc = v?.webContents;
    if (!wc || wc.isDestroyed()) continue;
    try { const r = await wc.executeJavaScript('window.__pkmShinyLooks || null'); if (r?.looks && Object.keys(r.looks).length) return r; } catch {}
  }
  return null;
}
function shinyEnviar() {
  shRetratos(); // o ✨ Monitor de Shiny usa os mesmos retratos
  if (!pkmWin || pkmWin.isDestroyed()) return;
  const d = shinyLer();
  pkmWin.webContents.send('pkshiny', { looks: d.looks, img: d.img });
}
function shinyPedir(ids) {
  const d = shinyLer();
  for (const id of ids) { const n = Number(id); if (n > 0 && !(n in d.looks)) shinyFila.add(n); }
  shinyEnviar();
  shinyRodar();
}
async function shinyRodar() {
  if (shinyRodando || shinyEspera || !shinyFila.size) return;
  shinyRodando = true;
  let w = null, proxima = 0;
  try {
    const SL = await shinyLooksDoJogo();
    if (!SL) { proxima = 60000; return; } // nenhuma conta entrou no jogo ainda: tenta de novo daqui a 1 min
    const d = shinyLer(), ids = [...shinyFila].slice(0, 60);
    w = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:dados-jogo', sandbox: true, contextIsolation: true } });
    await w.loadURL('https://pokeidle.io/robots.txt');
    await w.webContents.executeJavaScript(`window.__pkmShiny = ${JSON.stringify({ SL, ids, ja: Object.keys(d.img) })}; true`);
    const r = await w.webContents.executeJavaScript(fs.readFileSync(path.join(__dirname, 'shiny-jogo.js'), 'utf8'));
    Object.assign(d.looks, r.looks);
    Object.assign(d.img, r.img);
    for (const id of ids) shinyFila.delete(id);
    fs.writeFileSync(shinyPath(), JSON.stringify(d));
    const novos = Object.values(r.img).filter(Boolean).length;
    if (novos) appLog(`retratos de shiny: ${novos} novos (${Object.values(d.img).filter(Boolean).length} guardados)`);
    shinyEnviar();
    proxima = 5000;
    shinyFalhas = 0;
  } catch (e) {
    // O site do jogo fora do ar: espera cada vez mais (2, 4, 8… até 64 min) e anota só a 1ª (em 18/12/2026 foram 160 tentativas)
    if (!shinyFalhas++) appLog(`retratos de shiny: erro (${e.message}); tentando de novo mais tarde`);
    proxima = 120000 * 2 ** Math.min(5, shinyFalhas - 1);
  } finally {
    try { w?.destroy(); } catch {}
    shinyRodando = false;
    if (shinyFila.size && proxima) shinyEspera = setTimeout(() => { shinyEspera = null; shinyRodar(); }, proxima);
  }
}
ipcMain.on('pk:shiny', (_e, ids) => shinyPedir(Array.isArray(ids) ? ids.slice(0, 3000) : []));

ipcMain.on('pk:dadosJogo', () => jogoMontar(true));
async function pkmRodarPendente() {
  if (pkmOcupado || !pkmPendente) return;
  const { especie, filtros, atacantes, raros, moeda } = pkmPendente;
  pkmPendente = null;
  pkmOcupado = true; pkmAviso = ''; pkmEnviar();
  try {
    const r = raros ? await pkmBuscarRaros(moeda) : atacantes ? await pkmBuscarAtacantes(moeda, filtros) : await pkmAvaliarObservadas([especie], filtros);
    if (r) {
      appLog(`pokémons: ${raros ? 'shiny e P5' : atacantes ? 'atacantes' : 'avaliação'} ${r}`);
      pkmAviso = r.includes('mercado aberto') ? 'Feche o Mercado na Conta 1 para o app buscar os anúncios (a resposta trocaria a página que você está vendo).' : r;
    }
    pkmGravar();
  } finally {
    pkmOcupado = false;
    pkmEnviar(atacantes || raros ? null : { especie, resposta: true });
    pkmRodarPendente();
  }
}
// Leva a UM anúncio no jogo, na Conta 1: o mesmo caminho do link "Ver anúncio" do chat (um elemento
// `.m-anuncio-link` clicado dentro de #chat-msgs, que o jogo trata pedindo o anúncio na hora ao servidor)
ipcMain.on('pk:abrirAnuncio', (_e, id) => {
  id = Number(id);
  const wc = views[PRECO_CONTA]?.webContents;
  if (!Number.isSafeInteger(id) || id <= 0 || !wc || wc.isDestroyed()) return;
  select(PRECO_CONTA);
  if (win.isMinimized()) win.restore();
  win.focus();
  // Com o Mercado fechado, o 1º clique abre o Mercado e a vitrine padrão chega por cima da ficha do
  // anúncio; então, nesse caso, clica de novo 1,5 s depois, com o Mercado já aberto.
  wc.executeJavaScript(`(async () => {
    const box = document.querySelector('#chat-msgs');
    if (!box) return false;
    const clicar = () => {
      const a = document.createElement('span');
      a.className = 'm-anuncio-link'; a.dataset.anuncio = '${id}'; a.style.display = 'none';
      box.appendChild(a); a.click(); a.remove();
    };
    const aberto = !!document.querySelector('#cm-lista')?.offsetParent;
    clicar();
    if (!aberto) { await new Promise(r => setTimeout(r, 1500)); clicar(); }
    return true;
  })()`).catch(() => {});
});
ipcMain.on('sn:salvar', (_e, novo) => sniperSalvar(novo));
ipcMain.handle('sn:perfil', (_e, acao, d) => sniperPerfil(acao, d || {}));
ipcMain.handle('sn:exportar', (_e, d) => sniperExportar(d || {}));
ipcMain.handle('sn:importar', (_e, d) => sniperImportar(d || {}));
// "Atualizar preços" no catálogo do Sniper: a mesma leitura do Monitor de Preços (uma consulta), no máximo uma por minuto
ipcMain.on('sn:precos', async () => {
  if (!precoColetando && Date.now() - precoUltimaVerificacao >= 60000) { await precoColetar('pedido no Sniper'); precosEnviar(); }
  sniperLer();
});
ipcMain.on('votar', (_e, i) => { if (Number.isInteger(i) && i >= 0 && i < TOTAL) abrirVoto(i); });
ipcMain.on('tw:login', (_e, plat) => twAbrirLogin(active, plat === 'kick' ? 'kick' : 'twitch'));
ipcMain.on('tw:auto', () => twAutoVerificar());
ipcMain.on('tw:bau', () => {
  cfg.twitch.bau = !cfg.twitch.bau;
  twBauVisto = Date.now();
  saveCfg();
  twAutoLog(`Baú da Twitch ${cfg.twitch.bau ? 'ligado' : 'desligado'}`);
  pushTwitchState();
  twBauConferir().catch(() => {});
});
// O ⚡ abre um menu: ligar/desligar e quais bônus resgatar, com as marcações da conta que está na tela (twMarcas)
ipcMain.on('tw:kickRes', async () => {
  const i = active, m = twMarcas(i), a = twAutos[i], quem = `Conta ${i + 1}`;
  const [kick, twitch] = await Promise.all([kickLogado(i), twUsuario(i)]);
  if (!win || win.isDestroyed()) return;
  const mudou = () => { saveCfg(); pushTwitchState(); kkResgatarConferir().catch(() => {}); twResgatarConferir().catch(() => {}); };
  const nome = { shiny: '✨ Shiny Boost', captura: '🎯 Capture Boost', xp: '⭐ XP' };
  // Os bônus de cada plataforma, com o preço dela; `chave` é onde a lista fica nas marcações da conta
  const bonusItens = (plat, tipos, chave, rotulo) => KK_RES_ORDEM.map(t => ({ label: `${nome[t]} (${bonusCustos[plat][t]} pontos)`, type: 'checkbox', checked: tipos.includes(t), click: () => {
    const novo = tipos.includes(t) ? tipos.filter(x => x !== t) : [...tipos, t];
    m[chave] = KK_RES_ORDEM.filter(x => novo.includes(x));
    twAutoLog(`${quem}: resgate da ${rotulo}: bônus marcados ${m[chave].join(', ') || 'nenhum'}`);
    mudou();
  } }));
  const semLogin = plat => ` (esta conta está sem login da ${plat})`;
  const avisos = [m.kickRes && a.kickRes ? `Kick: ${a.kickRes}` : '', m.twRes && a.twRes ? `Twitch: ${a.twRes}` : '', !m.twPacote && a.twPacote ? `Twitch: ${a.twPacote}` : ''].filter(Boolean);
  Menu.buildFromTemplate([
    { label: `Marcações só da conta ${i + 1}: ${cfg.names[i].replace(/&/g, '&&')}`, enabled: false },
    { type: 'separator' },
    { label: `Resgatar sozinho os bônus da Kick${kick ? '' : semLogin('Kick')}`, type: 'checkbox', checked: m.kickRes, click: () => {
      m.kickRes = !m.kickRes;
      twAutoLog(`${quem}: resgate automático da Kick ${m.kickRes ? 'ligado' : 'desligado'}`);
      mudou();
    } },
    { label: 'Bônus da Kick (nesta ordem):', enabled: false },
    ...bonusItens('kick', kkResTipos(i), 'kickResTipos', 'Kick'),
    { type: 'separator' },
    { label: `Resgatar sozinho os bônus da Twitch${twitch ? '' : semLogin('Twitch')}`, type: 'checkbox', checked: m.twRes, click: () => {
      m.twRes = !m.twRes;
      twAutoLog(`${quem}: resgate automático da Twitch ${m.twRes ? 'ligado' : 'desligado'}`);
      mudou();
    } },
    { label: 'Bônus da Twitch (nesta ordem):', enabled: false },
    ...bonusItens('twitch', twResTipos(i), 'twResTipos', 'Twitch'),
    { label: 'Se nenhum canal tiver o de 1 h, resgatar o de 10 h (10 vezes o preço)', type: 'checkbox', checked: m.twPacote, click: () => {
      m.twPacote = !m.twPacote;
      twAutoLog(`${quem}: pacote de ${TW_PACOTE_H} h da Twitch ${m.twPacote ? 'ligado' : 'desligado'}`);
      mudou();
    } },
    { type: 'separator' },
    { label: `Resgatados hoje nesta conta: ${kkResHoje(i)} na Kick, ${twResHoje(i)} na Twitch`, enabled: false },
    ...avisos.map(x => ({ label: `⚠ ${x}`, enabled: false })),
    { type: 'separator' },
    { label: '📦 Resgatar sozinho o Daily Reward (caixa do dia)', type: 'checkbox', checked: m.kickDia, click: () => {
      m.kickDia = !m.kickDia;
      twAutoLog(`${quem}: Daily Reward automático da Kick ${m.kickDia ? 'ligado' : 'desligado'}`);
      saveCfg(); pushTwitchState(); kkDiariaConferir().catch(() => {});
    } },
    { label: `Caixas do dia resgatadas hoje nesta conta: ${kkDiaHoje(i)}${a.kickDia ? ' · ' + a.kickDia : ''}`, enabled: false },
    { type: 'separator' },
    { label: '❤ Seguir sozinho os streamers da lista ao abrir a live', type: 'checkbox', checked: m.seguir, click: () => {
      m.seguir = !m.seguir;
      twAutoLog(`${quem}: seguir sozinho ${m.seguir ? 'ligado' : 'desligado'}`);
      saveCfg(); twSeguirConferir().catch(() => {});
    } },
    { type: 'separator' },
    { label: `🚫 Lives bloqueadas em todas as contas (${(cfg.twitch.bloqueadas || []).length})`, enabled: !!(cfg.twitch.bloqueadas || []).length, submenu: (cfg.twitch.bloqueadas || []).length
      ? cfg.twitch.bloqueadas.map(id => ({ label: `Desbloquear ${id.startsWith('kick:') ? id.slice(5) + ' (Kick)' : id + ' (Twitch)'}`, click: () => {
        cfg.twitch.bloqueadas = cfg.twitch.bloqueadas.filter(x => x !== id);
        saveCfg();
        twAutoLog(`Live desbloqueada: ${id}`);
        pushTwitchState();
        twAutoVerificar();
      } }))
      : [{ label: 'nenhuma', enabled: false }] }
  ]).popup({ window: win });
});
ipcMain.on('tw:lista', () => { cfg.twitch.lista = !cfg.twitch.lista; saveCfg(); layout(); pushTwitchState(); });
ipcMain.on('tw:add', (_e, s) => twAdd(active, s));
// 📌 Adiciona (ou solta) o streamer que está na tela. Com mais de uma conta logada na plataforma, pergunta em quais
ipcMain.on('tw:fixar', async (_e, id) => {
  const i = active;
  if (typeof id !== 'string') return;
  if (cfg.twitch.canais[i].find(c => canalId(c) === id)?.fixo) return twSoltar(i, id);
  const c = lerCanal(id);
  if (!c) return;
  const outras = [];
  for (let j = 0; j < TOTAL; j++) if (j !== i && (c.plat === 'kick' ? await kickLogado(j) : await twUsuario(j))) outras.push(j);
  if (!outras.length) return twFixar(i, c);
  const todas = [i, ...outras];
  Menu.buildFromTemplate([
    { label: `Adicionar ${c.login} e manter aberta:`, enabled: false },
    { label: `Nas contas logadas na ${c.plat === 'kick' ? 'Kick' : 'Twitch'} (${todas.map(j => cfg.names[j]).join(', ')})`, click: () => twFixar(i, c, todas) },
    { label: `Só na ${cfg.names[i]}`, click: () => twFixar(i, c) }
  ]).popup({ window: win });
});
ipcMain.on('tw:max', () => twMaximizar());
ipcMain.on('tw:noAr', () => { cfg.twitch.noAr = cfg.twitch.noAr === false; saveCfg(); layout(); pushTwitchState(); });
ipcMain.on('tw:select', (_e, login) => {
  if (!twViews[active].has(login)) return;
  cfg.twitch.ativo[active] = login; saveCfg(); applyTwitchVisibility(); pushTwitchState();
});
ipcMain.on('tw:remove', (_e, login) => twRemove(active, login));
ipcMain.on('tw:bloquear', (_e, id) => {
  if (typeof id !== 'string' || !id) return;
  cfg.twitch.bloqueadas = [...new Set([...(cfg.twitch.bloqueadas || []), id])];
  for (let i = 0; i < TOTAL; i++) twRemove(i, id);
  saveCfg();
  twAutoLog(`Live bloqueada: ${id} (a ferramenta não abre mais nem resgata nela)`);
  pushTwitchState();
  twAutoVerificar();
});
ipcMain.on('tw:ouvir', (_e, id) => twOuvir(active, id));
ipcMain.on('tw:pararOuvir', () => { cfg.twitch.ouvir = null; saveCfg(); applyTwitchVisibility(); pushState(); });
ipcMain.on('tw:video', (_e, login) => twToggleVideo(active, login));
ipcMain.on('tw:reload', (_e, login) => twViews[active].get(login)?.webContents.reload());
// Cicla o limite de quadros das contas não selecionadas: 5 → 10 → 15 → 30 → sem limite
const FPS_STEPS = [5, 10, 15, 30, 0];
ipcMain.on('cycleFps', () => {
  const at = FPS_STEPS.indexOf(cfg.gridFps);
  cfg.gridFps = FPS_STEPS[(at + 1) % FPS_STEPS.length];
  saveCfg();
  applyVisibility(false);
});
// Botão direito numa aba (07/11/2026, pedido do usuário: o duplo clique para renomear não funcionava)
ipcMain.on('tabMenu', (_e, i) => {
  if (!Number.isInteger(i) || i < 0 || i >= TOTAL) return;
  const nome = cfg.names[i];
  Menu.buildFromTemplate([
    { label: `${nome}  ·  Ctrl+${i + 1}`, enabled: false },
    { type: 'separator' },
    { label: 'Renomear…', click: () => { bar?.webContents.focus(); bar?.webContents.send('renomear', i); } },
    { label: 'Recarregar esta conta', click: () => views[i]?.webContents.reload() },
    { label: 'Importar login do navegador…', click: () => importarLogin(i) },
    { type: 'separator' },
    { label: 'Sair da conta (apaga o login salvo)…', click: async () => {
      const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Sair da conta', 'Cancelar'], defaultId: 1, cancelId: 1,
        title: 'Sair da conta', message: `Sair da "${nome}"?`, detail: 'Isso apaga o login salvo só desta aba.' });
      if (r.response === 0) ipcMain.emit('clearSession', {}, i);
    } }
  ]).popup({ window: win });
});
ipcMain.on('clearSession', async (_e, i) => {
  await session.fromPartition(`persist:conta${i + 1}`).clearStorageData();
  Object.assign(vigia[i], vigiaNovo());
  Object.assign(abrir[i], abrirNovo());
  Object.assign(leitura[i], leituraNovo());
  if (licenca.contaLiberada(i)) views[i].webContents.loadURL(GAME_URL);
});

// ---------- Importar login feito no navegador ----------
// O Google não deixa logar dentro do app. A pessoa entra pelo Chrome, copia o localStorage do
// jogo de lá (onde fica a sessão) e cola aqui, na conta escolhida.
const COMANDO_COPIAR = 'copy(JSON.stringify(localStorage))';

function lerLoginDaAreaDeTransferencia() {
  let dados;
  try { dados = JSON.parse(clipboard.readText().trim()); } catch { return null; }
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return null;
  if (typeof dados.sessao !== 'string' || !dados.sessao) return null;
  for (const v of Object.values(dados)) if (typeof v !== 'string') return null;
  return dados;
}

async function gravarLogin(i, dados) {
  if (!licenca.contaLiberada(i)) return licenca.pedirPremium('contas');
  const wc = views[i].webContents;
  if (new URL(wc.getURL() || 'about:blank').origin !== new URL(GAME_URL).origin) {
    await wc.loadURL(GAME_URL).catch(() => {});
  }
  await wc.executeJavaScript(
    `(d => { localStorage.clear(); for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v); })(${JSON.stringify(dados)})`
  );
  wc.reload();
}

async function importarLogin(i) {
  if (!views[i]) return;
  select(i);
  const nome = cfg.names[i];
  while (true) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      title: 'Importar login',
      message: `Entrar com Google na "${nome}"`,
      detail:
        '1. Clique em "Abrir no navegador" e entre com o Google no jogo, pelo Chrome.\n' +
        '2. Com o jogo aberto lá, aperte F12, clique em "Console", digite o comando abaixo e aperte Enter:\n\n' +
        `      ${COMANDO_COPIAR}\n\n` +
        '3. Feche a aba do jogo no Chrome SEM clicar em sair da conta.\n' +
        '4. Volte aqui e clique em "Colar login".',
      buttons: ['Colar login', 'Abrir no navegador', 'Copiar o comando', 'Cancelar'],
      defaultId: 0,
      cancelId: 3,
      noLink: true
    });
    if (response === 1) { shell.openExternal(GAME_URL); continue; }
    if (response === 2) { clipboard.writeText(COMANDO_COPIAR); continue; }
    if (response === 3) return;

    const dados = lerLoginDaAreaDeTransferencia();
    if (!dados) {
      await dialog.showMessageBox(win, {
        type: 'warning', title: 'Importar login', noLink: true,
        message: 'Não encontrei o login copiado.',
        detail: 'Rode o comando no Console do Chrome com o jogo aberto e já logado, e tente de novo. ' +
          'Se você clicou em "Copiar o comando" depois disso, ele substituiu o login copiado.'
      });
      continue;
    }
    try {
      await gravarLogin(i, dados);
      clipboard.clear(); // o token não fica dando sopa na área de transferência
    } catch (err) {
      await dialog.showMessageBox(win, { type: 'error', title: 'Importar login', message: 'Não deu para gravar o login.', detail: String(err?.message || err) });
    }
    return;
  }
}
ipcMain.on('importLogin', (_e, i) => importarLogin(Number.isInteger(i) ? i : active));

// ---------- Ciclo de vida ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  // Sem isso o Windows não mostra as notificações (aviso de voto) de um app empacotado
  app.setAppUserModelId('com.pokemulti.app');
  app.whenReady().then(async () => {
    loadCfg();
    if (await licenca.iniciar({ log: appLog })) createWindow();
  });
  app.on('before-quit', flushAll);
  app.on('before-quit', () => { if (pkmCache) pkmArquivo().gravarJa(pkmCache); }); // as vendas que ainda não foram para o disco
  app.on('window-all-closed', () => app.quit());
}
