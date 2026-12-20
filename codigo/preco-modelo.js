'use strict';
// O MODELO DE PREÇO do 💲 Precificador (19/12/2026, pedido do dono: "use os status que mais influenciam no pvp e dano").
//
// Aprende nas vendas em gemas dos últimos 30 dias quanto o mercado paga por cada coisa da ficha. Além de nota, nível,
// potência e qualidade, entram os status de COMBATE, com as contas do PvP do jogo: o dano por segundo com os golpes da
// espécie (cada golpe usa o Ataque ou o Ataque Especial, então só o IV do ataque que ela USA conta de verdade), o HP, a
// defesa média, a recarga (que o IV de Velocidade encurta) e a FORÇA, que junta tudo: raiz(dano × HP × defesa).
//
// São árvores de decisão somadas (gradient boosting), uma série para cada preço: Vender rápido (25%), Preço justo (50%) e
// Esperar (75%). Uma proteção:
//  - VENDAS FORA DO NORMAL: 12% das vendas saem por mais de 8 vezes o preço das iguais (pokémon fraco por 300, 500, 1.000
//    gemas), e quase nenhuma por 8 vezes menos. Não é preço de mercado: ficam fora do aprendizado (mas contam no teste).
// Uma trava de "mais IV nunca baixa o preço" foi testada e tirada: custava 5 a 7 pontos de acerto, e sem ela subir um IV
// baixa o preço em só 1% dos casos (entre dois de mesma nota, mais potência quer dizer menos IV: nem sempre vale mais).
// Nas vendas de 16 a 18/12/2026, aprendendo até a véspera: 49,5% saíram a até 25% do Preço justo. Nas de 12 a 18/12, o
// cálculo de antes acertava 37% (45% com a correção ideal) e as árvores 51%.
//
// O treino leva alguns minutos e roda num processo à parte com prioridade baixa (o fim deste arquivo), a cada 12 h. Ele
// grava precificador-modelo.json; a conta de um preço leva menos de 1 ms. Sem o arquivo, vale o cálculo de precificador.js.

const PR = require('./precificador.js');
const DIA = 864e5, S = PR.STATS, VERSAO = 1;
const EXPO = [0.95, 0.8, 0.8, 0.8, 0.8, 0.95], POT = [0, 1, 1.05, 1.1, 1.25, 2];
const TIPOS = ['NORMAL', 'FIRE', 'WATER', 'GRASS', 'ELECTRIC', 'ICE', 'FIGHTING', 'POISON', 'GROUND', 'FLYING', 'PSYCHIC', 'BUG', 'ROCK', 'GHOST', 'DRAGON', 'DARK', 'STEEL', 'FAIRY'];
const BASE = ['nivel', 'pot', 'q', 'nota', 'shiny', 'z', 'aoe', 'mega', 'ivHp', 'ivAtkUtil', 'ivAtkOutro', 'ivDefs', 'ivVel', 'ivSoma', 'iv30', 'pve', 'dps', 'hp', 'def', 'forca', 'forcaNv', 'fr',
  'bst', 'bHp', 'bAtk', 'bDef', 'bSpA', 'bSpD', 'bVel', 'alc', 'passiva', 'lend', 'passos', 'evol', 'finalBst', ...TIPOS.map(t => 't_' + t)];
const NOMES = [...BASE, 'spMed', 'spN', 'famMed', 'famN'];

// ---------------------------------------------------------------- os status de combate

