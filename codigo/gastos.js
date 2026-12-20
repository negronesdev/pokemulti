// 🧾 Gastos dos jogadores (20/12/2026, pedido do dono): quanto cada jogador gasta no Mercado, em gemas e em coins, com a lista
// deles e cada compra. De onde vem: a Tabela de preços do jogo, que mostra comprador e vendedor de cada venda. Nenhum pedido a
// mais: aproveita as páginas que o Monitor de Pokémons e o Monitor de Preços já leem. Só o histórico dos itens (de antes
// desta ferramenta existir) é pedido à parte, uma vez, uma página a cada 5 s e com os monitores parados.
// O que NÃO dá para ver: compra na loja do jogo, depósito e troca direta. Aqui é só o Mercado.
// O banco fica numa thread à parte (gastos-db.js).
const { app, BrowserWindow, ipcMain } = require('electron');
const { Worker } = require('node:worker_threads');
const fs = require('fs'), path = require('path');

const LOTE = 4000, HIST_PAGINAS = 20, HIST_ESPERA_MS = 5000;
let X = null, w = null, seq = 0, janela = null, pronto = null, ultAviso = 0, histRodando = false;
const espera = new Map();
const dorme = ms => new Promise(r => setTimeout(r, ms));

function trabalhador() {
  if (w) return w;
  // O texto do arquivo, e não o caminho: assim funciona de dentro do app.asar
  w = new Worker(fs.readFileSync(path.join(__dirname, 'gastos-db.js'), 'utf8'), { eval: true, workerData: { gastos: path.join(app.getPath('userData'), 'gastos.db') } });
  w.on('message', m => { const p = espera.get(m.id); if (!p) return; espera.delete(m.id); if (m.erro) p.nao(new Error(m.erro)); else p.sim(m.r); });
  const caiu = e => { if (!w) return; w = null; for (const p of espera.values()) p.nao(e instanceof Error ? e : new Error('o banco fechou')); espera.clear(); if (e instanceof Error) X.appLog(`gastos: banco (${e.message})`); };
  w.on('error', caiu);
  w.on('exit', caiu);
  w.unref();
  return w;
}
const pedir = (f, ...args) => new Promise((sim, nao) => { const id = ++seq; espera.set(id, { sim, nao }); try { trabalhador().postMessage({ id, f, args }); } catch (e) { espera.delete(id); nao(e); } });

// O nível, a nota, o shiny e a potência do pokémon comprado, num texto curto
const detPk = v => [v[6] ?? '', v[5] != null ? Math.round(v[5] * 100) / 100 : '', v[7] ? 1 : '', v[8] ?? ''].join('|');
const linhaPk = (p, v) => [v[0], v[1], 0, v[2], 1, v[3], v[4], p.contas[v[12]], p.contas[v[13]], v[14] ? 1 : 0, detPk(v)];

async function registrar(linhas) {
  if (!linhas.length) return 0;
  try {
    const n = await pedir('registrar', linhas);
    if (n) avisarJanela();
    return n;
  } catch (e) { X.appLog(`gastos: não guardei ${linhas.length} compras (${e.message})`); return 0; }
}
// As vendas de pokémon que o Monitor acabou de ler (as linhas dele) e as que mudaram de "transferência"
async function pokemons(p, novas, mudaram) {
  if (pronto) await pronto;
  await registrar(novas.filter(v => v[13] != null).map(v => linhaPk(p, v)));
  if (mudaram?.length) await pedir('transferencias', mudaram).catch(() => {});
}
// As vendas de item, como vieram do jogo: { l, ref }. `completo`: é a leitura que não pula nenhuma
async function itens(lista, completo) {
  const linhas = lista.filter(x => x.l.comprador).map(({ l, ref, qtd }) => [l.id, l.em, 1, ref || 0, qtd, Number(l.bruto) || 0, l.moeda === 'orb' ? 1 : 0, l.vendedor, l.comprador,
    X.mesmaPessoa(l.vendedor, l.comprador) ? 1 : 0, ref ? null : String(l.descricao ?? '').slice(0, 60)]);
  if (!linhas.length) return;
  await registrar(linhas);
  if (completo && !(await pedir('meta', 'itensDesde').catch(() => 1))) await pedir('meta', 'itensDesde', Math.min(...linhas.map(l => l[1]))).catch(() => {});
}

