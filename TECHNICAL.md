# Stock Trend Predictor — Relatorio tecnico

Documento tecnico do projeto: o que foi implementado, por que cada decisao foi tomada, o que foi
verificado e o que ficou mapeado como melhoria. Complementa o [README](README.md), que cobre
apenas como rodar e as decisoes principais.

- Data: 2026-09-17
- Backend: Java 21 / Spring Boot 3.3.4 / Maven
- Frontend: Angular 22 (standalone + signals) / Chart.js 4
- Banco: H2 em arquivo (local), PostgreSQL 16 (compose)

---

## 1. Auditoria contra o escopo original

### 1.1 Atendido na primeira entrega

| Requisito                                              | Situacao |
| ------------------------------------------------------ | -------- |
| Java 21 + Spring Boot 3 (Web, Data JPA)                | OK       |
| H2 em dev (alternativa permitida ao Postgres)          | OK       |
| Angular estavel recente + grafico (Chart.js)           | OK       |
| Build Maven                                            | OK       |
| Alpha Vantage com API key por variavel de ambiente     | OK       |
| Cache local dos dados OHLCV                            | OK       |
| API REST propria                                       | OK       |
| Abordagem de previsao justificada no README            | OK       |
| Backend em camadas (controller / service / repo / DTO) | OK       |
| Testes unitarios no service principal                  | OK       |
| README com arquitetura e justificativas                | OK       |
| Sem autenticacao (justificado)                         | OK       |

### 1.2 Lacunas encontradas

| # | Lacuna | Gravidade | Resolucao |
| - | ------ | --------- | --------- |
| 1 | **Docker Compose ausente.** Era item explicito de "Estrutura" (banco + backend + frontend); foi pulado com a justificativa de que H2 embutido nao tem o que orquestrar — justificativa razoavel, mas o requisito era explicito. | Alta | Implementado com Postgres real (secao 2.8) |
| 2 | **`spring-boot-starter-validation` no `pom.xml` sem nenhum uso.** Nenhum `@Valid`, nenhuma constraint. O `{ticker}` do path ia direto para a URL da API externa e para a query do banco, sem validacao — fronteira de confianca desprotegida. | Alta | `@Pattern` + `@Min`/`@Max` com handler 400 (secao 2.2) |
| 3 | **Cache nunca expirava.** `existsByTicker` significa "se ja vi esse ticker uma vez, nunca busco de novo": o grafico congelava no dia da primeira busca, para sempre. | Alta | Refresh incremental com guarda de tentativa diaria (secao 2.3) |
| 4 | **"Proximos N dias" nao existia.** O contrato pedia tendencia para os proximos N dias; a resposta nao tinha horizonte nenhum, so o cruzamento de medias. | Media | `?days=N` + projecao + `horizonDays` (secao 2.1) |
| 5 | **Frontend com um unico componente.** O escopo pedia "componentes separados por responsabilidade"; busca, grafico, card e estado estavam todos em `App`. | Media | 5 componentes (secao 2.5) |
| 6 | **Race no primeiro acesso a um ticker.** O frontend chamava `/history` e `/trend` em paralelo; ambos chamavam `getHistory()`, que buscava upstream e gravava. Duas requisicoes concorrentes = duas chamadas a API (de 25/dia) e risco de violar a constraint `(ticker, date)`. | Media | Endpoint unico + `synchronized` (secao 2.2) |
| 7 | **`confidence` arbitraria.** Era `min(100, abs(spreadPct) * 20)` — o fator 20 nao vinha de nada. | Media | R² do ajuste, com semantica documentada (secao 2.1) |
| 8 | **Projeto nao abria sem cadastro.** O README prometia que a chave `demo` retornava dados de `IBM`; a Alpha Vantage desativou isso e hoje responde so uma mensagem pedindo cadastro. Um clone novo mostrava tela de erro. | Alta | Dataset de exemplo embutido (secao 2.6) |
| 9 | **`frontend/.angular/` fora do `.gitignore`** (o `dist/` estava listado, o cache do Angular nao). | Baixa | `.gitignore` atualizado |
| 10 | **Comparacao multi-ticker** — era opcional no escopo original, nao entregue. | — | Implementado (secao 2.5) |