// O exemplar lutando, pelas contas do PvP (as mesmas do simulador de equipes.html), no nível 100
function combate(p, e) {
  const m = POT[p.potencia] * (p.shiny ? 3 : 1) * (e.l ? 4 : 1);
  const st = S.map((k, i) => (e.b[i] + 2 * p.ivs[k]) * Math.pow(p.quality, EXPO[i]) * m);
  const sp = e.b[5], cdm = 1 - Math.min(10, sp <= 120 ? sp / 20 : 6 + (sp - 120) / 40) * (p.ivs.speed / 32) / 100;
  let fis = st[1] * 45 / (2000 - 10 * p.ivs.speed), esp = 0; // a investida, que todos têm, é física
  for (const g of e.g || []) {
    if ((g[4] || 1) > 100 || !(g[2] > 0) || g[1] === 2 || !(g[3] > 0)) continue;
    const d = g[2] * (e.t.includes(g[5]) ? 1.5 : 1) / (g[3] * cdm);
    if (g[1] === 0) fis += d * st[1]; else esp += d * st[3];
  }
  const dps = fis + esp, hp = st[0] * 18, def = (st[2] + st[4]) / 2;
  return { dps, fr: fis / (dps || 1), hp, def, forca: Math.sqrt(dps * hp * def), vel: st[5] };
}
// f: { speciesId, family, mega, pve, level, nota, shiny, z, aoe, p: {ivs, quality, potencia, shiny} }
function atributos(f, cat) {
  const { p } = f, eu = cat.species.get(f.speciesId), alvo = f.mega ? eu : cat.species.get(f.family), b = alvo.b, iv = p.ivs, c = combate(p, alvo);
  const util = c.fr >= 0.5 ? 'atk' : 'spAtk', outro = c.fr >= 0.5 ? 'spAtk' : 'atk', folga = b[3] - Math.max(b[1], b[0]), lv = f.level <= 150 ? f.level : 150 * (f.level / 150) ** 0.45;
  const o = { nivel: Math.log(f.level), pot: p.potencia, q: p.quality, nota: f.nota ?? cat.nota(f.speciesId, p) ?? 0, shiny: p.shiny ? 1 : 0, z: f.z ? 1 : 0, aoe: f.aoe ? 1 : 0, mega: f.mega ? 1 : 0,
    ivHp: iv.hp, ivAtkUtil: iv[util], ivAtkOutro: iv[outro], ivDefs: (iv.def + iv.spDef) / 2, ivVel: iv.speed, ivSoma: S.reduce((s, k) => s + iv[k], 0), iv30: S.filter(k => iv[k] >= 30).length,
    pve: Math.log(f.pve), dps: Math.log(c.dps), hp: Math.log(c.hp), def: Math.log(c.def), forca: Math.log(c.forca), forcaNv: Math.log(c.forca) + 1.5 * Math.log(lv), fr: c.fr,
    bst: eu.b.reduce((s, x) => s + x, 0), bHp: b[0], bAtk: b[1], bDef: b[2], bSpA: b[3], bSpD: b[4], bVel: b[5], alc: folga <= 0 ? 1 : folga < 25 ? 2 : folga < 50 ? 3 : 4,
    passiva: alvo.pv ? 1 : 0, lend: alvo.l ? 1 : 0, passos: cat.profundidadeDe(f.speciesId), evol: cat.kids(f.speciesId).length ? 1 : 0, finalBst: b.reduce((s, x) => s + x, 0) };
  for (const t of TIPOS) o['t_' + t] = alvo.t.includes(t) ? 1 : 0;
  return o;
}
const deLinha = r => ({ speciesId: r.speciesId, family: r.family, mega: r.mega, pve: r.pve, level: r.level, nota: r.nota, z: r.z, aoe: r.aoe, p: r.p });

// ---------------------------------------------------------------- as árvores

