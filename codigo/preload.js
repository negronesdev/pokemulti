const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  licDados: () => ipcRenderer.invoke('lic:dados'),
  licAplicar: txt => ipcRenderer.invoke('lic:aplicar', txt),
  pixPedido: email => ipcRenderer.invoke('lic:pix:pedido', email),
  pixConferir: () => ipcRenderer.invoke('lic:pix:conferir'),
  pixCopiar: () => ipcRenderer.send('lic:pix:copiar'),
  indConferir: () => ipcRenderer.invoke('lic:ind'),
  indUsar: txt => ipcRenderer.invoke('lic:ind:usar', txt),
  indConvite: (onde, txt) => ipcRenderer.send('lic:ind:convite', onde, txt),
  criptoPedido: plano => ipcRenderer.invoke('lic:cripto:pedido', plano),
  criptoConferir: () => ipcRenderer.invoke('lic:cripto:conferir'),
  criptoCopiar: qual => ipcRenderer.send('lic:cripto:copiar', qual),
  criptoTransacao: sig => ipcRenderer.send('lic:cripto:transacao', sig),
  licCopiar: qual => ipcRenderer.send('lic:copiar', qual),
  licLink: qual => ipcRenderer.send('lic:link', qual),
  licAbrir: () => ipcRenderer.send('lic:abrir'),
  onLic: fn => ipcRenderer.on('licstate', (_e, l) => fn(l)),
  licAtualizar: () => ipcRenderer.send('lic:atualizar'),
  onAtualizacao: fn => ipcRenderer.on('lic:atualizacao', (_e, a) => fn(a)),
  ajudaAbrir: aba => ipcRenderer.send('ajuda:abrir', aba),
  ajudaDados: () => ipcRenderer.invoke('ajuda:dados'),
  ajudaVerificar: () => ipcRenderer.invoke('ajuda:verificar'),
  ajudaAtualizar: () => ipcRenderer.send('ajuda:atualizar'),
  onAjudaAba: fn => ipcRenderer.on('ajuda:aba', (_e, a) => fn(a)),
  select: i => ipcRenderer.send('select', i),
  proxima: passo => ipcRenderer.send('proxima', passo),
  reload: i => ipcRenderer.send('reload', i),
  reloadAll: () => ipcRenderer.send('reloadAll'),
  rename: (i, name) => ipcRenderer.send('rename', { i, name }),
  toggle: key => ipcRenderer.send('toggle', key),
  gridZoom: delta => ipcRenderer.send('gridZoom', delta),
  cycleFps: () => ipcRenderer.send('cycleFps'),
  clearSession: i => ipcRenderer.send('clearSession', i),
  tabMenu: i => ipcRenderer.send('tabMenu', i),
  barMais: lista => ipcRenderer.send('bar:mais', lista),
  onBarClicar: fn => ipcRenderer.on('bar:clicar', (_e, id) => fn(id)),
  onRenomear: fn => ipcRenderer.on('renomear', (_e, i) => fn(i)),
  importLogin: i => ipcRenderer.send('importLogin', i),
  votar: i => ipcRenderer.send('votar', i),
  snAbrir: () => ipcRenderer.send('sn:abrir'),
  pcAbrir: foco => ipcRenderer.send('pc:abrir', foco && typeof foco === 'object' ? { item: foco.item, moeda: foco.moeda } : undefined),
  pcAgora: () => ipcRenderer.send('pc:agora'),
  pcVendasReais: (id, moeda, dias) => ipcRenderer.invoke('pc:vendasReais', id, moeda, dias),
  pcOpcoes: novo => ipcRenderer.send('pc:opcoes', novo),
  onPcVend: fn => ipcRenderer.on('pcvend', (_e, v) => fn(v)),
  pkAbrir: () => ipcRenderer.send('pk:abrir'),
  rdAbrir: () => ipcRenderer.send('rd:abrir'),
  pvAbrir: () => ipcRenderer.send('pv:abrir'),
  pvDados: shiny => ipcRenderer.invoke('pv:dados', shiny),
  etBaixar: id => ipcRenderer.send('et:baixar', id),
  etParar: () => ipcRenderer.send('et:parar'),
  onEt: fn => ipcRenderer.on('etestado', (_e, s) => fn(s)),
  eqAbrir: () => ipcRenderer.send('eq:abrir'),
  eqPrecos: ids => ipcRenderer.invoke('eq:precos', ids),
  eqVendaDe: (sp, f) => ipcRenderer.invoke('eq:vendaDe', sp, f),
  eqDados: () => ipcRenderer.invoke('eq:dados'),
  eqPvp: (nick, forcar) => ipcRenderer.invoke('eq:pvp', nick, forcar),
  onEqPvp: fn => ipcRenderer.on('eqpvp', (_e, s) => fn(s)),
  trAbrir: () => ipcRenderer.send('tr:abrir'),
  trDados: pedir => ipcRenderer.invoke('tr:dados', pedir),
  trAvisar: liga => ipcRenderer.send('tr:avisar', liga),
  trBeast: (i, liga) => ipcRenderer.send('tr:beast', i, liga),
  trBeastSoFalta: v => ipcRenderer.send('tr:beastSoFalta', v),
  trBeastPedir: () => ipcRenderer.send('tr:beastPedir'),
  onTrBeast: fn => ipcRenderer.on('trbeast', (_e, s) => fn(s)),
  shAbrir: () => ipcRenderer.send('sh:abrir'),
  abAbrir: () => ipcRenderer.send('ab:abrir'),
  gtAbrir: () => ipcRenderer.send('gt:abrir'),
  gtPedir: (f, o) => ipcRenderer.invoke('gt:pedir', f, o),
  gtNomes: () => ipcRenderer.invoke('gt:nomes'),
  gtFavorito: (nome, liga) => ipcRenderer.invoke('gt:favorito', nome, liga),
  onGtMudou: fn => ipcRenderer.on('gtmudou', () => fn()),
  onGtVer: fn => ipcRenderer.on('gtver', (_e, nome) => fn(nome)),
  nvAbrir: () => ipcRenderer.send('nv:abrir'),
  nvAtualizar: () => ipcRenderer.send('nv:atualizar'),
  onNvState: fn => ipcRenderer.on('nvstate', (_e, s) => fn(s)),
  dcAbrir: () => ipcRenderer.send('dc:abrir'),
  inicioAbrir: () => ipcRenderer.send('inicio:abrir'),
  inicioConta: i => ipcRenderer.send('inicio:conta', i),
  inicioPk: (i, id) => ipcRenderer.invoke('inicio:pk', i, id),
  inicioShiny: (nick, id) => ipcRenderer.invoke('inicio:shiny', nick, id),
  inicioFerramenta: q => ipcRenderer.send('inicio:ferramenta', q),
  onInicio: fn => ipcRenderer.on('inicio', (_e, d) => fn(d)),
  onInicioSpr: fn => ipcRenderer.on('iniciospr', (_e, d) => fn(d)),
  dcSalvar: novo => ipcRenderer.invoke('dc:salvar', novo),
  dcTeste: () => ipcRenderer.send('dc:teste'),
  onDcState: fn => ipcRenderer.on('dcstate', (_e, s) => fn(s)),
  abAtualizar: () => ipcRenderer.send('ab:atualizar'),
  onAbState: fn => ipcRenderer.on('abstate', (_e, s) => fn(s)),
  shRetratos: ids => ipcRenderer.send('sh:retratos', ids),
  shFicha: (nick, pk, conta) => ipcRenderer.invoke('sh:ficha', nick, pk, conta),
  shAbrirNoJogo: (nick, pk, conta) => ipcRenderer.invoke('sh:abrirNoJogo', nick, pk, conta),
  shOpcoes: novo => ipcRenderer.send('sh:opcoes', novo),
  onShState: fn => ipcRenderer.on('shstate', (_e, s) => fn(s)),
  onShRetratos: fn => ipcRenderer.on('shretratos', (_e, s) => fn(s)),
  rdOpcoes: novo => ipcRenderer.send('rd:opcoes', novo),
  rdAgora: () => ipcRenderer.send('rd:agora'),
  rdLimpar: () => ipcRenderer.send('rd:limpar'),
  onRdState: fn => ipcRenderer.on('rdstate', (_e, s) => fn(s)),
  prAbrir: () => ipcRenderer.send('pr:abrir'),
  prContas: () => ipcRenderer.invoke('pr:contas'),
  prPrecificar: alvo => ipcRenderer.invoke('pr:precificar', alvo),
  prLote: alvos => ipcRenderer.invoke('pr:lote', alvos),
  prUnidades: (id, valor) => ipcRenderer.send('pr:unidades', id, valor),
  prCalibrar: () => ipcRenderer.send('pr:calibrar'),
  onPrState: fn => ipcRenderer.on('prstate', (_e, s) => fn(s)),
  onPrJogo: fn => ipcRenderer.on('prjogo', (_e, d) => fn(d)),
  onPrFicha: fn => ipcRenderer.on('prficha', (_e, d) => fn(d)),
  ecAbrir: () => ipcRenderer.send('ec:abrir'),
  pdAbrir: () => ipcRenderer.send('pd:abrir'),
  pdMontar: () => ipcRenderer.send('pd:montar'),
  pdCopiar: nome => ipcRenderer.send('pd:copiar', nome),
  pdCfg: novo => ipcRenderer.send('pd:cfg', novo),
  onPdJogo: fn => ipcRenderer.on('pdjogo', (_e, d, o) => fn(d, o)),
  repAbrir: () => ipcRenderer.send('rep:abrir'),
  huAbrir: () => ipcRenderer.send('hu:abrir'),
  tcAbrir: () => ipcRenderer.send('tc:abrir'),
  tcSalvar: novo => ipcRenderer.send('tc:salvar', novo),
  onTc: fn => ipcRenderer.on('tcstate', (_e, s) => fn(s)),
  temaAbrir: () => ipcRenderer.send('tema:abrir'),
  temaSalvar: novo => ipcRenderer.send('tema:salvar', novo),
  onTema: fn => ipcRenderer.on('temastate', (_e, s) => fn(s)),
  cxAbrir: () => ipcRenderer.send('cx:abrir'),
  cxAgora: () => ipcRenderer.send('cx:agora'),
  cxOpcoes: novo => ipcRenderer.send('cx:opcoes', novo),
  cxSolscan: (tipo, id) => ipcRenderer.send('cx:solscan', tipo, id),
  onCxState: fn => ipcRenderer.on('cxstate', (_e, s) => fn(s)),
  huCalcular: i => ipcRenderer.send('hu:calcular', i),
  huIr: (i, slug) => ipcRenderer.invoke('hu:ir', i, slug),
  huOnde: i => ipcRenderer.invoke('hu:onde', i),
  huDex: (i, sp) => ipcRenderer.invoke('hu:dex', i, sp),
  onHuInicio: fn => ipcRenderer.on('huinicio', (_e, s) => fn(s)),
  onHuJogo: fn => ipcRenderer.on('hujogo', (_e, s) => fn(s)),
  onHuShiny: fn => ipcRenderer.on('hushiny', (_e, s) => fn(s)),
  onHuDados: fn => ipcRenderer.on('hudados', (_e, s) => fn(s)),
  onHuRitmo: fn => ipcRenderer.on('huritmo', (_e, s) => fn(s)),
  huAuto: (i, ligada) => ipcRenderer.send('hu:auto', i, ligada),
  onHuAuto: fn => ipcRenderer.on('huauto', (_e, s) => fn(s)),
  repSalvar: (i, novo) => ipcRenderer.send('rep:salvar', i, novo),
  passeSalvar: (i, ligado) => ipcRenderer.send('passe:salvar', i, ligado),
  repAgora: i => ipcRenderer.send('rep:agora', i),
  onRepState: fn => ipcRenderer.on('repstate', (_e, s) => fn(s)),
  onEcState: fn => ipcRenderer.on('ecstate', (_e, s) => fn(s)),
  pkAgora: () => ipcRenderer.send('pk:agora'),
  pkOpcoes: novo => ipcRenderer.send('pk:opcoes', novo),
  pkAvaliar: (especie, filtros) => ipcRenderer.send('pk:avaliar', especie, filtros),
  pkAbrirAnuncio: id => ipcRenderer.send('pk:abrirAnuncio', id),
  pkAtacantes: (moeda, filtros) => ipcRenderer.send('pk:atacantes', moeda, filtros),
  pkRaros: moeda => ipcRenderer.send('pk:raros', moeda),
  pkDadosJogo: () => ipcRenderer.send('pk:dadosJogo'),
  onPkState: fn => ipcRenderer.on('pkstate', (_e, s) => fn(s)),
  onPkJogo: fn => ipcRenderer.on('pkjogo', (_e, d) => fn(d)),
  pkShiny: ids => ipcRenderer.send('pk:shiny', ids),
  onPkShiny: fn => ipcRenderer.on('pkshiny', (_e, d) => fn(d)),
  onPcState: fn => ipcRenderer.on('pcstate', (_e, s) => fn(s)),
  snSalvar: novo => ipcRenderer.send('sn:salvar', novo),
  snPrecos: () => ipcRenderer.send('sn:precos'),
  snPerfil: (acao, d) => ipcRenderer.invoke('sn:perfil', acao, d),
  snExportar: d => ipcRenderer.invoke('sn:exportar', d),
  snImportar: d => ipcRenderer.invoke('sn:importar', d),
  onSnState: fn => ipcRenderer.on('snstate', (_e, s) => fn(s)),
  twToggle: () => ipcRenderer.send('tw:toggle'),
  twLogin: plat => ipcRenderer.send('tw:login', plat),
  twLista: () => ipcRenderer.send('tw:lista'),
  twAuto: () => ipcRenderer.send('tw:auto'),
  twBau: () => ipcRenderer.send('tw:bau'),
  twKickRes: () => ipcRenderer.send('tw:kickRes'),
  twPausa: () => ipcRenderer.send('tw:pausa'),
  fpsVista: () => ipcRenderer.send('fpsVista'),
  twAdd: s => ipcRenderer.send('tw:add', s),
  twFixar: id => ipcRenderer.send('tw:fixar', id),
  twMax: () => ipcRenderer.send('tw:max'),
  twNoAr: () => ipcRenderer.send('tw:noAr'),
  twSelect: login => ipcRenderer.send('tw:select', login),
  twRemove: login => ipcRenderer.send('tw:remove', login),
  twBloquear: id => ipcRenderer.send('tw:bloquear', id),
  twVideo: login => ipcRenderer.send('tw:video', login),
  twReload: login => ipcRenderer.send('tw:reload', login),
  twOuvir: id => ipcRenderer.send('tw:ouvir', id),
  twPararOuvir: () => ipcRenderer.send('tw:pararOuvir'),
  onTwState: fn => ipcRenderer.on('twstate', (_e, s) => fn(s)),
  onState: fn => ipcRenderer.on('state', (_e, s) => fn(s)),
  onMetrics: fn => ipcRenderer.on('metrics', (_e, m) => fn(m))
});

