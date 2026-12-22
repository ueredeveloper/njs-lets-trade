# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Timezone (BRT)

When presenting times to the user (signals, entries, exits, stops, candles, logs, trades, DB/API timestamps): always convert to **BRT** (America/Sao_Paulo, UTC−3). Prefer `DD/MM HH:MM` or `DD/MM HH:MM:SS`. Do not lead with UTC; mention UTC in parentheses only if needed to cross-check raw logs.

## Repositório atualizado antes de agir

**A cada pedido no chat** (pergunta, diagnóstico ou edição) e **antes de editar qualquer arquivo**, o projeto local tem que estar em dia com o remoto. Antes de investigar/responder/editar: `git fetch origin` + `git status -sb`.

- Em dia (0 atrás) → segue.
- Atrás de `origin/main` e working tree limpo → `git pull --ff-only` e segue.
- Atrás mas com arquivos modificados, ou histórico divergente → **não** puxa: avisa o usuário e espera a decisão (nunca `reset --hard`/`stash` sem pedir).
- Pedido longo: refaça a checagem antes da 1ª edição se passou tempo, ou se o usuário disser que fez pull/push.
- **Diga na resposta** o resultado da checagem antes de modificar qualquer arquivo ("em dia com origin/main" / "puxei X → Y").

Vale também pro diagnóstico: analisar código desatualizado gera conclusão errada. Isso é sobre o checkout DESTA máquina — o código do Termux (bots) é outra coisa e o usuário atualiza lá manualmente.

## Commands

```bash
# Run backend + frontend React together (recommended for development)
npm start           # node start.js — spawns Vite (port 5173) + Express (port 3000)

# Run separately
npm run backend          # Express server on port 3000
npm run frontend:react   # Vite dev server on port 5173

# Tests (backend only)
npx jest
npx jest backend/tests/calculate-liquidity.test.js   # single test file

# Bot de trade (RSI Momentum) — sobe também o supervisor + a API interna de admin
npm run bots
```

## API interna de administração (`backend/admin/`)

`npm run bots` agora sobe **`bots-supervisor.js` → `start-trade-bots.js` →
bots**. O launcher hospeda um `http.Server` **só loopback** (default
`127.0.0.1:4100`):
- **Leitura:** `GET /internal/health`, `/internal/info` (versão, git, pids/uptime,
  `pendingAction`, `lastAction`), `/internal/log` (1ª linha = versão/commit em
  execução; colapsa as linhas repetitivas de heartbeat — scan RSI Momentum,
  `📋 Moedas avaliadas` — só a última de cada bloco com `(N×, hh:mm→hh:mm)`;
  `?raw=1` desliga o colapso), `/internal/trade?symbol=` (estado só daquela moeda
  — fase, hora/preço/RSI da compra, preço atual, alta/baixa desde a entrada,
  alvo/stop, reforço; sem `symbol` lista só quem está EM TRADE agora — fase
  BOUGHT, posição aberta — pensado pro comando do WhatsApp sem precisar digitar
  símbolo; `?all=1` inclui WATCHING/PENDING/FAILED). Lê
  `backend/data/bot/trade-status.json`, escrito a cada tick pelo rsi-momentum-bot
  (`tradeStatusJournal.js`) — nunca fala com Supabase/exchange, dado só tão
  fresco quanto o último tick.
- **Controle (opt-in):** `POST /internal/{restart,update,stop,pull,sync-lock,restart-supervisor,reset}`
  — só com `INTERNAL_ADMIN_TOKEN` + `INTERNAL_ADMIN_ALLOW_CONTROL=true`. A API **não roda
  git/npm/shell**: grava a intenção (`botControl.js`) e mata o launcher com um
  exit code sentinela (`10` restart, `11` update, `12` sync-lock, `13`
  restart-supervisor, `14` reset, `0` stop); o **supervisor** reage — em `update` faz `git
  fetch` + `merge --ff-only` + `npm ci` (se o `package-lock` mudou; `dist` é
  versionado, sem build) e respawn. `pull` é dry-run (roda no launcher, não
  reinicia). **`sync-lock`** = `npm install --package-lock-only` + `git add
  package-lock.json` + `git commit` + `git push` best-effort — conserta o lock
  fora de sincronia (baileys puxa `sharp`/`@img/*` como peer e a árvore nunca foi
  gravada → `npm ci` do `/update` quebra com "Missing: … from lock file"). Fluxo:
  `/update` (código entra, `npm ci` falha mas não derruba) → `/sync-lock`
  (regenera+commita o lock). `--package-lock-only` não toca `node_modules`, zero
  risco pros bots. Recusa working tree com arquivo sujo além do próprio
  `package-lock.json`. **`restart-supervisor`** — sobe um SUPERVISOR novo (`spawn`
  detached, sobrevive sozinho, sem watchdog externo) e só então encerra este;
  necessário porque `require()` só lê `backend/admin/*`/`bots-supervisor.js` do
  disco na 1ª vez — uma correção nesse código fica "presa" na memória do
  supervisor antigo até ele reiniciar de verdade, e um `/update` comum não faz
  isso sozinho (só troca os arquivos no disco). **`reset`** (`POST /internal/reset?commit=<sha>`,
  `/reset <sha>` no WhatsApp; **`/reset` sozinho = último commit de `origin/<branch>`**, `commit=latest`) = `git reset --hard <sha>` feito pelo supervisor
  (`botControl.runReset`): só SHA hexadecimal 7–40 (nada de ref/branch/`HEAD~1`), `git fetch` antes e
  o commit TEM que estar no histórico de `<remote>/<branch>`; descarta alteração local em arquivo
  versionado (lista em `discarded`, não versionado fica), `npm ci` se o lock mudou, respawn. É a única
  exceção ao "sem reset --hard" — pedida pelo dono. O resultado traz `fromCommit` → desfaz com
  `/reset <fromCommit>`; `/update` volta pro mais novo.
- **`/internal/log` → `priceAction`**: snapshot do bot Price action (regras efetivas + ordens vivas),
  lido de `backend/data/bot/price-action-status.json` (`shared/priceActionStatusJournal.js`; regras
  gravadas pelo `bullishBreakoutAuto` a cada scan, ordens pelo `manualOcoWatcher` a cada passe). O
  `/log` do WhatsApp mostra um bloco **PRICE ACTION** (versão, regras, ordens vivas, últimos eventos
  `[Explosão auto]`/`[OCO manual]`) em vez de misturar no RESUMO.

É o lado cooperativo da administração remota: `njs-whatsapp` (porta 3005) consome
isso para `/admin/status|health|log|restart|update|stop|pull|sync-lock` no
WhatsApp (`restart-supervisor` e `trade` ainda só existem do lado `njs-lets-trade`
— falta a rota/comando espelhado no `njs-whatsapp`, ex. `/trade BTCUSDT`). Config
no `.env` (`INTERNAL_ADMIN_*`).
Launcher sozinho (sem restart/update): `npm run bots:nosup`.