function cortes(col, max = 200) {
  const s = Float64Array.from(col).sort(), u = [], c = [];
  for (let i = 0; i < s.length; i++) if (i === 0 || s[i] !== s[i - 1]) u.push(s[i]);
  if (u.length <= max) { for (let i = 0; i < u.length - 1; i++) c.push((u[i] + u[i + 1]) / 2); return c; }
  let ult = -Infinity;
  for (let k = 1; k < max; k++) { const v = s[Math.floor(k * s.length / max)]; if (v > ult && v < s.at(-1)) { c.push(v); ult = v; } }
  return c;
}
const balde = (c, v) => { let lo = 0, hi = c.length; while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] < v) lo = m + 1; else hi = m; } return lo; };
// X: uma coluna por atributo. Cada folha vale o quantil q dos resíduos dela.
function treinarArvores(X, y, w, { arvores = 200, passo = 0.1, folhas = 47, minFolha = 40, q = 0.5, delta = 0.5, colFrac = 0.6, linFrac = 0.7, l2 = 5, semente = 7 } = {}) {
  const n = y.length, F = X.length, cs = X.map(c => cortes(c));
  const B = X.map((c, f) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = balde(cs[f], c[i]); return u; });
  let s = semente;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const quantil = (idx, r) => { const L = Array.from(idx).sort((i, j) => r[i] - r[j]); let W = 0, acc = 0; for (const i of L) W += w[i]; for (const i of L) { acc += w[i]; if (acc >= q * W) return r[i]; } return r[L.at(-1)]; };
  const base = quantil(Uint32Array.from({ length: n }, (_, i) => i), y), pred = new Float64Array(n).fill(base), res = new Float64Array(n), g = new Float64Array(n), out = [], todas = new Uint32Array(n);
  for (let t = 0; t < arvores; t++) {
    for (let i = 0; i < n; i++) { const r = y[i] - pred[i]; res[i] = r; g[i] = 2 * w[i] * (r > delta ? q : r < -delta ? q - 1 : r >= 0 ? q * r / delta : (1 - q) * r / delta); }
    let m = 0;
    for (let i = 0; i < n; i++) if (rnd() < linFrac) todas[m++] = i;
    const cols = [];
    for (let f = 0; f < F; f++) if (cs[f].length && rnd() < colFrac) cols.push(f);
    if (!cols.length) continue;
    const hist = (a, b) => {
      const H = new Float64Array(cols.length * 768);
      for (let c = 0; c < cols.length; c++) { const u = B[cols[c]], o = c * 768; for (let k = a; k < b; k++) { const i = todas[k], p = o + u[i] * 3; H[p] += g[i]; H[p + 1] += w[i]; H[p + 2]++; } }
      return H;
    };
    const no = (a, b, H) => {
      const nd = { a, b, H, f: -1, k: 0, ganho: 0 };
      let G = 0, W = 0;
      for (let k = a; k < b; k++) { G += g[todas[k]]; W += w[todas[k]]; }
      let bg = 1e-6;
      const tot = b - a, g0 = G * G / (W + l2);
      for (let c = 0; c < cols.length; c++) {
        const f = cols[c], o = c * 768, K = cs[f].length;
        let g1 = 0, w1 = 0, n1 = 0;
        for (let k = 0; k < K; k++) {
          const p = o + k * 3;
          g1 += H[p]; w1 += H[p + 1]; n1 += H[p + 2];
          if (n1 < minFolha) continue;
          if (tot - n1 < minFolha) break;
          const g2 = G - g1, w2 = W - w1, ganho = g1 * g1 / (w1 + l2) + g2 * g2 / (w2 + l2) - g0;
          if (ganho > bg) { bg = ganho; nd.f = f; nd.k = k; nd.ganho = ganho; }
        }
      }
      return nd;
    };
    const T = { f: [-1], c: [0], l: [0], r: [0], v: [0] }, raiz = no(0, m, hist(0, m));
    raiz.id = 0;
    const L = [raiz];
    while (L.length < folhas) {
      let bi = -1, bg = 0;
      for (let i = 0; i < L.length; i++) if (L[i].ganho > bg) { bg = L[i].ganho; bi = i; }
      if (bi < 0) break;
      const nd = L[bi], u = B[nd.f];
      let i = nd.a, j = nd.b - 1;
      while (i <= j) { if (u[todas[i]] <= nd.k) i++; else { const x = todas[i]; todas[i] = todas[j]; todas[j] = x; j--; } }
      const esqMenor = i - nd.a < nd.b - i, Hm = esqMenor ? hist(nd.a, i) : hist(i, nd.b), Ho = nd.H;
      for (let z = 0; z < Ho.length; z++) Ho[z] -= Hm[z];
      const A = no(nd.a, i, esqMenor ? Hm : Ho), C = no(i, nd.b, esqMenor ? Ho : Hm);
      nd.H = null;
      for (const x of [A, C]) { x.id = T.f.length; T.f.push(-1); T.c.push(0); T.l.push(0); T.r.push(0); T.v.push(0); }
      T.f[nd.id] = nd.f; T.c[nd.id] = cs[nd.f][nd.k]; T.l[nd.id] = A.id; T.r[nd.id] = C.id;
      L.splice(bi, 1, A, C);
    }
    for (const nd of L) T.v[nd.id] = passo * quantil(todas.subarray(nd.a, nd.b), res);
    for (let i = 0; i < n; i++) { let k = 0; while (T.f[k] >= 0) k = X[T.f[k]][i] <= T.c[k] ? T.l[k] : T.r[k]; pred[i] += T.v[k]; }
    out.push(T);
  }
  return { base, arvores: out };
}
const prever = (M, x) => { let p = M.base; for (const T of M.arvores) { let k = 0; while (T.f[k] >= 0) k = x[T.f[k]] <= T.c[k] ? T.l[k] : T.r[k]; p += T.v[k]; } return p; };

