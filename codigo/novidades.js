// As novidades de cada versão da venda, mostradas na ❓ Ajuda (ajuda.js, que vem do app pessoal). A cada versão nova,
// acrescente as dela no topo.
module.exports = [
  { versao: '1.8.2', data: '29/12/2026', itens: [
    ['🏠 Início novo', 'O cartão de cada conta agora mostra a hunt, a equipe, os abates, as capturas e os shinies vistos hoje, a XP e os coins por hora, quanto falta para o próximo nível e os boosts ligados. No alto ficam os totais, comparados com os outros dias.'],
    ['📋 Tarefas de hoje', 'Uma tabela mostra o que falta em cada conta: o dia do passe, a Prey, a Torre e a caixa da Kick. O app só mostra: quem faz é você, no jogo.'],
    ['📊 Últimos 14 dias', 'Um gráfico com os abates, as capturas ou os shinies vistos por dia. Passe o mouse numa barra para ver o de cada conta.'],
    ['👀 Shinies que suas contas viram', 'Quantos apareceram hoje, ontem, em 7 dias e na vida toda, por conta, e quantos foram capturados. É a mesma soma da Pokédex do jogo.'],
    ['✨ Shinies do servidor', 'O quadro chamava de "vistos" os shinies que os jogadores capturaram. Agora diz "capturados", mostra por hora e compara com ontem até a mesma hora.'],
    ['🔌 Conta que ainda não entrou', 'Em vez de só "Sem o jogo", o Início diz o motivo: rede cheia, aviso do jogo, aberta em outro lugar ou falta fazer o login. Uma conta que demora a responder não vira mais "Sem o jogo".']
  ] },
  { versao: '1.8.1', data: '28/12/2026', itens: [
    ['⚖️ A troca de hunt saiu', 'Os Termos do jogo, revisados em 28/12/2026, dizem que programa de fora não pode trocar de hunt no lugar da pessoa. Por isso saíram o botão "Ir" e a ida sozinha da Melhor hunt. Agora o app não manda nada ao jogo: ele só lê e mostra números.'],
    ['🗺️ A Melhor hunt continua', 'Ela mostra, como antes, onde o seu pokémon rende mais e onde ele corre risco. Escolheu? No jogo, abra o mapa e clique em "Caçar".'],
    ['📖 Consultar é permitido', 'Os Termos agora dizem por escrito que pode usar ferramenta que só consulta dados, mede e faz análises. É o que fazem os Monitores, o Radar, o Precificador e as outras telas.'],
    ['🎁 Resgates na Twitch e na Kick', 'Continuam como estavam. A equipe do PokeIdle liberou no chat em 27/12/2026, mas os Termos não citam esse caso: usar é decisão sua. O baú e a troca de pontos começam desligados. A caixa do dia da Kick vem ligada em quem entra na Kick pelo app, e dá para desligar no ⚡.'],
    ['🏟️ PvP: 30 minutos entre edições', 'No jogo, uma formação editada só pode mudar de novo 30 minutos depois. As Equipes avisam isso na tela: decida o time inteiro antes de mexer.'],
    ['🐉 Monitor de Pokémons', 'Quem acabou de instalar e ainda não tinha vendas guardadas via a janela com erro. Corrigido.']
  ] },
  { versao: '1.8.0', data: '27/12/2026', itens: [
    ['⚖️ Regra nova do PokeIdle', 'Os Termos do jogo, de 27/12/2026, proíbem automação de fora do jogo. No mesmo dia, a equipe do PokeIdle avisou no chat que troca de hunt e resgates na Twitch e na Kick continuam permitidos, e que Mercado, PvP e Torre não. Esta versão segue isso.'],
    ['🚫 O que saiu', 'O Sniper, a Reposição automática, a Caça do Top Catch, a Beast Ball da Torre, o resgate do Passe de Batalha, o aviso de voto e as buscas do Radar e dos Monitores no Mercado. As suas listas antigas continuam guardadas no PC, sem uso.'],
    ['🗺️ O que continua', 'A Melhor hunt, com o botão "Ir" e a ida sozinha, e as lives, com o baú, os bônus e a caixa do dia. A ida sozinha e os resgates começam desligados.'],
    ['📖 Mercado só para ler', 'Os Monitores, o Radar, o Precificador, a Economia e os Gastos agora usam as páginas do Mercado que você abre no jogo, em qualquer conta. O app não consulta nada sozinho: quanto mais você abre a Tabela de preços, mais firme fica o valor.'],
    ['⚠ Conta que caiu', 'O app avisa no Windows e marca a aba da conta. Quem recarrega é você, com F5.'],
    ['🏟️ PvP mudou no jogo', 'O alcance dos golpes, a escolha do alvo e o veneno são outros. A luta simulada das Equipes ainda usa a regra antiga e avisa isso na tela: confira o time no jogo antes de comprar.'],
    ['🔐 Premium com o PC cheio', 'Com o PC muito ocupado na hora de abrir, o app podia não reconhecer o próprio PC e abrir sem o Premium. Agora ele tenta de novo e nunca apaga o plano guardado.']
  ] },
  { versao: '1.7.4', data: '27/12/2026', itens: [
    ['🔌 Conta que sumia do Início', 'Com o PC cheio na hora de abrir, uma conta podia aparecer como "Sem o jogo" mesmo jogando, e ficava sem Sniper, Reposição e contagem de abates. Agora o app lê todas desde o começo e, se perder a leitura de uma, recarrega essa conta sozinho.'],
    ['🏟️ PvP ranqueado corrigido', 'Em Equipes de torneio, quem tem mais de 3.000 pontos via 0% de vitórias. Agora a janela compara o seu time com quem a sua conta enfrentou de verdade e, à parte, com o topo do ranking.'],
    ['🔎 Sugestão de time melhor', 'A busca agora parte de vários times, inclusive o que você usa hoje, e fica com o que vence mais lutas.'],
    ['🎯 Capturas do dia no Início', 'A conta de capturas de hoje agora vem do contador do jogo. Assim entram também os pokémon que a venda automática vende na hora.'],
    ['🖥️ Tela congelada', 'Com o app perto do relógio, se outro programa mostrava a janela, a imagem não se mexia mais. Agora o app percebe e volta a desenhar sozinho.']
  ] },
  { versao: '1.7.3', data: '23/12/2026', itens: [
    ['🎁 Indique e ganhe até 31/12', 'Promoção de Natal e fim de ano: quando a pessoa que você indicou comprar, você ganha o mesmo. Ela comprou 1 mês, você ganha 1 mês; ela comprou o permanente, você fica permanente. Clique no botão do plano, no fim da barra, pegue o seu código e mande o convite. O app confere sozinho e avisa quando você ganhar.'],
    ['🤝 Alguém te indicou?', 'Antes da sua primeira compra, ponha o código dessa pessoa na tela do Premium. O seu preço não muda.'],
    ['🌐 Barra em inglês e espanhol', 'O botão do plano não sai mais cortado no fim da barra.']
  ] },
  { versao: '1.7.2', data: '22/12/2026', itens: [
    ['💳 Pix que libera sozinho', 'Na tela do Premium, digite um e-mail, gere o Pix e pague pelo QR ou pelo copia e cola. O app confere sozinho e liga o Premium em segundos, sem precisar mandar comprovante. Pagou e fechou o app? Ele confere de novo ao abrir. O e-mail é uma exigência do Mercado Pago, e o app não guarda.'],
    ['🔑 Renovar soma os dias', 'Renovando antes de vencer, os 30 dias entram depois do vencimento de hoje: nada se perde. O envio do comprovante continua valendo, no link "Falar com a gente ou enviar o comprovante".']
  ] },
  { versao: '1.7.1', data: '22/12/2026', itens: [
    ['✨ Ficha dos shinies do servidor', 'No Início, clique num shiny da lista para ver a Nota, os atributos, os IVs, a potência e a qualidade dele. O botão "Abrir no jogo" mostra a ficha dele na tela do jogo.'],
    ['🏁 Forma final já calculada', 'A ficha mostra como o pokémon fica na última evolução, com os mesmos IVs, qualidade, potência e nível: a Nota e os atributos, lado a lado com os de agora. Se houver mais de uma evolução, ou uma Mega, clique no nome para trocar. Vale também para as capturas das suas contas.'],
    ['📈 Nota com seta', 'Cada shiny da lista mostra a Nota, e a seta verde marca quem está acima da média daquela espécie, entre os que o seu Monitor de Shiny já viu. A média aparece a partir de 5 da mesma espécie.']
  ] },
  { versao: '1.7.0', data: '22/12/2026', itens: [
    ['🎯 Sniper novo', 'Todos os itens do Mercado numa lista, em gemas e em coins, com o mais barato agora, a média de venda e o histórico das últimas duas semanas. Escolha o item, ponha o seu preço máximo e ligue. Seus alvos continuam lá.'],
    ['📋 Todos os itens de uma vez', 'Na aba "Todos os itens" do Sniper, cada item já vem com um preço sugerido: é só ajustar e ligar os que você quer.'],
    ['🤝 Lista do Sniper para mandar e receber', 'Em "Importar e exportar", a sua lista vira uma mensagem ou um arquivo para mandar a outra pessoa. Quem recebe confere cada preço antes, e tudo entra desligado. O nome da conta, as compras e os gastos não vão junto.'],
    ['🗂 Perfis do Sniper', 'Guarde a lista da conta com um nome, como "Evento", e troque de uma para outra quando quiser, em qualquer conta. O Desfazer volta a lista de antes.'],
    ['🎁 Bônus da Twitch', 'O menu do ⚡ também resgata os bônus do jogo com os pontos da Twitch. Cada conta tem as próprias marcações, separadas para a Kick e para a Twitch. Começa desligado, porque gasta os pontos do canal.'],
    ['🏆 Top Catch com pausa para o boss', 'Faça os seus bosses com a caça ligada: ela pausa e volta sozinha quando os Boss Tokens acabarem ou quando a conta ficar 1 minuto parada na cidade.'],
    ['✨ Monitor de Shiny em ordem', 'Classifique os últimos shinies por Nota, potência, qualidade, IV total ou nível, clicando no título da coluna.'],
    ['❓ Ajuda detalhada', 'Uma página para cada ferramenta, com o passo a passo, busca e um botão para abrir a ferramenta dali mesmo.']
  ] },
  { versao: '1.6.0', data: '20/12/2026', itens: [
    ['🧾 Gastos dos jogadores', 'Ferramenta nova: quanto cada jogador gasta no Mercado, em gemas e em coins. Mostra quem mais gasta no dia, na semana ou no mês e, clicando num nome, cada compra dele. As compras de pokémon entram a partir de quando o Monitor de Pokémons guarda as vendas (abrir os Gastos já liga ele), e as de item, com a contagem de vendidos do Monitor de Preços ligada.'],
    ['🎨 Visual novo', 'Cada ferramenta ganhou um ícone próprio, sem repetir, e as janelas ficaram com o mesmo visual, mais limpo.'],
    ['✨ Shiny para vender', 'Na Melhor hunt, os shinies que mais valem pelas vendas reais e a hunt onde cada um rende mais gemas por dia, com o tempo médio até sair um.'],
    ['💲 Precificador que aprende', 'A cada 12 horas ele estuda as vendas guardadas e passa a olhar também a força em combate: dano, resistência e PvP. A ficha mostra quanto cada status pesa no preço.'],
    ['🏠 Melhores capturas de hoje', 'O Início ganhou uma área com as 12 melhores capturas do dia de todas as contas juntas. Clique numa captura para ver os status, os IVs, a Nota, a potência e a qualidade.'],
    ['📺 Lives em todas as contas', 'Cada conta logada na Twitch ou na Kick ganha pontos nas próprias lives. O 📌 adiciona o streamer da live que você está vendo e a mantém aberta, os streamers do jogo no ar aparecem no painel e o ⛶ abre a live grande dentro do app (Esc volta). Se você marcar no menu do ⚡, o app também segue sozinho os streamers da lista.'],
    ['📡 Radar por potência', 'Escolha só as potências que quiser, como P3 e P4, na lista, nos avisos e no favoritar.'],
    ['🔧 Mais estável', 'A Beast Ball que acaba no meio do andar da Torre volta na hora para as bolas normais, a live que fica parada é aberta de novo sozinha e as lives da Twitch não carregam mais os quadros invisíveis de rastreio de anúncio.']
  ] },
  { versao: '1.5.1', data: '17/12/2026', itens: [
    ['👀 Vistos e capturas de hoje no Início', 'Cada treinador mostra os shinies que apareceram para ele hoje e quantos pegou, e as melhores capturas do dia com a nota de cada uma.'],
    ['🔴 Beast Ball volta para a Ultra Ball', 'Na Torre, quando você captura os pokémon que faltavam do andar, o app volta para as bolas normais na hora, sem esperar você sair do andar.'],
    ['🚫 Bloquear live', 'O 🚫 de cada live da barra fecha a live e a ferramenta não abre mais nem gasta pontos nela. Para desbloquear, use o menu do ⚡.'],
    ['📈 Pontos de hoje certos', 'Os pontos da Twitch e da Kick no Início não zeram mais quando você gasta pontos ou reabre o app.'],
    ['🛡 Mais seguro', 'O PokeMulti agora roda numa versão mais nova do Electron, com as correções de segurança do navegador.']
  ] },
  { versao: '1.5.0', data: '15/12/2026', itens: [
    ['🌐 Inglês e espanhol', 'O PokeMulti agora fala português, inglês e espanhol. Escolha no 🌐 da barra ou no menu do ícone da bandeja; as telas mudam na hora.'],
    ['🏠 Início novo', 'Uma tela no tema Pokémon: cada treinador com o pokémon em campo, a equipe, os shinies da conta, os shinies vistos e capturados, a Pokédex, os abates, o Top Catch e o PvP. Do lado, os shinies que estão saindo no servidor, ao vivo.'],
    ['🏟 PvP ranqueado nas Equipes', 'Em Equipes de torneio, a opção PvP ranqueado lê o seu ranking, as últimas lutas e quem mais vence você, e monta o melhor time contra times de verdade do ranqueado, do seu nível e do topo.'],
    ['🔴 Beast Ball na Torre', 'No andar da Torre com um pokémon que não aparece em nenhuma hunt liberada para o seu nível (e que falta no Top Catch da semana), o app liga só a Beast Ball, e volta as bolas de antes quando você sai do andar.'],
    ['🎯 Prey na Melhor hunt', 'A Melhor hunt conta as cartelas completas da Prey de hoje: Dano, Defensivo e Spawn na espécie da cartela mudam a conta das hunts onde ela aparece.'],
    ['🔁 Volta sozinha para a hunt', 'Depois de um boss, da Torre ou de morrer, a conta que ficar 10 minutos parada na cidade vai sozinha para a Melhor hunt, se você marcar.'],
    ['📦 Daily Reward da Kick', 'O ⚡ da barra de lives resgata sozinho a caixa do dia da Kick quando ela fica pronta, em cada conta logada na Kick. Não gasta pontos.']
  ] },
  { versao: '1.4.4', data: '11/12/2026', itens: [
    ['⭐ Plano novo', 'Sem o Premium, o PokeMulti abre a Conta 1 com todas as ferramentas, sem nenhuma desligada. O Premium libera as 4 contas ao mesmo tempo, com as ferramentas em cada uma.'],
    ['🏠 Início', 'Uma tela com o resumo de tudo: cada conta (nível, onde está, saldos e abates de hoje), as lives e os pontos do dia, e quanto do PC o app está usando. Tem dois jeitos de ver, em cartões ou em lista, e as ferramentas ficam na lateral.'],
    ['🔔 Avisos no Discord', 'Shiny das suas contas, mensagens privadas, compras do Sniper, voto liberado, conta que caiu e o que mais você escolher, no canal do Discord que você quiser. Chega no celular.'],
    ['📈 Previsão de nível', 'Em que nível o treinador e o pokémon em campo vão estar daqui a algumas horas, no ritmo da hunt de agora.'],
    ['🛒 Equipes só com o que está à venda', 'Em Equipes de torneio, o botão "Só à venda" monta a melhor equipe só com pokémon à venda agora no Mercado, com o preço de cada um, o total e o botão para abrir o anúncio no jogo.'],
    ['💰 Preços como 70M e 2B no Sniper', 'Os campos de preço do Sniper mostram e aceitam 70K, 70M, 700M e 2B, além do número inteiro.'],
    ['📖 Pokédex na Melhor hunt', 'Clique no nome do seu pokémon ou de uma hunt para abrir a ficha da espécie na Pokédex do próprio jogo.'],
    ['📺 Kick mais leve e com recompensas', 'As lives da Kick abrem na qualidade mais baixa, e o ⚡ da barra de lives pode resgatar sozinho os bônus do canal oficial (shiny, captura, XP) com os pontos da Kick.']
  ] },
  { versao: '1.4.3', data: '08/12/2026', itens: [
    ['🎟 Passe de Batalha automático', 'Na janela 🛒 Reposição, cada conta ganha a caixa "Resgatar o Passe de Batalha do dia sozinho". Marcada, o app resgata o dia logo depois da meia-noite e a sequência não zera. Só o resgate: ele não compra o Premium do passe.'],
    ['🗳 Voto em um clique, de verdade', 'Quando o voto de uma conta libera, a janela do IdleHub dela aparece sozinha na frente, já carregada. É só clicar em votar; depois, a próxima conta aparece.'],
    ['⚔ Campeonatos oficiais nas Equipes', 'Em "Torneios que já acabaram" aparecem também o Amador e o Mundial. Enquanto os replays estiverem abertos no jogo, o app guarda os times e as lutas para comparar com a sua equipe.']
  ] },
  { versao: '1.4.2', data: '05/12/2026', itens: [
    ['🗡 Abates', 'Painel novo: quantos pokémon cada conta derrotou hoje, na semana e no mês, com um gráfico dos últimos 30 dias e as espécies que mais derrotou. O número vem da Pokédex do jogo e começa a contar a partir de hoje.'],
    ['📡 Etiquetas do Radar sem piscar', 'A etiqueta de cada card do Mercado agora fica dentro do card, logo abaixo das marcas do pokémon, com o veredito e o valor de mercado. Ela não some mais quando o jogo redesenha a lista, e os anúncios não ficam presos em "avaliando".'],
    ['✨ Monitor de Shiny em abas', 'Últimos, Jogadores e Pokémon: veja quem capturou e quais pokémon cada jogador pegou, ou quem já pegou cada espécie.'],
    ['🏆 Top Catch até onde o seu nível alcança', 'A Caça do Top Catch mostra quantas espécies da semana o nível da conta consegue pegar e, se você marcar, leva a conta para a Melhor hunt quando a caça acaba.']
  ] },
  { versao: '1.4.1', data: '04/12/2026', itens: [
    ['🔧 Melhor hunt e Pokédex de volta', 'A atualização 1.519 do jogo tirou dois arquivos que o app lia para montar o catálogo de espécies, e a Melhor hunt ficava parada em "Esperando o catálogo de espécies". Agora o app acompanha o jogo novo.'],
    ['🔋 Economia do jogo nas contas escondidas', 'Com o 🍃 Ultra leve ligado, a conta que sai da tela liga a economia de bateria ULTRA do próprio jogo, e desliga quando você volta para ela. A caçada continua igual e o PC trabalha menos.'],
    ['🎯 Aviso da Prey diária', 'Avisa no Windows quando o dia novo da Prey abre e alguma conta ainda não fez a roletada grátis ou não escolheu o pokémon, e de novo uma hora antes das 18:00.'],
    ['📈 Pedras fora do Monitor de Preços', 'Como as pedras não podem mais ser revendidas, o Monitor de Preços pode tirá-las da lista e dos avisos (⚙ Configurar → não monitorar pedras). Os fragmentos continuam.']
  ] },
  { versao: '1.4.0', data: '03/12/2026', itens: [
    ['🗼 Painel da Torre', 'Os chefes da Torre Eterna, até onde cada conta aguenta, o ganho esperado e um aviso antes das 18h. Durante a subida, o app não troca a conta de hunt.'],
    ['⚔ Equipes de torneio', 'Lê as regras do torneio e recomenda a equipe e a posição de cada pokémon: com os que você já tem ou a melhor possível. Pode comparar com times reais de torneios já encerrados. As porcentagens são estimativas, para comparar equipes entre si.'],
    ['🎯 Sorteio escondido no Sniper', 'O Sniper pode esconder a janela do sorteio dos pedidos dele e avisa quando você ganha.'],
    ['📡 Radar com passivas e favoritos', 'Selo, filtro e preços das passivas do PvP, e a opção de favoritar sozinho os anúncios ÓTIMO ou EXCEPCIONAL.'],
    ['✨ Fichas guardadas no Monitor de Shiny', 'A ficha de cada shiny é guardada logo depois da captura e continua visível se ele for vendido, solto ou trocado.'],
    ['🔧 Correções', 'O "Ir" da Melhor hunt não fica mais preso depois que você sai da hunt pelo jogo. O Shield do Novato usa a mediana do servidor. Ajustes para o jogo 1.512.']
  ] },
  { versao: '1.3.9', data: '26/11/2026', itens: [
    ['✨ Monitor de Shiny', 'Todo shiny capturado no jogo (e os chocados de ovo), anunciado no chat: quem pegou, qual e quando, com os que mais saem e quem mais captura. Clique num para ver a ficha dele (nível, Nota, potência, qualidade e IVs). Pode avisar no Windows quando sair o shiny que você escolher.'],
    ['🗺 Melhor hunt com o Shield do Novato', 'No dia sazonal, quem está com o Shield do Novato não enfrenta os selvagens do tipo mais fortes, e a Melhor hunt agora conta isso.'],
    ['📡 Radar sem Outland', 'A opção "Sem Outland" tira os pokémon de Outland da lista do Radar, dos avisos e das etiquetas no Mercado do jogo.']
  ] },
  { versao: '1.3.8', data: '23/11/2026', itens: [
    ['📡 Radar do Mercado', 'Cada anúncio de pokémon no Mercado avaliado pelas vendas reais: de CARO a EXCEPCIONAL, quanto está abaixo do mercado e o lucro já sem a taxa. Põe uma etiqueta em cada card do Mercado do jogo e avisa quando aparece uma oportunidade.'],
    ['🗺 Ir para a hunt', 'Na Melhor hunt, o botão "Ir" de cada linha leva a conta para aquela hunt. Se ela estiver em batalha, o app espera a luta acabar.'],
    ['🗳 Voto em 1 clique', 'Quando o voto libera, a janela de cada conta já fica carregada. Um aviso só para todas as contas: você vota, a janela fecha sozinha e abre a da próxima.'],
    ['📺 Live da Kick parada', 'Uma live da Kick que fica 20 minutos sem dar ponto é recarregada; se continuar parada, o app troca por outra.']
  ] },
  { versao: '1.3.7', data: '20/11/2026', itens: [
    ['💠 Premium pago em cripto', 'Na tela do Premium, a aba "Pagar com cripto (USDT)" aceita USDT na rede Solana, em 30 dias ou permanente. Pela Phantom ou pela Solflare é só escanear o QR; de corretora, envie o valor exato. O app confere sozinho e liga o Premium em segundos, sem precisar mandar comprovante. Pagou e fechou o app? Ele confere de novo ao abrir.']
  ] },
  { versao: '1.3.6', data: '20/11/2026', itens: [
    ['❓ Ajuda', 'Esta janela: o tutorial de todas as ferramentas, as novidades de cada versão (abrem sozinhas quando o app atualiza) e o botão "Verificar atualizações".'],
    ['🏆 Caça do Top Catch', 'Numa conta, vai de hunt em hunt atrás das espécies que ainda faltam no Top Catch da semana. Só troca de hunt com a trava do combate livre e pula a hunt onde o pokémon cai. Quem captura é o próprio jogo, pelo "Lançar sem parar" do VIP.'],
    ['🎨 Temas', 'Muda as cores do jogo em cada conta: Grafite, Azul noite, Verde floresta, Roxo, Cobre ou as suas 3 cores. "Uma cor por conta" ajuda a saber de relance em qual conta você está.'],
    ['🧟 Vigia de sessão zumbi', 'A conta conectada e numa hunt que fica 5 minutos sem receber o combate é recarregada sozinha.'],
    ['🎯 Teto de gasto por dia no Sniper', 'Em cada conta, um limite de coins e de gemas por dia. A janela do Sniper mostra quanto já foi gasto hoje.']
  ] },
  { versao: '1.3.5', data: '20/11/2026', itens: [
    ['Abrir junto com o Windows', 'Clique com o botão direito no ícone do PokeMulti, perto do relógio, e marque "Abrir junto com o Windows".']
  ] },
  { versao: '1.3.4', data: '18/11/2026', itens: [
    ['🗳 Voto em cada conta', 'O voto do IdleHub abre numa janela do app, com o login de cada conta (Google ou Discord), para votar em contas separadas.']
  ] },
  { versao: '1.3.3', data: '18/11/2026', itens: [
    ['⬆ Atualização pelo app', 'O botão "Nova versão" baixa, confere a assinatura, instala e abre o app de novo sozinho. Seus logins e ajustes continuam guardados.']
  ] },
  { versao: '1.3.2', data: '18/11/2026', itens: [
    ['🗳 Voto pelo IdleHub', 'O aviso de voto voltou a funcionar depois que o jogo trocou o TopIdle pelo IdleHub.'],
    ['🔧 Vigia do jogo que não abre', 'A conta presa na tela de abertura do jogo por 1 minuto é recarregada; da 2ª vez em diante, limpando o cache.']
  ] },
  { versao: '1.3.1', data: '16/11/2026', itens: [
    ['Bandeja do Windows', 'Minimizar e o X deixam o PokeMulti rodando perto do relógio, com as contas abertas. Clique no ícone para voltar; "Sair do PokeMulti" fecha de verdade.']
  ] }
];

