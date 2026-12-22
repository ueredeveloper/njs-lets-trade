'use strict';

const router = require('express').Router();
const supabase = require('../supabase/client');
const fetchKlines = require('../binance/fetchKlines');
const { getBullishBreakouts, findBreakoutSignals, normalizeOptions } = require('../market/bullishBreakoutScanner');
const { CONFIG: AUTO_CONFIG, SOURCE: AUTO_SOURCE, buildConfig: buildAutoConfig } = require('../bot/breakout-auto/bullishBreakoutAuto');
const { loadPriceActionConfig } = require('../bot/breakout-auto/priceActionConfig');
const { checkMarketRegime } = require('../bot/breakout-auto/marketRegime');
const { entryStatuses } = require('../market/entryStatus');
const { sbReq } = require('../bot/shared/supabaseRest');
const { bullishClosePattern, intervalMs } = require('../bot/shared/candleCloseCondition');

// GET /services/bullish-breakout?interval=4h&minBodyPct=5&minVolumeRatio=3&minClosePos=0.4
//   &lookback=20&withinCandles=1&requireBreakout=true&closedOnly=false&minVolume24h=1000000
// Todos opcionais (padrões em bullishBreakoutScanner.js#DEFAULTS). Devolve { name, list, meta }.
//   Filtros de mercado do bot (marketRegime.js), opcionais: btcEma50_4h, coinEma20_1d, coinMacd4h,
//   btcEma20_1dRising (=true), topGainers (N, 0 = off), regimeMinVolume24h, coinEma200_4h (=true),
//   marketBreadth (=true) + breadthMinPct (40) + breadthRising (true). Conferidos SÓ nas moedas que
//   explodiram, no estado de agora (candle aberto) ou no fechamento do candle (fechado) — igual ao bot.
router.get('/bullish-breakout', async (req, res) => {
  try {
    const result = await getBullishBreakouts(req.query);
    const q = req.query;
    const flag = (k) => q[k] === 'true' || q[k] === '1';
    const regime = {
      btcEma50_4h: flag('btcEma50_4h'),
      coinEma20_1d: flag('coinEma20_1d'),
      coinMacd4h: flag('coinMacd4h'),
      btcEma20_1dRising: flag('btcEma20_1dRising'),
      topGainers: Math.max(0, Math.trunc(Number(q.topGainers) || 0)),
      minVolume24h: Number.isFinite(Number(q.regimeMinVolume24h)) && q.regimeMinVolume24h !== '' && q.regimeMinVolume24h != null ? Math.max(0, Number(q.regimeMinVolume24h)) : 1_000_000,
      coinEma200_4h: flag('coinEma200_4h'),
      marketBreadth: flag('marketBreadth'),
      breadthMinPct: Number.isFinite(Number(q.breadthMinPct)) && q.breadthMinPct !== '' && q.breadthMinPct != null ? Math.min(100, Math.max(0, Number(q.breadthMinPct))) : 40,
      breadthRising: q.breadthRising !== 'false' && q.breadthRising !== '0',
    };
    const anyRegime = regime.btcEma50_4h || regime.coinEma20_1d || regime.coinMacd4h
      || regime.btcEma20_1dRising || regime.topGainers > 0 || regime.coinEma200_4h || regime.marketBreadth;
    if (!anyRegime || !result.list.length) return res.json(result);

    const ivMs = intervalMs(result.meta.options.interval);
    const now = Date.now();
    const refused = {};
    const breakouts = { ...result.meta.breakouts };
    const kept = [];
    for (const symbol of result.list) {
      const b = breakouts[symbol];
      const at = b?.closed ? b.openTime + ivMs : now;
      const rg = await checkMarketRegime(symbol, at, regime, { liveCandle: !b?.closed });
      if (rg.ok) {
        kept.push(symbol);
        breakouts[symbol] = { ...b, regime: rg.details };
      } else {
        refused[symbol] = rg.reason;
        delete breakouts[symbol];
      }
    }
    const tags = [regime.btcEma50_4h && 'B50', regime.coinEma20_1d && 'E20d', regime.coinMacd4h && 'MACD',
      regime.btcEma20_1dRising && 'BTCd', regime.topGainers > 0 && `T${regime.topGainers}`,
      regime.coinEma200_4h && 'E200', regime.marketBreadth && `AMP${regime.breadthMinPct}${regime.breadthRising ? '↑' : ''}`].filter(Boolean);
    res.json({
      ...result,
      name: `${result.name}|${tags.join('+')}`,
      list: kept,
      meta: { ...result.meta, breakouts, regime, regimeRefused: refused },
    });
  } catch (err) {
    const badRequest = /inválido|deve estar/.test(err.message);
    if (!badRequest) console.error('[bullish-breakout]', err.message);
    res.status(badRequest ? 400 : 502).json({ error: err.message });
  }
});