O **supervisor avisa no WhatsApp** (via `backend/bot/whatsapp.js`, best-effort) o
resultado de `/update` (OK `X → Y` / FALHOU + motivo / já-atualizado), de
`/sync-lock` (commitado `X` + push OK/local / já-sincronizado / FALHOU), o `/stop`, e
crash-loop do launcher (≥3 quedas < 60s de vida, depois a cada 12). O launcher
imprime **uma linha no prompt** a cada start dizendo o que foi (start normal /
`>> ATUALIZADO via /update X -> Y` / `>> REINICIADO via /restart` /
`>> LOCK SINCRONIZADO via /sync-lock` / falha) — lê `botControl.readState().last`
(janela de 120s). Só sobe o **RSI Momentum**
(Bollinger saiu em v1.135.6 — reative na lista `BOTS` de `start-trade-bots.js`).

**Ao editar `backend/admin/`, `backend/bot/start-trade-bots.js` ou
`backend/bot/bots-supervisor.js`, leia `backend/admin/README.md` primeiro.**
Invariantes que não podem quebrar: bind só em `127.0.0.1`; `authorized()`
(loopback + `X-Internal-Token`) em toda request; `GET` sempre leitura, mutação só
nos `POST` de controle e cada um exige token + `ALLOW_CONTROL`; a API nunca
executa comando (só `setPending` + `onControl`); `runUpdate`/`runSyncLock` são
sequências fixas (nada de build/ref do request) e recusam working
tree sujo; `reset --hard` SÓ no `runReset` (SHA hex validado + no histórico do remoto); não vazar segredo em `/internal/info`; falha de git/disco/porta/npm não
derruba supervisor/launcher/bots.

## Architecture

This is a cryptocurrency screening tool. The backend is an Express.js server that proxies Binance API data and computes technical indicators. The frontend is a vanilla JS app (ES modules, bundled by Parcel 1.x) that fetches from the backend and renders a filter/table/chart UI using jQuery and Apache ECharts.

### Backend (`backend/`)

The Express server (`server.js`) runs on port 3000. All API routes are under `/services`. Non-API requests are reverse-proxied to the Parcel dev server at `http://localhost:1234`.

- `backend/services/` — Express routers, one file per endpoint (e.g. `fetchRSI.js`, `fetchSMA.js`, `fetch24hsVolume.js`). Each exports a router mounted under `/services`.
- `backend/binance/` — Binance API wrappers (raw HTTP calls to `api.binance.com`). `get24HsVolume.js` fetches 24h ticker data, groups it into named volume buckets (`9M⇾`, `10M⇿30M`, `30M⇿50M`, etc.), and also saves snapshots to `backend/data/volume/`.
- `backend/technicals-indicators/` — Server-side indicator calculations using the `technicalindicators` npm package (Ichimoku Cloud, SMA). RSI is also computed here via `fetchRSI.js`.

### Frontend (`frontend/`)

Entry point: `frontend/index.html` → `frontend/script.js`.

`script.js` initialises all controllers in sequence:
1. `ShangaiChartController` — ECharts candlestick chart
2. `FavoriteController` — favorites sidebar
3. `FilterController` — volume/indicator filter tabs
4. `QuoteController` — quote selector (USDT / BTC / BNB)
5. `CurrencyController` — fetches all Binance currencies into `CurrencyModel.currencies`
6. `IndicatorController` — indicator search panel

**MVC pattern** in `frontend/`:
- `model/` — holds shared state (`CurrencyModel`, `FilterModel`, `IndicatorModel`, etc.)
- `view/` — renders DOM, fires and listens to jQuery custom events
- `controller/` — thin glue between model and view

**Central state object — `CurrencyModel`** (`model/currency-model.js`):
- `currencies` — `{ name, list: [{symbol, price, ...}] }` — all live Binance tickers
- `filters` — array of filter objects `{ name, list: [symbolStrings] }`. First entry is always the base Binance USDT filter. Volume filters are appended at init. Indicator filters are appended after a search.
- `joinFilters(selectedFilters)` — computes the intersection of two or more filter symbol lists and saves it as a new combined filter named `"filterA|filterB"`.

**Filter naming convention**: `"interval|type|params"`, e.g. `"1h|Binance|9M⇾"`, `"1h|r|a|7|b|9"` (RSI above 70 below 99 on 1h). The prefix before the first `|` drives color-coding in `FilterView` (1h=blue, 2h=cyan, 4h=teal, 1d=orange, etc.).

**Indicator search flow** (`view/indicator-view.js`):
1. User picks indicator type + parameters + intervals and clicks Search (`#btnSearch`).
2. `fetchCandlesAndIndicators(currencies, intervals)` is called — for each currency and each interval it hits the backend in parallel: `/services/candles`, `/services/ichimoku-cloud`, `/services/sma`, `/services/rsi`, `/services/fetch-lowest-index`, `/services/fetch-high-low-variation`.
3. The raw results are passed to a `create*Filter` utility (e.g. `createRsiFilter`, `createIchimokuFilter`, `createMovingAverageFilter` from `frontend/utils/`) which tests each item against the chosen condition and calls `CurrencyModel.addFilter()` with a new named filter.
4. A `filterViewOnSearchByIndicator` jQuery event is fired → `FilterView.render()` redraws the filter tab bar.

**Chart flow**: clicking a row's select button in `CurrencyView` fires the `selectCurrencyForChart` jQuery event with candlestick + Ichimoku data → `ShangaiChartController` / `ShangaiChartView` renders the ECharts chart.

### Key dependencies

- `technicalindicators` — RSI, SMA, Ichimoku Cloud calculations (used on both backend and frontend)
- `echarts` — candlestick charting (frontend)
- jQuery (`$`) — DOM manipulation and custom events (frontend)
- `parcel-bundler` v1 — frontend bundler (not Parcel 2)
- `binance-api-node` — Binance WebSocket/REST client (backend)
- `http-proxy` — proxies frontend requests through the backend server

### Tests

Jest tests are in `backend/tests/` and only cover backend logic. There are no frontend tests. Run with `npx jest`.

---

## Trade Bot (`backend/bot/rsiTradeBot.js`)

Standalone process — runs independently of the Express server. Start with:

```bash
node backend/bot/rsiTradeBot.js
```

### Configuration per symbol (`backend/data/favorites-trade.json`)

Each trade favorite is stored as an object with per-symbol config:

```json
[
  { "symbol": "ALGOUSDT", "interval": "1m",  "rsiBuy": 30, "rsiSell": 70 },
  { "symbol": "LINKUSDT", "interval": "30m", "rsiBuy": 28, "rsiSell": 72 }
]
```

The frontend `TradeConfigModal` writes this format when the user clicks the "TN" button. The old string format (`["BTCUSDT"]`) is still accepted — the bot and backend migrate it automatically using defaults (`30m`, 30, 70).

> **Gate.io supported intervals:** `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `8h`, `1d`. The `3m` interval is NOT supported by Gate.io and will cause candle fetch errors in the bot (only safe to use in the Binance chart).

### Adaptive polling

- Intervals **< 15m** (`1m`, `3m`, `5m`): polls every candle duration (1m → every 60s)
- Intervals **≥ 15m** (`15m`, `30m`, `1h`…): polls every **5 minutes** regardless

The 5-minute cap exists so the bot catches sell signals without waiting for a full 30-minute (or longer) candle to close.

### Gate.io clock synchronization — error 403

**Symptom:** `403: gap between request Timestamp and server time exceeds 60`

**Cause:** The Gate.io API rejects any authenticated request where the `Timestamp` header differs from the server clock by more than 60 seconds. Windows clocks frequently drift (especially after sleep/hibernate) because `w32tm` does not resync automatically.

**Fix implemented in two places:**

| File | When used |
|---|---|
| `backend/bot/rsiTradeBot.js` | Bot orders, balance checks, order status |
| `backend/gate/getGateClient.js` | Express endpoints: fetch trades, balance, orders |

Both files call `GET /api/v4/spot/time` on startup (note: the old `/api/v4/time` endpoint now returns 404; the new one returns `server_time` in **milliseconds**, so divide by 1000 before comparing with `Date.now()/1000`), compute `clockOffsetSec = serverTime - localTime`, and apply it to every HMAC signature:

```js
timestamp = Math.floor(Date.now() / 1000) + clockOffsetSec
```

The offset is refreshed every hour to handle continued drift. If you need to force-sync the OS clock (requires admin PowerShell):

```powershell
w32tm /resync /force
```

### Terminal output

Each symbol gets a unique ANSI color. Timestamp format:
- `HH:MM` for hour-based intervals (30m, 1h, 4h…)
- `HH:MM:SS` for minute-based intervals (1m, 5m…)

See `backend/bot/README.md` for full strategy documentation.

---

## AMAP Multi-Trade Bot (`backend/bot/amap/amap-bot.js`)

Standalone process — Adaptive MA Pullback. Config via `trade_config` (painel Multi-Trade / Supabase).

```bash
node backend/bot/amap/amap-bot.js
node backend/bot/amap/amap-bot.js --symbol BTCUSDT
node backend/bot/amap/amap-bot.js --backtest BTCUSDT binance 100
node backend/bot/amap/amap-bot.js --adaptive-test BTCUSDT binance 1h 4h
```

Motor: `strategyEngine.js`, schema: `tradeConfigSchema.js`. SQL: `amap-bot.sql`.

Símbolos são adicionados pelo painel **Multi-Trade** (sincroniza `multitrade_favorites` → `rsi_multi_bot_state`).

**Avaliação pré-trade (volume, desconto, MA adaptativa, 3/4 candles, backtest):** ver `backend/bot/amap/AVALIACAO-PRE-TRADE.md`.

---

## RSI Momentum Bot (`backend/bot/rsi-momentum/rsi-momentum-bot.js`)

```bash
node backend/bot/rsi-momentum/rsi-momentum-bot.js            # scanner de mercado + gestão
node backend/bot/rsi-momentum/rsi-momentum-bot.js --verbose  # 1 linha por moeda analisada
```

Sem favorito manual: `marketScanner.js` varre TODOS os pares USDT da **Binance** com uma config
global (`rsi_momentum_global_config`); quando o RSI cruza o limiar, o bot cria o favorito
(`multitrade_favorites` + `rsi_multi_bot_state`), gerencia o ciclo e **remove** o favorito quando
fecha. Motor de sinal = mesmo do backtest (`backend/utils/analyseRsiThresholdBacktest.js`).

### Reforço no stop — 2 modos (`exit.reinforceOnStop.mode`)

- **`ladder`** (padrão): escada de averaging-down. Ao bater o stop NÃO vende — recompra a mercado
  (`buyUsd`), opera SEM stop, empilha a cada `-addDropPct%` e vende toda a pilha no 1º
  `+exitRisePct%`. Estado em `rules_state.reinforce` (`handleReinforceLadder` / `evaluateReinforceLadder`).
- **`rearm`** (novo): a corretora VENDE a posição no stop (perda REALIZADA). O bot recompra a
  mercado com **a sobra da venda + `buyUsd`** e re-arma um bracket NORMAL `-rearmStopPct%` /
  `+rearmTargetPct%`; stopou de novo, repete indefinidamente. `state.buy_usdt` acumula só o caixa
  NOVO (entrada + N×`buyUsd`), então `pnl = usdtOut(final) − buy_usdt` = P&L REAL — um alvo de
  `+X%` atingido depois de um stop rende **menos** que X% no capital. Estado em `rules_state.rearm`
  (`startRearmReinforce` no bot, `runRearmLadder` no backtest). Espelhado nas Estatísticas.
  **Crash-safety:** antes de vender/recomprar grava `rules_state.rearm.pending=true` e zera
  `exitBracket` no Supabase; num restart, `resumeRearmPending` reconcilia pelo saldo REAL da
  carteira (posição intacta → refaz; carteira vazia → recompra; recompra já feita → adota + re-arma
  bracket, preço médio via FIFO dos trades próprios).

Nos dois modos, o backtest devolve `legTimeline` (ver `runReinforcementLadder`/`runRearmLadder`) e
o occurrence carrega `reinforceLegs` (1 item por perna: entryDate/entryPrice/exitDate/exitPrice/
outcome) — o gráfico (`openOnChart` em StatisticsPanel.jsx) desenha 1 quadrado POR PERNA em vez de
um só cobrindo o trade inteiro: verde se aquela perna bateu o alvo, vermelho se estopou (e virou
reforço) ou ficou em aberto. `buildHistoricalPositionRects` (CandlestickChartLW.jsx) já suporta
isso sem mudança — só precisa de vários marcadores compra→venda encadeados em vez de um.

**Gráfico do trade — intervalo adaptativo + busca ancorada (04/09/2026):** pernas rápidas (minutos)
num intervalo grosso (ex. 1h da entrada) colapsavam no mesmo candle e viravam "1 quadrado só" —
`chooseChartIntervalForLegs` (StatisticsPanel.jsx) escolhe o intervalo mais FINO que cobre a
duração total das pernas sem estourar o teto de candles buscados. Além disso, `openOnChart` busca
candles ANCORADOS no período do trade (entrada→saída + 100 de folga cada lado) via
`getCandlesAroundTime.js` (novo — `GET /services/candles?fromMs=&toMs=&pad=`), em vez de "os
últimos N até agora" (`getCandles`/`getGateCandles`, cache rolante que não alcança trades antigos
nem sobra pra arrastar depois da saída). Também corrigido: o `useEffect` de S/R do gráfico
recriava TODAS as séries (`chart.addSeries`/`removeSeries`, caro) a cada frame de arrasto porque
tinha `visibleRange` na dependência pra TODOS os estilos — só o estilo 'traço' rolante precisa
disso; separado em dois efeitos (o override de trade das Estatísticas nunca mais recria nada
durante o pan).

### Filtro Bollinger "BB inf." (`entry.bbLowerFilter`)

Bollinger 20/2 num intervalo próprio (padrão 15m). No sinal, o preço tem que estar no máximo `maxPct`% acima
da banda inferior (`'off'` desliga) **e** abaixo da `belowLine` (`middle` = mediana, padrão; `upper`; `none` desliga).
Mesmo filtro nas Estatísticas (`options.bbLowerFilter`), no bot ao vivo (`checkBbLowerFilter` em
`strategyEngine.js`, motivos `BB_LOWER_TOO_FAR` / `BB_NOT_BELOW_LINE`), em Configurações e no bot exclusivo
(`statsConfigToRsiMomentumBody` / `rsiMomentumConfigToStatsPrefs`). Fail-open no warmup.

### Sinais sem entrada — favorito SSE (v1.154.0)

Sinal CONFIRMADO que não virou compra é gravado em `rsi_momentum_missed_signals`
(`missedSignalLogger.js`, best-effort) ANTES do `retireAutoFavorite` apagar a linha: `PULLBACK_EXPIRED`
(limite expirou), `LIMIT_CLOSED` (limite sumiu sem fill), `SIGNAL_LOST` (scanner sinalizou, 1º tick não
confirmou), `ENTRY_FAILED` (markFailed). Grava candle do sinal, preço da limite, menor mínima e
`miss_pct` ("faltou X%"). Rota `GET /services/rsi-momentum-missed-signals?days=`; botão **SSE** na tabela
de moedas com seletor de período (hoje/ontem/3 dias/semana/mês, BRT) — clique abre o gráfico com a seta
amarela no candle do sinal + círculo na limite. Migração: `supabase/add-rsi-momentum-missed-signals-table.sql`.
Backfill a partir das LIMIT BUY canceladas da Binance: `node backend/bot/rsi-momentum/backfill-missed-signals.js 30`.
**Bots exclusivos (curated) no SSE:** a rota também roda o motor de entrada de cada bot exclusivo
Binance sobre os candles (`curatedSignalReplay.js`, trade_config DELE, ≤7 dias desde a criação do
favorito, cache 5 min) e lista como `NO_ORDER` ("bot exclusivo não agiu") todo sinal confirmado sem
BUY nos myTrades logo depois — pega o que o bot nunca gravou (parado/sem restart, ou tick que pulou
o minuto num entry.interval de 1m). A linha leva o `interval` do bot → o gráfico abre nele; clicar
num bot exclusivo no favorito RSI também abre no `entry.interval` dele. Coluna **Desde%** = preço
atual vs. preço do último sinal. `backfill-missed-signals.js` usa a config de cada bot exclusivo
(`--curated` varre só eles).
Obs.: a espera do pullback (`limitWaitCandles`) conta desde a abertura do candle do sinal, não da ordem —
na prática a limite fica ~35–55 min aberta com 60 configurado.

### Espera do pullback = mesma regra no backtest (v1.163.0)

`entry.limitWaitCandles` é em candles de **1 MINUTO** (não do `entry.interval`), contados da abertura do
candle do sinal — padrão **90** (era 20; varredura 11/10/2026 nos exclusivos 3m: mediana do pullback de 1%
~78 min). O backtest (`analyseRsiThresholdBacktest.js#resolveFromSignal`, `fillDeadlineMs`) agora expira a
limite igual ao bot e deixa a moeda ocupada até a expiração; antes aceitava o toque horas/dias depois e
inflava o P&L. Estatísticas: campo **Espera (min)** + botão **Sugerir** (roda a simulação com várias esperas
e escolhe a menor com >= 80% do melhor P&L). Seletor **Moedas**: Uma moeda / Todas / **Bots exclusivos**
(`onlyCurated=1` → só `rsi_multi_bot_state.curated`, cada um na própria corretora, sem filtro de volume,
config do painel pra todos).