// Ao abrir o app: traz do Monitor de Pokémons o que o banco ainda não tem (na 1ª vez, os 90 dias)
async function importar() {
  const t0 = Date.now(), p = X.pkmLer(), ja = await pedir('maiorPk');
  const desde = ja.em ? ja.em * 1000 - 2 * 864e5 : 0;
  const faltam = p.vendas.filter(v => v[13] != null && v[1] >= desde);
  let n = 0;
  for (let i = 0; i < faltam.length; i += LOTE) { n += await pedir('registrar', faltam.slice(i, i + LOTE).map(v => linhaPk(p, v))); await dorme(5); }
  if (n) X.appLog(`gastos: ${n} compras de pokémon guardadas (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  const marcas = X.marcasAoLer();
  if (marcas.length && ja.em) await pedir('transferencias', marcas);
  const fora = await pedir('limpar');
  if (fora) X.appLog(`gastos: ${fora} compras antigas tiradas do detalhe`);
  avisarJanela(true);
}

// O HISTÓRICO DOS ITENS: as compras de antes da ferramenta existir. O jogo mostra até 41 páginas por item e moeda; aqui são
// as 20 primeiras (600 compras) de cada item que não é pedra, do que mais movimenta para o que menos movimenta. Uma vez só.
async function historico() {
  if (histRodando || !X.podeHistorico()) return;
  histRodando = true;
  try {
    let fila = await pedir('meta', 'fila');
    if (!fila) {
      fila = X.itensDoHistorico().map(([id, moeda]) => [id, moeda, 0]);
      if (!fila.length) return;
      await pedir('meta', 'fila', fila);
      X.appLog(`gastos: histórico dos itens: ${fila.length} listas para ler`);
    }
    let lidas = 0;
    while (fila.length && X.podeHistorico()) {
      const [id, moeda, pag] = fila[0];
      const r = await X.pkmPedir({ t: 'market.historicoGlobal', tipo: 'item', itemId: id, moeda, pagina: pag, seq: X.seq() }, 'historicoGlobal');
      if (r?.erro) break;
      const linhas = (r.linhas || []).filter(l => l.id && l.comprador);
      await itens(linhas.map(l => ({ l, ref: Number(l.itemId) || id, qtd: X.qtdDe(l) })), false);
      lidas++;
      const velha = Math.min(...linhas.map(l => l.em), Infinity);
      if (!linhas.length || !r.temMais || pag + 1 >= HIST_PAGINAS || velha < Date.now() - 30 * 864e5) fila.shift(); else fila[0][2]++;
      await pedir('meta', 'fila', fila);
      if (!fila.length) X.appLog('gastos: histórico dos itens completo');
      await dorme(HIST_ESPERA_MS);
    }
  } catch (e) { X.appLog(`gastos: histórico (${e.message})`); } finally { histRodando = false; }
}

// A janela pergunta de novo quando entram compras, no máximo a cada 20 s
function avisarJanela(ja) {
  if (!janela || janela.isDestroyed() || (!ja && Date.now() - ultAviso < 20000)) return;
  ultAviso = Date.now();
  janela.webContents.send('gtmudou');
}
const favoritos = () => (Array.isArray(X.cfg.gastos?.favoritos) ? X.cfg.gastos.favoritos : []);

function abrir(nome) {
  if (janela && !janela.isDestroyed()) { if (janela.isMinimized()) janela.restore(); janela.focus(); if (nome) janela.webContents.send('gtver', nome); return; }
  janela = new BrowserWindow({ width: 1280, height: 840, minWidth: 900, minHeight: 560, parent: X.janelaPrincipal(), autoHideMenuBar: true, backgroundColor: '#0f1019', title: 'Gastos dos jogadores',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true } });
  janela.on('page-title-updated', e => e.preventDefault());
  janela.loadFile(path.join(__dirname, 'gastos.html'));
  if (nome) janela.webContents.once('did-finish-load', () => janela.webContents.send('gtver', nome));
  janela.on('closed', () => { janela = null; });
}

const CONSULTAS = new Set(['ranking', 'jogador', 'compras', 'resumo']);
function ligar(ctx) {
  X = ctx;
  const ok = e => janela && !janela.isDestroyed() && e.sender === janela.webContents;
  ipcMain.on('gt:abrir', () => abrir());
  ipcMain.handle('gt:pedir', async (e, f, o) => {
    if (!ok(e) || !CONSULTAS.has(f)) return null;
    if (pronto) await pronto;
    const q = { ...(o && typeof o === 'object' ? o : {}) };
    if (q.so) q.so = favoritos();
    try { return await pedir(f, q); } catch (err) { return { erro: err.message }; }
  });
  // Nomes e ícones de espécies e itens: vão uma vez, ao abrir a janela
  ipcMain.handle('gt:nomes', async e => (ok(e) ? { ...X.nomes(), favoritos: favoritos(), minhas: await X.nicks() } : null));
  ipcMain.handle('gt:favorito', (e, nome, liga) => {
    if (!ok(e) || typeof nome !== 'string' || !nome) return favoritos();
    X.cfg.gastos ??= {};
    X.cfg.gastos.favoritos = liga ? [...new Set([...favoritos(), nome])].slice(0, 200) : favoritos().filter(n => n !== nome);
    X.saveCfg();
    return favoritos();
  });
  app.on('before-quit', () => { if (w) pedir('fechar').catch(() => {}); });
}
// 100 s depois de abrir: o Monitor de Pokémons lê o arquivo dele aos poucos, e as contas já entraram
function comecar() {
  pronto = importar().catch(e => X.appLog(`gastos: não importei (${e.message})`)).finally(() => { pronto = null; });
}
module.exports = { ligar, comecar, abrir, pokemons, itens, _teste: { pedir, importar } };