// ---------------------------------------------------------------- o treino

// O quanto a espécie (e a cadeia) vem saindo acima ou abaixo do que a ficha dela pede: a moda do mercado. Mediana das
// últimas 60 vendas, meia-vida de 7 dias, puxada para zero quando são poucas.
function moda(lista, ref) {
  let W = 0, acc = 0, v = 0;
  const a = lista.slice(-60).map(z => { const w = 0.5 ** ((ref - z[0]) / (7 * DIA)); W += w; return [z[1], w]; }).sort((x, y) => x[0] - y[0]);
  for (const z of a) { acc += z[1]; if (acc >= W / 2) { v = z[0]; break; } }
  return [v * W / (W + 3), W];
}
const FORA = Math.log(8);
function treinarTudo(rows, E, ref, opc = {}) {
  const y = i => rows[i].logBase, idx = rows.map((_, i) => i).filter(i => rows[i].at < ref).sort((a, b) => rows[a].at - rows[b].at);
  const ajustar = (ids, nomes, o) => treinarArvores(nomes.map(k => Float64Array.from(ids, i => E[i][k])), Float64Array.from(ids, y), Float64Array.from(ids, i => 0.5 ** ((ref - rows[i].at) / (7 * DIA))), o);
  // Cada metade é avaliada pelo modelo da outra: de lá saem as vendas fora do normal e a moda de cada espécie
  const meia = [idx.filter((_, k) => k % 2 === 0), idx.filter((_, k) => k % 2 === 1)], R = new Map();
  const rapido = meia.map(m => ajustar(m, BASE, { arvores: 60, passo: 0.2, folhas: 31 }));
  meia.forEach((m, k) => { for (const i of m) R.set(i, y(i) - prever(rapido[1 - k], BASE.map(a => E[i][a]))); });
  const bons = idx.filter(i => Math.abs(R.get(i)) < FORA), H = { sp: new Map(), fam: new Map() };
  for (const i of bons) for (const [onde, chave, a, b] of [['sp', rows[i].speciesId, 'spMed', 'spN'], ['fam', rows[i].family, 'famMed', 'famN']]) {
    const k = chave + '|' + (rows[i].shiny ? 1 : 0), L = H[onde].get(k) || [];
    [E[i][a], E[i][b]] = moda(L, rows[i].at);
    L.push([rows[i].at, R.get(i)]); H[onde].set(k, L);
  }
  const modas = { sp: {}, fam: {} };
  for (const o of ['sp', 'fam']) for (const [k, L] of H[o]) modas[o][k] = moda(L, ref).map(v => Math.round(v * 1e4) / 1e4);
  const q = [0.25, 0.5, 0.75].map(z => ajustar(bons, NOMES, { q: z, ...opc }));
  return { modas, q, fora: idx.length - bons.length, usadas: bons.length };
}
function tres(M, e, f) {
  const sh = f.p.shiny ? 1 : 0, [a, b] = M.modas.sp[f.speciesId + '|' + sh] || [0, 0], [c, d] = M.modas.fam[f.family + '|' + sh] || [0, 0];
  const x = NOMES.map(k => (k === 'spMed' ? a : k === 'spN' ? b : k === 'famMed' ? c : k === 'famN' ? d : e[k])), v = M.q.map(m => prever(m, x));
  return { lo: Math.min(v[0], v[1]), mid: v[1], hi: Math.max(v[1], v[2]), n: d };
}
// A chance de a venda sair a até 25%: aprendida nas vendas do teste, pela largura da faixa, pelo preço e pelas vendas da cadeia
const colConf = (t, preco) => { const f = PR.faixaDe(preco), w = Math.min(4, t.hi - t.lo); return [1, w, w * w, f === 1 ? 1 : 0, f === 2 ? 1 : 0, f === 3 ? 1 : 0, f === 4 ? 1 : 0, Math.log1p(t.n) / 4]; };
function logistica(X, y) {
  let w = X[0].map(() => 0);
  for (let it = 0; it < 3000; it++) {
    const g = w.map(() => 0);
    for (let i = 0; i < X.length; i++) { const d = 1 / (1 + Math.exp(-X[i].reduce((s, v, j) => s + v * w[j], 0))) - y[i]; for (let j = 0; j < w.length; j++) g[j] += d * X[i][j]; }
    w = w.map((v, j) => v - 0.5 * (g[j] / X.length + (j ? 1e-3 * v : 0)));
  }
  return w.map(v => Math.round(v * 1e4) / 1e4);
}
const chance = (w, x) => 1 / (1 + Math.exp(-x.reduce((s, v, j) => s + v * w[j], 0)));
const dez = c => Math.min(90, Math.max(10, Math.round(c * 10) * 10));

