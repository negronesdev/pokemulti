// 🛍 Gastos dos jogadores: o banco (20/12/2026, pedido do dono). Roda numa thread à parte (worker), aberto pelo gastos.js:
// são ~80 mil compras por dia, e somar ou procurar nelas não pode segurar a janela do app.
//
// O que guarda (gastos.db, SQLite do próprio Node):
//   · compras: uma linha por compra que a Tabela de preços do jogo mostra (pokémon e item), com comprador, vendedor, valor e
//     moeda. Pokémon ficam PK_DIAS dias, como no Monitor de Pokémons; item, ITEM_DIAS (são 10 vezes mais linhas);
//   · diario: o total de cada jogador por dia, moeda e tipo. É dele que sai a lista, e ele fica DIARIO_DIAS dias;
//   · nomes: cada jogador uma vez, com a última compra dele;
//   · meta: marcas soltas (desde quando os itens estão completos, a fila do histórico).
// A chave da compra é o número da venda no jogo, então ler a mesma página duas vezes não conta nada em dobro.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const { parentPort, workerData } = require('node:worker_threads');
const PK_DIAS = 90, ITEM_DIAS = 30, DIARIO_DIAS = 400;
const seg = ms => Math.floor(ms / 1000);
// 20261220, no fuso do PC
const diaNum = s => { const d = new Date(s * 1000); return d.getFullYear() * 1e4 + (d.getMonth() + 1) * 100 + d.getDate(); };
const inicioDoDia = n => seg(new Date(Math.floor(n / 1e4), Math.floor(n / 100) % 100 - 1, n % 100).getTime());
const simples = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function abrir(caminho) {
  const db = new DatabaseSync(caminho);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-20000;
    CREATE TABLE IF NOT EXISTS nomes (id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, busca TEXT NOT NULL, ult INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS compras (chave INTEGER PRIMARY KEY, em INTEGER NOT NULL, tipo INTEGER NOT NULL, ref INTEGER NOT NULL,
      qtd INTEGER NOT NULL, valor INTEGER NOT NULL, moeda INTEGER NOT NULL, vend INTEGER NOT NULL, comp INTEGER NOT NULL, transf INTEGER NOT NULL, det TEXT);
    CREATE INDEX IF NOT EXISTS compras_comp ON compras (comp, em);
    CREATE TABLE IF NOT EXISTS diario (dia INTEGER NOT NULL, comp INTEGER NOT NULL, moeda INTEGER NOT NULL, tipo INTEGER NOT NULL, transf INTEGER NOT NULL,
      n INTEGER NOT NULL, total INTEGER NOT NULL, PRIMARY KEY (dia, comp, moeda, tipo, transf)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS diario_comp ON diario (comp, dia);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);`);
  const q = {
    novoNome: db.prepare('INSERT INTO nomes (nome, busca) VALUES (?, ?)'),
    ult: db.prepare('UPDATE nomes SET ult = ? WHERE id = ? AND ult < ?'),
    compra: db.prepare('INSERT OR IGNORE INTO compras VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    soma: db.prepare(`INSERT INTO diario VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET n = n + excluded.n, total = total + excluded.total`),
    uma: db.prepare('SELECT em, tipo, valor, moeda, comp, transf FROM compras WHERE chave = ?'),
    marca: db.prepare('UPDATE compras SET transf = ? WHERE chave = ?'),
    metaPor: db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET v = excluded.v'),
    metaLer: db.prepare('SELECT v FROM meta WHERE k = ?')
  };
  const ids = new Map(db.prepare('SELECT id, nome FROM nomes').all().map(r => [r.nome, r.id]));
  const idDe = nome => {
    nome = String(nome ?? '');
    let i = ids.get(nome);
    if (i == null) { i = Number(q.novoNome.run(nome, simples(nome)).lastInsertRowid); ids.set(nome, i); }
    return i;
  };
  const transacao = f => { db.exec('BEGIN'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); ids.clear(); for (const r of db.prepare('SELECT id, nome FROM nomes').all()) ids.set(r.nome, r.id); throw e; } };
  const meta = { ler: k => { const v = q.metaLer.get(k)?.v; return v == null ? null : JSON.parse(v); }, por: (k, v) => { q.metaPor.run(k, JSON.stringify(v)); } };
  const nomesDe = lista => { const m = new Map(), st = db.prepare('SELECT nome FROM nomes WHERE id = ?'); for (const i of lista) if (!m.has(i)) m.set(i, st.get(i)?.nome ?? '?'); return m; };

  // Os recortes das consultas: período em dias (20261201 a 20261220), tipo (0 pokémon, 1 item) e se contam as transferências
  const filtro = (o, campoDia = 'dia') => {
    const w = [], v = [];
    if (o.de) { w.push(`${campoDia} >= ?`); v.push(campoDia === 'em' ? inicioDoDia(o.de) : o.de); }
    if (o.ate) { w.push(campoDia === 'em' ? 'em < ?' : `${campoDia} <= ?`); v.push(campoDia === 'em' ? inicioDoDia(o.ate + 1) : o.ate); }
    if (o.tipo === 0 || o.tipo === 1) { w.push('tipo = ?'); v.push(o.tipo); }
    if (!o.transf) w.push('transf = 0');
    return { w, v };
  };

  const api = {
    // linhas: [idVenda, em (ms), tipo, ref (espécie ou item), qtd, valor, moeda (1 gemas, 0 coins), vendedor, comprador, transf, det]
    registrar(linhas) {
      return transacao(() => {
        let novas = 0;
        for (const [id, em, tipo, ref, qtd, valor, moeda, vend, comp, transf, det] of linhas) {
          if (!id || !comp) continue;
          const s = seg(em), c = idDe(comp), v = Math.round(Number(valor) || 0), t = transf ? 1 : 0;
          const r = q.compra.run(id * 2 + tipo, s, tipo, Number(ref) || 0, Number(qtd) || 1, v, moeda, idDe(vend), c, t, det ?? null);
          if (!r.changes) continue;
          novas++;
          q.soma.run(diaNum(s), c, moeda, tipo, t, 1, v);
          q.ult.run(s, c, s);
        }
        return novas;
      });
    },
    // O Monitor de Pokémons descobre depois que uma venda era transferência entre contas da mesma pessoa: [[idVenda, 0 ou 1]]
    transferencias(lista) {
      return transacao(() => {
        let n = 0;
        for (const [id, t] of lista) {
          const c = q.uma.get(id * 2);
          if (!c || c.transf === t) continue;
          q.marca.run(t, id * 2);
          q.soma.run(diaNum(c.em), c.comp, c.moeda, c.tipo, c.transf, -1, -c.valor);
          q.soma.run(diaNum(c.em), c.comp, c.moeda, c.tipo, t, 1, c.valor);
          n++;
        }
        return n;
      });
    },
    limpar(agora = Date.now()) {
      return transacao(() => {
        const a = db.prepare('DELETE FROM compras WHERE tipo = 1 AND chave < (SELECT chave FROM compras WHERE tipo = 1 AND em >= ? ORDER BY chave LIMIT 1) AND em < ?');
        const corte = seg(agora - ITEM_DIAS * 864e5), corteP = seg(agora - PK_DIAS * 864e5);
        const n = Number(a.run(corte, corte).changes) +
          Number(db.prepare('DELETE FROM compras WHERE tipo = 0 AND chave < (SELECT chave FROM compras WHERE tipo = 0 AND em >= ? ORDER BY chave LIMIT 1) AND em < ?').run(corteP, corteP).changes);
        db.prepare('DELETE FROM diario WHERE dia < ? OR n <= 0').run(diaNum(seg(agora - DIARIO_DIAS * 864e5)));
        return n;
      });
    },
    meta(k, v) { if (v !== undefined) meta.por(k, v); return meta.ler(k); },
    maiorPk() { return db.prepare('SELECT MAX(em) AS em, COUNT(*) AS n FROM compras WHERE tipo = 0').get(); },
    resumo() {
      const r = db.prepare('SELECT COUNT(*) AS n, MIN(em) AS de, MAX(em) AS ate FROM compras').get();
      return { n: r.n, de: r.de, ate: r.ate, jogadores: db.prepare('SELECT COUNT(*) AS n FROM nomes WHERE ult > 0').get().n,
        pkDe: db.prepare('SELECT em FROM compras WHERE tipo = 0 ORDER BY chave LIMIT 1').get()?.em ?? null, itensDesde: meta.ler('itensDesde'), fila: (meta.ler('fila') ?? []).length };
    },
    // A lista de jogadores: { de, ate, tipo, transf, ordem: gemas | coins | n | ult, busca, so: [nomes], limite }
    ranking(o) {
      const f = filtro(o);
      const onde = [...f.w], v = [...f.v];
      const b = simples(o.busca).trim();
      if (b) { onde.push('comp IN (SELECT id FROM nomes WHERE busca LIKE ? ESCAPE \'\\\')'); v.push(`%${b.replace(/[\\%_]/g, '\\$&')}%`); }
      if (o.so) { const l = o.so.map(n => ids.get(n)).filter(Boolean); onde.push(`comp IN (${l.join(',') || '-1'})`); }
      const col = { gemas: 'gemas DESC, coins DESC', coins: 'coins DESC, gemas DESC', n: 'n DESC', ult: 'nomes.ult DESC' }[o.ordem] ?? 'gemas DESC, coins DESC';
      const base = `SELECT comp, SUM(CASE WHEN moeda = 1 THEN total ELSE 0 END) AS gemas, SUM(CASE WHEN moeda = 0 THEN total ELSE 0 END) AS coins,
        SUM(n) AS n, SUM(CASE WHEN tipo = 1 THEN n ELSE 0 END) AS itens FROM diario ${onde.length ? 'WHERE ' + onde.join(' AND ') : ''} GROUP BY comp HAVING SUM(n) > 0`;
      const linhas = db.prepare(`SELECT nomes.nome, t.gemas, t.coins, t.n, t.itens, nomes.ult FROM (${base}) t JOIN nomes ON nomes.id = t.comp ORDER BY ${col} LIMIT ?`)
        .all(...v, Math.min(1000, o.limite || 200)).map(r => [r.nome, r.gemas, r.coins, r.n, r.itens, r.ult]);
      const tot = db.prepare(`SELECT COUNT(*) AS jogadores, TOTAL(gemas) AS gemas, TOTAL(coins) AS coins, TOTAL(n) AS n FROM (${base})`).get(...v);
      const dias = db.prepare(`SELECT dia, SUM(CASE WHEN moeda = 1 THEN total ELSE 0 END) AS g, SUM(CASE WHEN moeda = 0 THEN total ELSE 0 END) AS c, SUM(n) AS n
        FROM diario ${onde.length ? 'WHERE ' + onde.join(' AND ') : ''} GROUP BY dia ORDER BY dia`).all(...v).map(r => [r.dia, r.g, r.c, r.n]);
      return { linhas, total: { ...tot }, dias };
    },
    // Um jogador: totais, dia a dia, o que mais comprou, de quem, e as compras uma a uma
    // { nome, de, ate, tipo, moeda, transf, ordem: recentes | caras, pagina, porPagina, soCompras }
    jogador(o) {
      const id = ids.get(String(o.nome ?? ''));
      if (!id) return { achou: false };
      const f = filtro(o, 'em'), onde = ['comp = ?', ...f.w], v = [id, ...f.v];
      const comMoeda = o.moeda === 0 || o.moeda === 1;
      const ondeM = comMoeda ? [...onde, 'moeda = ?'] : onde, vM = comMoeda ? [...v, o.moeda] : v;
      const por = Math.min(200, o.porPagina || 50), pag = Math.max(0, o.pagina || 0);
      const linhas = db.prepare(`SELECT chave, em, tipo, ref, qtd, valor, moeda, vend, transf, det FROM compras WHERE ${ondeM.join(' AND ')}
        ORDER BY ${o.ordem === 'caras' ? 'valor DESC, em DESC' : 'em DESC, chave DESC'} LIMIT ? OFFSET ?`).all(...vM, por, pag * por);
      const nv = nomesDe(linhas.map(l => l.vend));
      const r = { achou: true, nome: o.nome, pagina: pag, porPagina: por, n: db.prepare(`SELECT COUNT(*) AS n FROM compras WHERE ${ondeM.join(' AND ')}`).get(...vM).n,
        compras: linhas.map(l => [Math.floor(l.chave / 2), l.em, l.tipo, l.ref, l.qtd, l.valor, l.moeda, nv.get(l.vend), l.transf, l.det]) };
      if (o.soCompras) return r;
      const d = filtro(o), ondeD = ['comp = ?', ...d.w], vD = [id, ...d.v];
      r.dias = db.prepare(`SELECT dia, SUM(CASE WHEN moeda = 1 THEN total ELSE 0 END) AS g, SUM(CASE WHEN moeda = 0 THEN total ELSE 0 END) AS c, SUM(n) AS n
        FROM diario WHERE ${ondeD.join(' AND ')} GROUP BY dia HAVING SUM(n) > 0 ORDER BY dia`).all(...vD).map(x => [x.dia, x.g, x.c, x.n]);
      r.partes = db.prepare(`SELECT tipo, moeda, SUM(n) AS n, SUM(total) AS t FROM diario WHERE ${ondeD.join(' AND ')} GROUP BY tipo, moeda HAVING SUM(n) > 0`).all(...vD).map(x => [x.tipo, x.moeda, x.n, x.t]);
      r.transf = db.prepare(`SELECT COUNT(*) AS n, TOTAL(CASE WHEN moeda = 1 THEN valor END) AS g, TOTAL(CASE WHEN moeda = 0 THEN valor END) AS c FROM compras WHERE comp = ? AND transf = 1${o.de ? ' AND em >= ' + inicioDoDia(o.de) : ''}`).get(id);
      r.transf = [r.transf.n, r.transf.g, r.transf.c];
      const grupo = (campo, ordem) => db.prepare(`SELECT ${campo}, COUNT(*) AS n, SUM(qtd) AS qtd, SUM(CASE WHEN moeda = 1 THEN valor ELSE 0 END) AS g, SUM(CASE WHEN moeda = 0 THEN valor ELSE 0 END) AS c
        FROM compras WHERE ${onde.join(' AND ')} GROUP BY ${campo} ORDER BY ${ordem} LIMIT 8`).all(...v);
      const ord = o.foco === 0 ? 'c DESC, g DESC' : 'g DESC, c DESC';
      r.coisas = grupo('tipo, ref', ord).map(x => [x.tipo, x.ref, x.n, x.qtd, x.g, x.c]);
      const vs = grupo('vend', ord), nn = nomesDe(vs.map(x => x.vend));
      r.vendedores = vs.map(x => [nn.get(x.vend), x.n, x.g, x.c]);
      r.ult = db.prepare('SELECT ult FROM nomes WHERE id = ?').get(id).ult;
      r.primeira = db.prepare('SELECT MIN(em) AS em FROM compras WHERE comp = ?').get(id).em;
      return r;
    },
    // As compras de todo mundo: as mais novas ou as mais caras do período
    compras(o) {
      const f = filtro(o, 'em'), onde = [...f.w], v = [...f.v];
      if (o.moeda === 0 || o.moeda === 1) { onde.push('moeda = ?'); v.push(o.moeda); }
      const linhas = db.prepare(`SELECT chave, em, tipo, ref, qtd, valor, moeda, vend, comp, transf, det FROM compras ${onde.length ? 'WHERE ' + onde.join(' AND ') : ''}
        ORDER BY ${o.ordem === 'recentes' ? 'chave DESC' : 'valor DESC'} LIMIT ?`).all(...v, Math.min(500, o.limite || 200));
      const nn = nomesDe(linhas.flatMap(l => [l.vend, l.comp]));
      return linhas.map(l => [Math.floor(l.chave / 2), l.em, l.tipo, l.ref, l.qtd, l.valor, l.moeda, nn.get(l.vend), l.transf, l.det, nn.get(l.comp)]);
    },
    fechar() { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {} db.close(); }
  };
  return api;
}

if (parentPort && workerData?.gastos) {
  let banco = null, erro = null;
  try { banco = abrir(workerData.gastos); } catch (e) { erro = e.message; }
  parentPort.on('message', ({ id, f, args }) => {
    try {
      if (!banco) throw new Error(erro || 'banco fechado');
      const r = banco[f](...(args || []));
      if (f === 'fechar') banco = null;
      parentPort.postMessage({ id, r });
    } catch (e) { parentPort.postMessage({ id, erro: e.message }); }
  });
}
module.exports = { abrir, diaNum };
