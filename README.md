# Stock Trend Predictor

Projeto de portfolio: previsao de tendencia (alta/baixa/estavel) de acoes a partir de dados
historicos, com Java/Spring Boot no backend e Angular no frontend.

Busque um ou mais tickers, veja os precos de fechamento no mesmo grafico e um card por ticker com
a tendencia, a projecao para os proximos N dias e **o desempenho historico da propria previsao**.

## Stack

| Camada   | Tecnologia                                                              |
| -------- | ----------------------------------------------------------------------- |
| Backend  | Java 21, Spring Boot 3 (Web, Data JPA, Validation, Security), Maven     |
| Banco    | H2 em arquivo (local) · PostgreSQL 16 (docker compose)                  |
| Frontend | Angular 22 (standalone + signals), Chart.js                             |
| Dados    | Alpha Vantage (`TIME_SERIES_DAILY`), com cache no banco                 |

## Como rodar

### Opcao 1 — Docker Compose (Postgres + backend + frontend)

```bash
cp .env.example .env    # opcional: coloque sua API key e troque a senha
docker compose up --build
```

Abra http://localhost:4200 e entre com `demo / demo` (ou o que voce definiu no `.env`).

### Opcao 2 — Local, sem Docker

Pre-requisitos: Java 21 + Maven, Node 20+.

```bash
# terminal 1 — backend em http://localhost:8080 (H2 em arquivo, nenhuma infra extra)
cd backend
mvn spring-boot:run

# terminal 2 — frontend em http://localhost:4200
cd frontend
npm install
npm start
```

O `ng serve` faz proxy de `/api` para `localhost:8080` (`frontend/proxy.conf.json`), entao o
frontend e o backend sao sempre a mesma origem e o projeto nao precisa de CORS.

### Variaveis de ambiente

| Variavel               | Default | Para que serve                                  |
| ---------------------- | ------- | ----------------------------------------------- |
| `ALPHAVANTAGE_API_KEY` | `demo`  | Chave gratis da Alpha Vantage                   |
| `APP_AUTH_USERNAME`    | `demo`  | Usuario do login                                |
| `APP_AUTH_PASSWORD`    | `demo`  | Senha do login                                  |

Nenhuma chave e hardcoded. Sem `ALPHAVANTAGE_API_KEY`, apenas o ticker de exemplo funciona:

> **Ticker `DEMO`** — o projeto ja vem com 120 dias de dados ficticios
> (`backend/src/main/resources/sample-demo-series.csv`), para o dashboard funcionar num clone
> novo antes de qualquer cadastro. A chave publica `demo` da Alpha Vantage nao retorna mais
> series nenhuma, so uma mensagem pedindo para criar uma chave. Com uma chave real, qualquer
> ticker funciona (`AAPL`, `MSFT`, `PETR4.SA`, ...).

Chave gratis: https://www.alphavantage.co/support/#api-key

## API

Tudo exige HTTP Basic.

| Endpoint                            | Resposta                                           |
| ----------------------------------- | -------------------------------------------------- |
| `GET /api/me`                       | `{"username": "..."}` — valida a credencial        |
| `GET /api/stocks/{ticker}?days=N`   | historico OHLCV + tendencia + backtest (`N` de 1 a 30) |

```bash
curl -u demo:demo 'http://localhost:8080/api/stocks/DEMO?days=5'
```

```json
{
  "ticker": "DEMO",
  "prices": [{ "date": "2025-04-01", "open": 100.0, "close": 99.96, "volume": 3888984 }],
  "trend": {
    "direction": "UP",
    "confidence": 38.14,
    "horizonDays": 5,
    "projectedClose": 91.54,
    "shortTermAverage": 88.89,
    "longTermAverage": 93.28
  },
  "backtest": {
    "horizonDays": 5,
    "evaluated": 106,
    "accuracy": 41.51,
    "baselineAccuracy": 38.68,
    "meanAbsoluteErrorPct": 2.34,
    "byDirection": [{ "direction": "UP", "predicted": 22, "correct": 10, "accuracy": 45.45 }]
  }
}
```

## Decisoes de arquitetura

### Previsao: regressao linear simples, nao ML

A tendencia vem de um ajuste de **minimos quadrados sobre os fechamentos das ultimas 10 sessoes**,
extrapolado `N` dias a frente (`TrendService`):

- **direcao** = sinal da variacao projetada; abaixo de 1% no horizonte, `STABLE` (ruido, nao tendencia);
- **confianca** = R² do ajuste, ou seja _quanto do movimento recente uma reta consegue explicar_.
  Uma subida limpa da ~100%; um zigue-zague com a mesma inclinacao media da bem menos. Nao e
  probabilidade de acerto, e qualidade do ajuste — o `TrendResponse` documenta isso.

