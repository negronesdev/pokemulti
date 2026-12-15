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
if (typeof module !== 'undefined') module.exports = criarTradutor;
