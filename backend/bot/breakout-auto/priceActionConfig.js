'use strict';

/**
 * Config do bot "Price action" (Explosão de Alta automática, bullishBreakoutAuto.js) — editável em
 * Configurações → Price action no painel (PUT /services/sb/price-action-config), gravada em
 * `price_action_bot_config` (migração supabase/add-price-action-bot-config.sql). O bot relê a cada
 * varredura (15 min) — mudança salva vale sem reiniciar. Sem linha/tabela → DEFAULTS.
 *
 * Padrão (v1.191.0) = a configuração validada na caixa Price action do gráfico: alvo +15% / stop
 * −30%, BTC 4h > EMA50, moeda > EMA20 1d, MACD 4h > 0, EMA20 1d do BTC subindo (período de baixa)
 * e moeda entre as 40 maiores altas 24h.
 *
 * `onDrop` (v1.193.0) — o que fazer se, depois da compra, o preço cair `dropPct`% (= caixa Price
 * action do gráfico, priceActionBoxSim.js): 'off' (nada), 'breakeven' (o alvo da OCO vai pro preço de
 * entrada; o stop não muda) ou 'martingale' (alvo → entrada E compra de novo `martingaleUsdt` USDT,
 * com OCO própria: alvo = preço da 1ª entrada, stop = −martingaleStopPct% do preço da 2ª compra).
 * Executado pelo manualOcoWatcher (processOnDrop). Padrão 'off'.
 */

const { DEFAULT_REGIME } = require('./marketRegime');
const { BULLISH_PATTERNS } = require('../shared/candleCloseCondition');

const TABLE = 'price_action_bot_config';

const DEFAULTS = Object.freeze({
  enabled: true,
  usdt: 20, // v1.192.0 (era 25)
  maxActive: 3,
  minBodyPct: 5,
  // v1.204.0 — no fechamento, corpo (abertura → fechamento) ACIMA disso não compra; 0 = desligado.
  maxBodyPct: 15,
  // v1.202.0 — volume 24h e volume N× DESLIGADOS por padrão (0 = off; caso ALLOUSDT 02/12 13:00 BRT:
  // corpo 5,9% barrado por vol 24h ~0,3M e volume 2,81×).
  minVolume24h: 0,
  firstOfMove: true,
  // v1.204.0 — quantos candles anteriores o firstOfMove olha (era 20).
  firstOfMoveCandles: 10,
  // v1.200.0 — critérios do candle que eram fixos no scanner (bullishBreakoutScanner.js#DEFAULTS):
  // volume do candle >= N× a média dos 20 anteriores, fechamento na parte de cima do range (0–1) e
  // rompimento (fechar acima da máxima dos 20 anteriores — desligado desde v1.199.0, caso REUSDT 30/11).
  minVolumeRatio: 0,
  minClosePos: 0.4,
  requireBreakout: false,
  // Padrões de ALTA que autorizam a compra no fechamento, com qualquer corpo (v1.204.0; minBodyPct só
  // vale na varredura) — todos por padrão. Lista vazia = o bot não compra nada.
  bullishPatterns: [...BULLISH_PATTERNS],
  targetPct: 15,
  stopPct: 30,
  regime: { ...DEFAULT_REGIME },
  onDrop: { mode: 'off', dropPct: 15, martingaleUsdt: 20, martingaleStopPct: 15 },
});

const FIRST_OF_MOVE_CANDLES = [5, 10, 15, 20, 25];
const ON_DROP_MODES = ['off', 'breakeven', 'martingale'];