Por que nao um modelo treinado: com um ticker e algumas centenas de pontos diarios, um modelo
ficaria subtreinado ou overfitted, e ainda assim responderia a mesma pergunta ("para onde aponta o
momentum") — so que sem auditabilidade. A regressao e deterministica, testavel, explicavel a partir
dos numeros e da a confianca de graca. Tambem descartei um microservico Python: nao ha nada aqui que
justifique um segundo runtime e um salto de rede. Se um dia o dataset virar muitos tickers com anos
de historico e backtesting fizer sentido, ARIMA ou LSTM num servico separado passam a valer.

### Backtesting: a previsao se mede

Um projeto que preve e nunca se mede nao tem como ser avaliado. `BacktestService` faz avaliacao
walk-forward no proprio historico do ticker: para cada dia passado com janela cheia, calcula a
tendencia **usando somente os fechamentos ate aquele dia** e compara o rotulo com o que os proximos
N dias realmente fizeram — mesma regra de classificacao nos dois lados (`TrendService.classify`).

O numero que importa nao e o acerto isolado, e a distancia dele ate o **baseline**: o que chutar
sempre o resultado mais comum teria acertado. Uma regra que fica abaixo do proprio baseline nao
esta agregando informacao, e a UI diz isso em vez de esconder:

```
days= 5 | acerto 41.51% vs baseline 38.68% em 106 dias | erro medio da projecao 2.34%
days=20 | acerto 43.96% vs baseline 58.24% em  91 dias | erro medio da projecao 6.55%
```

(dataset `DEMO`, que e um random walk — e a leitura correta e justamente essa: em serie sem
estrutura, a regra nao supera o chute, e em 20 dias fica claramente abaixo dele.)

### Cache: o banco e o cache

O tier gratis da Alpha Vantage da 25 requisicoes/dia. `StockDataService` busca na API so quando
nao tem nada daquele ticker, ou quando o dado mais recente e mais antigo que ontem **e** ainda nao
houve tentativa de refresh hoje — sem essa segunda condicao, todo fim de semana e feriado viraria
um loop de requisicoes (o ultimo fechamento fica "velho" por dias). Ao atualizar, so os dias
posteriores ao ultimo cacheado sao gravados, respeitando a constraint `(ticker, date)`.

### Autenticacao: HTTP Basic com um usuario

Nao existe dado por usuario para proteger, entao nao ha tabela de usuarios, cadastro nem JWT. O
login existe para nao deixar a API (e a cota upstream) aberta: um usuario em memoria vindo de
variavel de ambiente, stateless, credencial reenviada por interceptor do Angular. Para deploy
publico, o caminho e token de vida curta em vez da credencial em `localStorage` — esta anotado no
codigo.

### Um endpoint, nao dois

`GET /api/stocks/{ticker}` devolve historico e tendencia juntos. O dashboard precisa dos dois
sempre, e com dois endpoints as duas chamadas paralelas corriam para popular o cache do mesmo
ticker na primeira busca.
s
## Estrutura

```
backend/src/main/java/com/stocktrend/predictor/
  config/SecurityConfig.java          Basic auth, stateless, sem challenge do browser
  controller/                         StockController, AuthController, ApiExceptionHandler
  service/AlphaVantageService.java    cliente HTTP da API externa
  service/StockDataService.java       cache-first, refresh incremental, dataset de exemplo
  service/TrendService.java           regressao + R² + projecao
  service/BacktestService.java        avaliacao walk-forward contra o baseline
  repository/ model/ dto/

frontend/src/app/
  app.ts                  shell: login ou dashboard
  auth.service.ts         credencial + estado de login
  auth.interceptor.ts     injeta o header, derruba a sessao no 401
  stock.service.ts        cliente da API
  login/                  formulario de login
  dashboard/              tickers selecionados, horizonte, orquestracao das chamadas
  price-chart/            Chart.js, uma serie por ticker
  trend-card/             card de tendencia por ticker
```

## Testes

```bash
cd backend && mvn test      # 19 testes: tendencia, backtest e cache
cd frontend && npx ng test  #  6 testes: shell e orquestracao multi-ticker
```

## Fora do escopo (de proposito)

- **Usuarios, papeis, cadastro** — nada no app e por usuario.
- **Watchlist persistida** — a lista de tickers vive no estado da tela.
- **Intraday, ajuste por proventos, indicadores extras (RSI, MACD)** — nao mudam a historia que o
  projeto conta.

Detalhes tecnicos de tudo que foi implementado, com trade-offs e melhorias mapeadas:
[TECHNICAL.md](TECHNICAL.md).