### Estatísticas → aba "Bandeiras" (v1.164.0)

Estudo de entrada por bandeira de alta/baixa, **4h por padrão**, uma moeda ou mercado USDT. Motor
`backend/utils/analyseFlagBacktest.js` (rota `GET /services/flag-backtest`), detector
`backend/bot/flags/detectFlags.js` = **espelho CJS** de `frontend-react/src/utils/detectFlags.js`
(botão "Band." do gráfico) — mude os dois juntos. Cada bandeira confirmada é simulada em 3 momentos
de entrada (fechamento do rompimento / abertura seguinte / reteste do nível rompido), stop no
extremo da bandeira / linha do canal / %, alvo = measured move × fração, + estudo de alvo
(0,25×…2× do mastro) e faixas (mastro, retração, duração, HTF). Bandeira de baixa = short teórico.
Lista "em formação agora" com gatilho/stop/alvo. Clique abre no gráfico a bandeira EXATA do
backtest (`chartFlagsOverride` no CurrencyContext, válido só enquanto os marcadores forem os dela)
+ o **OCO** do trade (`chartFlagsOverride.oco` → `chartFlagOcoRects` em CandlestickChart.jsx: faixa
verde até o alvo, vermelha até o stop, rótulo com o motivo do nível) e o cartão `TradeOcoCard` na aba
(entrada/stop/alvo com a regra de cada um, % e R:R). Bandeira em formação → OCO planejado no gatilho.
**JSON de estudo:** cada busca grava a simulação COMPLETA (sem o corte de 400/grupo da tela) em
`backend/data/flag-studies/<data BRT>_<moeda|mercado>_<intervalo>.json` (gitignored, últimos 50) —
`coins[]` → `flags[]` (padrão + desenho) → `entries.{close,nextOpen,retest}` (trade + `targetStudy`
por fração). `backend/utils/flagStudyStore.js`; `GET /services/flag-backtest/studies[/:file]`;
botão "⬇ Baixar JSON" na aba.

### OCO manual no gráfico (botão "OCO", motor LW)

