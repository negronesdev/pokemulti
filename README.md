# PokeMulti

Programa para Windows, com versões beta para Linux, Mac e Android, que abre até 4 contas do pokeidle.io em uma janela, com Sniper do Mercado, histórico de preços, Precificador de pokémon e a hunt que mais rende para o seu pokémon. Em português, inglês e espanhol.

**[Baixar para Windows](https://github.com/negronesdev/pokemulti/releases/latest/download/PokeMulti-Setup.exe)** · [Linux](#linux-beta) · [Site](https://pokemulti.app) · [Código do programa](codigo) · [Todas as versões](https://github.com/negronesdev/pokemulti/releases) · [Termos de uso](https://pokemulti.app/termos.html)

## Como funciona

1. Baixe e instale, sem cadastro.
2. Entre nas suas contas, na própria página do jogo, dentro do programa. Os logins ficam só no seu PC.
3. Os planos aparecem dentro do programa. Pague o Premium por Pix ou em USDT, na rede Solana, na tela do próprio programa: ele confere o pagamento sozinho e libera em segundos. Se preferir, pague o Pix, envie o comprovante pelo WhatsApp ou pelo Instagram e receba a key.

## O código está aberto para você conferir

A pasta [`codigo`](codigo) tem o código do programa, o mesmo que vira o instalador. Qualquer pessoa pode ler e conferir o que ele faz:

- Você entra na própria página do jogo, dentro do programa. O programa não pede e não guarda a sua senha.
- Os logins e os ajustes ficam na pasta `Documentos\PokeMulti-dados`, no seu PC. Nada disso é enviado para nós.
- Ele se conecta com o jogo; com a Twitch e a Kick, se você usar as lives; com o IdleHub, se usar o aviso de voto; com o Discord, se ligar os avisos no Discord; com o GitHub, para saber se saiu versão nova; com `pokeidle.io` e `cloudflare.com`, só para conferir a data; com a rede Solana, só se você ligar o monitor do caixa; e com o nosso serviço de pagamento (`pokemulti-cripto.pokemulti-cripto.workers.dev`), só se você pagar pelo programa ou participar do Indique e ganhe. Vão o código do PC, a key atual, se você já tiver uma, e, no Pix, o e-mail que você digitar, que o Mercado Pago exige.

O instalador é feito a partir desse código, com os comentários retirados e o código compactado. Se preferir, rode direto do código: instale o [Node.js](https://nodejs.org), abra um terminal na pasta `codigo` e rode `npm install` e depois `npm start`.

Para conferir se o instalador que você baixou é o original, compare a impressão digital dele. No PowerShell, na pasta do download, rode `Get-FileHash .\PokeMulti-Setup.exe`. A da versão 1.7.3 é esta (maiúsculas ou minúsculas, tanto faz):

`28f339918fc2868a7acd47c43e81a70fe716b502e90bb2f25f56feea1a4ef37f`

## Linux (beta)

A mesma versão 1.7.3 do Windows, com todas as ferramentas, para PC de 64 bits. **[Baixar o PokeMulti para Linux](https://github.com/negronesdev/pokemulti/releases/tag/linux-v1.7.3)** e escolha o arquivo do seu sistema:

- Ubuntu, Debian e os baseados neles (Linux Mint, Pop!_OS, Zorin): `PokeMulti-Linux-amd64.deb`. Abra com dois cliques ou rode, na pasta do download:

```
sudo apt install ./PokeMulti-Linux-amd64.deb
```

- Fedora, Arch e outros: `PokeMulti-Linux-x64.tar.xz`. Na pasta do download, rode:

```
tar -xf PokeMulti-Linux-x64.tar.xz
cd PokeMulti-1.7.3
./instalar.sh
```

Verificado no Ubuntu 22.04 e 24.04, Debian 12, Fedora e Arch, em máquinas virtuais. Falta ver em computadores de verdade, com placa de vídeo: se algo não funcionar no seu, conte para a gente. As impressões digitais estão na página da versão.

O código dela é o da pasta [`codigo`](codigo). O do instalador do Windows 1.7.3 está na [marca `v1.7.3`](https://github.com/negronesdev/pokemulti/tree/v1.7.3/codigo).

## Mac (versão de teste)

Há uma versão de teste para Mac, com os mesmos recursos da do Windows. **[Baixar o PokeMulti para Mac](https://github.com/negronesdev/pokemulti/releases/tag/mac-v1.4.4)** e escolha o arquivo do seu Mac (menu da maçã → Sobre este Mac):

- Chip Apple (M1, M2, M3, M4), macOS 12 ou mais novo: `PokeMulti-Mac-arm64.zip`
- Chip Intel, macOS 12 ou mais novo: `PokeMulti-Mac-x64.zip`
- Chip Intel, macOS 10.15 (Catalina): `PokeMulti-Mac-x64-catalina.zip`

O app ainda não tem a assinatura paga da Apple. Depois de arrastar o PokeMulti.app para a pasta Aplicativos, rode no Terminal os dois comandos abaixo e abra o app com o botão direito → Abrir. O passo a passo e as impressões digitais estão na página da versão e no `LEIA-ME-MAC.txt` dentro do zip.

```
codesign --force --deep --sign - /Applications/PokeMulti.app
xattr -cr /Applications/PokeMulti.app
```

## Android (versão de teste)

Também há uma versão de teste para celular: as 4 contas, cada uma com o seu login, rodando em segundo plano, com a vigia das contas, o Mercado com histórico de preços, o Sniper (itens e pokémon, com teto de gasto por dia) e as lives. A conta fora da tela liga a economia de bateria do próprio jogo e gasta bem menos.

**[Baixar o PokeMulti para Android 0.6](https://github.com/negronesdev/pokemulti/releases/download/android-v0.6/PokeMulti-Android.apk)** (Android 9 ou mais novo)

- O app não está na Play Store: o Android pede para permitir a instalação do arquivo e pode mostrar o aviso do Play Protect.
- A mesma conta do jogo aberta no celular e no PC ao mesmo tempo não funciona: o jogo derruba a outra sessão.
- Impressão digital (SHA-256) do `PokeMulti-Android.apk`: `cec9ab6ecb0e3f5ec538005b4cd372b5d78cb642a9ab302a1d720d7079e80383`

## O Windows mostrou um aviso

O instalador ainda não tem certificado pago. Se aparecer "O Windows protegeu o computador", clique em **Mais informações** e em **Executar assim mesmo**.

## Requisitos

- Windows 10 ou 11, 64 bits, ou Linux de 64 bits (beta)
- 8 GB de memória ou mais

## Antes de usar

- É uma ferramenta independente, sem vínculo, patrocínio ou autorização do pokeidle.io, da Nintendo, da Game Freak, da Creatures ou da The Pokémon Company.
- A moderação do jogo decide sobre a sua conta, e as regras podem mudar. Não dá para garantir nada sobre ela.
- Não há promessa de ganho. As compras feitas pelo Sniper e pela Reposição são reais.
- O jogo é só para maiores de 18 anos, e o PokeMulti também.

## Direitos

O código está aberto para leitura e conferência, e você pode rodá-lo no seu PC. Todos os direitos são reservados: não é permitido redistribuir, vender ou publicar cópias do programa, alteradas ou não. O arquivo `codigo/qrcode.js` é de Kazuhiko Arase, com licença MIT, e mantém o aviso original. O cálculo do Precificador (`codigo/precificador.js`) vem do [Precificador de Pokémon](https://github.com/briaoAle/precificador-pokemon) de briaoAle, com licença MIT, e o aviso original está no fim do arquivo.
