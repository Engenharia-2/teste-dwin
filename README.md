# Simulador do megohmetro — demonstração de ensaio

Objetivo: validar a interface DWIN e demonstrar um isolamento genérico, saudável ou com falha. Os parâmetros elétricos e a avaliação são ilustrativos; não representam calibração, limite normativo ou hardware energizado.

## Iniciar

Node.js 22 ou superior. Dentro de `teste-dwin`, executar `npm start` no CMD ou PowerShell. Abrir http://127.0.0.1:3000. Manter o terminal aberto; Ctrl+C encerra. Antes de iniciar outra instância, encerrar a anterior (EADDRINUSE significa porta web ocupada).

O `.env` é carregado automaticamente: `DWIN_PORT=COM8`, `PORT=3000`, `TZ_SIMULATOR=America/Sao_Paulo`. Alterar a porta nesse arquivo e reiniciar. Variáveis já definidas no terminal prevalecem; abrir terminal novo descarta configurações temporárias. Fechar outros scripts que usem COM8. Serial 115200,8N1. Horário enviado como HH:mm.

`npm run demo` força execução sem abrir serial. A web oferece um formulário para aplicar entradas/modo/DAR-PI/DD nesse modo; essa API é proibida quando conectado à serial. O cenário saudável/falho é selecionável na web antes do Start. Não há persistência de parâmetros nem arquivos de ensaio. O histórico permanece em memória até novo Start/reinício.

## Mudança necessária na DWIN antes desta versão

Trocar os quatro resultados numéricos DAR/PI/DD/CAP por **Text Display**, pois agora recebem `Aguardando`, `Indisponivel`, números e unidades. Preservar os VPs/SPs:

| Resultado | VP hex | SP hex | Text Length |
|---|---|---|---|
| DAR | 2050 | 8030 | 24 bytes |
| PI | 2060 | 8020 | 24 bytes |
| DD | 2070 | 8010 | 24 bytes |
| CAP | 2080 | 8000 | 24 bytes |

Encoding=02 GBK; FONT0_ID=0, Avenir ASCII e matriz já validada. Não usar Unicode nesses quatro outputs sem adaptação da codificação no servidor. Deixar um único componente por resultado, sem Data Variable antigo sobreposto. Os rótulos Unicode continuam separados: DAR VP2130/SP8040, PI VP2140/SP8050, DD VP2150/SP8060, CAP VP2160/SP8070. Não é preciso alterar os rótulos.

Status VP1000: Text Length16 bytes, suficiente para `Descarregando`. Horário VP1010:8 bytes. Demais medições: Text Display GBK24 bytes (resistência VP2000, tensão2020, restante2030,corrente2040). Progress Bar2010: WORD, range0..100. Textos em ASCII: MOhm,uA,uF,C. Terminador/preenchimento FF. Os endereços e reservas completos estão em `../docs/MAPA-VP.md`.

Gerar/transferir o projeto DGUS e reiniciar a tela após mudar componentes. Os binários DGUS não são alterados automaticamente pelo simulador. Ao ligar, valores iniciais podem aparecer antes do primeiro comando do controlador.

## Entradas e botões

Entradas ASCII Text Input, Re-input, auto-upload habilitado, Upload Value as typing desmarcado, confirmação00F1. Text Length do input5 WORDs; display24 bytes GBK. Tensão1020,tempo1030,temperatura1040. Ativar também auto-upload global. Fonte ASCII de entrada deve usar dimensões válidas para a biblioteca0. O servidor devolve a unidade uma vez por entrada, sem reescrever durante digitação.

| Entrada | Regra |
|---|---|
| Tensão | Volts inteiros de 500 a 10000 |
| Tempo | Inteiro; 5–10s sem DAR/PI; 600s para executar DAR e PI juntos |
| Temperatura | Número finito com até duas casas; aceita ponto/vírgula; apenas registro |

O input aceita 5..600s, mas Start valida a combinação com DAR/PI. Não altera a duração automaticamente. Modos/parâmetros/cenário ficam bloqueados desde Start até terminar descarga. Tentativa de toque/edição é rejeitada e o controlador reapresenta o valor anterior; isso não desabilita fisicamente a região do teclado.

