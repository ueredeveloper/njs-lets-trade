'use strict';

/**
 * Raio-X dos critérios de entrada da Explosão de Alta automática (Price action) num candle: cada
 * critério LIGADO na config vira um item `{ key, ok, value, need }` — ok true/false, null = sem dado.
 * NÃO decide compra (quem decide é manualOcoWatcher#processCandleClose); serve pra gravar no banco
 * (close_condition.closeCheck.criteria) e pra barra de status do favorito B
 * (GET /services/bullish-breakout/entry-status, backend/market/entryStatus.js).
 *
 * `keys`: alert (subiu o mínimo do alerta), firstOfMove, green, closePos, volume, breakout, maxBody,
 * noBearish, bullishPattern — ou bodyOrPattern nas ordens de antes da v1.204.0, quando o corpo mínimo
 * também autorizava — e os filtros de mercado (marketRegime.js#checks).
 */

const { bearishClosePattern, bullishClosePattern } = require('../shared/candleCloseCondition');

const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

const toNum = (c) => ({
  openTime: Number(c.openTime), open: Number(c.open), high: Number(c.high), low: Number(c.low),
  close: Number(c.close), volume: Number(c.volume),
});

/**
 * Medidas do ÚLTIMO candle de `history` (ascendente). `lookback` = candles da média de volume/máxima.
 * Histórico curto → volumeRatio/breakoutPct null.
 */
function candleMetrics(history, { lookback = 20, bullishPatterns = null } = {}) {
  const cs = (history ?? []).map(toNum);
  const c = cs[cs.length - 1];
  if (!c || !(c.open > 0) || !(c.high >= c.low)) return null;
  const prev = cs.slice(0, -1);
  const ref = prev.slice(-lookback);
  const full = ref.length >= lookback;
  const avgVol = full ? ref.reduce((s, x) => s + x.volume, 0) / ref.length : NaN;
  const priorHigh = full ? Math.max(...ref.map((x) => x.high)) : NaN;
  const last4 = prev.slice(-4);
  return {
    candle: c,
    bodyPct: r2(((c.close - c.open) / c.open) * 100),
    risePct: r2(((c.high - c.open) / c.open) * 100),
    closePos: c.high > c.low ? r2((c.close - c.low) / (c.high - c.low)) : null,
    volumeRatio: avgVol > 0 ? r2(c.volume / avgVol) : null,
    breakoutPct: priorHigh > 0 ? r2((c.close / priorHigh - 1) * 100) : null,
    bearishPattern: bearishClosePattern(c, last4),
    bullishPattern: bullishClosePattern(c, last4, bullishPatterns),
  };
}

/**
 * @param {object} m        candleMetrics()
 * @param {object} options  critérios do scanner (close_condition.confirmBreakout / CONFIG.scan)
 * @param {object} [extra]
 * @param {boolean} [extra.alerted]       a varredura já pegou a explosão (ordem criada) → alerta ok
 * @param {number}  [extra.alertPct]      corpo visto na varredura (detected.bodyPct)
 * @param {boolean|null} [extra.firstOfMove]  resultado do "só a 1ª explosão" (ordem criada = true)
 * @param {boolean} [extra.legacyBody]    ordem de antes da v1.204.0: corpo mínimo OU padrão autorizava
 * @param {Array}   [extra.regimeChecks]  marketRegime.js → checks
 */
function buildEntryCriteria(m, options = {}, { alerted = false, alertPct = null, firstOfMove = null, legacyBody = false, regimeChecks = [] } = {}) {
  if (!m) return [];
  const o = options;
  const out = [];
  const add = (key, ok, value, need = null) => out.push({ key, ok, value: value ?? null, need });
  const atLeast = (v, min) => (v == null ? null : v >= min);
  const minBody = Number(o.minBodyPct ?? 5);

  add('alert', alerted || m.risePct >= minBody, Math.max(m.risePct, Number(alertPct) || 0), minBody);
  if (o.firstOfMove) add('firstOfMove', firstOfMove, null, o.firstOfMoveCandles ?? null);
  add('green', m.bodyPct > 0, m.bodyPct);
  if (Number(o.minClosePos) > 0) add('closePos', atLeast(m.closePos, Number(o.minClosePos)), m.closePos, Number(o.minClosePos));
  if (Number(o.minVolumeRatio) > 0) add('volume', atLeast(m.volumeRatio, Number(o.minVolumeRatio)), m.volumeRatio, Number(o.minVolumeRatio));
  if (o.requireBreakout) add('breakout', m.breakoutPct == null ? null : m.breakoutPct > 0, m.breakoutPct);
  if (Number(o.maxBodyPct) > 0) add('maxBody', m.bodyPct <= Number(o.maxBodyPct), m.bodyPct, Number(o.maxBodyPct));
  add('noBearish', !m.bearishPattern, m.bearishPattern);
  if (legacyBody) add('bodyOrPattern', m.bodyPct >= minBody || !!m.bullishPattern, m.bullishPattern ?? m.bodyPct, minBody);
  else add('bullishPattern', !!m.bullishPattern, m.bullishPattern);
  for (const c of regimeChecks ?? []) out.push({ key: c.key, ok: c.ok, value: c.value ?? null, need: c.need ?? null });
  return out;
}

/** Campos do candle + critérios a juntar no closeCheck gravado pelo watcher. */
function closeCheckRecord(m, criteria) {
  if (!m) return {};
  const { open, high, low, close, volume } = m.candle;
  return {
    bearishPattern: m.bearishPattern,
    risePct: m.risePct, closePos: m.closePos, volumeRatio: m.volumeRatio, breakoutPct: m.breakoutPct,
    candle: { open, high, low, close, volume: Number.isFinite(volume) ? volume : null },
    criteria,
  };
}

module.exports = { candleMetrics, buildEntryCriteria, closeCheckRecord };
