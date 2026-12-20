// Onde moram as vendas do Monitor de Pokémons (20/12/2026). Até 19/12 era tudo num arquivo só, o pokemons.json: com 385 mil
// vendas ele passou de 36 MB, e cada coleta o regravava inteiro, parando o app por cerca de 1 segundo (e, se o PC desligasse no
// meio da gravação, iam embora os 90 dias). Agora:
//   · pokemons-vendas/AAAA-MM-DD.json: as vendas de cada dia. Só o dia que mudou é gravado (uns 750 KB);
//   · pokemons-base.json: o resto (nomes, espécies, grade, marcas), 1,5 MB.
// Cada gravação vai para um arquivo ao lado e só depois toma o lugar do antigo. Na primeira vez lê o pokemons.json, que fica
// guardado como estava.
const fs = require('fs'), path = require('path');
const diaDe = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const DIA = /^\d{4}-\d\d-\d\d\.json$/;

function trocar(arq, texto) {
  const tmp = `${arq}.fim`; // outro nome: a gravação sem parar pode estar no meio da dela
  fs.writeFileSync(tmp, texto);
  fs.renameSync(tmp, arq);
}
async function trocarSemParar(arq, texto) {
  const tmp = `${arq}.novo`;
  await fs.promises.writeFile(tmp, texto);
  await fs.promises.rename(tmp, arq);
}

class Arquivo {
  constructor(pasta, log = () => {}) {
    this.base = path.join(pasta, 'pokemons-base.json');
    this.copia = path.join(pasta, 'pokemons-base.antes.json');
    this.dias = path.join(pasta, 'pokemons-vendas');
    this.velho = path.join(pasta, 'pokemons.json');
    this.log = log;
    this.sujos = new Set(); // os dias a gravar
    this.gravando = null;
    this.emCurso = [];      // os que a gravação de agora está escrevendo
    this.pedido = false;
  }
  ler() {
    const abre = arq => { try { return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch { return null; } };
    let p = abre(this.base);
    if (!p && fs.existsSync(this.base)) { this.log('pokémons: o arquivo base não abriu; usei a cópia anterior'); p = abre(this.copia); }
    if (!p) {
      p = abre(this.velho);
      if (!p) return null;
      for (const v of p.vendas ?? []) this.sujos.add(diaDe(v[1]));
      this.log(`pokémons: ${p.vendas?.length ?? 0} vendas saindo do arquivo único para um por dia (${this.sujos.size} dias)`);
      return p;
    }
    p.vendas = [];
    for (const f of fs.existsSync(this.dias) ? fs.readdirSync(this.dias).filter(x => DIA.test(x)).sort() : []) {
      const l = abre(path.join(this.dias, f));
      if (Array.isArray(l)) for (const v of l) p.vendas.push(v); else this.log(`pokémons: o dia ${f.slice(0, 10)} não abriu`);
    }
    return p;
  }
  mudou(em) { this.sujos.add(typeof em === 'number' ? diaDe(em) : em); }
  // As vendas de cada dia sujo, para gravar. `vendas` vem em ordem de data: procura do fim para o começo e para no dia mais velho
  juntar(vendas, dias) {
    const menor = [...dias].sort()[0], m = new Map([...dias].map(d => [d, []]));
    if (!menor) return m;
    const de = new Date(`${menor}T00:00`).getTime();
    let i = vendas.length;
    while (i > 0 && vendas[i - 1][1] >= de) i--;
    let dia = '', ate = 0, ini = 0;
    for (; i < vendas.length; i++) {
      const em = vendas[i][1];
      if (em >= ate || em < ini) { dia = diaDe(em); const d = new Date(`${dia}T00:00`); ini = d.getTime(); d.setDate(d.getDate() + 1); ate = d.getTime(); }
      m.get(dia)?.push(vendas[i]);
    }
    return m;
  }
  textoBase(p) { const { vendas, ...resto } = p; return JSON.stringify(resto); }
  // Grava o que mudou, um arquivo por vez e sem segurar o app entre eles. Pedido que chega no meio vale para a volta seguinte
  gravar(p) {
    this.pedido = true;
    return (this.gravando ??= (async () => {
      try {
        while (this.pedido) {
          this.pedido = false;
          const dias = [...this.sujos];
          this.sujos.clear();
          this.emCurso = dias;
          try {
            if (dias.length) await fs.promises.mkdir(this.dias, { recursive: true });
            const m = this.juntar(p.vendas, dias);
            for (const [d, l] of m) if (l.length) await trocarSemParar(path.join(this.dias, `${d}.json`), JSON.stringify(l));
            await fs.promises.copyFile(this.base, this.copia).catch(() => {});
            await trocarSemParar(this.base, this.textoBase(p));
          } catch (e) { for (const d of dias) this.sujos.add(d); this.log(`pokémons: não gravei (${e.message})`); }
        }
      } finally { this.gravando = null; this.emCurso = []; }
    })());
  }
  // Ao fechar o app: o que falta, de uma vez
  gravarJa(p) {
    if (!p || (!this.sujos.size && !this.pedido && !this.gravando)) return;
    try {
      fs.mkdirSync(this.dias, { recursive: true });
      for (const [d, l] of this.juntar(p.vendas, [...new Set([...this.sujos, ...this.emCurso])])) if (l.length) trocar(path.join(this.dias, `${d}.json`), JSON.stringify(l));
      trocar(this.base, this.textoBase(p));
      this.sujos.clear(); this.pedido = false;
    } catch (e) { this.log(`pokémons: não gravei ao fechar (${e.message})`); }
  }
  // Dias que saíram dos 90
  apagarAntes(dia) {
    try { for (const f of fs.readdirSync(this.dias)) if (DIA.test(f) && f.slice(0, 10) < dia) fs.unlinkSync(path.join(this.dias, f)); } catch {}
  }
}
module.exports = { Arquivo, diaDe };