Verificacao da lacuna 8 — resposta real da Alpha Vantage para a chave publica `demo`:

    { "Information": "The **demo** API key is for demo purposes only.
       Please claim your free API key at (https://www.alphavantage.co/support/#api-key)..." }

---

## 2. O que foi implementado nesta rodada

### 2.1 Previsao: regressao linear com horizonte e R²

`TrendService` foi reescrito. Antes: cruzamento SMA 10 / SMA 30, confianca = spread x 20.
Agora: minimos quadrados sobre os fechamentos das ultimas 10 sessoes.

    y = intercept + slope * x,  x = 0..n-1
    projectedClose = intercept + slope * (n - 1 + horizonDays)
    changePct      = (projectedClose - lastClose) / lastClose * 100
    direction      = abs(changePct) < 1%  -> STABLE
                     changePct > 0        -> UP
                                          -> DOWN
    confidence     = R2 * 100 = cov(x,y)^2 / (var(x) * var(y)) * 100

Por que a troca:

- **O horizonte passou a ser real.** SMA crossover responde "o momentum aponta para cima", nao
  "em 5 dias". A reta ajustada extrapola para o dia `n-1+N`, entao `days` tem efeito matematico,
  nao decorativo.
- **A confianca passou a significar algo.** R² e a fracao da variacao dos precos recentes que uma
  reta explica. Uma subida limpa (`100+i`) da 100%; a mesma inclinacao com zigue-zague de ±15 da
  muito menos. Ha um teste exatamente para esse contraste. O Javadoc do `TrendResponse` deixa
  explicito que **nao** e probabilidade de acerto — a leitura errada mais provavel por quem
  consome a API.
- **Serie plana:** `var(y) = 0` deixa R² indefinido (0/0). O codigo retorna confianca 0, com o
  motivo comentado.
- **Historico curto:** menos de 2 pontos retorna `STABLE` com confianca 0 em vez de estourar
  `subList`.
- SMA 10 e SMA 30 continuam na resposta como contexto (aparecem no card), so nao decidem mais
  a direcao.

Por que nao ML nem microservico Python: com um ticker e algumas centenas de pontos diarios, um
modelo treinado fica subtreinado ou overfitted e responde a mesma pergunta direcional, sem
auditabilidade; e um segundo runtime cobraria Dockerfile, salto de rede e tratamento de
indisponibilidade sem nada em troca neste porte. O caminho de upgrade (ARIMA / LSTM, com
backtesting) esta registrado no Javadoc da classe.

### 2.2 API: endpoint unico e validacao de entrada

`GET /api/stocks/{ticker}?days=N` devolve `StockSnapshot { ticker, prices[], trend, backtest }`.

- **Dois endpoints viraram um.** O dashboard sempre precisa de historico e tendencia; separados,
  eram duas requisicoes paralelas competindo pelo mesmo cache vazio (lacuna 6). O backtest
  (secao 2.7) entrou no mesmo snapshot pelo mesmo motivo.
- **Validacao na fronteira:** `@Pattern("[A-Za-z0-9.-]{1,12}")` no ticker e `@Min(1) @Max(30)` em
  `days`, com `@Validated` na classe e `ConstraintViolationException -> 400` no
  `ApiExceptionHandler`. Isso fecha a lacuna 2 e passa a usar a dependencia de validation que
  estava no `pom.xml` sem funcao.
- `IllegalStateException -> 502` continua distinguindo "a fonte externa falhou" de "sua requisicao
  esta errada".
- `getHistory` e `synchronized`: serializa o povoamento do cache. Custo real (um lock global por
  instancia) aceito porque o gargalo aqui e a cota de 25 req/dia, nao concorrencia — anotado no
  codigo como ponto de upgrade caso deixe de ser verdade.

### 2.3 Cache com refresh incremental

`StockDataService.getHistory` agora decide em tres casos:

| Estado do cache                                   | Acao                                       |
| ------------------------------------------------- | ------------------------------------------ |
| vazio                                             | busca upstream e grava tudo                |
| fechamento mais recente e de ontem ou hoje        | serve do banco, sem rede                   |
| mais antigo que ontem e sem tentativa hoje        | busca e grava **so os dias posteriores**   |

Dois detalhes que nao sao obvios:

- **A guarda de "ja tentei hoje".** Sem ela, todo sabado, domingo e feriado gera uma requisicao por
  page load: o ultimo fechamento e de sexta, fica "velho" por dias e a condicao de refresh nunca
  deixa de ser satisfeita. Isso torraria a cota de 25/dia. O registro e um `ConcurrentHashMap` em
  memoria — some no restart, o que e aceitavel (pior caso: uma requisicao extra por ticker por
  boot) e esta marcado com `ponytail:` e o caminho de upgrade (mover para tabela).
- **Filtrar por data antes de gravar.** A Alpha Vantage devolve a serie inteira; regravar a
  sobreposicao violaria a constraint `(ticker, date)`. Ha teste com captor verificando que so o dia
  novo e persistido.

`findTopByTickerOrderByDateDesc` substituiu `existsByTicker` no repositorio.

### 2.4 Autenticacao

Escolha: **HTTP Basic, um usuario em memoria, stateless.**

O racional: nao existe dado por usuario neste app. O login nao protege informacao do usuario — ele
evita deixar a API e a cota upstream abertas para qualquer um. Tabela de usuarios, cadastro,
recuperacao de senha e refresh token seriam infraestrutura sem nada para proteger, exatamente o
tipo de "auth complexa sem justificativa" que o escopo pedia para evitar.

Backend (`SecurityConfig`):

- `InMemoryUserDetailsManager` com usuario e senha de variavel de ambiente (`{noop}`, credencial de
  demo — o comentario aponta bcrypt + tabela se virar real).
- CSRF desabilitado: Basic stateless nao usa cookie, nao ha sessao para forjar.
- `SessionCreationPolicy.STATELESS`.
- `authenticationEntryPoint` devolvendo 401 **sem** `WWW-Authenticate`. Sem isso, o navegador abre
  o proprio popup nativo de login em cima do formulario Angular.
- `GET /api/me` (`AuthController`) para o SPA validar a credencial no login sem gastar chamada
  upstream.

Frontend:

- `AuthService` guarda o base64 em `localStorage` e expoe `isLoggedIn` como `computed`; o shell
  troca entre `<app-login>` e `<app-dashboard>` reagindo a esse signal.
- `authInterceptor` injeta o header em toda requisicao que ainda nao tem um (a de login leva o seu
  proprio) e faz `logout()` em qualquer 401 — credencial revogada derruba a sessao na hora.
- Trade-off assumido e anotado no codigo: credencial em `localStorage` e replayavel. Para deploy
  publico o caminho e token de vida curta em memoria + refresh em cookie `HttpOnly`.

### 2.5 Frontend: componentes e comparacao multi-ticker

De um componente para cinco, separados por responsabilidade:

| Arquivo                      | Responsabilidade                                           |
| ---------------------------- | ---------------------------------------------------------- |
| `app.ts`                     | shell: header, logout, login ou dashboard                  |
| `login/login.ts`             | formulario e erro de credencial                            |
| `dashboard/dashboard.ts`     | tickers selecionados, horizonte, orquestracao das chamadas |
| `price-chart/price-chart.ts` | Chart.js, uma serie por ticker                             |
| `trend-card/trend-card.ts`   | apresentacao de uma tendencia                              |

Comparacao multi-ticker na mesma tela — tres problemas que nao aparecem com um ticker:

1. **Falha parcial.** `forkJoin` puro aborta tudo se um ticker falhar: um simbolo digitado errado
   apagaria os graficos que funcionaram. Cada requisicao faz `catchError(() => of(null))`, os nulos
   sao filtrados e os tickers que falharam sao listados por nome na mensagem de erro.
2. **Calendarios diferentes.** Tickers tem feriados e datas de listagem diferentes, entao nao
   existe um eixo X comum. O grafico usa a **uniao ordenada** de todas as datas e cada serie fica
   `null` onde nao tem fechamento, com `spanGaps: true`.
3. **Escala compartilhada.** Precos absolutos divergem muito entre tickers. Mantive um eixo unico:
   a forma continua comparavel e o usuario ve o preco real que buscou. Normalizar para base 100
   compararia melhor, mas esconderia o preco — esta na secao 4 como melhoria opcional.

Outros pontos: `input.required()` nos componentes de apresentacao (contrato explicito);
`PriceChart` renderiza dentro de um `effect()` que rastreia tanto os dados quanto o `viewChild` do
canvas, entao o primeiro render se resolve sozinho quando a view monta, e o chart anterior e
destruido em cada render e no `ngOnDestroy` (Chart.js vaza o canvas se nao destruir).

### 2.6 Dataset de exemplo (`DEMO`)

O ticker `DEMO` e servido de `backend/src/main/resources/sample-demo-series.csv` (120 dias
uteis, OHLCV), nunca da rede. E o ticker default do dashboard.

Motivo: com a chave `demo` morta (lacuna 8), um clone novo abria em erro — pessimo para o objetivo
de portfolio. Com isso, `docker compose up` mostra o dashboard funcionando de imediato, e qualquer
ticker real passa a funcionar ao configurar `ALPHAVANTAGE_API_KEY`.

Dados ficticios (random walk com semente fixa), por isso o simbolo ficticio: nenhum numero e
apresentado como preco real de uma empresa real. O refresh upstream e explicitamente pulado para
esse ticker.

### 2.7 Backtesting (avaliacao walk-forward)

`BacktestService` mede a regra de tendencia contra o proprio historico do ticker. Para cada dia
passado com janela de regressao cheia e desfecho conhecido:

    known      = fechamentos[0..t]                 (nada depois de t entra na conta)
    prediction = TrendService.calculate(known, N)
    realized   = classify((close[t+N] - close[t]) / close[t] * 100)
    hit        = prediction.direction == realized

Pontos de projeto:

- **Nenhum vazamento de futuro.** A previsao de cada dia usa uma `subList(0, t+1)` — so o que
  estava disponivel naquele dia. E o erro mais comum em backtest caseiro.
- **A mesma regra nos dois lados.** A classificacao (limiar de 1% -> `STABLE`) foi extraida para
  `TrendService.classify(changePct)` e e usada tanto para rotular a previsao quanto para rotular o
  movimento que aconteceu. Se os dois lados usassem limiares diferentes, o acerto seria ficcao.
- **`baselineAccuracy` e o numero que da sentido ao acerto.** E a frequencia do desfecho mais comum,
  ou seja o que "chutar sempre o mais provavel" teria acertado. Sem isso, "41% de acerto" nao diz
  nada: com tres classes pode ser bom ou pessimo. Com o baseline ao lado, a leitura e imediata — e
  a UI marca em vermelho e escreve explicitamente quando a regra **nao** supera o baseline. Preferi
  mostrar isso a esconder: um backtest que so sabe elogiar o proprio modelo nao vale nada.
- **`meanAbsoluteErrorPct`** mede a projecao em si (nao o rotulo): distancia media, em %, entre
  `projectedClose` e o fechamento real.
- **Recorte por direcao** (`byDirection`): acerto separado de UP, DOWN e STABLE. Revela o caso
  classico de uma regra que "acerta" so porque quase tudo virou STABLE.
- **Sem endpoint novo.** O backtest sai dentro do `StockSnapshot`, porque o card sempre quer os dois
  juntos, sao algumas dezenas de regressoes sobre dados que ja estao em memoria (mais barato que o
  round trip), e um segundo endpoint seria mais uma superficie para manter.
- `evaluated == 0` (historico curto) retorna zeros e lista vazia; a UI simplesmente omite o bloco.

Resultado real no dataset `DEMO` (que e um random walk, por construcao):

| Horizonte | Acerto | Baseline | Dias avaliados | Erro medio da projecao |
| --------- | ------ | -------- | -------------- | ---------------------- |
| 1 dia     | 50.91% | 55.45%   | 110            | 1.35%                  |
| 5 dias    | 41.51% | 38.68%   | 106            | 2.34%                  |
| 20 dias   | 43.96% | 58.24%   | 91             | 6.55%                  |

A leitura honesta: em serie sem estrutura a regra empata ou perde do chute, e o erro da projecao
cresce com o horizonte. Era exatamente o que tinha de acontecer — se aparecesse 80% de acerto num
random walk, havia bug no backtest. O mesmo instrumento aplicado a um ticker real passa a dizer algo
sobre o ticker, e da com que calibrar o limiar de 1% e a janela de 10 sessoes.

### 2.8 Docker Compose

Tres servicos:

- **db** — `postgres:16-alpine`, volume nomeado `pgdata`, `healthcheck` com `pg_isready`.
- **backend** — build multi-stage (Maven -> `eclipse-temurin:21-jre`), perfil `docker`,
  `depends_on: condition: service_healthy` (sem isso o Hibernate sobe antes do banco aceitar
  conexao), porta 8080 exposta para `curl`.
- **frontend** — build multi-stage (`node:22-alpine` -> `nginx:alpine`), porta 4200.

Decisoes:

- **Postgres no compose, H2 local.** O compose existia para orquestrar banco + backend + frontend;
  com H2 nao havia banco para orquestrar. Como so muda `application-docker.properties` (URL, driver,
  credenciais) e nenhuma linha de codigo JPA, ter os dois e barato e cada modo fica com o que e bom:
  local sem infra, compose com banco real.
- **Nginx faz proxy de `/api` para o backend**, espelhando o `proxy.conf.json` do `ng serve`. Com
  isso o SPA sempre fala com a propria origem e **CORS deixou de existir no projeto** —
  `WebConfig` e a propriedade `app.cors.allowed-origin` foram deletados. Menos codigo e menos uma
  configuracao para errar.
- `try_files $uri $uri/ /index.html` para o SPA.
- Camada de dependencias separada no Dockerfile do backend (`dependency:go-offline` antes de copiar
  `src`): mudanca de codigo nao re-resolve o repositorio Maven.
- `.dockerignore` em ambos (`target/`, `data/`, `node_modules/`, `.angular/`).
- Segredos por env com default de demo; `.env.example` versionado, `.env` no `.gitignore`.

---

## 3. Verificacao

### 3.1 Testes automatizados

    $ cd backend && mvn clean test
    Tests run: 19, Failures: 0, Errors: 0, Skipped: 0   (BUILD SUCCESS)

    $ cd frontend && npx ng test
    Test Files  2 passed (2)      Tests  6 passed (6)

Backend — `TrendServiceTest` (7): alta, baixa, estavel, projecao exata sobre o horizonte
(`100+i` por 30 dias, 5 dias a frente = 134.00), horizonte maior projeta mais longe, serie com
ruido tem confianca menor que serie limpa, historico insuficiente nao estoura.

Backend — `StockDataServiceTest` (5): busca upstream com cache vazio, serve do cache quando fresco,
grava so os dias faltantes (com `ArgumentCaptor`, porque `StockPrice` nao implementa `equals`), nao
repete a tentativa upstream no mesmo dia, e serve `DEMO` do CSV sem tocar a rede.

Backend — `BacktestServiceTest` (7): conta exata de dias avaliaveis (60 sessoes, janela 10,
horizonte 5 = 46), acerto 100% e erro 0% numa reta perfeita, baseline reportado, serie plana toda
`STABLE`, recorte por direcao somando o total avaliado, `evaluated == 0` em historico curto, e
acerto abaixo de 100% numa onda que uma reta nao consegue seguir.

Um teste meu falhou por premissa errada e vale registrar: eu assumi que um dente-de-serra
(100/130 alternando) enganaria a regra. Nao engana — uma alternancia de periodo 2 e perfeitamente
previsivel e o ajuste captura a virada, entao 100% ali e o comportamento **correto**. Troquei a
serie do teste por `100 + 10*sin(i)`, cujo periodo nao divide a janela, e deixei a explicacao no
comentario do teste.

Frontend — `dashboard.spec.ts` (4): requisita todos os tickers com o horizonte escolhido, mantem os
que funcionaram e nomeia os que falharam, ignora duplicata e input vazio, limpa o grafico ao remover
o ultimo ticker. Construido via `TestBed.runInInjectionContext(() => new Dashboard())` sem renderizar
o template: o `jsdom` nao implementa `canvas.getContext`, e o que importa no teste e a orquestracao.
`app.spec.ts` (2) cobre o shell.

### 3.2 Smoke test do stack completo

`docker compose up --build`, com o frontend em `:4200` e o backend em `:8080`:

| Cenario                                           | Esperado | Obtido                |
| ------------------------------------------------- | -------- | --------------------- |
| `GET /api/me` sem credencial                      | 401      | 401                   |
| `GET /api/me` com senha errada                    | 401      | 401                   |
| `GET /api/me` com `demo:demo`                     | 200      | `{"username":"demo"}` |
| `GET /api/stocks/A%20B%21` (ticker invalido)       | 400      | 400                   |
| `GET /api/stocks/IBM?days=99` (fora de 1..30)      | 400      | 400                   |
| `GET /` do nginx                                   | 200      | 200                   |
| `GET /api/me` atraves do nginx (proxy)             | 401      | 401                   |
| `GET /api/stocks/DEMO?days=5` via nginx, com auth  | dados    | 120 pontos, `UP`, R² 38.14%, projecao 91.54 |
| `GET /api/stocks/DEMO` com `days` 1, 5 e 20        | backtest | 110 / 106 / 91 dias avaliados (tabela na secao 2.7) |

O ultimo caso exercita o caminho completo: nginx -> Spring Security -> validacao -> cache ->
Postgres -> regressao -> JSON.

---

## 4. Melhorias mapeadas

Ordenadas pelo que mais agrega a um projeto de portfolio, com o custo honesto de cada uma.

### Alto valor

1. ~~**Backtesting da previsao.**~~ **Implementado** nesta rodada — secao 2.7. O que ficou como
   desdobramento natural: usar os proprios numeros do backtest para **calibrar** o limiar de 1% e a
   janela de 10 sessoes (hoje sao escolha minha, nao resultado de busca), e persistir o historico
   de acerto para acompanhar a regra ao longo do tempo em vez de recalcular a cada request.
2. **Watchlist persistida.** Hoje a lista de tickers vive no estado da tela e morre no refresh.
   Uma tabela `watchlist` (ou `localStorage`, se nao quiser backend) fecha o ciclo de "app que eu
   uso" em vez de "demo que eu abro". Com o login ja existente, faria sentido ser por usuario — e
   ai a autenticacao passa a proteger algo de verdade.
3. **Teste de integracao do controller.** `@WebMvcTest` com `@WithMockUser` cobrindo 401, 400 e 200
   travaria o contrato da API e a configuracao do Security, que hoje so o smoke test manual valida.

### Medio valor

4. **Indicadores classicos (RSI, MACD) como contexto.** Nao para decidir a direcao, mas como
   segunda leitura no card ("tendencia de alta, porem RSI 78 = sobrecomprado"). Sao ~15 linhas cada
   e enriquecem a analise sem trocar o modelo.
5. **Normalizar a escala na comparacao.** Um toggle "preco absoluto / base 100" resolve a
   comparacao de tickers com precos muito diferentes sem tirar o preco real de quem quer ver preco.
6. **Estados de carregamento por ticker.** Hoje o dashboard tem um `loading` global; com 5 tickers
   o feedback por card seria mais honesto.
7. **Deploy publico** (Fly.io / Render + Neon). Um link vivo no README vale mais que qualquer
   descricao — exige promover a auth para token de vida curta antes.
8. **Acessibilidade do grafico.** Canvas e opaco para leitor de tela; uma tabela visualmente oculta
   com os ultimos fechamentos resolve com pouco esforco.

### Baixo valor / conscientemente nao feito

9. **Migrations (Flyway).** `ddl-auto=update` e adequado para uma tabela de cache que pode ser
   reconstruida a partir da API. Passa a valer quando existir dado proprio (watchlist, resultados
   de backtesting).
10. **Rate limiting proprio, retry com backoff, circuit breaker.** A cota diaria ja e contida pelo
    cache; abstrair Resilience4j em cima de uma chamada seria a complexidade especulativa que o
    escopo pediu para evitar.
11. **Cache do lado do Angular.** O backend ja e o cache; duplicar em memoria no cliente so cria
    duas verdades.
12. **Microservico Python de ML.** Custo (runtime extra, deploy, rede, indisponibilidade) sem ganho
    neste porte de dados. Volta a valer junto com backtesting e historico longo.

### Divida tecnica registrada no codigo

Marcada com comentarios `ponytail:`, com teto e caminho de upgrade:

| Local                                 | Atalho                                     | Quando trocar                                |
| ------------------------------------- | ------------------------------------------ | -------------------------------------------- |
| `StockDataService.lastRefreshAttempt` | registro de tentativas em memoria          | se a cota de 25/dia continuar sendo atingida |
| `StockDataService.getHistory`         | `synchronized` (lock global por instancia) | se a concorrencia virar o gargalo            |
| `SecurityConfig.users`                | senha `{noop}` de variavel de ambiente     | ao existir mais de um usuario real           |
| `AuthService`                         | credencial base64 em `localStorage`        | antes de qualquer deploy publico             |

---

## 5. Arquivos alterados nesta rodada

**Backend**

    pom.xml                              + spring-boot-starter-security, + postgresql
    config/SecurityConfig.java           novo (substitui WebConfig.java, deletado com o CORS)
    controller/AuthController.java       novo — GET /api/me
    controller/StockController.java      dois endpoints -> um, + validacao
    controller/ApiExceptionHandler.java  + ConstraintViolationException -> 400
    dto/StockSnapshot.java               novo — historico + tendencia + backtest
    dto/BacktestResult.java              novo — acerto, baseline, erro, recorte por direcao
    dto/TrendResponse.java               + horizonDays, + projectedClose
    service/TrendService.java            SMA crossover -> regressao linear + R2
    service/BacktestService.java         novo — avaliacao walk-forward + baseline
    service/TrendService.java (2a rodada) + classify() compartilhado com o backtest
    service/StockDataService.java        + TTL, + refresh incremental, + dataset DEMO
    repository/StockPriceRepository.java existsByTicker -> findTopByTickerOrderByDateDesc
    resources/application.properties     - CORS, + credenciais de auth
    resources/application-docker.properties  novo — Postgres
    resources/sample-demo-series.csv     novo — 120 dias de exemplo
    test/.../TrendServiceTest.java       3 -> 7 testes
    test/.../StockDataServiceTest.java   novo — 5 testes
    test/.../BacktestServiceTest.java    novo — 7 testes
    Dockerfile, .dockerignore            novos

**Frontend**

    src/app/app.ts, app.html             shell: login ou dashboard
    src/app/app.config.ts                + authInterceptor
    src/app/auth.service.ts              novo
    src/app/auth.interceptor.ts          novo
    src/app/stock.service.ts             getHistory + getTrend -> getSnapshot, URL relativa, + Backtest
    src/app/login/                       novo
    src/app/dashboard/                   novo (+ dashboard.spec.ts)
    src/app/price-chart/                 novo
    src/app/trend-card/                  novo (+ bloco de desempenho historico)
    src/app/app.css                      deletado (estilos consolidados em styles.css)
    src/styles.css                       estilos da aplicacao
    src/index.html                       titulo e lang=pt-BR
    proxy.conf.json, angular.json        proxy de /api em dev
    Dockerfile, nginx.conf, .dockerignore  novos

**Raiz**

    docker-compose.yml   novo — db + backend + frontend
    .env.example         novo
    .gitignore           + frontend/.angular/, + .env
    README.md            reescrito
    TECHNICAL.md         este documento