function treinar(rows, cat, { agora = Date.now(), dias = 2, opc, aviso = () => {} } = {}) {
  const E = rows.map(r => atributos(deLinha(r), cat));
  // 1. O teste: aprende só com o que veio antes dos últimos `dias` e precifica as vendas deles
  const corte = agora - dias * DIA;
  aviso('testando');
  const T = treinarTudo(rows, E.map(e => ({ ...e })), corte, opc), teste = [];
  rows.forEach((r, i) => { if (r.at >= corte) { const t = tres(T, E[i], deLinha(r)), p = v => Math.max(1, Math.round(Math.exp(v) + r.addons)); teste.push({ at: r.at, price: r.price, low: p(t.lo), median: p(t.mid), high: p(t.hi), t }); } });
  if (teste.length < 300) throw new Error('poucas vendas recentes para o teste');
  const certo = t => (Math.abs(t.price / t.median - 1) <= 0.25 ? 1 : 0), conf = L => logistica(L.map(t => colConf(t.t, t.median)), L.map(certo));
  const ultimo = agora - DIA, cAntes = conf(teste.filter(t => t.at < ultimo)), por = new Map();
  for (const t of teste.filter(x => x.at >= ultimo)) { const c = dez(chance(cAntes, colConf(t.t, t.median))), f = por.get(c) || { confianca: c, vendas: 0, certas: 0 }; f.vendas++; f.certas += certo(t); por.set(c, f); }
  // 2. O modelo que vale: com todas as vendas
  aviso('aprendendo');
  const M = treinarTudo(rows, E, agora + 1, opc);
  const arr = v => Math.round(v * 1e5) / 1e5;
  for (const m of M.q) for (const t of m.arvores) { t.v = t.v.map(arr); }
  return { v: VERSAO, em: agora, dias, nomes: NOMES, modas: M.modas, q: M.q, conf: conf(teste), vendas: rows.length, fora: M.fora, usadas: M.usadas, teste: PR.resumo(teste),
    conferencia: { dias: 1, faixas: [...por.values()].sort((a, b) => a.confianca - b.confianca).map(f => ({ confianca: f.confianca, vendas: f.vendas, acerto: f.certas / f.vendas })) } };
}

// ---------------------------------------------------------------- o preço de um pokémon

