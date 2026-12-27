# PokeMulti

Programa para Windows, com versão beta para Linux, que abre até 4 contas do pokeidle.io em uma janela, com a hunt que mais rende para o seu pokémon, histórico de preços, Precificador de pokémon e as lives do jogo. Em português, inglês e espanhol.

**[Baixar para Windows](https://github.com/negronesdev/pokemulti/releases/latest/download/PokeMulti-Setup.exe)** · [Linux](#linux-beta) · [Site](https://pokemulti.app) · [Código do programa](codigo) · [Todas as versões](https://github.com/negronesdev/pokemulti/releases) · [Termos de uso](https://pokemulti.app/termos.html)

## A regra de automação do jogo

Desde 27/12/2026, os [Termos do pokeidle.io](https://pokeidle.io/terms) proíbem automação de fora do jogo. A versão 1.8 foi refeita por causa disso:

- Saíram o Sniper, a Reposição automática, a Caça do Top Catch, a troca de bola na Torre, o resgate do Passe e as buscas no Mercado.
- As telas de Mercado leem só as páginas que você abre no jogo. O programa não compra, não vende e não luta por você.
- A única coisa que ele manda ao jogo é a troca de hunt, quando você clica em "Ir" ou liga a ida sozinha, que vem desligada. Dá para conferir no código: procure `__pkmIrPara` em `codigo/main.js`.
- A equipe do jogo avisou no chat, no mesmo dia, que a troca de hunt e os resgates na Twitch e na Kick continuam permitidos. O texto dos Termos ainda não traz essa exceção, então usar é decisão sua.

## Como funciona

1. Baixe e instale, sem cadastro.
2. Entre nas suas contas, na própria página do jogo, dentro do programa. Os logins ficam só no seu PC.
3. Os planos aparecem dentro do programa. Pague o Premium por Pix ou em USDT, na rede Solana, na tela do próprio programa: ele confere o pagamento sozinho e libera em segundos. Se preferir, pague o Pix, envie o comprovante pelo WhatsApp ou pelo Instagram e receba a key.

## O código está aberto para você conferir

A pasta [`codigo`](codigo) tem o código do programa, o mesmo que vira o instalador. Qualquer pessoa pode ler e conferir o que ele faz:

- Você entra na própria página do jogo, dentro do programa. O programa não pede e não guarda a sua senha.
- Os logins e os ajustes ficam na pasta `Documentos\PokeMulti-dados`, no seu PC. Nada disso é enviado para nós.
- Ele se conecta com o jogo; com a Twitch e a Kick, se você usar as lives; com o IdleHub, se você clicar em votar no jogo; com o Poké Idle Hub, um site de fãs, de onde vem a tabela de ritmo da Melhor hunt; com o Discord, se ligar os avisos no Discord; com o GitHub, para saber se saiu versão nova; com `pokeidle.io` e `cloudflare.com`, só para conferir a data; com a rede Solana, só se você ligar o monitor do caixa; e com o nosso serviço de pagamento (`pokemulti-cripto.pokemulti-cripto.workers.dev`), só se você pagar pelo programa ou participar do Indique e ganhe. Vão o código do PC, a key atual, se você já tiver uma, e, no Pix, o e-mail que você digitar, que o Mercado Pago exige.

O instalador é feito a partir desse código, com os comentários retirados e o código compactado. Se preferir, rode direto do código: instale o [Node.js](https://nodejs.org), abra um terminal na pasta `codigo` e rode `npm install` e depois `npm start`.

Para conferir se o instalador que você baixou é o original, compare a impressão digital dele. No PowerShell, na pasta do download, rode `Get-FileHash .\PokeMulti-Setup.exe`. A da versão 1.8.0 é esta (maiúsculas ou minúsculas, tanto faz):

`428ae885759e946b325fbc30a5e80cacb67f822e5bcab1f9f53024e809a0398a`

## Linux (beta)

A mesma versão 1.8.0 do Windows, com todas as ferramentas, para PC de 64 bits. **[Baixar o PokeMulti para Linux](https://github.com/negronesdev/pokemulti/releases/tag/linux-v1.8.0)** e escolha o arquivo do seu sistema:

- Ubuntu, Debian e os baseados neles (Linux Mint, Pop!_OS, Zorin): `PokeMulti-Linux-amd64.deb`. Abra com dois cliques ou rode, na pasta do download:

```
sudo apt install ./PokeMulti-Linux-amd64.deb
```

- Fedora, Arch e outros: `PokeMulti-Linux-x64.tar.xz`. Na pasta do download, rode:

```
tar -xf PokeMulti-Linux-x64.tar.xz
cd PokeMulti-1.8.0
./instalar.sh
```

Verificado no Ubuntu 22.04 e 24.04, Debian 12, Fedora e Arch, em máquinas virtuais. Falta ver em computadores de verdade, com placa de vídeo: se algo não funcionar no seu, conte para a gente. As impressões digitais estão na página da versão.

O código dela é o da pasta [`codigo`](codigo). O do instalador do Windows 1.8.0 está na [marca `v1.8.0`](https://github.com/negronesdev/pokemulti/tree/v1.8.0/codigo).

## Mac e Android

As versões de Mac (1.4.4) e Android (0.6) ainda têm ferramentas que o jogo proibiu em 27/12/2026, como o Sniper. Se você já usa uma delas, espere a nova. Os downloads voltam quando elas ficarem prontas.

## O Windows mostrou um aviso

O instalador ainda não tem certificado pago. Se aparecer "O Windows protegeu o computador", clique em **Mais informações** e em **Executar assim mesmo**.

## Requisitos

- Windows 10 ou 11, 64 bits, ou Linux de 64 bits (beta)
- 8 GB de memória ou mais

## Antes de usar

- É uma ferramenta independente, sem vínculo, patrocínio ou autorização do pokeidle.io, da Nintendo, da Game Freak, da Creatures ou da The Pokémon Company.
- A moderação do jogo decide sobre a sua conta, e as regras podem mudar. Não dá para garantir nada sobre ela.
- Não há promessa de ganho. Os preços são estimativas feitas com vendas passadas, e o Mercado varia muito.
- O jogo é só para maiores de 18 anos, e o PokeMulti também.

## Direitos

O código está aberto para leitura e conferência, e você pode rodá-lo no seu PC. Todos os direitos são reservados: não é permitido redistribuir, vender ou publicar cópias do programa, alteradas ou não. O arquivo `codigo/qrcode.js` é de Kazuhiko Arase, com licença MIT, e mantém o aviso original. O cálculo do Precificador (`codigo/precificador.js`) vem do [Precificador de Pokémon](https://github.com/briaoAle/precificador-pokemon) de briaoAle, com licença MIT, e o aviso original está no fim do arquivo.
