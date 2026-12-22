'use strict';

/**
 * Amplitude do mercado (v1.207.0): % dos pares USDT da Binance (sem stablecoin / ação tokenizada)
 * que fecharam o candle 4h ACIMA da própria EMA120 4h (~20 dias). Filtro de mercado `marketBreadth`
 * da Explosão de Alta (marketRegime.js): só compra com a amplitude >= `breadthMinPct` e, com
 * `breadthRising`, maior que a de 7 dias antes.
 *
 * Estudo 21/12/2026 (406 pares, ~250 dias de 4h, config real do bot — padrão de alta, corpo <= 15%,
 * MACD 4h > 0 —, alvo +15% / stop −30%, com taxa): sem filtro 2.832 sinais, 41%, −1,8%/trade;
 * amplitude >= 40%: 826, 50%, +2,0%; >= 40% e subindo em 7 dias: 453, 56%, +5,2% (barrava nov/dez
 * inteiros, quando a média foi −9%/trade). Ressalva: só os pares listados HOJE (moeda deslistada
 * some da conta) e o período bom do estudo é quase só ago/set.
 *
 * Custo: um fetch de klines por par (~400) — por isso a série fica em cache até o próximo candle 4h
 * fechar, e só é buscada com o filtro ligado.
 */

const fetchKlines = require('../../binance/fetchKlines');
const { getActiveUsdtPairs } = require('../../binance/getActiveUsdtPairs');
const { getSymbolCategories } = require('../../utils/assetCategories');

const H4 = 4 * 3_600_000;
const D1 = 86_400_000;
const EMA_PERIOD = 120;
const LOOKBACK_MS = 7 * D1; // "subindo" = maior que a de 7 dias antes
const MIN_SYMBOLS = 50;     // timestamp com menos pares que isso (início da série) não conta
const CONCURRENCY = 8;
// Tamanhos de busca (candles 4h por par): o menor que cobre o pedido. 300 = ~50 dias, sobram ~30 de série.
const SIZES = [300, 600, 1000];

function ema(values, period) {
  const out = Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let e = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = e;
  for (let i = period; i < values.length; i++) { e = values[i] * k + e * (1 - k); out[i] = e; }
  return out;
}

/**
 * Série PURA da amplitude. `bySymbol` = { SYM: [{ openTime, close }] } (candles 4h ascendentes).
 * Só entram candles FECHADOS até `nowMs`. @returns {Array<{ openTime, pct, n }>} ascendente
 */
function computeBreadthSeries(bySymbol, nowMs = Date.now(), period = EMA_PERIOD) {
  const agg = new Map();
  for (const cs of Object.values(bySymbol ?? {})) {
    const rows = (cs ?? [])
      .map((c) => ({ openTime: Number(c.openTime), close: Number(c.close) }))
      .filter((c) => Number.isFinite(c.openTime) && Number.isFinite(c.close) && c.openTime + H4 <= nowMs);
    const e = ema(rows.map((c) => c.close), period);
    rows.forEach((c, i) => {
      if (e[i] == null) return;
      const a = agg.get(c.openTime) ?? [0, 0];
      a[0] += 1;
      if (c.close > e[i]) a[1] += 1;
      agg.set(c.openTime, a);
    });
  }
  return [...agg.entries()]
    .filter(([, [n]]) => n >= MIN_SYMBOLS)
    .map(([openTime, [n, up]]) => ({ openTime, pct: +((up / n) * 100).toFixed(2), n }))
    .sort((a, b) => a.openTime - b.openTime);
}

/** Último ponto com candle fechado até `t`, ou null. */
function pointAt(series, t) {
  let lo = 0; let hi = series.length - 1; let ans = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].openTime + H4 <= t) { ans = series[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/**
 * Amplitude no fechamento `closeMs` e 7 dias antes. Sem ponto (série curta / antiga demais) → null.
 * Ponto "atual" com mais de 8h de atraso também → null (não decide com dado velho).
 * @returns {{ pct: number, prevPct: number|null, change: number|null, at: number }|null}
 */
function breadthAt(series, closeMs) {
  const cur = pointAt(series ?? [], closeMs);
  if (!cur || closeMs - (cur.openTime + H4) > 2 * H4) return null;
  const prev = pointAt(series, cur.openTime + H4 - LOOKBACK_MS);
  const prevOk = prev && cur.openTime - prev.openTime >= LOOKBACK_MS - H4;
  return {
    pct: cur.pct,
    prevPct: prevOk ? prev.pct : null,
    change: prevOk ? +(cur.pct - prev.pct).toFixed(2) : null,
    at: cur.openTime,
  };
}

const isUntradable = (sym) => getSymbolCategories(sym).some((c) => c === 'stablecoins' || c === 'tokenizedStocks');

// Cache por (tamanho, candle 4h fechado mais recente): a série só muda quando fecha um candle 4h.
// 60s de folga depois do fechamento pra Binance já ter o candle.
const cache = new Map(); // size → { bucket, promise, data }
const bucketNow = () => Math.floor((Date.now() - 60_000) / H4);

async function buildSeries(size) {
  const { list } = await getActiveUsdtPairs();
  const symbols = list.filter((s) => !isUntradable(s));
  const bySymbol = {};
  let failed = 0;
  let i = 0;
  async function worker() {
    while (i < symbols.length) {
      const sym = symbols[i++];
      try {
        bySymbol[sym] = (await fetchKlines(sym, '4h', size)).map((c) => ({ openTime: c.openTime, close: c.close }));
      } catch {
        failed += 1;
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (failed > symbols.length * 0.2) throw new Error(`amplitude: ${failed}/${symbols.length} pares sem candles`);
  const series = computeBreadthSeries(bySymbol, Date.now());
  if (!series.length) throw new Error('amplitude: série vazia');
  return { series, symbols: symbols.length - failed, computedAt: Date.now(), emaPeriod: EMA_PERIOD };
}

/**
 * Série da amplitude (cache até o próximo candle 4h). `sinceMs` = de quando a série precisa começar
 * (caixa do gráfico); omitido = o mínimo (~30 dias). Pedidos simultâneos dividem a mesma busca.
 */
async function getBreadthSeries({ sinceMs = null } = {}) {
  const needCandles = sinceMs == null ? 0 : Math.ceil((Date.now() - sinceMs) / H4) + EMA_PERIOD + Math.ceil(LOOKBACK_MS / H4) + 6;
  const size = SIZES.find((s) => s >= needCandles) ?? SIZES[SIZES.length - 1];
  const bucket = bucketNow();
  // Uma série maior e atual também serve.
  for (const [s, e] of cache) if (s >= size && e.bucket === bucket && e.data) return e.data;
  const hit = cache.get(size);
  if (hit && hit.bucket === bucket) return hit.promise;
  const promise = buildSeries(size).then((data) => {
    const cur = cache.get(size);
    if (cur && cur.promise === promise) cur.data = data;
    return data;
  });
  cache.set(size, { bucket, promise, data: null });
  promise.catch(() => { if (cache.get(size)?.promise === promise) cache.delete(size); });
  return promise;
}

module.exports = {
  EMA_PERIOD, LOOKBACK_MS, computeBreadthSeries, breadthAt, getBreadthSeries,
  _test: { resetCache: () => cache.clear() },
};