// GET /services/bullish-breakout/market-breadth[?fromMs=]
// Amplitude do mercado (marketBreadth.js): % dos pares USDT acima da EMA120 4h, um ponto por candle 4h
// fechado. `fromMs` = de quando a série precisa começar (caixa Price action do gráfico; até ~150 dias).
// Devolve { series: [{ openTime, pct }], now: { pct, prevPct, change, at }, symbols, computedAt, emaPeriod }.
// 1ª chamada de cada candle 4h busca ~400 pares (pode levar uns segundos); depois sai do cache.
router.get('/bullish-breakout/market-breadth', async (req, res) => {
  try {
    const { getBreadthSeries, breadthAt } = require('../bot/breakout-auto/marketBreadth');
    const fromMs = Number(req.query.fromMs);
    const data = await getBreadthSeries({ sinceMs: Number.isFinite(fromMs) && fromMs > 0 ? fromMs : null });
    const from = Number.isFinite(fromMs) && fromMs > 0 ? fromMs - 8 * 86_400_000 : 0;
    res.json({
      series: data.series.filter((p) => p.openTime >= from).map(({ openTime, pct }) => ({ openTime, pct })),
      now: breadthAt(data.series, Date.now()),
      symbols: data.symbols,
      computedAt: data.computedAt,
      emaPeriod: data.emaPeriod,
    });
  } catch (err) {
    console.error('[bullish-breakout/market-breadth]', err.message);
    res.status(502).json({ error: err.message });
  }
});

// GET /services/bullish-breakout/market-state[?topGainers=40&minVolume24h=1000000]
// Estado AGORA dos filtros de mercado do bot (luzes em Configurações → Price action): BTC 4h vs.
// EMA50, EMA20 1d do BTC subindo e, pras N maiores altas 24h, EMA20 1d / MACD 4h de cada moeda.
// Cache de 3 min por (topGainers, volume) — o painel pode reabrir à vontade.
const marketStateCache = new Map();
router.get('/bullish-breakout/market-state', async (req, res) => {
  const topGainers = Math.min(100, Math.max(1, Math.trunc(Number(req.query.topGainers) || 40)));
  const rawMv = req.query.minVolume24h;
  const minVolume24h = rawMv != null && rawMv !== '' && Number.isFinite(Number(rawMv)) ? Math.max(0, Number(rawMv)) : 1_000_000; // 0 = sem mínimo
  const key = `${topGainers}|${minVolume24h}`;
  const hit = marketStateCache.get(key);
  if (hit && Date.now() - hit.at < 3 * 60_000 && req.query.fresh !== '1') return res.json(hit.data);
  try {
    const { marketStateNow } = require('../bot/breakout-auto/marketRegime');
    const data = await marketStateNow({ topGainers, minVolume24h });
    marketStateCache.set(key, { at: Date.now(), data });
    res.json(data);
  } catch (err) {
    console.error('[bullish-breakout/market-state]', err.message);
    res.status(502).json({ error: err.message });
  }
});

