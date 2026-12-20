// Os ícones do app (20/12/2026, pedido do dono: nenhum repetido). Um desenho por ferramenta, sempre o mesmo em todo lugar: na
// barra de cima, no 🏠 Início, na Ajuda e no título de cada janela. Antes eram emojis, e 📈, 📡 e ⟳ valiam por duas ferramentas.
// Uso: <i data-ic="pc"></i> (preenchido sozinho) ou icone('pc') num texto de HTML. A cor vem do grupo (--ic), o tamanho, da letra.
(() => {
  const JOGO = '#ff8a76', MERCADO = '#ffcf4a', CONTA = '#8fb4ff', APP = '#b9bedb', LIVE = '#c08bff';
  const D = {
    // Caçar e lutar
    hu: [JOGO, '<path d="M9 4 3 6.500v13L9 17l6 2.500 6-2.500v-13L15 6.500z"/><path d="M9 4v13M15 6.500v13"/>'],
    tc: [JOGO, '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8 21h8M9.500 21c0-1.800 1-3 2.500-3s2.500 1.200 2.500 3"/>'],
    to: [JOGO, '<path d="M6 21V9L5 8V4h3v2h2.500V4h3v2H16V4h3v4l-1 1v12z"/><path d="M4 21h16M10 21v-4a2 2 0 0 1 4 0v4"/>'],
    eq: [JOGO, '<path d="M14.500 17.500 4 7V4h3l10.500 10.500M13 19l6-6M16 16l4 4M9.500 17.500 20 7V4h-3l-3 3M11 19l-6-6M8 16l-4 4"/>'],
    ab: [JOGO, '<path d="M7 16.400C5.800 15.400 5 14 5 11.500a7 7 0 1 1 14 0c0 2.500-.8 3.900-2 4.900V19a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1z"/><circle cx="9.500" cy="11.500" r="1.400"/><circle cx="14.500" cy="11.500" r="1.400"/><path d="M10.500 20v-2.500M13.500 20v-2.500"/>'],
    nv: [JOGO, '<path d="M6 11.500l6-6 6 6M6 18.500l6-6 6 6"/>'],
    pv: [JOGO, '<path d="M12 3l7.500 3v5.500c0 4.600-3.100 7.900-7.500 9.500-4.400-1.600-7.500-4.900-7.500-9.500V6z"/><path d="M12 8v7M8.500 11.500h7"/>'],
    pd: [JOGO, '<rect x="4" y="3" width="16" height="18" rx="3"/><circle cx="9.500" cy="8.500" r="2.500"/><path d="M15 7h2M15 10h2M8 15h8M8 18h5"/>'],
    sy: [JOGO, '<path d="M11 4l1.800 5.200L18 11l-5.200 1.800L11 18l-1.800-5.200L4 11l5.200-1.800z"/><path d="M18.500 3v4M16.500 5h4M19 17v4M17 19h4"/>'],
    // Mercado
    ec: [MERCADO, '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>'],
    pk: [MERCADO, '<circle cx="12" cy="12" r="9"/><path d="M3 12h6M15 12h6"/><circle cx="12" cy="12" r="3"/>'],
    rd: [MERCADO, '<path d="M12 12l6.500-6.500M19.100 4.900A10 10 0 1 1 12 2M15.500 8.500A5 5 0 1 1 12 7"/><circle cx="12" cy="12" r="1"/>'],
    pr: [MERCADO, '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.800" cy="7.800" r="1.300"/>'],
    pc: [MERCADO, '<path d="M6 3v4M6 14v5M12 5v4M12 17v4M18 3v3M18 12v5"/><rect x="4" y="7" width="4" height="7" rx="1"/><rect x="10" y="9" width="4" height="8" rx="1"/><rect x="16" y="6" width="4" height="6" rx="1"/>'],
    sn: [MERCADO, '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>'],
    gt: [MERCADO, '<path d="M5 3v18l2.300-1.500L9.700 21l2.300-1.500 2.300 1.500 2.400-1.500L19 21V3z"/><path d="M9 8h6M9 12h6M9 16h3"/>'],
    cx: [MERCADO, '<path d="M3 9l9-5 9 5zM5 9v8M9.700 9v8M14.300 9v8M19 9v8M3 20h18"/>'],
    // Contas
    rep: [CONTA, '<circle cx="9.500" cy="20" r="1.400"/><circle cx="17.500" cy="20" r="1.400"/><path d="M2.500 3.500H5l2.500 11a2 2 0 0 0 2 1.500h7.700a2 2 0 0 0 1.900-1.500L21 8H6"/>'],
    tema: [CONTA, '<path d="M12 3a9 9 0 1 0 0 18c1.500 0 2-1 2-2 0-1.400-1-1.600-1-2.800 0-1 .8-1.700 2-1.700h2.200a3.800 3.800 0 0 0 3.800-3.800C21 6.400 17 3 12 3z"/><circle cx="7.500" cy="11" r="1"/><circle cx="10.500" cy="7.500" r="1"/><circle cx="15" cy="7.800" r="1"/>'],
    dc: [CONTA, '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.500 7.500 2.500 7.500h-17S6 15 6 9z"/><path d="M10 20a2.200 2.200 0 0 0 4 0"/>'],
    ce: [CONTA, '<rect x="6.500" y="2.500" width="11" height="19" rx="2.500"/><path d="M10.500 18.500h3"/>'],
    imp: [CONTA, '<circle cx="8" cy="15.500" r="4"/><path d="M11 12.500 19.500 4M16 7.500l3 3M13.500 10l2 2"/>'],
    contas: [CONTA, '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20a6.500 6.500 0 0 1 13 0M16 4.800a3.500 3.500 0 0 1 0 6.500M18.500 14.500a6.500 6.500 0 0 1 3 5.500"/>'],
    vigia: [CONTA, '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.500"/><path d="M5.600 5.600l3.900 3.900M14.500 14.500l3.900 3.900M18.400 5.600l-3.900 3.900M9.500 14.500l-3.900 3.900"/>'],
    voto: [CONTA, '<path d="M4 12v8h16v-8M2.500 12h19M8 12V4h8v8M10 8l1.500 1.500L14.500 6.500"/>'],
    tw: [LIVE, '<rect x="3" y="7" width="18" height="13" rx="2.500"/><path d="M8 3l4 4 4-4"/><path d="M10.500 11v5l4-2.500z"/>'],
    // Nos 🔔 avisos e na ajuda
    dm: [CONTA, '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M8 11h.010M12 11h.010M16 11h.010"/>'],
    shServ: [JOGO, '<circle cx="10.500" cy="13" r="7.500"/><path d="M3 13h15M10.500 5.500c-4.200 4.500-4.200 10.500 0 15 4.200-4.500 4.200-10.500 0-15"/><path d="M19.500 2v5M17 4.500h5"/>'],
    novid: [APP, '<path d="M4 10v4h3l9 5V5l-9 5zM8 14.500l1.500 5M19.500 9a4 4 0 0 1 0 6"/>'],
    tutor: [APP, '<path d="M12 6.500C10 4.800 7 4.500 3.500 4.500v13.500c3.500 0 6.500.300 8.500 2 2-1.700 5-2 8.500-2V4.500c-3.500 0-6.500.300-8.500 2zM12 6.500V20"/>'],
    kick: [LIVE, '<rect x="2.500" y="6.500" width="13" height="11" rx="2.500"/><path d="M15.500 10.500l6-3.500v10l-6-3.500z"/><path d="M6 10h2.500"/>'],
    // Nos quadros do 🏠 Início
    olho: [MERCADO, '<path d="M2 12c2.500-4.700 6-7 10-7s7.500 2.300 10 7c-2.500 4.700-6 7-10 7s-7.500-2.300-10-7z"/><circle cx="12" cy="12" r="3"/>'],
    medalha: [MERCADO, '<path d="M8 2.500l2.500 6M16 2.500l-2.500 6M4.500 2.500h15"/><circle cx="12" cy="15" r="6.500"/><path d="M12 12v6M10.300 13.300 12 12"/>'],
    monitor: [APP, '<rect x="2.500" y="4" width="19" height="13" rx="2"/><path d="M8.500 21h7M12 17v4M6 11.500h3l1.500-3 2.500 5 1.500-2H18"/>'],
    // O app
    inicio: [APP, '<path d="M3 11.500 12 4l9 7.500M5.500 9.800V20h13V9.800M10 20v-5.500h4V20"/>'],
    grid: [APP, '<rect x="3.500" y="3.500" width="7" height="7" rx="1.500"/><rect x="13.500" y="3.500" width="7" height="7" rx="1.500"/><rect x="3.500" y="13.500" width="7" height="7" rx="1.500"/><rect x="13.500" y="13.500" width="7" height="7" rx="1.500"/>'],
    fps: [APP, '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7.500 4v16M16.500 4v16M3 9.300h4.500M3 14.700h4.500M16.500 9.300H21M16.500 14.700H21"/>'],
    mute: [APP, '<path d="M4 9.500v5h3.500L12 19V5L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>'],
    thr: [APP, '<path d="M4.500 18.500a9 9 0 1 1 15 0M12 14l4.500-5"/><circle cx="12" cy="14.500" r="1.300"/>'],
    ultra: [APP, '<path d="M6.500 18.500C4 11 9 4 20.500 4c0 11.500-6.500 17-14 14.500z"/><path d="M4 21c1.500-5.500 5-9 10-11.500"/>'],
    rel: [APP, '<path d="M20 12a8 8 0 1 1-2.600-5.900M20.500 3v4.500H16"/>'],
    relAll: [APP, '<path d="M3.500 10A9 9 0 0 1 19 6.500M20 3v4h-4M20.500 14A9 9 0 0 1 5 17.500M4 21v-4h4"/><path d="M12.800 8.500l-3.300 5h5M12.800 8.500v7.500"/>'],
    mais: [APP, '<circle cx="5" cy="12" r="1.500"/><circle cx="12" cy="12" r="1.500"/><circle cx="19" cy="12" r="1.500"/>'],
    ajuda: [APP, '<circle cx="12" cy="12" r="9"/><path d="M9.300 9.500a2.700 2.700 0 1 1 3.900 2.400c-.8.400-1.200.9-1.200 1.900M12 17h.010"/>'],
    bandeja: [APP, '<path d="M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M12 3v10M8 9.500l4 4 4-4"/>'],
    atu: [APP, '<path d="M7 18a4.500 4.500 0 0 1-.5-9A6 6 0 0 1 18 9.500a4.300 4.300 0 0 1-.5 8.500"/><path d="M12 21v-9M8.800 15l3.200-3 3.200 3"/>'],
    idioma: [APP, '<path d="M3.500 6h9.500M8.300 4v2c0 4-1.800 6.800-4.800 8.500M5.500 9.500c1 2.700 3 4.500 5.500 5.200"/><path d="M12 20.500l4.200-10 4.300 10M13.500 17h5.500"/>'],
    prem: [MERCADO, '<path d="M12 3l2.700 5.700 6.300.8-4.600 4.300 1.200 6.200-5.600-3.100L6.400 20l1.200-6.200L3 9.500l6.300-.8z"/>']
  };
  const icone = (id, px) => {
    const d = D[id];
    return d ? `<svg class="ic-app" viewBox="0 0 24 24" style="--ic:${d[0]}${px ? `;width:${px}px;height:${px}px` : ''}" aria-hidden="true">${d[1]}</svg>` : '';
  };
  const preencher = (raiz = document) => { for (const e of raiz.querySelectorAll('[data-ic]')) if (!e.firstElementChild) e.innerHTML = icone(e.dataset.ic); };
  window.icone = icone;
  window.icones = { preencher, ids: Object.keys(D) };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => preencher()); else preencher();
})();