// 🌐 O tradutor (edição de venda, 12/12/2026). dic: { "texto em português": "tradução" }. Chave com {0}, {1}... é um
// molde: casa com o texto inteiro e os pedaços variáveis também passam pelo tradutor. Usado pelo processo principal
// (idioma.js) e pelas telas (o gerar-venda.js copia esta função para dentro do preload.js, que não pode dar require).
function criarTradutor(dic) {
  const exatos = new Map(), moldes = [];
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [k, v] of Object.entries(dic || {})) {
    if (typeof v !== 'string') continue;
    if (!/\{\d+\}/.test(k)) { exatos.set(k, v); continue; }
    if (v === k) continue; // molde que fica igual só esconderia um mais específico
    const partes = k.split(/(\{\d+\})/), ordem = [];
    let re = '^';
    for (const p of partes) {
      const m = /^\{(\d+)\}$/.exec(p);
      if (m) { re += '([\\s\\S]*?)'; ordem.push(+m[1]); } else re += esc(p);
    }
    const lits = partes.filter((p, i) => i % 2 === 0);
    const chave = lits.reduce((a, b) => (b.trim().length > a.trim().length ? b : a), '');
    if (chave.trim().length < 2) continue; // molde só de pedaços variáveis casaria com tudo
    // molde fraco ("Sem {0}", "{0} dias"): pouco texto fixo, casaria com frases demais; só depois de tentar as partes
    const letras = lits.join('').replace(/[^\p{L}]/gu, '').length;
    moldes.push({ re: new RegExp(re + '$'), ordem, v, chave, peso: lits.join('').length, fraco: letras < 6 });
  }
  moldes.sort((a, b) => b.peso - a.peso); // o mais específico primeiro
  const cache = new Map();
  function nucleo(s, fundo = 0, fracos = true) {
    const e = exatos.get(s);
    if (e !== undefined) return e;
    const r = moldar(s, false);
    if (r != null) return r;
    if (fundo > 3) return fracos ? moldar(s, true) : null;
    // Texto montado por partes (`${a}` + '. Depois, ...'): linha por linha, frase por frase, pedaço por pedaço (" · "),
    // sem a pontuação do fim; o molde fraco só no fim
    const ln = s.split(/(\n+)/);
    if (ln.length > 1) {
      const tr = ln.map((f, i) => (i % 2 || !f.trim() ? null : nucleo(f.trim(), fundo + 1)));
      if (tr.some(x => x != null)) return tr.map((x, i) => x ?? ln[i]).join('');
    }
    const fr = s.split(/(?<=[.!?:])(\s+)(?=\S)/); // [frase, espaço, frase, ...]
    if (fr.length > 1) {
      const tr = fr.map((f, i) => (i % 2 ? null : nucleo(f, fundo + 1)));
      if (tr.some(x => x != null)) return tr.map((x, i) => x ?? fr[i]).join('');
    }
    const pd = s.split(/(\s+[·—|/]\s+)/); // [pedaço, separador, pedaço, ...]
    if (pd.length > 1) {
      const tr = pd.map((f, i) => {
        if (i % 2) return null;
        const y = i && !/^·/.test(f) ? nucleo('· ' + f, fundo + 1, false) : null; // a chave costuma vir com o "· " da frente
        if (y != null) return y.replace(/^·\s*/, '');
        return nucleo(f, fundo + 1, false) ?? nucleo(f, fundo + 1, true);
      });
      if (tr.some(x => x != null)) return tr.map((x, i) => x ?? pd[i]).join('');
    }
    const p = /^([\s\S]*?)([.:!?…;,]+)$/.exec(s);
    if (p && p[1]) { const x = nucleo(p[1], fundo + 1, fracos); if (x != null) return x + p[2]; }
    return fracos ? moldar(s, true) : null;
  }
  function moldar(s, fracos) {
    for (const m of moldes) {
      if (m.fraco !== fracos || !s.includes(m.chave)) continue;
      const r = m.re.exec(s);
      if (!r) continue;
      const vals = {};
      m.ordem.forEach((n, i) => { vals[n] = r[i + 1]; });
      return m.v.replace(/\{(\d+)\}/g, (x, n) => (vals[n] === undefined ? x : traduzir(vals[n])));
    }
    return null;
  }
  function traduzir(s) {
    if (typeof s !== 'string' || !s || !/[A-Za-zÀ-ú]{2}/.test(s)) return s;
    const c = cache.get(s);
    if (c !== undefined) return c;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    const meio = m[2].replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]+/g, ' ');
    let r = nucleo(meio);
    if (r == null && meio.includes('\n')) { // texto de várias linhas: linha por linha
      const ls = meio.split('\n'), tr = ls.map(l => (l.trim() ? nucleo(l.trim()) ?? l : l));
      if (tr.some((x, i) => x !== ls[i])) r = tr.join('\n');
    }
    r = r == null ? s : m[1] + r + m[3];
    if (cache.size > 8000) cache.clear();
    cache.set(s, r);
    return r;
  }
  return traduzir;
}
// 🌐 Tradução das telas (edição de venda, 12/12/2026). O gerar-venda.js põe isto no fim do preload.js, junto com o
// criarTradutor de idioma-nucleo.js. Pede o dicionário ao processo principal e troca o texto que aparece: o que vem
// no HTML e o que as telas escrevem depois (MutationObserver), mais title/placeholder e os alert/confirm/prompt.
{
  let pacote = { l: 'pt', dic: {} };
  try { pacote = ipcRenderer.sendSync('idioma:dic') || pacote; } catch {}
  contextBridge.exposeInMainWorld('pmIdioma', { menu: () => ipcRenderer.send('idioma:menu'), atual: pacote.l });
  if (pacote.l !== 'pt' || pacote.so) {
    const T0 = criarTradutor(pacote.dic);
    const T = pacote.so ? s => T0(s).replace(/\bWindows\b/g, pacote.so) : T0; // 🐧 "Avisar no Windows" → "Avisar no Linux"
    const ATR = ['title', 'placeholder', 'aria-label', 'alt', 'data-tip', 'label'];
    const PULA = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);
    const feito = new WeakMap(); // nó de texto -> o que eu escrevi nele (para não traduzir de novo)
    const texto = n => {
      const v = n.nodeValue;
      if (!v || feito.get(n) === v) return;
      const p = n.parentNode;
      if (!p || PULA.has(p.nodeName) || p.isContentEditable || p.closest?.('[translate=no]')) return;
      const r = T(v);
      feito.set(n, r);
      if (r !== v) n.nodeValue = r;
    };
    const atributos = el => {
      for (const a of ATR) {
        const v = el.getAttribute(a);
        if (v) { const r = T(v); if (r !== v) el.setAttribute(a, r); }
      }
      if (el.nodeName === 'INPUT' && /^(button|submit)$/i.test(el.type) && el.value) { const r = T(el.value); if (r !== el.value) el.value = r; }
    };
    const arvore = raiz => {
      if (raiz.nodeType === 3) return texto(raiz);
      if (raiz.nodeType !== 1 && raiz.nodeType !== 9 && raiz.nodeType !== 11) return;
      if (raiz.nodeType === 1) { if (PULA.has(raiz.nodeName) || raiz.closest?.('[translate=no]')) return; atributos(raiz); }
      const w = document.createTreeWalker(raiz, 5 /* elementos e textos */, {
        // textarea e afins: o conteúdo fica, mas o placeholder/title traduz
        acceptNode: n => (n.nodeType === 1 && (PULA.has(n.nodeName) || n.getAttribute('translate') === 'no') ? (n.getAttribute('translate') !== 'no' && atributos(n), 2) : 1)
      });
      for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? texto(n) : atributos(n);
    };
    const obs = new MutationObserver(lista => {
      for (const m of lista) {
        if (m.type === 'characterData') texto(m.target);
        else if (m.type === 'attributes') { if (m.target.nodeType === 1) atributos(m.target); }
        else for (const n of m.addedNodes) arvore(n);
      }
    });
    const comecar = () => {
      if (pacote.l !== 'pt') try { document.documentElement.lang = pacote.l; } catch {}
      arvore(document);
      obs.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATR, 'value'] });
    };
    if (document.readyState === 'loading') {
      // antes do primeiro desenho: o que o parser for criando já passa pelo observador
      obs.observe(document, { subtree: true, childList: true, characterData: true });
      document.addEventListener('DOMContentLoaded', () => { obs.disconnect(); comecar(); }, { once: true });
    } else comecar();
    // alert/confirm/prompt das telas rodam no mundo da página: embrulha lá, com o tradutor exposto
    contextBridge.exposeInMainWorld('__pmT', s => T(String(s ?? '')));
    try {
      require('electron').webFrame.executeJavaScript(`(() => { for (const k of ['alert', 'confirm', 'prompt']) { const o = window[k].bind(window); window[k] = (m, ...r) => o(window.__pmT(m), ...r); } })()`);
    } catch {}
  }
}