| Controle de toque | VP evento hex | Key Value hex | Estado visual |
|---|---|---|---|
| Constante | 3010 | 0001 | VP3000=1 |
| Rampa | 3010 | 0002 | VP3000=2 |
| Degraus | 3010 | 0003 | VP3000=3 |
| DAR/PI | 4070 | 0001 | VP4050=0/1 |
| DD | 4070 | 0002 | VP4060=0/1 |
| Salvar (opcional para esta etapa) | 4000 | 0001 | Confirmação na web |

Return Key Code, WORD inteira, auto-upload, No page switching, No button effect, Hold Time0. Remover ações locais antigas que escrevam seleção visual ou cor. Três ícones laterais continuam VP3000, intervalos exclusivos1/2/3. Círculos: SPFFFF,Vmin=Vmax1,IconMin=IconMax8,biblioteca48;0 deixa o círculo vazio do fundo. O controlador reapresenta estados e visibilidade no ciclo periódico. DAR/PI e DD independentes, alternáveis também durante ensaio/descarga. Se qualquer um ativo: oito componentes visíveis; ambos inativos: oito ocultos. Ocultação escreve FF00 em SP+0, restauração escreve VP original (não altera conteúdo do dado).

## Sequências temporais

- Constante: subida linear0→alvo em5s (`Carregando`); mantém alvo pelo tempo informado (`Em teste`). O contador de manutenção só começa a cair ao atingir alvo.
- Rampa: subida linear0→alvo em5s (`Em rampa`), seguida de manutenção pelo tempo informado. Contador mostra total restante dessas fases. Com as respostas escolhidas, o perfil de tensão é igual ao Constante; não se inventou outra velocidade.
- Degraus: três patamares de1/3,2/3,3/3 da tensão alvo, repartindo igualmente o tempo total informado. Mudanças instantâneas na tensão comandada, com transitório finito de corrente. Sem indicação adicional de número do degrau na DWIN.
- DD selecionado: após o perfil principal, sequência própria de5s no alvo (`Carga DD`) seguida de descarga fixa de3s. O índice é calculado no residual aos3s e é **somente demonstrativo**, não o DD padronizado de60s. Desmarcar DD antes da descarga remove a necessidade de continuar sua carga; marcar somente durante descarga não inventa uma carga DD anterior.
- Todos os ensaios descarregam por3s. Stop e perda de comunicação iniciam descarga antecipada; novo Start fica bloqueado até concluir. Durante descarga, tensão residual e corrente de sentido negativo caem; resistência fica congelada.
- Ao concluir a descarga, campos voltam a apresentar a última leitura do ensaio, conforme solicitado. Residual físico simulado zero fica separado na web e no histórico. Status final: Aprovado/Reprovado; Stop:Cancelado; comunicação perdida:Falha serial.

Tempo usa relógio monotônico e amostragem determinística de100ms. Publicação serial/web aproximadamente250ms. Atraso de atualização não salta amostras nem estende o tempo calculado. Sem aceleração temporal.

## Modelo e resultados

Modelo em `src/simulator/measurement.js`, constantes em `settings.js`. Isolamento genérico: fuga resistiva de600MOhm + absorção exponencial com escala120MOhm/constante100s + corrente capacitiva C*dV/dt e transitórios nos degraus. Capacitância fixa0,01uF, pequenas oscilações determinísticas0,4%. Resistência aparente=V/I, normalmente centenas de MOhm após carga. Temperatura não corrige o modelo.

Cenário falho reduz resistência de fuga para0,8MOhm na metade da manutenção ou entrada no3º degrau. Ao ultrapassar1000uA(1mA), interrompe aplicação, descarrega e reprova. Sem sobrecorrente, aprovação demonstrativa exige resistência final>=100MOhm. Isso é uma regra explícita de demonstração; não depende de normas nem dos equipamentos antigos, cujos dados não estão disponíveis.

Barra fixa0..1000MOhm; valor0..100 proporcional à resistência, limitada na escala. Formatação no máximo2 casas decimais; corrente fixa uA, tempo em segundos. Nenhuma troca automática para GOhm/nA.

