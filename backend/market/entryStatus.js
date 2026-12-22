'use strict';

/**
 * Barra de status do favorito B: quantos critérios de entrada do bot Price action (Explosão de Alta
 * automática) a moeda atendeu, e quais faltaram.
 *
 * Por moeda vale o ÚLTIMO sinal do bot (ordem automática em manual_oco_orders):
 *   - candle do sinal já fechou → critérios GRAVADOS pelo watcher (closeCheck.criteria). Ordem de
 *     antes desse registro → recalcula nos candles daquela época (`recorded: false`);
 *   - candle ainda aberto → prévia ao vivo (`provisional: true`);
 * Sem sinal nenhum (favorita posta à mão) → prévia no candle 4h de agora, com a config atual.
 */

const fetchKlines = require('../binance/fetchKlines');
const { evaluateRegime, checkMarketRegime } = require('../bot/breakout-auto/marketRegime');
const { getBreadthSeries } = require('../bot/breakout-auto/marketBreadth');
const { candleMetrics, buildEntryCriteria } = require('../bot/breakout-auto/entryCriteria');
const { findRecentBreakout } = require('./bullishBreakoutScanner');

const LIVE_TTL_MS = 45_000;
const CONCURRENCY = 6;
const KLINES = 120; // cobre MACD/EMA50 4h e o histórico do candle
const REGIME_KEYS = ['btcEma50_4h', 'coinEma20_1d', 'coinMacd4h', 'btcEma20_1dRising', 'coinEma200_4h', 'marketBreadth'];
const BOUGHT = new Set(['FILLED', 'BRACKETED', 'SELLING', 'OCO_FAILED', 'SOLD', 'CLOSED_TARGET', 'CLOSED_STOP']);

const cache = new Map(); // chave → { at, ttl, data }
async function cached(key, ttl, make) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.data;
  const data = await make();
  if (cache.size > 1000) cache.clear();
  cache.set(key, { at: Date.now(), ttl, data });
  return data;
}

const isBought = (o) => BOUGHT.has(o.status) || Number(o.fill?.avgPrice) > 0;

const pickMetrics = (m) => m && ({
  bodyPct: m.bodyPct, risePct: m.risePct, closePos: m.closePos, volumeRatio: m.volumeRatio,
  breakoutPct: m.breakoutPct, bullishPattern: m.bullishPattern ?? null, bearishPattern: m.bearishPattern ?? null,
});

/** Critérios no candle EM FORMAÇÃO. `order` = sinal esperando o fechamento (null = sem sinal). */
async function liveCriteria(symbol, interval, options, regime, bullishPatterns, order) {
  return cached(`live|${symbol}|${order?.id ?? '-'}`, LIVE_TTL_MS, async () => {
    const now = Date.now();
    const [history, rg] = await Promise.all([
      fetchKlines(symbol, interval, KLINES),
      regime ? checkMarketRegime(symbol, now, regime, { liveCandle: true }) : null,
    ]);
    const m = candleMetrics(history, { lookback: options.lookback ?? 20, bullishPatterns });
    // Sem ordem: confere a "1ª explosão" igual à varredura (nenhuma explosão nos N anteriores).
    const first = order ? true : !findRecentBreakout(history.slice(0, -1),
      { ...options, interval, withinCandles: options.firstOfMoveCandles ?? 10, firstOfMove: false, candlePatterns: false });
    return {
      candleOpenTime: Number(history[history.length - 1]?.openTime) || null,
      metrics: pickMetrics(m),
      criteria: buildEntryCriteria(m, options, {
        alerted: !!order, alertPct: order?.close_condition?.detected?.bodyPct, firstOfMove: first, regimeChecks: rg?.checks,
      }),
    };
  });
}