Linhas arrastáveis no gráfico (`CandlestickChartLW.jsx`, props `ocoDraft`/`onOcoDraftChange`):
entrada **amarela**, alvo verde, stop vermelho; cartão em `ChartOcoTool.jsx`. Entrada seguindo o
preço → **Comprar agora** (`POST /services/manual-oco-buy`: mercado + OCO na hora). Entrada
arrastada (fixa) → **Criar ordem no bot**: grava em `manual_oco_orders` (`POST
/services/manual-oco-orders`, migração `supabase/add-manual-oco-orders-table.sql`) e o
**rsi-momentum-bot** executa (`backend/bot/manual-oco/manualOcoWatcher.js`, a cada 15s): **nada vai
pra corretora antes da entrada** (o saldo só é usado na compra → dá pra ter mais ordens pendentes que
saldo). Entrada abaixo do preço (`limit`) = compra a mercado quando o preço CAI até ela; acima
(`trigger`) = compra a mercado no rompimento (passou do alvo → aborta); em seguida coloca a OCO
**relativa ao preço comprado** (mesmos % desenhados sobre o `fill.avgPrice` — entrada 10/stop −5%,
comprou a 8 → stop 7,60; `bracketLevels`) e avisa no WhatsApp. Linhas antigas com `buy_handle` (LIMIT GTC já armada)
seguem no poll. Preços são referência — tick/precisão/faixa PERCENT_PRICE da OCO ajustados
sozinhos. Ordem avulsa (sem favorito/`rsi_multi_bot_state`).
"Comprar agora" também grava a linha (`entry_kind 'market'`). Ao abrir a moeda o gráfico busca as
ordens ATIVAS (`utils/manualOco.js`) e desenha: OCO montada em verde/vermelho + **Vender agora**
(`POST /services/manual-oco-orders/:id/sell`: SELLING → cancela OCO → venda a mercado → SOLD);
ainda na compra = previsão azul (alvo) / laranja (stop) + **Cancelar compra**
(`ManualOcoOrdersPanel.jsx`). O watcher vigia as BRACKETED até `CLOSED_TARGET`/`CLOSED_STOP`.
**Stop prendido pela Binance → rebaixado depois (v1.198.0):** a perna de venda da OCO tem que ficar ≥
`askMultiplierDown` (0,8 nos pares USDT) × preço médio de 5 min (`PERCENT_PRICE_BY_SIDE`), então um stop de
−30% vira ~−20% na hora (`bracket.clamped.stop`). `manualOcoWatcher.js#maybeLowerStop` (1×/min, só Binance)
recalcula o mínimo aceito (`ocoClient.js#binanceLowestOcoStop`) e, se desce ≥ 2% do preço comprado (ou chega no
pedido), cancela e recoloca a OCO com o MESMO alvo, até `bracket.desiredStopPrice`; nunca sobe; não deu → volta a
OCO anterior. Martingale tem prioridade e as regras não mudam: não age com `dropState` em andamento, `forceDrop`
("Martingale agora") nem com o preço no gatilho −dropPct%; exclusão entre processos pela marca
`close_condition.stopLower` (o `processOnDrop` só reivindica com ela vazia). Testes: `manual-oco-lower-stop.test.js`.
**Stop mínimo de 10%** abaixo do preço comprado em toda OCO real (`backend/bot/shared/manualOcoStop.js`,
espelho `withMinStop` em `utils/manualOco.js`; cartão avisa quando a linha está mais perto). A caixa
"Price action" do gráfico simula com o mesmo mínimo. É o tipo PADRÃO da caixa de análise (v1.188.0) e o
sinal segue a regra do bot no fechamento (`signalRule: 'bot'`): 1º candle fechado com corpo ≥ 5% OU padrão de
alta, recusando padrão de baixa (`priceActionBoxSim.js` + `utils/candlePatterns.js`, **espelho ESM** de
`bearishClosePattern`/`bullishClosePattern` de `backend/bot/shared/candleCloseCondition.js` — mude os dois
juntos); o resumo mostra o padrão, se entrou pelo corpo ou pelo padrão, e os candles recusados. `'green'` =
qualquer candle de alta (antigo). **v1.190.0:** a caixa encadeia VÁRIOS trades (fechou um, procura o
próximo sinal a partir do candle seguinte à saída; sinal novo antes do fill refaz a limite) — `trades`/`totals`
no retorno, faixa+OCO numerados por trade, cabeçalho com o total e detalhes por trade + composto. Rótulo
mostra o P&L do intervalo + variação da moeda (`intervalChangePct`). **Filtro de regime** (`params.regime`,
`utils/priceActionRegime.js`): `btc` (BTC 4h > EMA50), `btcMacd` (+ MACD 4h da moeda > 0), `btcD1` (+ moeda >
EMA20 1d), `btcD1Macd` (EMA20 1d + MACD 4h — melhor no estudo de 1000 candles/50 moedas: 58%, +2,30%/trade), só candles fechados até o fechamento do sinal; o gráfico busca BTC/moeda 4h/1d ancorados no período
da caixa; sinal barrado vai pro "Recusado" com o motivo. Estudo 67 moedas 4h 26/06→18/11/2026: sem filtro
+0,49%/trade, BTC +1,65%, BTC+MACD +2,32%. **Detector de baixa** (`params.bearGuard: 'btcE20'`, seletor
"Baixa" na caixa, combina com o regime): só entra com a EMA20 1d do BTC subindo (vs. 5 dias antes) — com alvo
+15% / stop −30% levou o estudo de +4,07% pra +5,61%/trade (outubro −7,7% → −2,1%). Ainda não está no bot.

### Explosão de Alta — scanner + compra no fechamento do candle