DAR=R60/R30 e PI=R600/R60, sem aceleração. Amostras desde a chegada ao alvo no Constante/Rampa e desde Start no Degraus. Em Degraus, razões entre níveis diferentes são ilustrativas e não uma interpretação normativa de PI. Start com DAR/PI ativo exige600s. Ambos são habilitados pelo mesmo botão. Enquanto faltam amostras: Aguardando; ao terminar sem amostras: Indisponivel. É possível ligar o botão num ensaio curto em execução, mas isso não muda o prazo nem cria os resultados. CAP aparece com qualquer um dos dois botões ativo. DD pode coexistir com DAR/PI em qualquer modo.

Referências conceituais: [Megger — correntes e resistência](https://www.megger.com/en/blog/Oct-2024/IRTblog2), [Hioki — intervalos DAR/PI](https://www.hioki.com/us-en/support/faq/detail/id_n1252407). Tempos curtos DD, valores elétricos e classificação são escolhas demonstrativas deste projeto.

## Comunicação e histórico

Fechamento/erro de porta, falha de escrita ou3s sem resposta durante ensaio iniciam descarga local. O watchdog exige retorno da DWIN (ACKs dos comandos já existentes ou uploads); se ACK estiver desabilitado, configurar retorno para não produzir falso corte. USB conectado sozinho não comprova resposta do display. A tela desconectada não recebe a descarga; a web mantém a evolução local. Reiniciar processo após restabelecer cabo/porta.

Histórico completo de resistência/tensão/corrente está em `/api/history` e nos três gráficos da web, com eixos separados. O último ponto mostra residual zero, enquanto os displays finais retêm a leitura anterior. Novo Start substitui histórico; Salvar somente confirma visualmente, sem criar arquivo.

## Gráfico na DWIN — página 02

O botão Gráfico envia VP hex4010/Key Value hex4010. O controlador limpa apenas o canal3 (sistema0307=0), envia o histórico de resistência pelo comando84/máscara08 e abre a página02 pelo sistema0084. O botão Voltar envia VP hex4080/Key Value0001 e o controlador abre a página00. Ambos são Return Key Code, WORD inteira, Data auto-uploading marcado, No page switching marcado, No button effect, Hold Time0. Não usar navegação local sobreposta. Os campos e o Curve Display devem estar gerados/transferidos à DWIN.

Curve Display: canal3, X44/Y145/W936/H315, Y_Central302, VD_Central500, MUL_Y80 decimal, Space of Axis X1, direção direita→esquerda, Width of Curve1, line/single color, SPFFFF. Reservar2800–2FFF exclusivamente para o canal3. Não executar o antigo `teste-grafico.js`, que usa canal0 e conflita com os inputs atuais.

Ao abrir, a curva é uma captura do histórico naquele instante; não há atualização contínua na página02 nesta etapa. Mostra somente resistência, escala0..1000MOhm e936 pontos igualmente distribuídos horizontalmente. Ensaios curtos são interpolados no tempo; longos usam pares mínimo/máximo em468 intervalos temporais para preservar extremos. Resistência indefinida desenha zero; fora da escala é limitada apenas no gráfico. Amostras originais permanecem intactas na API/web. A duração é o intervalo do primeiro ao último registro, incluindo carga/descarga; não depende da velocidade de transmissão. O background atual não ganha eixos/legendas dinâmicos. Página sem histórico abre vazia.

Teste físico: reinicie `npm start`, execute ensaio curto e aguarde finalizar, toque Gráfico, confira curva e toque Voltar. Na web, expanda Diagnóstico de comunicação: mostra página solicitada, envio dos comandos, pontos e intervalo em segundos. Sem evento recebido, conferir VP/Key Value/auto-upload do botão; com comandos enviados e página incorreta, conferir IDs/transferência DGUS; página correta sem curva, conferir canal/escala do componente. Reabrir reapresenta o histórico atual sem somar ao anterior. Envio validado pelo software não comprova renderização física.

## Resumo do ensaio no gráfico

Ao tocar Gráfico(4010/4010), simulador captura curva e resumo no mesmo instante. Envia o resumo em Text Display VP hex5400,240bytes, antes de abrir página02. Apresenta8linhas: resultado, modo realizado, R finalMOhm, tensão finalV, corrente finaluA, tempo configurados,tempo total registradose temperaturaC. Dados de configuração são os copiados noStart; R/V/I correspondem à mesma leitura anterior à descarga. Na fase de aplicação ainda ativa, usa última leitura disponível. Total inclui carga/DD/descarga e corresponde ao intervalo do gráfico. Sem histórico: Sem ensaio; com ensaio/descarga em andamento: Resultado parcial. Resistência ausente: -- MOhm. Sem índices adicionais nesta primeira versão.

Configurar página02: Text Display5400,SPFFFF,Text Length240 decimal,GBK02,FONT0_ID0,FONT1_ID0,X/Y Lattice40/40,Adjustment Character Spacing marcado,alinhamento esquerda/superior,intervalos0,corFFFF. Área de referência520x330px para8linhas; adequar espaço no layout sem sobrepor a curva. Não reduzir largura da curva sem ajustar projeção correspondente no simulador. Reserva5400–547F exclusiva. CRLF0D0A entre linhas; texto até238bytes, terminador/preenchimentoFF completa240bytes.

Resumo permanece congelado junto da curva, mesmo que novas entradas sejam digitadas; reabrir atualiza ambos. Se falhar a escrita, comando de abertura não é enviado e web informa falha. Diagnóstico de comunicação mostra o texto solicitado e a confirmação de envio da operação. Não confirma exibição física. Testar reiniciando npm start, executando ensaio e abrindo gráfico; conferir também Cancelado após Stop e ausência de dados. Não é necessário novo VP/evento para abrir.

## QR Code paginado — configurar e testar

Implementado no controlador: captura do histórico ao abrir QR, seleção de leituras reais a cada1s (mais primeira/última), compactação MG2, divisão em até450bytes por código e indicador Parte X de Y. Histórico completo de100ms permanece intacto. Cada abertura recebe ID novo; setas percorrem aquela captura fixa, mesmo se o ensaio continuar. Sem histórico: QR vazio/Sem ensaio. Flechas param nos extremos. Celular mostra texto compactado de cada parte; decodificador Node incluído para recuperar os pontos.

Formato `MG2|<id16hex>|<parte>/<total>|<hash8hex>|<fragmentoBase64>`. Unidades e ordem fixas por versão: tempo(s),corrente(uA),tensão(V). Corrente negativa na descarga preservada. Primeiro arredonda às mesmas duas casas do MG1 e converte para inteiros multiplicando por100. Codifica diferenças sucessivas de cada coluna via ZigZag/varint, comprime o conjunto inteiro com DEFLATE raw nível9 e converte para Base64. Só então divide entre os códigos. Não reduz a frequência de pontos em relação à exportação anterior. Espaço final opcional alinha terminadorWORD e é ignorado na importação. Não inclui resistência nem parâmetros gerais. Diagnóstico web/API reception.qr mostra formato, conteúdo, bytes, contagens e tamanhos antes/depois de compressão.

Cabeçalho: ID aleatório64bits (16hex), índice1..N e total, hash primeiros8hex do SHA256 dos bytes comprimidos completos (igual em todas as partes). A versão define unidades/escalas, evitando repetição textual. O binário começa pelo número de pontos em varint unsigned LEB128; seguem três deltas por ponto (T,I,V), anteriores iniciais0. Inteiros são round(Number(valor.toFixed(2))*100). ZigZag mapeia d>=0 em2*d e d<0 em-2*d-1; varint armazena7bits por byte, menos significativos primeiro, com bit7 de continuação. Limite450bytes inclui cabeçalho e espaço de alinhamento, excluindo terminadorFFFF. Um fragmento isolado não é descomprimível: é preciso reunir todos, ordenar e concatenar a Base64.

Para recuperar: copie cada QR escaneado para uma linha de um TXT, sem quebrar a mesma parte em várias linhas. Execute, dentro de teste-dwin:

```powershell
npm run decode-qr -- 'C:\caminho\partes.txt'
```

O JSON retorna format,id,units e points, com seconds,currentUA,voltageV. Aceita ordem de leitura arbitrária e repetição idêntica; rejeita partes faltantes, capturas misturadas, duplicatas conflitantes e corrupção. Confere Base64/hash, descomprime e reverte varints/ZigZag/deltas/escalas. Não aceita MG1. Pode ler stdin com argumento -. Não há aplicativo mobile de coleta automática nesta etapa.

Medição local com5000V,600s,DAR/PIativo,DDdesligado,saudável: Constante/Rampa609pontos→2468bytesbinários→469comprimidos→628Base64→2QRs(696bytes com cabeçalhos/alinhamento), antes23QRs. Degraus604pontos→2447binários→372comprimidos→496Base64→2QRs(564bytes transmitidos), antes25QRs. Quantidade depende dos dados; resultados ruidosos podem exigir mais códigos. Reconstrução conferida contra todos os pontos selecionados já arredondados às duas casas.

1. Página03, componente QR Code: VP hex5200, SPFFFF, Unit_Pixels3. Se existir Fix_Mode, usar1 (formato fixo73x73). Tamanho resultante219x219px. Sugestão para o fundo03.png atual: X402,Y150; manter margem branca12px em cada lado (área branca243x243, aproximadamenteX390,Y138). Garantir contraste e margem livre; o retângulo azul do fundo atual não substitui a margem branca. Se sua versão mostrar W/H, reservar pelo menos219x219 sem recortar. Não configurar fontes/Unicode no QR.
2. Criar Text Display para posição: VP hex5320, SPFFFF, Text Length32bytes, Encoding02 GBK, FONT0 e X/Y Lattice da fonte ASCII já funcional; cor branca se ficar no fundo azul. Área suficiente para Parte 12 de 34, por exemplo. Não usar input nesse indicador. Inicial vazio ou Sem ensaio.
3. Botões Return Key Code (VP/Key Value hex): abrir QR4020/4020, anterior4090/0001, seguinte4090/0002, voltar principal4090/0003. Todos WORD inteira, Data auto-uploading, No page switching, No button effect, Hold Time0. Remover ações locais sobrepostas. Botão gráfico do footer pode usar o evento existente4010/4010 para abrir página02.
4. Não reutilizar região5200–530F para outro VP/SP, mesmo que a última parte seja curta. Indicador reserva5320–532F; evento4090 umaWORD. O controlador transmite452bytes para conteúdo incluindo terminador/preenchimento, em vários frames82 pela mesma fila dos displays.
5. Para configuração inicial, gerar arquivos DGUS e transferir para tela. Atualização MG1→MG2 não altera VP/componentes: basta reiniciar servidor com Ctrl+C e npm start; atualizar web. Ensaiar e tocar QR; conferir Parte1deN e escanear. Navegar pelas flechas: ID deve permanecer, índice deve mudar; limites não circulam. Voltar deve abrir00. Reabrir captura histórico atual e começa na parte1. Ensaio curto normalmente cabe em apenas um código; para testar múltiplas partes, executar600s com DAR/PI até o final. Conferir diagnóstico web quando não houver evento ou envio falhar.

Referência técnica: [DWIN T5L DGUS II, seção7.24](https://forums.dwin-global.com/wp-content/uploads/2023/09/T5L_DGUSII-Application-Development-Guide-2022331.pdf). O componente suporta até458bytes, terminador0000/FFFF, Unit_Pixels1..7 e formato73x73 fixo quando disponível. A nossa limitação450bytes é uma escolha do contrato. Renderização, apagamento do QR vazio e leitura pelo celular precisam de validação física.

## Roteiro curto sugerido

1. Migrar quatro resultados para Text Display, transferir DGUS, iniciar servidor e atualizar web.
2. Definir5000V,10s,25C; DAR/PI e DD desligados; cenário saudável.
3. Constante: observar5s de carga,10s de manutenção,3s de descarga e Aprovado. Repetir em Rampa; depois Degraus(10s totais+3s descarga).
4. Escolher cenário falho, repetir e observar fuga/descarga/Reprovado.
5. Ativar DD e cenário saudável; demonstrar carga DD e índice ilustrativo no final. DAR/PI desligado para sessão curta.
6. Para DAR/PI real: ativar botão, configurar600s e aguardar os pontos de30/60/600s. Pode deixar DD junto, sem acelerar.
7. Testar Stop, tentativa de Start durante descarga, bloqueio de entradas/modos e desconexão serial. Conferir oito campos ocultos quando os dois botões estiverem desligados.

`npm test` verifica perfis, fases, integração HTTP/serial substituta, fragmentação, unidades, bloqueios, histórico, diagnóstico e visibilidade sem abrir COM8. Validação física permanece necessária. As configurações binárias DGUS são mantidas no editor pelo usuário.