/** Ordem fechada sem critérios gravados: refaz a conta nos candles da época (não muda mais → cache longo). */
async function recomputeClosed(order) {
  return cached(`old|${order.id}`, 24 * 3600_000, async () => {
    const cc = order.close_condition;
    const opts = cc.confirmBreakout ?? {};
    const rgCfg = cc.regime ?? null;
    const end = cc.closeAt - 1;
    const any = (...ks) => rgCfg && ks.some((k) => rgCfg[k]);
    const [coin4h, coin1d, btc4h, btc1d, breadth] = await Promise.all([
      fetchKlines(order.symbol, cc.interval, any('coinEma200_4h') ? Math.max(KLINES, 400) : KLINES, end),
      any('coinEma20_1d') ? fetchKlines(order.symbol, '1d', 40, end) : null,
      any('btcEma50_4h') ? fetchKlines('BTCUSDT', '4h', KLINES, end) : null,
      any('btcEma20_1dRising') ? fetchKlines('BTCUSDT', '1d', 60, end) : null,
      // Amplitude: a série em cache cobre ~30 dias; ordem mais antiga fica "sem dado".
      any('marketBreadth') ? getBreadthSeries().then((d) => d.series).catch(() => null) : null,
    ]);
    const m = Number(coin4h[coin4h.length - 1]?.openTime) === cc.candleOpenTime
      ? candleMetrics(coin4h, { lookback: opts.lookback ?? 20, bullishPatterns: cc.bullishPatterns ?? null }) : null;
    let checks = [];
    if (rgCfg) {
      const only = { ...Object.fromEntries(REGIME_KEYS.map((k) => [k, !!rgCfg[k]])), breadthMinPct: rgCfg.breadthMinPct, breadthRising: rgCfg.breadthRising };
      checks = evaluateRegime({ coin4h, coin1d, btc4h, btc1d, breadth }, cc.closeAt, only).checks;
      if (rgCfg.topGainers > 0) {
        // O ranking do momento não dá pra refazer depois — só o que ficou gravado.
        const rank = cc.closeCheck?.regime?.gainerRank ?? cc.detected?.regime?.gainerRank ?? null;
        checks.push({ key: 'topGainers', ok: rank == null ? null : rank <= rgCfg.topGainers, value: rank, need: rgCfg.topGainers });
      }
    }
    return {
      metrics: pickMetrics(m),
      criteria: buildEntryCriteria(m, opts, {
        alerted: true, alertPct: cc.detected?.bodyPct, firstOfMove: true,
        // maxBodyPct só existe nas ordens da v1.204.0+; antes o corpo mínimo também autorizava.
        legacyBody: opts.maxBodyPct == null, regimeChecks: checks,
      }),
    };
  });
}

function summarize(base, criteria) {
  return { ...base, criteria, met: criteria.filter((c) => c.ok === true).length, total: criteria.length };
}

/**
 * @param {string} symbol
 * @param {object|null} order  última ordem automática da moeda (linha de manual_oco_orders)
 * @param {object} cfg         buildConfig() do bot (config salva no painel)
 */
async function entryStatusFor(symbol, order, cfg) {
  if (!order?.close_condition?.closeAt) {
    const live = await liveCriteria(symbol, cfg.interval, cfg.scan, cfg.regime, cfg.bullishPatterns, null);
    return summarize({
      symbol, state: 'none', provisional: true, recorded: false, interval: cfg.interval,
      candleOpenTime: live.candleOpenTime, order: null, metrics: live.metrics,
    }, live.criteria);
  }
  const cc = order.close_condition;
  const base = {
    symbol,
    state: isBought(order) ? 'bought' : ['NEW', 'OPEN'].includes(order.status) ? 'waiting' : 'refused',
    provisional: false, recorded: false,
    interval: cc.interval, candleOpenTime: cc.candleOpenTime,
    order: {
      id: order.id, status: order.status, error: order.error ?? null, entryKind: order.entry_kind,
      avgPrice: order.fill?.avgPrice ?? null, discountPct: cc.entryDiscount?.discountPct ?? null,
    },
  };
  const chk = cc.closeCheck;
  if (Array.isArray(chk?.criteria) && chk.criteria.length) {
    return summarize({ ...base, recorded: true, metrics: pickMetrics(chk) }, chk.criteria);
  }
  if (cc.closeAt > Date.now()) {
    const live = await liveCriteria(symbol, cc.interval, cc.confirmBreakout ?? cfg.scan, cc.regime ?? null, cc.bullishPatterns ?? null, order);
    return summarize({ ...base, provisional: true, metrics: live.metrics }, live.criteria);
  }
  const old = await recomputeClosed(order);
  return summarize({ ...base, metrics: old.metrics }, old.criteria);
}

/** Todas as moedas, poucas por vez. Falha numa moeda não derruba as outras (`error` na linha). */
async function entryStatuses(symbols, ordersBySymbol, cfg) {
  const out = {};
  let idx = 0;
  const worker = async () => {
    while (idx < symbols.length) {
      const symbol = symbols[idx++];
      try {
        out[symbol] = await entryStatusFor(symbol, ordersBySymbol.get(symbol) ?? null, cfg);
      } catch (err) {
        out[symbol] = { symbol, error: err.message, criteria: [], met: 0, total: 0 };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, symbols.length) }, worker));
  return out;
}

module.exports = { entryStatuses, entryStatusFor, _test: { clearCache: () => cache.clear() } };