const num = (v, def, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const bool = (v, def) => (typeof v === 'boolean' ? v : def);

/** Normaliza/valida (vem do painel). Stop mínimo 10% — mesmo piso de toda OCO real (manualOcoStop.js). */
function normalizePriceActionConfig(raw = {}) {
  const r = raw.regime ?? {};
  const d = DEFAULTS;
  return {
    enabled: bool(raw.enabled, d.enabled),
    usdt: num(raw.usdt, d.usdt, 6, 10_000),
    maxActive: Math.trunc(num(raw.maxActive, d.maxActive, 1, 50)),
    minBodyPct: num(raw.minBodyPct, d.minBodyPct, 0.5, 50),
    maxBodyPct: num(raw.maxBodyPct, d.maxBodyPct, 0, 500), // 0 = desligado
    minVolume24h: num(raw.minVolume24h, d.minVolume24h, 0, 1e10),
    firstOfMove: bool(raw.firstOfMove, d.firstOfMove),
    firstOfMoveCandles: FIRST_OF_MOVE_CANDLES.includes(Number(raw.firstOfMoveCandles)) ? Number(raw.firstOfMoveCandles) : d.firstOfMoveCandles,
    minVolumeRatio: num(raw.minVolumeRatio, d.minVolumeRatio, 0, 50), // 0 = desligado
    minClosePos: num(raw.minClosePos, d.minClosePos, 0, 1),
    requireBreakout: bool(raw.requireBreakout, d.requireBreakout),
    bullishPatterns: Array.isArray(raw.bullishPatterns)
      ? BULLISH_PATTERNS.filter((p) => raw.bullishPatterns.includes(p))
      : [...d.bullishPatterns],
    targetPct: num(raw.targetPct, d.targetPct, 1, 200),
    stopPct: num(raw.stopPct, d.stopPct, 10, 90),
    regime: {
      btcEma50_4h: bool(r.btcEma50_4h, d.regime.btcEma50_4h),
      coinEma20_1d: bool(r.coinEma20_1d, d.regime.coinEma20_1d),
      coinMacd4h: bool(r.coinMacd4h, d.regime.coinMacd4h),
      btcEma20_1dRising: bool(r.btcEma20_1dRising, d.regime.btcEma20_1dRising),
      // 0 = desligado
      topGainers: Math.trunc(num(r.topGainers, d.regime.topGainers, 0, 500)),
      minVolume24h: num(r.minVolume24h, d.regime.minVolume24h, 0, 1e10),
      // v1.207.0 — desligados por padrão (marketBreadth.js / marketRegime.js).
      coinEma200_4h: bool(r.coinEma200_4h, d.regime.coinEma200_4h),
      marketBreadth: bool(r.marketBreadth, d.regime.marketBreadth),
      breadthMinPct: num(r.breadthMinPct, d.regime.breadthMinPct, 0, 100),
      breadthRising: bool(r.breadthRising, d.regime.breadthRising),
    },
    onDrop: {
      mode: ON_DROP_MODES.includes(raw.onDrop?.mode) ? raw.onDrop.mode : d.onDrop.mode,
      dropPct: num(raw.onDrop?.dropPct, d.onDrop.dropPct, 1, 80),
      martingaleUsdt: num(raw.onDrop?.martingaleUsdt, d.onDrop.martingaleUsdt, 6, 10_000),
      // Mesmo piso de 10% de toda OCO real (manualOcoStop.js).
      martingaleStopPct: num(raw.onDrop?.martingaleStopPct, d.onDrop.martingaleStopPct, 10, 90),
    },
  };
}

/** Lê a config salva (via sbReq do bot). Tabela ausente / erro → DEFAULTS (o bot segue rodando). */
async function loadPriceActionConfig(sbReq, userId) {
  if (!userId) return normalizePriceActionConfig();
  try {
    const rows = await sbReq('GET', TABLE, null, `?user_id=eq.${userId}&select=config&limit=1`);
    return normalizePriceActionConfig(rows?.[0]?.config ?? {});
  } catch {
    return normalizePriceActionConfig();
  }
}

module.exports = { TABLE, DEFAULTS, ON_DROP_MODES, BULLISH_PATTERNS, normalizePriceActionConfig, loadPriceActionConfig };
