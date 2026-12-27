// O plano da edição de venda (mudou em 10/11/2026): 7 dias de Premium grátis; depois o app continua abrindo, no plano
// grátis: 1 conta com todos os recursos, e as Contas 2 a 4 sem o jogo (desde 09/12/2026: ver `contaLiberada()` e os
// encaixes do gerar-venda.js; até 08/12 era o jogo nas 4 contas e os recursos desligados), até
// receber uma key, que o vendedor envia à mão depois de conferir o Pix. Cada key vale para um PC e até uma data. Nada sai deste PC:
// o cliente é quem copia o código, e a hora vem do cabeçalho de um site público.
// O limite é conhecido: o app é JavaScript, e quem souber programar consegue remover a trava. Quem apagar o arquivo E o
// registro do Windows repete os 7 dias. Isso segura a maioria das pessoas, não um programador decidido.
const { app, BrowserWindow, ipcMain, net, shell, clipboard, Notification, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const F = require('./formato-key.js');
const CFG = require('./venda-config.json');

const DIA = F.DIA;
const TESTE_DIAS = 7;
const AVISO_DIAS = 3;              // a partir daqui, um aviso do Windows por dia
const ID_DE_NOVO_MS = 60000;      // com o id do PC sem ler, de quanto em quanto tenta de novo
const VIGIA_MS = 10 * 60000;       // de quanto em quanto confere se venceu, com o app aberto
const HORA_REDE_MS = 60 * 60000;   // e acerta a hora pela internet e guarda o estado
const REG_CHAVE = 'HKCU\\Software\\PokeMulti';
const SITES_HORA = ['https://pokeidle.io/robots.txt', 'https://www.cloudflare.com/robots.txt'];
const REPO_PUBLICO = 'negronesdev/pokemulti'; // onde saem as versões novas
const VERSAO_ESPERA_MS = 30000, VERSAO_DE_NOVO_MS = 6 * 3600e3;
const CRIPTO_ESPERA_MS = 20000; // ao abrir, confere o pedido em cripto guardado
const SEGREDO_ESTADO = 'pm-estado-v1'; // não é segredo de verdade: só impede de editar a data à mão, sem programar

const espera = ms => new Promise(r => setTimeout(r, ms));
let appLog = () => {};
let codigo = '', reserva = '', st = null, difRede = null;
let janela = null, principal = null, barra = null;
let premiumAoAbrir = false, recursoPedido = '';

// ---- O código deste PC
const REG_EXE = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'reg.exe') : 'reg';
const regEm = (ms, ...args) => new Promise(res => {
  execFile(REG_EXE, args, { windowsHide: true, timeout: ms }, (err, out) => res(err ? null : String(out)));
});
const reg = (...args) => regEm(5000, ...args);
// 🍎 No Mac (11/12/2026), o id é o IOPlatformUUID do próprio Mac, e o 2º lugar do estado são as preferências do macOS
// (o "defaults", no domínio com.pokemulti.licenca), no papel do registro do Windows
const MAC = process.platform === 'darwin';
const DOMINIO_MAC = 'com.pokemulti.licenca';
const rodarTxt = (cmd, args, ms = 5000) => new Promise(res => {
  execFile(cmd, args, { timeout: ms }, (err, out) => res(err ? null : String(out)));
});
// 🐧 No Linux (23/12/2026), o id é o machine-id do sistema, e o 2º lugar do estado é um arquivo na pasta de ajustes da pessoa
const LINUX = process.platform === 'linux';
const arquivoLinux = () => path.join(app.getPath('appData'), 'pokemulti', 'estado');
function idDoLinux() {
  for (const f of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try { const id = fs.readFileSync(f, 'utf8').trim(); if (/^[0-9a-f]{32}$/i.test(id)) return id; } catch {}
  }
  return '';
}
const lerIdUmaVez = async ms => (LINUX ? idDoLinux() : MAC
  ? /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(await rodarTxt('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], ms) ?? '')?.[1]
  : /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(await regEm(ms, 'query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid') ?? '')?.[1]) || '';
// Com o PC cheio, a leitura pode passar de 5 s (27/12/2026). Desistir na primeira trocava o código do PC, e o Premium de quem
// já tinha pago sumia. Agora tenta mais vezes e com mais tempo; `semId` diz que o código em uso é o de reserva.
let semId = false;
const idReserva = () => `${os.hostname()}|${os.userInfo().username}`;
async function lerIdDoPc() {
  for (const ms of [5000, 10000, 20000, 30000]) {
    const id = await lerIdUmaVez(ms);
    if (id) { semId = false; return id; }
    await espera(300);
  }
  semId = true;
  appLog(`licença: não consegui ler o id do ${LINUX ? 'Linux' : MAC ? 'Mac' : 'Windows'}; usando nome do PC e do usuário`);
  return idReserva();
}

// ---- O estado: { inicio do teste, visto (a maior data já vista), key }, selado com o código do PC, em 2 lugares
const arquivo = () => path.join(app.getPath('userData'), 'licenca.dat');
const selo = (b, c = codigo) => crypto.createHmac('sha256', SEGREDO_ESTADO + c).update(b).digest('base64').slice(0, 22);
function selar(o) {
  const b = Buffer.from(JSON.stringify(o)).toString('base64');
  return `${b}.${selo(b)}`;
}
function abrirSelo(txt) {
  const [b, m] = String(txt ?? '').trim().split('.');
  // O código de reserva também é deste PC: a primeira abertura pode ter sido com o PC cheio
  if (!b || (selo(b) !== m && selo(b, reserva) !== m)) return null;
  try { return JSON.parse(Buffer.from(b, 'base64').toString()); } catch { return null; }
}
const lerArquivo = () => { try { return fs.readFileSync(arquivo(), 'utf8'); } catch { return null; } };
async function lerRegistro() {
  if (LINUX) { try { return fs.readFileSync(arquivoLinux(), 'utf8').trim() || null; } catch { return null; } }
  if (MAC) return (await rodarTxt('/usr/bin/defaults', ['read', DOMINIO_MAC, 'd']))?.trim() || null;
  const out = await reg('query', REG_CHAVE, '/v', 'd');
  return /\bd\s+REG_SZ\s+(\S+)/.exec(out ?? '')?.[1] ?? null;
}
const destePc = c => c === F.normalizarCodigo(codigo) || c === F.normalizarCodigo(reserva);
// A key que serve: assinada, deste PC. O vencimento é conferido à parte.
function keyDestePc(k) {
  const l = k ? F.lerKeyAceita(k) : null;
  return l?.ok && destePc(l.codigo) ? l : null;
}
// Guardado, mas ilegível só porque o id do PC não foi lido agora: não grava por cima, para o Premium voltar na próxima leitura
let naoGravar = false;
async function carregar() {
  codigo = F.codigoDoPc(await lerIdDoPc());
  reserva = F.codigoDoPc(idReserva());
  const brutos = [lerArquivo(), await lerRegistro()].filter(Boolean);
  const abertos = brutos.map(abrirSelo).filter(Boolean);
  if (!abertos.length) {
    // Nada guardado é a primeira vez. Guardado e ilegível é arquivo mexido ou trazido de outro PC: sem novo teste.
    st = { inicio: brutos.length ? 0 : null, visto: 0, key: '', oferta: 0, pedido: '', pix: '', ind: '', indDe: '' };
    naoGravar = semId && brutos.length > 0;
    if (naoGravar) appLog('licença: estado guardado e intacto, à espera do id do PC');
    else if (brutos.length) appLog('licença: estado ilegível (mexido ou de outro PC); sem novo teste');
    return;
  }
  const keys = abertos.map(o => keyDestePc(o.key)).filter(Boolean).sort((a, b) => b.ateDia - a.ateDia);
  st = {
    inicio: Math.min(...abertos.map(o => o.inicio ?? 0)),
    visto: Math.max(...abertos.map(o => o.visto ?? 0)),
    key: keys[0]?.key ?? '',
    oferta: Math.max(...abertos.map(o => o.oferta ?? 0)), // o dia em que a tela do Premium abriu sozinha pela última vez
    pedido: abertos.find(o => o.pedido)?.pedido ?? '', // os pedidos em cripto ainda abertos (ids separados por vírgula)
    pix: abertos.find(o => o.pix)?.pix ?? '',          // e os do Pix automático
    ind: abertos.find(o => o.ind)?.ind ?? '',          // o código de indicação deste PC, se a pessoa pegou um
    indDe: abertos.find(o => o.indDe)?.indDe ?? ''     // e o de quem indicou esta pessoa
  };
}
function salvar() {
  if (naoGravar) return;
  st.visto = difRede != null ? agora() : Math.max(st.visto, Date.now());
  const s = selar(st);
  try { fs.writeFileSync(arquivo(), s); } catch (e) { appLog(`licença: não gravei o arquivo: ${e?.message}`); }
  if (LINUX) {
    try { fs.mkdirSync(path.dirname(arquivoLinux()), { recursive: true }); fs.writeFileSync(arquivoLinux(), s); }
    catch (e) { appLog(`licença: não gravei o 2º lugar: ${e?.message}`); }
  } else if (MAC) rodarTxt('/usr/bin/defaults', ['write', DOMINIO_MAC, 'd', '-string', s]);
  else reg('add', REG_CHAVE, '/v', 'd', '/t', 'REG_SZ', '/d', s, '/f');
}

// ---- A hora: a da internet, se der. Sem internet, nunca antes da maior data já vista: atrasar o relógio não adianta.
const agora = () => (difRede != null ? Date.now() + difRede : Math.max(Date.now(), st?.visto ?? 0));
async function acertarHora() {
  for (const url of SITES_HORA) {
    try {
      const r = await net.fetch(url, { method: 'HEAD', cache: 'no-store' });
      const d = Date.parse(r.headers.get('date'));
      if (Number.isFinite(d)) { difRede = d - Date.now(); return true; }
    } catch {}
  }
  return false;
}

function estado() {
  const t = agora();
  const l = keyDestePc(st.key);
  const fimKey = l ? F.fimDoDia(l.ateDia) : 0, fimTeste = st.inicio ? st.inicio + TESTE_DIAS * DIA : 0;
  const dias = fim => Math.ceil((fim - t) / DIA);
  if (fimKey > t && fimKey >= fimTeste) return { modo: 'licenca', premium: true, dias: dias(fimKey), ateTxt: F.dataDoDia(l.ateDia) };
  if (fimTeste > t) return { modo: 'teste', premium: true, dias: dias(fimTeste), ateTxt: F.dataDoDia(F.diaDe(fimTeste)) };
  if (l) return { modo: 'gratis', motivo: 'vencida', premium: false, ateTxt: F.dataDoDia(l.ateDia) };
  return { modo: 'gratis', motivo: 'teste', premium: false, ateTxt: '' };
}

// ---- O Pix: QR e copia e cola estáticos, com o valor, feitos aqui mesmo (padrão BR Code do Banco Central). O código
// do PC vai como identificador, e o banco pode mostrá-lo no extrato.
const preco = () => (CFG.valor ? `R$ ${CFG.valor.replace('.', ',')}` : '');
const semAcento = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .]/g, '').toUpperCase();
function crc16(txt) {
  let c = 0xFFFF;
  for (const b of Buffer.from(txt)) {
    c ^= b << 8;
    for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF;
  }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
function pixCopiaCola() {
  if (!CFG.pixChave || !CFG.pixNome || !CFG.pixCidade || !CFG.valor) return '';
  const tlv = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const corpo = tlv('00', '01') +
    tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', CFG.pixChave)) +
    tlv('52', '0000') + tlv('53', '986') + tlv('54', CFG.valor) + tlv('58', 'BR') +
    tlv('59', semAcento(CFG.pixNome).slice(0, 25)) + tlv('60', semAcento(CFG.pixCidade).slice(0, 15)) +
    tlv('62', tlv('05', codigo.replace(/-/g, ''))) + '6304';
  return corpo + crc16(corpo);
}
const mensagem = () => `Olá! Quero ${keyDestePc(st.key) ? 'renovar' : 'ativar'} o Premium do PokeMulti. Segue o comprovante do Pix.\nCódigo do PC: ${codigo}${st.indDe && !keyDestePc(st.key) ? `\nQuem me indicou: ${st.indDe}` : ''}`;

// ---- A janela do Premium: pagamento e key, por cima do app (o app nunca fica bloqueado)
function abrirJanela() {
  if (janela && !janela.isDestroyed()) { if (janela.isMinimized()) janela.restore(); janela.focus(); return; }
  janela = new BrowserWindow({
    width: 560, height: Math.min(880, screen.getPrimaryDisplay().workAreaSize.height), minWidth: 440, minHeight: 500,
    title: 'PokeMulti', backgroundColor: '#151515', autoHideMenuBar: true,
    parent: principal && !principal.isDestroyed() ? principal : undefined,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  janela.setMenu(null);
  janela.loadFile(path.join(__dirname, 'bloqueio.html'));
  janela.on('closed', () => { janela = null; });
}
function enviarBarra() {
  if (!barra || barra.isDestroyed()) return;
  const e = estado();
  // A barra mostra o plano com que o app abriu: os recursos só mudam ao reabrir
  const m = premiumAoAbrir ? e : { ...e, modo: 'gratis' };
  barra.send('licstate', { modo: m.modo, dias: m.dias, ateTxt: m.ateTxt, nova: novaVersao });
}
// Versão nova: pergunta ao GitHub qual é a última e, se for maior que esta, a barra mostra um botão. O botão atualiza
// pelo app, com a assinatura conferida (atualizar.js, desde 18/11/2026). Não vai nenhum dado no pedido.
// O Mac e o Linux podem sair num release à parte, que não é o "último" do Windows: neles, vale a versão mais nova que tenha
// o arquivo do sistema. Antes, o Mac avisava de uma versão só do Windows (visto em 23/12/2026).
let novaVersao = '', novaPagina = '';
const PACOTE = { darwin: 'PokeMulti-Mac', linux: 'PokeMulti-Linux' }[process.platform];
const partesVersao = v => String(v).replace(/^v/, '').split('.').map(n => Number(n) || 0);
function versaoMaior(a, b) {
  const x = partesVersao(a), y = partesVersao(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
async function ultimaVersao() {
  const r = await net.fetch(`https://api.github.com/repos/${REPO_PUBLICO}/releases${PACOTE ? '?per_page=50' : '/latest'}`, { headers: { accept: 'application/vnd.github+json' }, cache: 'no-store' });
  if (!r.ok) throw new Error(`o GitHub respondeu ${r.status}`);
  const j = await r.json();
  if (!PACOTE) {
    const tag = String(j.tag_name ?? '');
    if (!/^v?\d+\.\d+\.\d+$/.test(tag)) throw new Error('resposta sem versão');
    return { versao: tag.replace(/^v/, ''), pagina: '' };
  }
  let melhor = { versao: app.getVersion(), pagina: '' };
  for (const x of Array.isArray(j) ? j : []) {
    const versao = /(?:^|v)(\d+\.\d+\.\d+)$/.exec(String(x.tag_name ?? ''))?.[1];
    if (!versao || !(x.assets || []).some(a => String(a.name).startsWith(PACOTE))) continue;
    if (versaoMaior(versao, melhor.versao)) melhor = { versao, pagina: `https://github.com/${REPO_PUBLICO}/releases/tag/${x.tag_name}` };
  }
  return melhor;
}
async function conferirVersao() {
  try {
    const u = await ultimaVersao();
    if (!versaoMaior(u.versao, app.getVersion())) return;
    novaVersao = u.versao; novaPagina = u.pagina;
    appLog(`licença: versão nova disponível, ${novaVersao}`);
    enviarBarra();
  } catch {}
}
// "Verificar atualizações" (20/11/2026, pedido do usuário): a mesma pergunta ao GitHub, na hora, com a resposta para a
// tela (a conferência automática só fala quando há versão nova)
async function verificarAgora() {
  const atual = app.getVersion();
  try {
    const u = await ultimaVersao();
    if (versaoMaior(u.versao, atual)) {
      novaPagina = u.pagina;
      if (novaVersao !== u.versao) { novaVersao = u.versao; appLog(`licença: versão nova disponível, ${novaVersao} (verificada pelo botão)`); enviarBarra(); }
      return { ok: true, atual, nova: novaVersao };
    }
    return { ok: true, atual, nova: '' };
  } catch (e) { return { ok: false, atual, erro: /^(o GitHub respondeu|resposta sem)/.test(e?.message) ? e.message : 'sem conexão com o GitHub' }; }
}
function atualizarAgora() {
  if (novaVersao) require('./atualizar.js').iniciar({ versao: novaVersao, pagina: novaPagina, janela: principal, barra, repo: REPO_PUBLICO, log: appLog });
}
function reabrir() {
  app.relaunch();
  app.quit();
  // Se alguma janela segurar o fechamento, sai mesmo assim: os dados já foram gravados no fechar da principal
  setTimeout(() => app.exit(0), 5000);
}
const SEM_ID = 'Ainda não consegui identificar este PC, que está muito ocupado. Espere um minuto: o app reabre sozinho, com o seu plano.';
async function aplicar(txt) {
  if (naoGravar) return { ok: false, erro: SEM_ID };
  const k = F.lerKeyAceita(txt);
  if (!k.ok) return { ok: false, erro: k.erro === 'incompleta' ? 'A key está incompleta. Copie a mensagem inteira e cole de novo.' : 'Esta key não é válida. Confira se copiou certo.' };
  if (!destePc(k.codigo)) return { ok: false, erro: 'Esta key é de outro PC. Envie o código deste PC para receber a certa.' };
  await Promise.race([acertarHora(), espera(3000)]);
  if (F.fimDoDia(k.ateDia) <= agora()) return { ok: false, erro: `Esta key venceu em ${F.dataDoDia(k.ateDia)}. Peça uma nova.` };
  const atual = keyDestePc(st.key);
  if (atual && atual.ateDia >= k.ateDia) return { ok: true, ateTxt: F.dataDoDia(atual.ateDia), reabrindo: false, repetida: true };
  st.key = k.key;
  salvar();
  appLog(`licença: key aplicada, vale até ${F.dataDoDia(k.ateDia)}`);
  enviarBarra();
  // No plano grátis, os recursos só ligam reabrindo o app
  const reabrindo = !premiumAoAbrir;
  if (reabrindo) setTimeout(reabrir, 1500);
  return { ok: true, ateTxt: F.dataDoDia(k.ateDia), reabrindo };
}
// ---- Pagar com cripto (20/11/2026): USDT na Solana, conferido pelo Worker (cripto-worker/), que devolve a key sozinho.
// Daqui só saem o código do PC e a key atual (para renovar somando os dias). O pedido aberto fica guardado: quem pagou e
// fechou o app recebe a key na próxima abertura.
const WORKER = String(CFG.cripto?.worker ?? '').replace(/\/+$/, '');
async function chamarWorker(metodo, rota, corpo, base = WORKER) {
  const r = await net.fetch(base + rota, { method: metodo, cache: 'no-store', headers: { 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.erro || `o serviço respondeu ${r.status}`), { http: r.status, motivo: j.motivo });
  return j;
}
// Dois planos (20/11/2026, pedido do dono): mensal e permanente. Cada plano tem o seu pedido; os dois ficam guardados,
// porque a pessoa pode ter pago um e trocado de plano na tela antes de confirmar.
let pedidoCripto = null;
const pedidosGuardados = (campo = 'pedido') => String(st[campo] || '').split(',').filter(Boolean);
function guardarPedidos(ids, campo = 'pedido') { const t = [...new Set(ids)].slice(-4).join(','); if (t !== st[campo]) { st[campo] = t; salvar(); } }
async function criptoPedido(plano) {
  if (naoGravar) return { ok: false, erro: SEM_ID };
  if (!WORKER) return { ok: false, erro: 'O pagamento em cripto não está disponível nesta versão.' };
  try {
    pedidoCripto = await chamarWorker('POST', '/pedido', { codigo, plano: plano === 'perm' ? 'perm' : 'mensal', key: keyDestePc(st.key)?.key || '' });
    guardarPedidos([...pedidosGuardados(), pedidoCripto.id]);
    appLog(`licença: pedido em cripto ${pedidoCripto.id} (${pedidoCripto.plano}, ${pedidoCripto.valorUi} USDT, ${pedidoCripto.rede})`);
    return { ok: true, ...pedidoCripto };
  } catch (e) {
    appLog(`licença: pedido em cripto falhou: ${e?.message}`);
    return { ok: false, erro: /permanente/.test(e?.message) ? 'Este PC já tem o Premium permanente.' : 'Não consegui falar com o serviço de pagamento. Confira a internet e tente de novo.' };
  }
}
// Confere todos os pedidos guardados; o que pagou aplica a key e sai da lista, o vencido também sai
async function criptoConferir() {
  const ids = pedidosGuardados();
  if (!WORKER || !ids.length) return { pago: false };
  let expirado = false;
  for (const id of ids) {
    try {
      const r = await chamarWorker('GET', '/pedido/' + id);
      if (!r.pago) {
        if (r.expirado) { guardarPedidos(pedidosGuardados().filter(x => x !== id)); if (id === pedidoCripto?.id) expirado = true; }
        continue;
      }
      appLog(`licença: pagamento em cripto confirmado (${r.assinatura})`);
      const a = await aplicar(r.key);
      if (a.ok) guardarPedidos(pedidosGuardados().filter(x => x !== id));
      else appLog(`licença: a key do pagamento em cripto não aplicou: ${a.erro}`);
      return { pago: true, assinatura: r.assinatura, key: r.key, perm: r.ateDia >= 65535, ...a };
    } catch {}
  }
  return { pago: false, expirado };
}
// ---- Pix automático (22/12/2026, pedido do dono): o mesmo Worker cobra pelo Mercado Pago e devolve a key sozinho.
// Daqui saem o código do PC, a key atual (para somar os dias) e o e-mail que a pessoa digita, que o Mercado Pago exige e o
// app não guarda. Sem o endereço em venda-config.json (pixAuto.worker), a tela fica só com o Pix manual, como antes.
const PIX_WORKER = String(CFG.pixAuto?.worker ?? '').replace(/\/+$/, '');
let pedidoPix = null;
async function pixPedido(email) {
  if (naoGravar) return { ok: false, erro: SEM_ID };
  if (!PIX_WORKER) return { ok: false, erro: 'O Pix automático não está disponível nesta versão.' };
  try {
    pedidoPix = await chamarWorker('POST', '/pix/pedido', { codigo, email: String(email ?? '').trim(), key: keyDestePc(st.key)?.key || '' }, PIX_WORKER);
    guardarPedidos([...pedidosGuardados('pix'), pedidoPix.id], 'pix');
    appLog(`licença: pedido de Pix ${pedidoPix.id} (R$ ${pedidoPix.preco}, ${pedidoPix.dias} dias)`);
    return { ok: true, ...pedidoPix };
  } catch (e) {
    appLog(`licença: pedido de Pix falhou: ${e?.message}`);
    return { ok: false, erro: e?.http === 400 ? 'Confira o e-mail e tente de novo.' : e?.http === 409 ? 'Este PC já tem o Premium permanente.'
      : e?.http === 429 ? 'Muitos pedidos seguidos. Espere alguns minutos e tente de novo.'
      : 'Não consegui gerar o Pix agora. Tente de novo ou pague enviando o comprovante.' };
  }
}
// Confere os pedidos guardados. Sem pagamento, devolve o último ainda aberto, para a tela mostrar o mesmo QR.
async function pixConferir() {
  let aberto = null, expirado = false;
  for (const id of PIX_WORKER ? pedidosGuardados('pix') : []) {
    try {
      const r = await chamarWorker('GET', '/pix/pedido/' + id, undefined, PIX_WORKER);
      if (!r.pago) {
        if (r.expirado) { guardarPedidos(pedidosGuardados('pix').filter(x => x !== id), 'pix'); if (id === pedidoPix?.id) expirado = true; }
        else aberto = r;
        continue;
      }
      appLog(`licença: Pix confirmado (${id})`);
      const a = await aplicar(r.key);
      if (a.ok) guardarPedidos(pedidosGuardados('pix').filter(x => x !== id), 'pix');
      else appLog(`licença: a key do Pix não aplicou: ${a.erro}`);
      return { pago: true, id, ...a };
    } catch (e) { if (e?.http === 404) guardarPedidos(pedidosGuardados('pix').filter(x => x !== id), 'pix'); }
  }
  if (aberto) pedidoPix = aberto;
  return { pago: false, expirado, aberto };
}
// ---- Indique e ganhe (23/12/2026, pedido do dono: Natal e fim de ano). Quem indica ganha o mesmo que a pessoa comprar. Só
// participa quem clica em "Pegar meu código": até lá, nada daqui sai para o serviço. Quem participa pergunta pelos prêmios
// ao abrir e a cada 6 horas; o serviço (cripto-worker/indicacao.js) confere o pagamento e manda a key já somada.
// Sem "indicacao" em venda-config.json, ou passado o prazo, a tela não mostra nada.
const IND_ATE = Date.parse(CFG.indicacao?.ate ?? '') || 0, IND_WORKER = PIX_WORKER || WORKER;
const IND_DE_NOVO_MS = 6 * 3600e3, IND_SOBRA_MS = 30 * DIA; // um Pix do último dia pode ser confirmado dias depois
const indLigada = () => !!IND_WORKER && agora() <= IND_ATE;
const indPrazo = () => F.dataDoDia(F.diaDe(IND_ATE));
async function indConferir() {
  if (!IND_WORKER) return { ok: false };
  try {
    const r = await chamarWorker('POST', '/indicacao', { codigo, key: keyDestePc(st.key)?.key || '' }, IND_WORKER);
    if (st.ind !== r.curto) { st.ind = r.curto; salvar(); appLog('licença: código de indicação criado'); }
    const a = r.key ? await aplicar(r.key) : null;
    if (a?.ok && !a.repetida) appLog(`licença: indicação premiada, ${r.perm ? 'Premium permanente' : `Premium até ${a.ateTxt}`}`);
    else if (a && !a.ok) appLog(`licença: a key da indicação não aplicou: ${a.erro}`);
    return { ok: true, curto: r.curto, total: r.total, perm: r.perm, ganhou: !!a?.ok && !a.repetida, ateTxt: a?.ateTxt, reabrindo: !!a?.reabrindo };
  } catch (e) {
    appLog(`licença: indicação: ${e?.message}`);
    return { ok: false, erro: e?.http === 410 ? 'A promoção terminou.' : e?.http === 429 ? 'Muitos pedidos seguidos. Espere alguns minutos e tente de novo.' : 'Não consegui falar com o serviço. Confira a internet e tente de novo.' };
  }
}
async function indUsar(txt) {
  try {
    const r = await chamarWorker('POST', '/indicacao/usar', { codigo, indicacao: String(txt ?? '').slice(0, 40), key: keyDestePc(st.key)?.key || '' }, IND_WORKER);
    st.indDe = r.curto; salvar();
    appLog('licença: indicação registrada');
    return { ok: true, curto: r.curto };
  } catch (e) {
    return { ok: false, erro: { codigo: 'Não encontrei esse código. Confira com quem te indicou.', proprio: 'Este é o seu próprio código. Use o de quem te indicou.', cliente: 'A indicação vale só para a primeira compra, e este PC já teve uma.', fim: 'A promoção terminou.' }[e?.motivo]
      ?? (e?.http === 429 ? 'Muitos pedidos seguidos. Espere alguns minutos e tente de novo.' : 'Não consegui falar com o serviço. Confira a internet e tente de novo.') };
  }
}
// Sozinho, com o app aberto: só para quem pegou um código, até um mês depois do prazo
async function indVigiar() {
  if (!st.ind || agora() > IND_ATE + IND_SOBRA_MS || estado().dias > 36500) return;
  const r = await indConferir();
  if (r.ganhou && Notification.isSupported()) new Notification({ title: 'PokeMulti', body: `Quem você indicou comprou o Premium, e você ganhou também. ${r.perm ? 'Premium permanente' : `Premium até ${r.ateTxt}`}.${r.reabrindo ? ' O app vai reabrir com as ferramentas ligadas.' : ''}` }).show();
}
function registrarIpc() {
  ipcMain.handle('lic:ind', () => indConferir());
  ipcMain.handle('lic:ind:usar', (_e, txt) => indUsar(txt));
  // O convite sai da tela, já no idioma da pessoa
  ipcMain.on('lic:ind:convite', (_e, onde, txt) => {
    const t = String(txt ?? '').slice(0, 600);
    if (onde === 'whatsapp') shell.openExternal(`https://wa.me/?text=${encodeURIComponent(t)}`);
    else if (t) clipboard.writeText(t);
  });
  ipcMain.handle('lic:pix:pedido', (_e, email) => pixPedido(email));
  ipcMain.handle('lic:pix:conferir', () => pixConferir());
  ipcMain.on('lic:pix:copiar', () => { if (pedidoPix?.qr) clipboard.writeText(pedidoPix.qr); });
  ipcMain.handle('lic:cripto:pedido', (_e, plano) => criptoPedido(plano));
  ipcMain.handle('lic:cripto:conferir', () => criptoConferir());
  ipcMain.on('lic:cripto:copiar', (_e, qual) => {
    const t = { carteira: pedidoCripto?.carteira, valor: pedidoCripto?.valorUi, link: pedidoCripto?.link }[qual];
    if (t) clipboard.writeText(t);
  });
  ipcMain.on('lic:cripto:transacao', (_e, sig) => {
    if (/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(String(sig))) shell.openExternal(`https://solscan.io/tx/${sig}${pedidoCripto?.rede === 'devnet' ? '?cluster=devnet' : ''}`);
  });
  ipcMain.handle('lic:dados', () => ({
    ...estado(), gratis: !premiumAoAbrir, recurso: recursoPedido, testeDias: TESTE_DIAS, codigo, preco: preco(), periodo: CFG.periodo ?? 'por mês',
    pix: pixCopiaCola(), whatsapp: !!CFG.whatsapp, instagram: CFG.instagram ?? '', cripto: !!WORKER, pixAuto: !!PIX_WORKER,
    ind: indLigada() ? { ate: indPrazo(), curto: st.ind, de: st.indDe, novo: !keyDestePc(st.key) } : null
  }));
  ipcMain.handle('lic:aplicar', (_e, txt) => aplicar(txt));
  ipcMain.on('lic:copiar', (_e, qual) => {
    const t = { codigo, pix: pixCopiaCola(), mensagem: mensagem() }[qual];
    if (t) clipboard.writeText(t);
  });
  ipcMain.on('lic:link', (_e, qual) => {
    if (qual === 'whatsapp' && CFG.whatsapp) shell.openExternal(`https://wa.me/${encodeURIComponent(CFG.whatsapp)}?text=${encodeURIComponent(mensagem())}`);
    if (qual === 'instagram' && CFG.instagram) {
      clipboard.writeText(mensagem());
      shell.openExternal(`https://ig.me/m/${encodeURIComponent(CFG.instagram)}`);
    }
    if (qual === 'versao') shell.openExternal(`https://github.com/${REPO_PUBLICO}/releases/latest`);
  });
  ipcMain.on('lic:abrir', () => { recursoPedido = ''; abrirJanela(); });
  // ⬆ Nova versão: atualiza pelo app (atualizar.js), no plano grátis também
  ipcMain.on('lic:atualizar', () => {
    atualizarAgora();
  });
}

// ---- Com o app aberto: o Premium venceu, reabre no plano grátis (desligar cada recurso com o app aberto deixaria algum
// pela metade). Perto de vencer, avisa uma vez por dia.
let ultimoAviso = -1;
function avisar(e) {
  const hoje = F.diaDe(agora());
  if (e.dias > AVISO_DIAS || ultimoAviso === hoje) return;
  ultimoAviso = hoje;
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: 'PokeMulti', body: `${e.modo === 'teste' ? 'Seu Premium grátis' : 'Seu Premium'} termina em ${e.dias} ${e.dias === 1 ? 'dia' : 'dias'}. Depois, o app continua grátis com 1 conta e todas as ferramentas. Clique para ver como renovar.` });
  n.on('click', () => { recursoPedido = ''; abrirJanela(); });
  n.show();
}
function vigiar() {
  let horaEm = Date.now();
  setInterval(async () => {
    if (Date.now() - horaEm >= HORA_REDE_MS) {
      horaEm = Date.now();
      await acertarHora();
      salvar();
    }
    const e = estado();
    if (premiumAoAbrir && !e.premium) {
      appLog('licença: o Premium venceu com o app aberto; reabrindo no plano grátis');
      salvar();
      if (Notification.isSupported()) new Notification({ title: 'PokeMulti', body: 'Seu Premium terminou. O app vai reabrir no plano grátis, com 1 conta e todas as ferramentas.' }).show();
      return reabrir();
    }
    enviarBarra();
    if (e.premium) avisar(e);
  }, VIGIA_MS);
}

// O id do PC não foi lido ao abrir: tenta de novo a cada minuto e, quando lê, reabre com o plano guardado
async function esperarId() {
  while (naoGravar) {
    await espera(ID_DE_NOVO_MS);
    if (await lerIdUmaVez(30000)) { appLog('licença: li o id do PC; reabrindo com o plano guardado'); return reabrir(); }
  }
}

// Confere o plano. O app sempre abre: com o Premium (4 contas), ou no plano grátis (1 conta, com todos os recursos).
async function iniciar({ log }) {
  appLog = log;
  registrarIpc();
  await carregar();
  await Promise.race([acertarHora(), espera(3000)]);
  if (st.inicio == null) {
    st.inicio = agora();
    appLog(`licença: teste de ${TESTE_DIAS} dias começou`);
  }
  salvar();
  app.on('second-instance', () => {
    if (janela && !janela.isDestroyed()) { if (janela.isMinimized()) janela.restore(); janela.focus(); }
  });
  const e = estado();
  premiumAoAbrir = e.premium;
  vigiar();
  esperarId();
  if (e.premium) setTimeout(() => avisar(estado()), 60000);
  else {
    appLog(`licença: plano grátis (${e.motivo === 'vencida' ? 'a key venceu' : 'o Premium grátis terminou'}); recursos desligados`);
    // A tela do Premium abre sozinha uma vez por dia, por cima do jogo, e fecha no X
    const hoje = F.diaDe(agora());
    if (st.oferta !== hoje && !naoGravar) {
      st.oferta = hoje;
      salvar();
      setTimeout(() => { recursoPedido = ''; abrirJanela(); }, 4000);
    }
  }
  setTimeout(() => { conferirVersao(); setInterval(conferirVersao, VERSAO_DE_NOVO_MS); }, VERSAO_ESPERA_MS);
  // Pagou em cripto e fechou o app antes de liberar: confere o pedido guardado ao abrir
  if (st.pedido && WORKER) setTimeout(async () => {
    const r = await criptoConferir();
    if (r.pago && r.ok && !r.repetida && Notification.isSupported()) new Notification({ title: 'PokeMulti', body: `Pagamento em cripto confirmado. ${r.perm ? 'Premium permanente' : `Premium até ${r.ateTxt}`}.${r.reabrindo ? ' O app vai reabrir com as ferramentas ligadas.' : ''}` }).show();
  }, CRIPTO_ESPERA_MS);
  // O mesmo para o Pix automático
  if (st.pix && PIX_WORKER) setTimeout(async () => {
    const r = await pixConferir();
    if (r.pago && r.ok && !r.repetida && Notification.isSupported()) new Notification({ title: 'PokeMulti', body: `Pix confirmado. Premium até ${r.ateTxt}.${r.reabrindo ? ' O app vai reabrir com as ferramentas ligadas.' : ''}` }).show();
  }, CRIPTO_ESPERA_MS);
  if (IND_ATE) { setTimeout(indVigiar, CRIPTO_ESPERA_MS); setInterval(indVigiar, IND_DE_NOVO_MS); }
  return true;
}
// Os recursos ficam ligados só se o app abriu com o Premium (o grátis tem só o jogo nas 4 contas)
const premium = () => premiumAoAbrir;
// A conta abre o jogo? No Premium, as 4; no grátis, só a Conta 1 (índice 0)
const contaLiberada = i => premiumAoAbrir || Number(i) === 0;
// Clicou num recurso do Premium no plano grátis: a tela do Premium abre dizendo qual
function pedirPremium(recurso) {
  recursoPedido = String(recurso ?? '');
  const jaAberta = janela && !janela.isDestroyed();
  abrirJanela();
  if (jaAberta) janela.webContents.reload();
}
function ligarBarra(wc, w) {
  barra = wc;
  principal = w;
  wc.on('did-finish-load', enviarBarra);
}

module.exports = { iniciar, ligarBarra, premium, contaLiberada, pedirPremium, verificarAgora, atualizarAgora };