Scanner `backend/market/bullishBreakoutScanner.js` (rota `GET /services/bullish-breakout`, indicador
**"Explosão de Alta"** em Analisar Indicadores, filtro `4h|Explosão|c5|v3|f40|r`): candle único com corpo
verde ≥ X%, volume ≥ N× a média dos 20 anteriores, fechamento acima de 40% do range e rompendo a máxima
desses 20. No painel o padrão é **só a 1ª explosão** (`firstOfMove`, igual ao bot; filtro termina em `|1a`;
seletor "Qualquer explosão" desliga). **v1.189.0:** o painel segue a regra do bot no fechamento (`candlePatterns`, padrão ligado, filtro termina em `|pa`; seletor "Só corpo" desliga): no candle FECHADO, padrão de baixa tira a moeda e corpo < X% passa com padrão de alta se a máxima chegou a X% (`risePct` — o scan do bot só vê o candle se o corpo passou de 5% com ele aberto); no candle em formação nada muda. A rota `/signals` usa a mesma regra no replay (`authorizedBy` null = explosão que o bot recusaria no fechamento). OCO do gráfico ganhou o modo **"no fechamento do candle"** (`entry_kind 'candle_close'`,
coluna `close_condition`, migração `supabase/add-manual-oco-close-condition.sql`): o watcher espera o
candle fechar e NÃO compra se fechou num padrão de baixa (`bearishClosePattern` em
`backend/bot/shared/candleCloseCondition.js`: shooting star, inverted hammer, gravestone doji, hanging man
depois de alta, bearish engulfing, tweezer top); senão compra a mercado + OCO relativa ao preço comprado.
**Automático** (`backend/bot/breakout-auto/bullishBreakoutAuto.js`, roda no processo do rsi-momentum,
`BULLISH_BREAKOUT_AUTO=off` desliga): a cada 15 min varre o 4h; moeda nova → favorito Binance + ordem
`candle_close` (corpo ≥ 5%, volume 24h ≥ 1M — só na varredura, não no fechamento; 20 USDT (era 25 até v1.191.0), máx. 3 vivas, 1 por moeda por candle; **só a 1ª
explosão do movimento** — `firstOfMove`: nenhum dos 20 candles anteriores pode ter sido explosão. **v1.200.0:** volume
do candle ≥ N× a média (`minVolumeRatio`, 3), fechamento no alto (`minClosePos`, 0,4) e **rompimento** (`requireBreakout`,
padrão **desligado** desde v1.199.0 — caso REUSDT 30/11 01:00 BRT, fechou 0,14% abaixo da máx. 20) são editáveis em
Configurações → Price action e valem na varredura, no fechamento e no firstOfMove; a seta do favorito B (`/signals`) relê a
config salva. **v1.202.0:** volume 24h (`minVolume24h`) e volume N× (`minVolumeRatio`) **desligados** (0 = off, padrão e config salva — caso ALLOUSDT 02/12 13:00 BRT, corpo 5,9% barrado por vol 24h ~0,3M e 2,81×); opção "desligado"/"off" no painel, no Analisar indicadores e na caixa do gráfico. O piso de volume do ranking de alta (`regime.minVolume24h`) é outro e segue 1M. **v1.201.0 — tudo igual ao bot no painel:** Analisar indicadores → Explosão de Alta
(`BullishBreakoutControls` em IndicatorPanel.jsx) abre com a config SALVA do bot (`getPriceActionConfig`, botão "↺ padrão do
bot") e tem corpo, volume N×, fechamento no alto, rompimento, candle, vol 24h, 1ª explosão, corpo/padrão, **padrões de alta**
(`bullishPatterns` → scanner `normalizeOptions`, CSV/`none`) e **filtros de mercado** (4 flags + top N; a rota
`/bullish-breakout` roda `checkMarketRegime` só nas moedas que explodiram, `meta.regimeRefused`). A caixa Price action do
gráfico idem (`botToPaParams` em CandlestickChart.jsx, ↺ = bot): `priceActionBoxSim.js` ganhou `minVolumeRatio`/`minClosePos`/
`requireBreakout`/`firstOfMove`/`bullishPatterns`/`stopMode 'candleMid'`, e `priceActionRegime.js` aceita `regime` como objeto
de flags (`regimeFlags`; os modos string antigos continuam). Ranking de alta 24h NÃO é simulado na caixa (sem histórico);
listas de padrões/filtros em `constants/priceActionFields.js`). No fechamento ainda reconfere a explosão
no candle fechado (`close_condition.confirmBreakout`; **v1.187.0:** se o corpo ficou abaixo de 5% mas o candle
fechou num padrão de ALTA — `bullishClosePattern` em `candleCloseCondition.js`: hammer, bullish engulfing,
piercing line, morning star, tweezer bottom, bullish marubozu, three white soldiers — reconfere sem o corpo
mínimo, mantendo volume/fechamento no alto/rompimento) e **compra a mercado no fechamento** (v1.186.0 —
`CONFIG.entry = null`; de v1.181.0 a v1.185.0 armava a entrada 5% abaixo, `close_condition.entryDiscount`
`{ discountPct: 5, waitHours: 12 }` → `entry_kind 'limit'` com `limitExpiresAt` +12h e o candle fechado em
`exitCandle`; o watcher ainda honra isso nas ordens já gravadas). A OCO usa `close_condition.exit`: alvo +15%,
stop −15% (ou a metade do candle fechado `(máx+mín)/2`, se mais longe) — era +10%/−10% até v1.185.0.
**v1.191.0 — config no painel + filtros de mercado:** Configurações → **Price action (bot)**
(`PriceActionSettings.jsx`, `GET/PUT /services/sb/price-action-config`, tabela `price_action_bot_config` —
migração `supabase/add-price-action-bot-config.sql`; sem linha/tabela = padrão de
`breakout-auto/priceActionConfig.js#DEFAULTS`); o bot relê a cada varredura (15 min). Padrão: alvo **+15% /
stop −30%**, e `close_condition.regime` (`breakout-auto/marketRegime.js`, espelho de
`frontend-react/src/utils/priceActionRegime.js` 'btcD1Macd' + bearGuard 'btcE20'): BTC 4h > EMA50, moeda > EMA20
1d, MACD 4h > 0, EMA20 1d do BTC subindo e moeda entre as **40 maiores altas 24h** — conferidos na varredura
(pula a moeda, loga 1×/candle) e de novo no FECHAMENTO pelo watcher (só candles 4h/1d fechados; barrou →
CLOSED "filtro de mercado barrou: …", `closeCheck.regime`); falha de dado = não compra. **v1.203.0:** na varredura (e no painel, candle aberto) o MACD 4h da moeda inclui o candle EM FORMAÇÃO
(`checkMarketRegime(..., { liveCandle: true })` — caso MUBARAKUSDT 06/12 05:00, o MACD só virou na própria explosão);
o fechamento segue só com fechados. Ordens antigas sem
`regime` seguem como antes. **Padrões de alta escolhíveis** (`bullishPatterns`, todos marcados por padrão;
lista vazia = só corpo mínimo): vão em `close_condition.bullishPatterns` e o watcher passa pra
`bullishClosePattern(candle, prev, allowed)` — desmarcado é pulado na ordem de prioridade; ordem antiga sem a
lista = todos. Padrões de baixa sempre barram (não configurável). Ranking de alta: caixinha + seletor Top 10/20/40 (`regime.topGainers`, 0 = off). **v1.192.0:** favoritos ↑B/↑G
mostram 40; ↑B usa o MESMO ranking do bot (`marketRegime.js#rankBinanceGainers`: ticker 24h, pares USDT ativos,
vol. ≥ 1M, sem stablecoin/ação tokenizada — API de marketing da Binance só de fallback). Valor por ordem padrão: 20 USDT. O OCO
do gráfico: o padrão segue "Compra agora" (rascunho na sugestão pelos candles); ao escolher **"no fechamento
do candle"** o cartão assume o padrão do bot — entrada **a mercado** no seletor (desconto opcional, não
lembrado) e alvo +15% / stop −15% da entrada (`CLOSE_TARGET_PCT`/`CLOSE_STOP_PCT` em `ChartOcoTool.jsx`). O watcher ignora `entry_kind`
desconhecido (bot desatualizado comprava `candle_close` na hora — caso ADX #141).
**Queda depois da compra / martingale (v1.193.0):** `onDrop` na config (`priceActionConfig.js`, card "Se cair
depois da compra" no painel; padrão `'off'`) → `close_condition.exit.onDrop` das ordens novas. Com a posição
BRACKETED, preço ≤ comprado −`dropPct`% (15): `'breakeven'` cancela e recoloca a OCO com alvo = preço comprado
(stop igual); `'martingale'` faz isso E compra `martingaleUsdt` a mercado, gravada como ordem FILHA
(`status FILLED`, `entry_kind 'market'`, `source 'bullish_breakout_martingale'`, `parentId`) com alvo = preço da
1ª compra e stop −`martingaleStopPct`% (15) do preço dela — o fluxo normal põe/vigia a OCO dela. Passos em
`close_condition.dropState.stage` (moving → moved → buying → done/failed); restart em `buying` NÃO recompra
(avisa). `manualOcoWatcher.js#processOnDrop`. A caixa Price action do gráfico simula o mesmo (seletor "alvo
normal / alvo na entrada −15% / martingale −15%" + valor da 2ª, `priceActionBoxSim.js` `breakevenDropPct`/
`dropReinforce`/`reinforceMult`/`reinforceStopPct`, P&L em USDT) e ganhou entrada **a mercado no fechamento**
(`entryMode 'close'`, padrão; `'limit'` = a limite em X% do candle de antes).
**Martingale agora (v1.195.0):** no cartão da ordem comprada (`ManualOcoOrdersPanel.jsx`), com regra de queda
`martingale`/`breakeven` ainda não disparada e preço ABAIXO da compra, botão **"Martingale agora"** (ou "Alvo na
entrada agora") adianta a regra sem esperar os −`dropPct`%: `POST /services/manual-oco-orders/:id/drop-now` só grava
`close_condition.forceDrop` (condicional ao `updated_at` lido → 409 se o watcher mexeu no meio) e o watcher executa o
MESMO `processOnDrop` no próximo passe (≤ 15s), `dropState.forced = true`. Preço voltou pra cima da compra antes do
passe → pedido ignorado e limpo (aviso no WhatsApp), a regra normal segue.
**Trava entre processos + "Revisar OCO":** caso AIGENSYN #300 (22/11/2026) — DOIS processos do bot no Termux
executaram o martingale juntos (2 OCOs na mãe, 2 compras, #301 OCO_FAILED sem saldo). `processOnDrop` agora
reivindica cada passo com PATCH condicionado ao `dropState` lido (estágio + `owner` = INSTANCE_ID do processo);
passo 'moving'/'buying' de outro processo só é retomado depois de 3 min parado. Botão **"Revisar OCO"** no cartão
da compra (`GET /services/manual-oco-orders/:id/oco-review`, `POST …/fix`, `backend/bot/manual-oco/ocoReview.js`,
roda no Express, só Binance): confere mãe + filhas do martingale × OCOs abertas — cancela OCO duplicada (sem
dono, igual à de uma perna que já tem a dela), adota OCO aberta não rastreada que casa com a perna sem OCO,
senão coloca a OCO que falta (alvo/stop da linha, limitada ao saldo livre); OCO desconhecida só é listada.
**Só padrão de alta no fechamento (v1.204.0 — vale sobre o que está acima):** o corpo ≥ `minBodyPct` (5%) só dá o
ALERTA na varredura (candle aberto). No fechamento, compra SÓ se `bullishClosePattern` achar um padrão de alta marcado na
config, com qualquer corpo (candle verde, `minClosePos`, filtros de mercado e veto do padrão de baixa seguem valendo);
corpo grande sem padrão → CLOSED "sem padrão de alta no fechamento". Lista de padrões vazia = não compra. **Corpo máximo**
(`maxBodyPct`, 15; 0 = off): abertura→fechamento ACIMA disso não compra ("subiu demais"), conferido só no fechamento.
**1ª explosão** olha os `firstOfMoveCandles` candles anteriores (5/10/15/20/25, padrão 10; era 20 = `lookback`). Mesma regra no
scanner (`candlePatterns`), na seta do favorito B e na caixa Price action. `authorizedBy 'body'` só em ordens antigas.
**Varredura pós-fechamento:** além da de 15 em 15 min (candle aberto), `runPostCloseCycle` roda 30s depois do
fechamento de cada candle 4h (tenta de novo até 5 min) olhando o candle FECHADO com a regra do fechamento
(`closedOnly` + `candlePatterns`) e cria a ordem `candle_close` que faltou (`detected.postClose`) — o watcher compra no
próximo passe. Caso CITYUSDT 12/12 05:00 BRT: corpo ≥ 5% só por poucos minutos, nenhuma varredura pegou, fechou em
bullish marubozu +10,56%. Moeda com ordem daquele candle é pulada; filtros de mercado só com candles fechados.
**Barra de status do favorito B (v1.206.0):** um segmento por critério de entrada LIGADO, acesos conforme a quantidade
atendida (laranja → amarelo → verde; entrou = toda verde); mouse em cima lista cada critério com o valor e o motivo.
Na linha da tabela e no cabeçalho do gráfico (`EntryStatusBar.jsx`, `utils/breakoutStatus.js`, `useEntryStatuses`, 60s) —
`GET /services/bullish-breakout/entry-status?symbols=` (`backend/market/entryStatus.js`): vale o último sinal automático da
moeda; candle aberto ou favorita sem sinal = prévia ao vivo; ordem antiga = recalculada nos candles da época
(`recorded: false`). O watcher agora grava TUDO em `close_condition.closeCheck`, inclusive quando recusa
(`recordCloseCheck`, best-effort, não muda a decisão): `criteria` `[{ key, ok, value, need }]`
(`breakout-auto/entryCriteria.js`), candle OHLCV, `risePct`, `closePos`, `volumeRatio`, `breakoutPct`, padrão de alta/baixa e
todos os filtros de mercado ligados (`marketRegime.js` → `checks`, não só o 1º que barrou). NÃO gravado: moeda barrada ainda
na varredura (filtro de mercado / máx. de ordens) — essa só aparece no log do bot.
**Amplitude do mercado + EMA200 4h (v1.207.0, DESLIGADOS por padrão):** dois filtros de mercado novos no
`regime` (bot, watcher no fechamento, Analisar indicadores, caixa Price action, Configurações e barra de status):
`coinEma200_4h` (moeda acima da EMA200 4h; candle aberto conta na varredura, igual ao MACD) e `marketBreadth` —
% dos pares USDT da Binance (sem stablecoin/ação tokenizada) acima da própria EMA120 4h ≥ `breadthMinPct` (40) e,
com `breadthRising` (padrão sim), maior que 7 dias antes. `breakout-auto/marketBreadth.js` (~400 fetches de klines,
cache até o próximo candle 4h fechar; >20% falhando = erro → não compra), rota `GET /services/bullish-breakout/market-breadth[?fromMs=]`
(série pra caixa do gráfico + valor de agora pra luz de Configurações). Estudo 21/12/2026 (406 pares, ~250 dias 4h,
regra real do bot, +15%/−30%): sem filtro −1,8%/trade; ≥ 40% +2,0%; ≥ 40% e subindo +5,2% (barrou nov/dez). Só pares
listados hoje (viés de sobrevivência). Testes: `market-breadth.test.js`.
**Seta do sinal no favorito B (v1.180.0):** clicar numa moeda do favorito Binance desenha a seta amarela
no candle 4h de cada Explosão automática, com ou sem entrada — `GET /services/bullish-breakout/signals?symbol=`
junta as ordens do automático (`manual_oco_orders`, desfecho pelo status/erro: sem saldo, padrão de baixa…)
com o replay dos critérios (`findBreakoutSignals`, CONFIG.scan + firstOfMove, sem o volume 24h) nos candles
fechados — pega também o sinal que nem virou ordem (máx. de ordens vivas, bot parado). O rótulo da seta
mostra o padrão de alta do candle fechado e, quando foi ele que liberou (corpo < 5%), "entrou por Martelo"
etc. — o watcher grava `close_condition.closeCheck` `{ authorizedBy: 'body'|'pattern'|null, bullishPattern, bodyPct }`
no fechamento; sem ele (ordens antigas / replay) a rota recalcula o padrão nos candles.

### Watchlist curada (`rsi_multi_bot_state.curated = true`)

Moeda vigiada **indefinidamente** pelo bot mesmo que o scanner Binance nunca a sinalize (ex.:
**SKYAIUSDT só existe na Gate**). Com `curated = true`, `retireAutoFavorite` NÃO apaga a linha:
após cada trade (ou pullback/sinal não confirmado) volta pra `WATCHING` e segue aguardando o
próximo sinal — fica comprando/vendendo em loop. Cada linha roda com o `trade_config` DELA
(`resolveStrategy(row)`), e a corretora vem de `row.exchange` (`buildAdapter` → Gate = bracket
TP/SL emulado). Precisa da linha `multitrade_favorites` enabled=true (senão `multitradeWatch`
encerra a sessão).

**Como adicionar:** botão **"🤖 Bot exclusivo"** em Estatísticas → Momentum RSI (aparece ao
lado de "Baixar JSON" depois de uma pesquisa de UMA moeda). Manda a config da pesquisa pra
`POST /services/sb/rsi-momentum-curated` (`supabaseService.js#statsConfigToRsiMomentumBody`
converte pro schema do bot; anti-repique vem da config global, earlyConfirm/adx/newHigh
desligados). Migração: `supabase/add-rsi-momentum-curated-column.sql` (1×). SQL manual
alternativo: `supabase/add-skyai-curated-rsi-momentum.sql`. **Reiniciar o bot** após adicionar.

**Editar / carregar config:** depois de pesquisar UMA moeda que já é curada, o botão vira
**"✏️ Editar bot exclusivo"** (mesmo `POST`, atualiza `trade_config` da pesquisa atual) e aparece
**"⤵ Carregar config"** — `GET /services/sb/rsi-momentum-curated?symbol=` devolve a config atual
do bot já no shape do painel (`supabaseService.js#rsiMomentumConfigToStatsPrefs`, inverso de
`statsConfigToRsiMomentumBody`) e preenche os inputs/selects. Fluxo: Carregar → ajustar → Buscar →
Editar bot exclusivo → **reiniciar o bot**.

Desligar: `multitrade_favorites.enabled = false` (encerra a sessão sem vender/cancelar no
próximo sync de 3 min), depois apague as 2 linhas. Limitação: se a ENTRADA falhar (ex.: saldo),
a moeda para em `FAILED` e precisa ser reativada.

### Compra não gravada / "posição órfã" (RSI Momentum, v1.148.0)

- **Falso positivo corrigido:** o tick rodava `detectOrphanPosition` ANTES do poll da limite GTC
  armada (`rules_state.entryLimit`), então todo fill de pullback virava "posição órfã reconciliada"
  (aviso no WhatsApp + `entry_signal_time`/`rsi_entry` nulos + níveis S/R perdidos — caso BOMEUSDT
  21/09). Agora, com `entryLimit` armada, a detecção é pulada e o fill segue o caminho normal;
  fill PARCIAL que só aparece ao cancelar por expiração também vira compra (antes apagava o favorito).
- **Journal local** (`backend/bot/shared/pendingState.js` → `backend/data/bot/pending-state.json`,
  gitignored): com `durableState: true` (só o rsi-momentum) a compra e a OCO são gravadas LOCALMENTE
  antes do PATCH no Supabase. Supabase fora → o bot segue (posição/OCO já existem na corretora),
  avisa no WhatsApp e `flushPendingState` reenvia a cada tick (pula o tick enquanto pendente;
  descarta se já há OUTRA compra na linha ou passou de 24h). Sobrevive a restart.
- **Resgatar da corretora** (modal Estado do bot, botão **C** da tabela; fases A/P/C/F):
  `GET /services/sb/multitrade-rescue-position` lê saldo (livre + travado em ordens), preço médio/hora
  (FIFO dos trades, 7 dias) e a OCO aberta (`shared/rescuePosition.js`); o botão preenche o formulário e
  oferece **adotar a OCO** (`PATCH multitrade-bot-state` com `adoptOrderListId` → `rules_state.exitBracket`,
  conferido na corretora). Só Binance adota OCO (Gate: emulada, sem leitura das legs).
- **Painel × reforço rearm:** com `reentryTrigger: 'rsiRecross'` o banco mantém `phase=BOUGHT` enquanto o bot espera
  recomprar (`rules_state.rearm.awaitingReentry`), mas a moeda JÁ foi vendida no stop. O enrich expõe
  `awaitingReentry` e a UI mostra **AGUARDA RECOMPRA** (letra **R**, `displayPhase`) em vez de COMPRADO/C, sem
  "Vender"/"Comprar mais" (caso SKYAIUSDT 21/09).