// GET /services/bullish-breakout/signals?symbol=OGUSDT[&limit=300]
// Sinais da Explosão automática numa moeda (seta do sinal no gráfico do favorito B), com ou sem
// entrada. Junta duas fontes:
//   1. ordens que o automático gravou (manual_oco_orders, close_condition.source) — status/erro
//      dizem o que aconteceu (comprou, fechou em padrão de baixa, sem saldo...);
//   2. replay dos critérios do automático (CONFIG.scan, firstOfMove) nos candles fechados — pega o
//      sinal que nem virou ordem (máx. de ordens vivas, moeda já com OCO, bot parado...).
// O volume 24h do automático não entra no replay (não há histórico dele por candle).
router.get('/bullish-breakout/signals', async (req, res) => {
  const symbol = String(req.query.symbol ?? '').toUpperCase();
  if (!/^[A-Z0-9]{2,30}$/.test(symbol)) return res.status(400).json({ error: 'symbol obrigatório' });
  const limit = Math.min(1000, Math.max(50, Number(req.query.limit) || 300));
  try {
    // Critérios SALVOS no painel (Configurações → Price action), os mesmos que o bot relê a cada varredura.
    const pa = await loadPriceActionConfig(sbReq, process.env.SUPABASE_DEFAULT_USER_ID);
    const autoCfg = buildAutoConfig(pa);
    const opts = normalizeOptions({ interval: AUTO_CONFIG.interval, ...autoCfg.scan, bullishPatterns: autoCfg.bullishPatterns });
    const [candles, ordersRes] = await Promise.all([
      fetchKlines(symbol, opts.interval, limit),
      supabase.from('manual_oco_orders')
        .select('id, status, error, entry_kind, close_condition, fill, created_at')
        .eq('symbol', symbol).eq('close_condition->>source', AUTO_SOURCE)
        .order('id', { ascending: false }).limit(100),
    ]);
    const orders = ordersRes.error ? [] : (ordersRes.data ?? []);

    // Padrão de alta do candle (v1.187.0) — o mesmo bullishClosePattern que o watcher usa no
    // fechamento; no candle ainda aberto não vale (pode mudar até fechar).
    const num = candles.map((k) => ({
      openTime: Number(k.openTime), open: Number(k.open), high: Number(k.high), low: Number(k.low), close: Number(k.close),
    }));
    const ivMs = intervalMs(opts.interval);
    const idxByTime = new Map(num.map((k, i) => [k.openTime, i]));
    const patternAt = (t) => {
      const i = idxByTime.get(t);
      return i == null ? null : bullishClosePattern(num[i], num.slice(Math.max(0, i - 4), i));
    };

    // Duas passadas: só corpo (o que o scan do bot detecta, inclusive explosão que depois fechou em
    // padrão de baixa) + regra do fechamento (candlePatterns: só padrão de alta, sem padrão de
    // baixa). A 2ª diz se o bot compraria e acrescenta os candles liberados só pelo padrão.
    const byRule = new Map(findBreakoutSignals(candles, { ...opts, candlePatterns: true }).map((s) => [s.openTime, s]));
    const byCandle = new Map();
    const addReplay = (s) => {
      if (byCandle.has(s.openTime)) return;
      const atClose = byRule.get(s.openTime);
      byCandle.set(s.openTime, {
        candleOpenTime: s.openTime, closed: s.closed, price: s.close,
        bodyPct: s.bodyPct, volumeRatio: s.volumeRatio, order: null,
        bullishPattern: s.closed ? patternAt(s.openTime) : null,
        authorizedBy: s.closed ? (atClose?.authorizedBy ?? null) : null,
      });
    };
    findBreakoutSignals(candles, opts).forEach(addReplay);
    byRule.forEach(addReplay);
    for (const o of orders) {
      const t = Number(o.close_condition?.candleOpenTime);
      if (!Number.isFinite(t)) continue;
      const cur = byCandle.get(t) ?? {
        candleOpenTime: t, closed: true, price: num[idxByTime.get(t)]?.close ?? null,
        bodyPct: o.close_condition?.detected?.bodyPct ?? null,
        volumeRatio: o.close_condition?.detected?.volumeRatio ?? null,
        order: null, bullishPattern: t + ivMs <= Date.now() ? patternAt(t) : null, authorizedBy: null,
      };
      if (!cur.order) {
        // Registro do fechamento gravado pelo watcher: vale mais que o replay (é o que o bot decidiu).
        const chk = o.close_condition?.closeCheck;
        if (chk) {
          cur.authorizedBy = chk.authorizedBy ?? null;
          cur.bullishPattern = chk.bullishPattern ?? cur.bullishPattern;
          if (chk.bodyPct != null) cur.bodyPct = chk.bodyPct;
        }
        cur.order = {
          id: o.id, status: o.status, error: o.error ?? null, avgPrice: o.fill?.avgPrice ?? null,
          entryKind: o.entry_kind, discountPct: o.close_condition?.entryDiscount?.discountPct ?? null,
        };
      }
      byCandle.set(t, cur);
    }
    const signals = [...byCandle.values()].sort((a, b) => a.candleOpenTime - b.candleOpenTime);
    res.json({ symbol, interval: opts.interval, signals, ordersError: ordersRes.error?.message ?? null });
  } catch (err) {
    console.error('[bullish-breakout/signals]', symbol, err.message);
    res.status(502).json({ error: err.message });
  }
});

// GET /services/bullish-breakout/entry-status?symbols=OGUSDT,WLFIUSDT (até 100)
// Barra de status do favorito B: critérios de entrada do bot atendidos / não atendidos no último
// sinal de cada moeda (ver market/entryStatus.js). `{ statuses: { SYMBOL: {...} }, at }`.
router.get('/bullish-breakout/entry-status', async (req, res) => {
  const symbols = [...new Set(String(req.query.symbols ?? '').toUpperCase().split(',').map((s) => s.trim()))]
    .filter((s) => /^[A-Z0-9]{2,30}$/.test(s)).slice(0, 100);
  if (!symbols.length) return res.status(400).json({ error: 'symbols obrigatório' });
  try {
    const [pa, { data, error }] = await Promise.all([
      loadPriceActionConfig(sbReq, process.env.SUPABASE_DEFAULT_USER_ID),
      supabase.from('manual_oco_orders')
        .select('id, symbol, status, error, entry_kind, close_condition, fill')
        .in('symbol', symbols).eq('close_condition->>source', AUTO_SOURCE)
        .order('id', { ascending: false }).limit(1000),
    ]);
    if (error) throw new Error(error.message);
    const lastBySymbol = new Map();
    for (const o of data ?? []) if (!lastBySymbol.has(o.symbol)) lastBySymbol.set(o.symbol, o);
    res.json({ at: Date.now(), statuses: await entryStatuses(symbols, lastBySymbol, buildAutoConfig(pa)) });
  } catch (err) {
    console.error('[bullish-breakout/entry-status]', err.message);
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