// f como em `atributos`; devolve os três preços SEM os Adicionais
function preco(M, f, cat) { const t = tres(M, atributos(f, cat), f); return { low: Math.exp(t.lo), base: Math.exp(t.mid), high: Math.exp(t.hi), t }; }
function confianca(M, t, mediana) {
  const c = chance(M.conf, colConf(t, mediana)), motivos = [];
  if (t.hi - t.lo > 0.7) motivos.push('larga');
  if (t.n < 5) motivos.push('poucas');
  if (PR.faixaDe(mediana) >= 1 && PR.faixaDe(mediana) <= 3) motivos.push('faixa');
  return { chance: c, percent: dez(c), motivos };
}
// O que mais pesa: o preço com cada parte da ficha trocada pela de um exemplar comum (IV 16, qualidade 1,2, potência 2)
const ROTULOS = { hp: 'HP', atk: 'Ataque', def: 'Defesa', spAtk: 'Ataque Especial', spDef: 'Defesa Especial', speed: 'Velocidade' };
function pesos(M, f, cat, finais) {
  const nota = p => cat.nota(f.speciesId, p) ?? f.nota, pve = p => cat.avaliar(p, f.speciesId)?.pve ?? f.pve;
  const com = p => preco(M, { ...f, p, nota: nota(p), pve: pve(p) }, cat).base;
  const cheio = com(f.p), alvo = f.mega ? cat.species.get(f.speciesId) : cat.species.get(f.family), c = combate(f.p, alvo), out = [];
  for (const k of S) out.push({ k, nome: ROTULOS[k], valor: f.p.ivs[k], tipo: 'iv', usa: k === 'atk' ? c.fr : k === 'spAtk' ? 1 - c.fr : null, efeito: cheio / com({ ...f.p, ivs: { ...f.p.ivs, [k]: 16 } }) - 1 });
  out.push({ k: 'q', nome: 'Qualidade', valor: f.p.quality, tipo: 'q', efeito: cheio / com({ ...f.p, quality: 1.2 }) - 1 });
  out.push({ k: 'pot', nome: 'Potência', valor: f.p.potencia, tipo: 'pot', efeito: cheio / com({ ...f.p, potencia: 2 }) - 1 });
  return { lista: out, fisico: c.fr };
}
// Onde ele fica em dano, resistência e força entre os vendidos da mesma cadeia (shiny com shiny), no mesmo nível
function posicao(f, rows, cat) {
  const de = (p, sp, fam, mega) => { const c = combate(p, cat.species.get(mega ? sp : fam)); return { dano: c.dps, resist: Math.sqrt(c.hp * c.def), forca: c.forca }; };
  const eu = de(f.p, f.speciesId, f.family, false), L = rows.filter(r => r.family === f.family && r.shiny === f.p.shiny && r.p).slice(-3000).map(r => de(r.p, r.speciesId, r.family, false));
  if (L.length < 10) return null;
  const abaixo = k => L.filter(x => x[k] < eu[k]).length / L.length;
  return { n: L.length, dano: abaixo('dano'), resist: abaixo('resist'), forca: abaixo('forca') };
}

module.exports = { VERSAO, NOMES, combate, atributos, deLinha, treinarArvores, prever, treinar, preco, confianca, pesos, posicao };

// ---------------------------------------------------------------- o processo do treino (utilityProcess do main.js)

if (process.parentPort && process.argv.includes('--treinar-preco')) {
  const fs = require('fs'), path = require('path'), os = require('os');
  const pasta = process.argv[process.argv.indexOf('--treinar-preco') + 1], avisar = m => process.parentPort.postMessage(m);
  try { os.setPriority(os.constants.priority.PRIORITY_LOW); } catch {}
  try {
    const t0 = Date.now(), ler = n => { // o app pode estar gravando o arquivo nesta hora: tenta de novo
      for (let k = 0; ; k++) { try { return JSON.parse(fs.readFileSync(path.join(pasta, n), 'utf8')); } catch (e) { if (k >= 4) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); } }
    };
    const vendas = new (require('./vendas-arquivo.js').Arquivo)(pasta).ler()?.vendas ?? []; // as do Monitor, um arquivo por dia
    const cat = PR.catalogo(ler('jogo-especies.json').especies), { rows } = PR.linhas(vendas, cat, PR.cotacoesDosRegistros(ler('precos.json').registros));
    if (rows.length < 5000) throw new Error('ainda há poucas vendas guardadas');
    const M = treinar(rows, cat, { aviso: fase => avisar({ fase }) }), arq = path.join(pasta, 'precificador-modelo.json');
    M.ms = Date.now() - t0;
    fs.writeFileSync(arq + '.novo', JSON.stringify(M));
    fs.renameSync(arq + '.novo', arq);
    avisar({ pronto: true, ms: M.ms });
  } catch (e) { avisar({ erro: e.message }); }
  setTimeout(() => process.exit(0), 300);
}
