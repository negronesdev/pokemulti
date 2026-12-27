// Preload das páginas do jogo (as 4 contas). Roda antes de qualquer script da página.
//
// A ESCUTA ANTES DO JOGO (27/12/2026). A escuta do WebSocket (WS_ESCUTA, no main.js) entrava no dom-ready, mas o
// executeJavaScript do Electron espera a página TERMINAR de carregar. Com o PC cheio na abertura do app (4 contas e 8
// lives juntas), o jogo conectava antes disso e a escuta ficava sem o socket: a conta jogava normalmente, e o app a via
// como "Sem o jogo" (sem Início, Sniper, passe, abates e reposição) até alguém recarregar. Aconteceu em 26/12/2026.
// Aqui ela entra antes do 1º script. A do dom-ready continua, e não faz nada quando esta já entrou.
const { webFrame, ipcRenderer } = require('electron');
if (window === window.top && location.origin === 'https://pokeidle.io') {
  const js = ipcRenderer.sendSync('jogo:escuta');
  if (js) webFrame.executeJavaScript(js).catch(() => {});
}
