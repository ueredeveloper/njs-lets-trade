import { useState, useEffect } from 'react';
import { useCurrency } from '../contexts/CurrencyContext';
import { fetchCandlesAndIndicators, fetchIndicatorSearch, fetchMaFilter, fetchMaTimeAboveFilter, fetchMaCrossoverFilter, fetchMaCompareFilter, fetchMaDistanceFilter, fetchIndicatorGrowthFilter, fetchMarketCapFilter, fetchBollingerBandPositionFilter, fetchBollingerBandWidthFilter, fetchBollingerMedianTrendFilter, fetchVwapPositionFilter, fetchVwapBandWidthFilter, fetchVwapBandExpansionFilter, fetchRsiMomentumWatchlist, fetchRsiMomentumNearMisses, getRsiMomentumConfig, getRsiMomentumCuratedBot, getRsiMomentumCuratedList, fetchGateCoinsFilter, fetchBullishBreakoutFilter, getPriceActionConfig, fetchUserPrefs, saveUserPrefs, clearRecentIndicators } from '../services/api';
import { RSI_MOMENTUM_ALL_INTERVALS, RSI_MOMENTUM_SR_INTERVAL_OPTIONS, RSI_MOMENTUM_SR_CANDLE_COUNT_OPTIONS } from '../constants/rsiMomentumConfigSchema';
import { useI18n } from '../i18n';
import {
  createRsiFilter,
  lastRsiAbove10Bellow20, lastRsiAbove20Bellow30, lastRsiAbove30Bellow40,
  lastRsiAbove40Bellow50, lastRsiAbove50Bellow60, lastRsiAbove60Bellow70,
  lastRsiAbove70Bellow80, lastRsiAbove80Bellow90, lastRsiAbove70Bellow99,
} from '../utils/createRsiFilter';
import {
  createIchimokuFilter,
  conversionAboveBase, conversionBellowBase,
  conversionAboveSpanA, conversionAboveSpanB, conversionAboveSpanAAndSpanB,
  conversionAboveHighCandle, conversionAboveLowCandle, conversionAboveCloseCandle,
} from '../utils/createIchimokuFilter';
import Tooltip from './Tooltip';
import { MA_CROSS_PERIOD_MIN, MA_CROSS_PERIOD_MAX } from '../constants/maCrossConfigSchema';
import { buildMaCrossFilterName, buildMaCompareFilterName, buildMaDistanceFilterName, buildIndicatorGrowthFilterName, buildBollingerBandWidthFilterName, buildBollingerMedianTrendFilterName, buildVwapBandWidthFilterName, buildVwapBandExpansionFilterName, nearMissReasonAcronym } from '../utils/filterNames';
import { BULLISH_PATTERN_FIELDS, REGIME_FIELDS } from '../constants/priceActionFields';

const INTERVAL_MS = {
  '1m': 60_000, '3m': 180_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000,
  '1h': 3_600_000, '2h': 7_200_000, '4h': 14_400_000, '8h': 28_800_000, '1d': 86_400_000,
};

function finestInterval(a, b) {
  return (INTERVAL_MS[a] ?? 3_600_000) <= (INTERVAL_MS[b] ?? 3_600_000) ? a : b;
}

/** Intervalos de candle das MAs (uma busca por intervalo). */
function resolveMacrossIntervalPairs(ind) {
  if (ind.mixedIntervals) {
    const iv1 = ind.ma1Interval ?? ind.intervals?.[0] ?? '15m';
    const iv2 = ind.ma2Interval ?? ind.intervals?.[0] ?? '15m';
    return [{ iv1, iv2 }];
  }
  const list = ind.intervals?.length ? ind.intervals : ['15m'];
  return list.map((iv) => ({ iv1: iv, iv2: iv }));
}

/** Janelas temporais “cruzou há” (uma busca por id; independente do intervalo de candle). */
function resolveMacrossAgeWindows(ind) {
  if (ind.ageWindows?.length) return ind.ageWindows;
  if (ind.maxAgeMin != null && ind.maxAgeMin !== '') return [ind.maxAgeMin];
  return ['last'];
}

function macrossAgeLabel(id, t) {
  const opt = MA_CROSS_AGE_OPTIONS.find((a) => a.id === id);
  return opt ? t(opt.labelKey) : id;
}

const MA_CROSS_MODES = [
  { id: 'cross_up',   labelKey: 'macross.mode.cross_up' },
  { id: 'cross_down', labelKey: 'macross.mode.cross_down' },
  { id: 'near_up',    labelKey: 'macross.mode.near_up' },
  { id: 'near_down',  labelKey: 'macross.mode.near_down' },
];

const MA_CROSS_AGE_OPTIONS = [
  { id: 'last', labelKey: 'macross.age.last' },
  { id: '1',    labelKey: 'macross.age.1' },
  { id: '5',    labelKey: 'macross.age.5' },
  { id: '15',   labelKey: 'macross.age.15' },
  { id: '30',   labelKey: 'macross.age.30' },
  { id: '60',   labelKey: 'macross.age.60' },
  { id: '240',  labelKey: 'macross.age.240' },
  { id: '1440', labelKey: 'macross.age.1440' },
];

const INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w'];

/** Valores de RSI de sinal (limiar de cruzamento de entrada) oferecidos nos formulários Momentum RSI. */
const MOMENTUM_RSI_SIGNAL_OPTIONS = [55, 60, 63, 65, 67, 68, 69, 70, 72, 74, 75, 78, 80];

/** Faixas de volume 24h (USDT) do filtro "Moedas Gate.io". '' = sem limite. */
const GATE_VOLUME_OPTIONS = [
  { value: '', label: '—' },
  { value: '50000', label: '$50k' },
  { value: '100000', label: '$100k' },
  { value: '250000', label: '$250k' },
  { value: '500000', label: '$500k' },
  { value: '1000000', label: '$1M' },
  { value: '2000000', label: '$2M' },
  { value: '3000000', label: '$3M' },
  { value: '5000000', label: '$5M' },
  { value: '10000000', label: '$10M' },
  { value: '25000000', label: '$25M' },
];

// Explosão de Alta (bullishBreakoutScanner.js): corpo verde mínimo e volume × média dos 20 anteriores
const BULLISH_BREAKOUT_BODY_OPTIONS = ['2', '3', '4', '5', '7', '10', '15'];
const BULLISH_BREAKOUT_VOLUME_OPTIONS = ['0', '1.5', '2', '3', '5', '10'];
// Volume 24h mínimo (USDT) — padrão 1M, igual ao bot price action (bullishBreakoutAuto.js CONFIG.scan).
const BULLISH_BREAKOUT_VOL24H_OPTIONS = [
  { value: '0', label: 'sem mínimo' },
  { value: '500000', label: '0,5M' },
  { value: '1000000', label: '1M' },
  { value: '1500000', label: '1,5M' },
];
const BULLISH_BREAKOUT_VOL24H_DEFAULT = '0'; // v1.202.0 — desligado (igual ao bot)
// Fechamento no alto do range (0–1) e ranking de alta 24h (0 = desligado).
const BULLISH_BREAKOUT_CLOSEPOS_OPTIONS = ['0', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8'];
const BULLISH_BREAKOUT_TOP_OPTIONS = ['0', '10', '20', '40', '60', '100'];
// Garante que o valor atual (vindo do bot) apareça no <select> mesmo fora da lista padrão.
const withValue = (list, v) => (v == null || list.includes(String(v)) ? list : [...list, String(v)].sort((a, b) => Number(a) - Number(b)));

/**
 * Padrão da Explosão de Alta = como o bot price action está rodando AGORA (config salva em
 * Configurações → Price action, GET /services/sb/price-action-config). Carregado 1× por sessão.
 */
function botBreakoutDefaults(pa) {
  return {
    minBodyPct: String(pa.minBodyPct ?? 5),
    minVolumeRatio: String(pa.minVolumeRatio ?? 0),
    minClosePos: String(pa.minClosePos ?? 0.4),
    requireBreakout: pa.requireBreakout === true,
    firstOfMove: pa.firstOfMove !== false,
    // O bot avalia o candle em formação na varredura e confere padrões no fechamento.
    closedOnly: false,
    candlePatterns: true,
    bullishPatterns: Array.isArray(pa.bullishPatterns) ? [...pa.bullishPatterns] : BULLISH_PATTERN_FIELDS.map((f) => f.key),
    minVolume24h: String(pa.minVolume24h ?? BULLISH_BREAKOUT_VOL24H_DEFAULT),
    regime: {
      btcEma50_4h: !!pa.regime?.btcEma50_4h,
      coinEma20_1d: !!pa.regime?.coinEma20_1d,
      coinMacd4h: !!pa.regime?.coinMacd4h,
      btcEma20_1dRising: !!pa.regime?.btcEma20_1dRising,
      topGainers: Number(pa.regime?.topGainers ?? 0),
      minVolume24h: Number(pa.regime?.minVolume24h ?? 1_000_000),
    },
  };
}
let botBreakoutDefaultsPromise = null;
let botBreakoutDefaultsCache = null;
function loadBotBreakoutDefaults(force = false) {
  if (!botBreakoutDefaultsPromise || force) {
    botBreakoutDefaultsPromise = getPriceActionConfig().then((pa) => {
      botBreakoutDefaultsCache = botBreakoutDefaults(pa);
      return botBreakoutDefaultsCache;
    }).catch(() => {
      botBreakoutDefaultsPromise = null;
      return null;
    });
  }
  return botBreakoutDefaultsPromise;
}
const vol24hLabel = (v) => BULLISH_BREAKOUT_VOL24H_OPTIONS.find((o) => o.value === String(v))?.label ?? `${Number(v) / 1e6}M`;

const GATE_PRESENCE_OPTIONS = [
  { value: 'only_gate', labelKey: 'gatecoins.presence.only_gate' },
  { value: 'only_overlap', labelKey: 'gatecoins.presence.only_overlap' },
  { value: 'any', labelKey: 'gatecoins.presence.any' },
];

/** Separador de período do filtro "Momentum RSI · Quase-compra" — ver fetchRsiMomentumNearMisses.js. */
const NEAR_MISS_PERIOD_OPTIONS = [
  { value: '1h', labelKey: 'ind.near_miss_period_1h' },
  { value: '2h', labelKey: 'ind.near_miss_period_2h' },
  { value: '4h', labelKey: 'ind.near_miss_period_4h' },
  { value: '6h', labelKey: 'ind.near_miss_period_6h' },
  { value: '12h', labelKey: 'ind.near_miss_period_12h' },
  { value: 'hoje', labelKey: 'ind.near_miss_period_today' },
  { value: '3d', labelKey: 'ind.near_miss_period_3d' },
  { value: '7d', labelKey: 'ind.near_miss_period_7d' },
  { value: '30d', labelKey: 'ind.near_miss_period_30d' },
  { value: 'tudo', labelKey: 'ind.near_miss_period_all' },
];

/** Motivos de bloqueio registrados em rsi_momentum_near_misses — ver
 *  strategyEngine.js#evaluateEntrySignal (RSI_NOT_CROSSING/ENTRY_OFF/INSUFFICIENT_DATA nunca
 *  são gravados, não aparecem aqui). */
const NEAR_MISS_REASONS = [
  'RSI_VOLATILE_NEAR_THRESHOLD', 'SPIKE_TOO_LARGE', 'BANDWIDTH_TOO_LOW', 'BANDWIDTH_NO_DATA',
  'RSI5M_TOO_LOW', 'RSI5M_NO_DATA', 'MACD_HISTOGRAM_NEGATIVE', 'HIGHER_RSI_TOO_LOW',
  'EMA_CROSS_BEARISH', 'SR_NO_DISCOUNT', 'SR_NO_DATA',
];

const INTERVAL_LABELS = {
  '1m': '1 minuto', '5m': '5 minutos', '15m': '15 minutos',
  '1h': '1 hora', '2h': '2 horas', '4h': '4 horas',
  '6h': '6 horas', '8h': '8 horas', '12h': '12 horas',
  '1d': '1 dia', '3d': '3 dias', '1w': '1 semana',
};

// Descrições e labels traduzidos via t() dentro dos componentes

const EMPTY_INDICATOR = { type: '', intervals: ['8h'] };

// Formulários Momentum RSI — Trade Geral (config global) e Trade Exclusivo (bot curado), usados
// nos formulários prontos. Nascem com os valores mais usados pelo usuário — campo já definido não
// é sobrescrito pelo prefill da config ao vivo do bot (ver useEffect de prefill em IndicatorRow,
// que só toca em campo `undefined`).
// Valores conferidos direto no Supabase (rsi_momentum_global_config / rsi_multi_bot_state, campo
// entry.supportResistance) em 23/09/2026 — os dois bots rodam S/R 4h · 200 candles.
const MOMENTUM_GERAL_PRESET = {
  type: 'botReadiness', mode: 'contention',
  tradeInterval: '15m', srInterval: '4h', srCandleCount: '200', rsiSignal: '69',
};
const MOMENTUM_SKYAI_PRESET = {
  type: 'botReadinessCurated', mode: 'contention', symbol: 'SKYAIUSDT',
  tradeInterval: '15m', srInterval: '4h', srCandleCount: '200', rsiSignal: '69',
};
/** Dica (title) do seletor de linha do Ichimoku — era referenciada sem existir (ReferenceError ao escolher Ichimoku). */
const ICHIMOKU_LINE_LABELS = {
  conversion: 'Tenkan-sen (conversão, 9)',
  base: 'Kijun-sen (base, 26)',
  spanA: 'Senkou Span A',
  spanB: 'Senkou Span B (52)',
};

// Painel abre SÓ com a Explosão de Alta (corpo ≥ 5% · candle atual; volume N× e vol 24h desligados — v1.202.0). Os Momentum
// RSI Geral/Exclusivo continuam nos formulários prontos (QUICK_PRESETS).
const DEFAULT_INDICATORS = [
  { type: 'bullishBreakout', intervals: ['4h'], minBodyPct: '5', minVolumeRatio: '0', closedOnly: false, firstOfMove: true, candlePatterns: true, minVolume24h: '0' },
];

/** Formulários prontos — cada um substitui a lista de indicadores por uma única busca pré-configurada. */
const QUICK_PRESETS = [
  {
    labelKey: 'ip.preset_bb1m',
    tipKey: 'ip.preset_bb1m_tip',
    build: () => [{ type: 'bollingerBandWidth', intervals: ['1m'], period: '20', stdDev: '2', lookback: '300' }],
  },
  {
    labelKey: 'ip.preset_bb5m',
    tipKey: 'ip.preset_bb5m_tip',
    build: () => [{ type: 'bollingerBandWidth', intervals: ['5m'], period: '20', stdDev: '2', lookback: '300' }],
  },
  {
    labelKey: 'ip.preset_rsi7099',
    tipKey: 'ip.preset_rsi7099_tip',
    build: () => [{ type: 'relativeStrengthIndex', intervals: ['5m', '15m'], compare1: 'above', line1: '70', compare2: 'bellow', line2: '99' }],
  },
  {
    labelKey: 'ip.preset_rsi6099',
    tipKey: 'ip.preset_rsi6099_tip',
    build: () => [{ type: 'relativeStrengthIndex', intervals: ['5m', '15m'], compare1: 'above', line1: '60', compare2: 'bellow', line2: '99' }],
  },
  {
    labelKey: 'ip.preset_bbpos15m_bottom',
    tipKey: 'ip.preset_bbpos15m_bottom_tip',
    build: () => [{ type: 'bollingerPosition', intervals: ['15m'], period: '20', stdDev: '2', position: 'near_bottom', proximityPct: '20' }],
  },
  {
    labelKey: 'ip.preset_bbpos15m_top',
    tipKey: 'ip.preset_bbpos15m_top_tip',
    build: () => [{ type: 'bollingerPosition', intervals: ['15m'], period: '20', stdDev: '2', position: 'near_top', proximityPct: '20' }],
  },
  {
    labelKey: 'ip.preset_momentum_geral',
    tipKey: 'ip.preset_momentum_geral_tip',
    build: () => [{ ...MOMENTUM_GERAL_PRESET }],
  },
  {
    labelKey: 'ip.preset_momentum_skyai',
    tipKey: 'ip.preset_momentum_skyai_tip',
    build: () => [{ ...MOMENTUM_SKYAI_PRESET }],
  },
];

/** Gera um resumo legível da configuração do indicador */
function buildSummary(value, t) {
  const { type, intervals } = value;
  if (!type) return null;
  const ivLabel = intervals?.length ? intervals.join(', ') : '—';

  if (type === 'botReadiness' || type === 'botReadinessCurated') {
    const mode = value.mode ?? 'ready';
    const parts = [t(`ind.bot_readiness_${mode}`)];
    if (type === 'botReadinessCurated' && value.symbol) parts.unshift(value.symbol);
    const ov = [];
    if (value.tradeInterval) ov.push(`trade ${value.tradeInterval}`);
    if (value.rsiSignal) ov.push(`RSI ${value.rsiSignal}`);
    if (value.srInterval || value.srCandleCount) ov.push(`S/R ${value.srInterval ?? '—'}/${value.srCandleCount ?? '—'}`);
    return ov.length ? `${parts.join(' · ')} — ${ov.join(', ')}` : parts.join(' · ');
  }
  if (type === 'nearMiss') {
    const period = NEAR_MISS_PERIOD_OPTIONS.find((o) => o.value === (value.period ?? '7d'));
    const periodLabel = period ? t(period.labelKey) : (value.period ?? '7d');
    const reasonLabel = value.reason ? t(`ind.nm_reason_${value.reason}`) : t('ind.near_miss_reason_all');
    return `${t('ind.near_miss')} — ${periodLabel} · ${reasonLabel}`;
  }
  if (type === 'relativeStrengthIndex') {
    const c1 = (value.compare1 ?? 'above') === 'above' ? t('sum.above') : t('sum.bellow');
    const v1 = value.line1 ?? '70';
    const c2 = (value.compare2 ?? 'bellow') === 'above' ? t('sum.above') : t('sum.bellow');
    const v2 = value.line2 ?? '99';
    return t('sum.rsi', c1, v1, c2, v2, ivLabel);
  }
  if (type === 'ichimokuCloud') {
    const l1  = value.line1 ?? 'conversion';
    const cmp = (value.compare ?? 'above') === 'above' ? t('sum.above') : t('sum.bellow');
    const l2  = value.line2 ?? 'base';
    return t('sum.ichimoku', l1, cmp, l2, ivLabel);
  }
  if (type === 'marketCap') {
    const metricLabel = value.metric === 'dilution' ? t('mcap.dilution') : t('mcap.turnover');
    const presetLabel = { baixo: 'baixo', medio: 'médio', alto: 'alto' }[value.preset ?? 'baixo'] ?? '';
    return t('sum.mcap', metricLabel, presetLabel);
  }
  if (type === 'gateCoins') {
    const presence = GATE_PRESENCE_OPTIONS.find((o) => o.value === (value.binancePresence ?? 'only_gate'));
    const presenceLabel = presence ? t(presence.labelKey) : '';
    const vmin = GATE_VOLUME_OPTIONS.find((o) => o.value === (value.minVolumeUsdt ?? ''))?.label ?? '—';
    const vmax = GATE_VOLUME_OPTIONS.find((o) => o.value === (value.maxVolumeUsdt ?? ''))?.label ?? '—';
    const range = vmax !== '—' ? `${vmin} – ${vmax}` : `≥ ${vmin}`;
    return t('sum.gate_coins', presenceLabel, range);
  }
  if (type === 'bullishBreakout') {
    const candle = value.closedOnly ? t('ind.bb_out_candle_closed') : t('ind.bb_out_candle_current');
    const first = value.firstOfMove === false ? 'qualquer explosão' : '1ª explosão';
    const rule = value.candlePatterns === false ? '' : ' ou padrão de alta';
    const brk = value.requireBreakout === true ? ' · rompeu máx. 20' : '';
    const cp = ` · fecha ≥ ${Math.round(Number(value.minClosePos ?? 0.4) * 100)}%`;
    const rg = value.regime ?? {};
    const mkt = [rg.btcEma50_4h && 'BTC>EMA50 4h', rg.coinEma20_1d && 'moeda>EMA20 1d', rg.coinMacd4h && 'MACD 4h>0',
      rg.btcEma20_1dRising && 'EMA20 1d BTC subindo', Number(rg.topGainers) > 0 && `top ${rg.topGainers}`].filter(Boolean);
    const npat = Array.isArray(value.bullishPatterns) && value.candlePatterns !== false ? ` (${value.bullishPatterns.length} padrões)` : '';
    return `${t('ind.bullish_breakout')} — corpo ≥ ${value.minBodyPct ?? '5'}%${rule}${npat} ${Number(value.minVolumeRatio ?? 0) > 0 ? ` · volume ≥ ${value.minVolumeRatio}×` : ''}${cp}${Number(value.minVolume24h ?? BULLISH_BREAKOUT_VOL24H_DEFAULT) > 0 ? ` · vol 24h ≥ ${vol24hLabel(value.minVolume24h ?? BULLISH_BREAKOUT_VOL24H_DEFAULT)}` : ''}${brk}${mkt.length ? ` · ${mkt.join(' · ')}` : ''} · ${candle} · ${first} · ${ivLabel}`;
  }
  if (type === 'movingAverage') {
    const len = value.length ?? '200';
    const cmp = (value.compare ?? 'above') === 'above' ? t('sum.above_short') : t('sum.bellow_short');
    const cdl = value.candle ?? 'close';
    return t('sum.ma', len, cmp, cdl, ivLabel);
  }
  if (type === 'maTimeAbove') {
    const pct = value.minPct ?? '70';
    const per = value.period ?? '50';
    return t('sum.ma_time_above', per, pct, ivLabel);
  }
  if (type === 'maCompare') {
    const p1 = value.ma1Period ?? '9';
    const p2 = value.ma2Period ?? '21';
    const cmpRaw = value.compare ?? 'above';
    if (cmpRaw === 'near_up' || cmpRaw === 'near_down') {
      const mode = MA_CROSS_MODES.find(m => m.id === cmpRaw);
      const modeLabel = mode ? t(mode.labelKey) : cmpRaw;
      return t('sum.ma_compare_near', p1, p2, modeLabel, ivLabel, value.proximityPct ?? '0.5');
    }
    const cmp = cmpRaw === 'above' ? t('sum.above_short') : t('sum.bellow_short');
    const tol = value.tolerancePct ?? '0.5';
    return t('sum.ma_compare', p1, p2, cmp, ivLabel, Number(tol) > 0 ? tol : '');
  }
  if (type === 'maDistance') {
    const period = value.period ?? '21';
    const cmp = (value.compare ?? 'above') === 'above' ? t('sum.above_short') : t('sum.bellow_short');
    return t('sum.ma_distance', period, cmp, ivLabel);
  }
  if (type === 'bollingerPosition') {
    const period = value.period ?? '20';
    const stdDev = value.stdDev ?? '2';
    const position = value.position ?? 'near_bottom';
    const posLabel = position === 'near_top' ? t('bb.position.top') : t('bb.position.bottom');
    const prox = value.proximityPct ?? '20';
    return t('sum.bb_position', period, stdDev, posLabel, ivLabel, prox);
  }
  if (type === 'bollingerBandWidth') {
    const period = value.period ?? '20';
    const stdDev = value.stdDev ?? '2';
    const lookback = value.lookback ?? '300';
    const base = t('sum.bollinger_band_width', period, stdDev, lookback, ivLabel);
    const range = [];
    if (value.widthMinPct) range.push(`≥${value.widthMinPct}%`);
    if (value.widthMaxPct) range.push(`≤${value.widthMaxPct}%`);
    return range.length ? `${base} (${range.join(', ')})` : base;
  }
  if (type === 'bollingerMedianTrend') {
    const period = value.period ?? '20';
    const stdDev = value.stdDev ?? '2';
    const lookback = value.lookback ?? '700';
    const side = value.side ?? 'pos';
    const sideLabel = t(`bbtrend.side.${side}`);
    return t('sum.bollinger_median_trend', period, stdDev, lookback, sideLabel, ivLabel);
  }
  if (type === 'vwapPosition') {
    const bandMultiplier = value.bandMultiplier ?? '2';
    const session = value.session === 'weekly' ? t('vwap.session.weekly') : t('vwap.session.daily');
    const position = value.position ?? 'near_bottom';
    const posLabel = position === 'near_top' ? t('vwap.position.top') : t('vwap.position.bottom');
    const prox = value.proximityPct ?? '20';
    return t('sum.vwap_position', bandMultiplier, session, posLabel, ivLabel, prox);
  }
  if (type === 'vwapBandWidth') {
    const session = value.session === 'daily' ? t('vwap.session.daily') : t('vwap.session.weekly');
    const lookback = value.lookback ?? '100';
    return t('sum.vwap_band_width', session, lookback, ivLabel);
  }
  if (type === 'vwapBandExpansion') {
    const vwapInterval = value.vwapInterval ?? '4h';
    const lookback = value.lookback ?? '10';
    const multiplier = value.multiplier ?? '3';
    return t('sum.vwap_band_expansion', vwapInterval, lookback, multiplier, ivLabel);
  }
  if (type === 'indicatorGrowth') {
    const engine = value.growthEngine ?? 'bollinger';
    if (engine === 'rsiThrust') {
      const from = value.from ?? '50';
      const to = value.to ?? '70';
      const maxMinutes = value.maxMinutes ?? '45';
      const conf = value.useConfluence ? t('sum.rsi_thrust_confluence', value.confluenceInterval ?? '5m') : '';
      return t('sum.rsi_thrust', from, to, maxMinutes, ivLabel, conf);
    }
    const threshold = value.thresholdPct ?? '10';
    const engineLabel = t(`growth.engine.${engine}`);
    return t('sum.indicator_growth', engineLabel, threshold, ivLabel);
  }
  if (type === 'maCrossover') {
    const p1 = value.ma1Period ?? '9';
    const p2 = value.ma2Period ?? '21';
    const mode = MA_CROSS_MODES.find(m => m.id === (value.signalMode ?? 'cross_up'));
    const modeLabel = mode ? t(mode.labelKey) : value.signalMode;
    const ivDisplay = value.mixedIntervals
      ? `${value.ma1Interval ?? intervals[0] ?? '15m'} / ${value.ma2Interval ?? intervals[0] ?? '15m'}`
      : ivLabel;
    const ageLabel = resolveMacrossAgeWindows(value).map((id) => macrossAgeLabel(id, t)).join(', ');
    const extra = (value.signalMode ?? '').startsWith('near')
      ? t('sum.macross_prox', value.proximityPct ?? '1')
      : t('sum.macross_age', ageLabel, value.tolerancePct ?? '0');
    return t('sum.macross', p1, ivDisplay, p2, ivDisplay, modeLabel, extra);
  }
  return null;
}

function HelpIcon({ text }) {
  return (
    <Tooltip text={text} maxW={260}>
      <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-p3/60 text-p5/50 hover:text-p5 hover:border-p4 transition-colors cursor-default text-[9px] font-bold leading-none select-none">
        ?
      </span>
    </Tooltip>
  );
}


function indDescKey(type) {
  if (type === 'relativeStrengthIndex') return 'rsi';
  if (type === 'ichimokuCloud') return 'ichimoku';
  if (type === 'movingAverage') return 'ma';
  if (type === 'maTimeAbove') return 'ma_time_above';
  if (type === 'maCrossover') return 'ma_crossover';
  if (type === 'maCompare') return 'ma_compare';
  if (type === 'maDistance') return 'ma_distance';
  if (type === 'bollingerPosition') return 'bb_position';
  if (type === 'bollingerBandWidth') return 'bollinger_band_width';
  if (type === 'bollingerMedianTrend') return 'bollinger_median_trend';
  if (type === 'vwapPosition') return 'vwap_position';
  if (type === 'vwapBandWidth') return 'vwap_band_width';
  if (type === 'vwapBandExpansion') return 'vwap_band_expansion';
  if (type === 'indicatorGrowth') return 'indicator_growth';
  if (type === 'botReadiness') return 'bot_readiness';
  if (type === 'botReadinessCurated') return 'bot_readiness_curated';
  if (type === 'nearMiss') return 'near_miss';
  if (type === 'gateCoins') return 'gate_coins';
  if (type === 'bullishBreakout') return 'bullish_breakout';
  return 'marketcap';
}

/**
 * Controles da Explosão de Alta — os mesmos critérios do bot price action (Configurações → Price
 * action). Padrão = config salva do bot; "↺ bot" recarrega dela.
 */
function BullishBreakoutControls({ value, onChange, sel, t }) {
  const [loadingBot, setLoadingBot] = useState(false);
  const patterns = Array.isArray(value.bullishPatterns) ? value.bullishPatterns : BULLISH_PATTERN_FIELDS.map((f) => f.key);
  const regime = value.regime ?? {};
  const setRegime = (p) => onChange({ ...value, regime: { ...regime, ...p } });
  const chip = (on) => `text-[10px] rounded px-1.5 py-0.5 border ${on ? 'border-p4 bg-p4/20 text-white' : 'border-p3/40 text-p5/50'}`;
  const reloadBot = async () => {
    setLoadingBot(true);
    try {
      const d = await loadBotBreakoutDefaults(true);
      if (d) onChange({ ...value, ...d, regime: { ...d.regime } });
    } finally { setLoadingBot(false); }
  };
  return (
    <>
      <select className={sel} value={value.minBodyPct ?? '5'}
        onChange={(e) => onChange({ ...value, minBodyPct: e.target.value })}
        title={t('ind.bb_out_body_tip')}>
        {withValue(BULLISH_BREAKOUT_BODY_OPTIONS, value.minBodyPct).map((n) => <option key={n} value={n}>Corpo ≥ {n}%</option>)}
      </select>
      <select className={sel} value={value.minVolumeRatio ?? '0'}
        onChange={(e) => onChange({ ...value, minVolumeRatio: e.target.value })}
        title={t('ind.bb_out_volume_tip')}>
        {withValue(BULLISH_BREAKOUT_VOLUME_OPTIONS, value.minVolumeRatio).map((n) => <option key={n} value={n}>{Number(n) > 0 ? `Volume ≥ ${n}×` : 'Volume: off'}</option>)}
      </select>
      <select className={sel} value={value.minClosePos ?? '0.4'}
        onChange={(e) => onChange({ ...value, minClosePos: e.target.value })}
        title="Fechamento no alto: o preço atual/fechamento tem que estar acima de X% do range (mínima→máxima) do candle">
        {withValue(BULLISH_BREAKOUT_CLOSEPOS_OPTIONS, value.minClosePos).map((n) => <option key={n} value={n}>Fecha ≥ {Math.round(Number(n) * 100)}% do range</option>)}
      </select>
      <select className={sel} value={value.requireBreakout === true ? 'yes' : 'no'}
        onChange={(e) => onChange({ ...value, requireBreakout: e.target.value === 'yes' })}
        title="Rompimento: o candle tem que FECHAR acima da máxima dos 20 candles anteriores">
        <option value="no">Sem rompimento</option>
        <option value="yes">Rompeu a máx. 20</option>
      </select>
      <select className={sel} value={value.closedOnly ? 'closed' : 'current'}
        onChange={(e) => onChange({ ...value, closedOnly: e.target.value === 'closed' })}
        title={t('ind.bb_out_candle_tip')}>
        <option value="current">{t('ind.bb_out_candle_current')}</option>
        <option value="closed">{t('ind.bb_out_candle_closed')}</option>
      </select>
      <select className={sel} value={value.minVolume24h ?? BULLISH_BREAKOUT_VOL24H_DEFAULT}
        onChange={(e) => onChange({ ...value, minVolume24h: e.target.value })}
        title="Volume 24h mínimo da moeda (USDT)">
        {(BULLISH_BREAKOUT_VOL24H_OPTIONS.some((o) => o.value === String(value.minVolume24h ?? BULLISH_BREAKOUT_VOL24H_DEFAULT))
          ? BULLISH_BREAKOUT_VOL24H_OPTIONS
          : [...BULLISH_BREAKOUT_VOL24H_OPTIONS, { value: String(value.minVolume24h), label: vol24hLabel(value.minVolume24h) }])
          .map((o) => <option key={o.value} value={o.value}>{o.value === '0' ? 'Vol 24h: off' : `Vol 24h ≥ ${o.label}`}</option>)}
      </select>
      <select className={sel} value={value.firstOfMove === false ? 'any' : 'first'}
        onChange={(e) => onChange({ ...value, firstOfMove: e.target.value === 'first' })}
        title="1ª explosão: fica de fora a moeda que já explodiu em algum dos 20 candles anteriores (2ª/3ª alta seguida)">
        <option value="first">1ª explosão</option>
        <option value="any">Qualquer explosão</option>
      </select>
      <select className={sel} value={value.candlePatterns === false ? 'body' : 'bot'}
        onChange={(e) => onChange({ ...value, candlePatterns: e.target.value === 'bot' })}
        title="Regra do bot no fechamento do candle: corpo ≥ X% OU um dos padrões de alta marcados (com a máxima tendo passado de X%), e nunca padrão de baixa. Só muda o candle FECHADO — use com 'Último fechado' pra ver o que o bot compraria.">
        <option value="bot">Corpo ou padrão de alta</option>
        <option value="body">Só corpo</option>
      </select>
      <select className={sel} value={String(regime.topGainers ?? 0)}
        onChange={(e) => setRegime({ topGainers: Number(e.target.value) })}
        title="Moeda entre as N maiores altas 24h da Binance (mesmo ranking do bot)">
        {withValue(BULLISH_BREAKOUT_TOP_OPTIONS, regime.topGainers ?? 0).map((n) => <option key={n} value={n}>{n === '0' ? 'Sem ranking de alta' : `Top ${n} altas 24h`}</option>)}
      </select>
      <div className="w-full flex flex-wrap items-center gap-1 mt-1">
        <span className="text-[10px] text-p5/50">Filtros de mercado:</span>
        {REGIME_FIELDS.map((f) => (
          <button key={f.key} type="button" className={chip(!!regime[f.key])} title={f.hint}
            onClick={() => setRegime({ [f.key]: !regime[f.key] })}>{f.label}</button>
        ))}
      </div>
      {value.candlePatterns !== false && (
        <div className="w-full flex flex-wrap items-center gap-1 mt-1">
          <span className="text-[10px] text-p5/50">Padrões de alta:</span>
          {BULLISH_PATTERN_FIELDS.map((f) => {
            const on = patterns.includes(f.key);
            return (
              <button key={f.key} type="button" className={chip(on)} title={f.hint}
                onClick={() => onChange({
                  ...value,
                  bullishPatterns: BULLISH_PATTERN_FIELDS.map((x) => x.key).filter((k) => (k === f.key ? !on : patterns.includes(k))),
                })}>{f.label}</button>
            );
          })}
        </div>
      )}
      <button type="button" className="text-[10px] text-p5/60 hover:text-white underline mt-1" disabled={loadingBot}
        onClick={reloadBot} title="Recarrega os critérios salvos em Configurações → Price action (como o bot está rodando)">
        {loadingBot ? 'carregando…' : '↺ padrão do bot'}
      </button>
    </>
  );
}

function IndicatorRow({ value, onChange }) {
  const { type } = value;
  // Formulários Momentum (botReadiness*) não têm `intervals` — ao trocar o tipo pra RSI etc. o
  // campo vinha undefined e quebrava as pills/toggleInterval.
  const intervals = Array.isArray(value.intervals) ? value.intervals : [];
  const { t } = useI18n();
  const { uiPrefs } = useCurrency();
  const [showPicker, setShowPicker] = useState(false);
  const [showAgePicker, setShowAgePicker] = useState(false);
  const [momentumCuratedCoins, setMomentumCuratedCoins] = useState([]);
  const ageWindows = resolveMacrossAgeWindows(value);
  const isMacrossCross = type === 'maCrossover' && !(value.signalMode ?? 'cross_up').startsWith('near');

  const isMomentum = type === 'botReadiness' || type === 'botReadinessCurated';
  const isMomentumCurated = type === 'botReadinessCurated';
  const curatedDefaultSymbol = uiPrefs?.rsiMomentumCuratedDefault || '';

  // Lista de moedas do bot exclusivo (curated) — só quando o formulário Trade Exclusivo está ativo.
  useEffect(() => {
    if (!isMomentumCurated) return;
    let cancelled = false;
    getRsiMomentumCuratedList()
      .then((list) => { if (!cancelled) setMomentumCuratedCoins(Array.isArray(list) ? list : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isMomentumCurated]);

  // Pré-preenche os seletores (intervalo do trade / S/R / RSI de sinal) com a config que está
  // rodando agora — global (Trade Geral) ou do bot curado da moeda (Trade Exclusivo). Só toca em
  // campo ainda não definido: escolha explícita do usuário (inclusive "—") é preservada.
  const momentumPrefillSymbol = isMomentumCurated
    ? (value.symbol || curatedDefaultSymbol || momentumCuratedCoins[0]?.symbol || '')
    : '';
  useEffect(() => {
    if (!isMomentum) return;
    let cancelled = false;
    const req = isMomentumCurated
      ? (momentumPrefillSymbol ? getRsiMomentumCuratedBot(momentumPrefillSymbol) : Promise.resolve(null))
      : getRsiMomentumConfig();
    req.then((cfg) => {
      if (cancelled || !cfg) return;
      const pc = cfg.panelConfig ?? {};
      const tradeIv = isMomentumCurated ? cfg.interval : cfg.entry?.interval;
      onChange((cur) => {
        const patch = {};
        if (cur.tradeInterval === undefined && tradeIv) patch.tradeInterval = tradeIv;
        if (cur.srInterval === undefined && pc.srInterval) patch.srInterval = pc.srInterval;
        if (cur.srCandleCount === undefined && pc.srCandleCount != null) patch.srCandleCount = String(pc.srCandleCount);
        if (cur.rsiSignal === undefined && pc.rsiThreshold != null) patch.rsiSignal = String(pc.rsiThreshold);
        if (isMomentumCurated && !cur.symbol && momentumPrefillSymbol) patch.symbol = momentumPrefillSymbol;
        return Object.keys(patch).length ? { ...cur, ...patch } : cur;
      });
    }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMomentum, isMomentumCurated, momentumPrefillSymbol]);

  function toggleInterval(iv) {
    onChange({
      ...value,
      intervals: intervals.includes(iv)
        ? intervals.filter((i) => i !== iv)
        : [...intervals, iv],
    });
  }

  function addInterval(iv) {
    if (!intervals.includes(iv)) onChange({ ...value, intervals: [...intervals, iv] });
    setShowPicker(false);
  }

  function toggleAgeWindow(id) {
    const next = ageWindows.includes(id)
      ? ageWindows.filter((a) => a !== id)
      : [...ageWindows, id];
    onChange({ ...value, ageWindows: next, maxAgeMin: undefined });
  }

  function addAgeWindow(id) {
    if (!ageWindows.includes(id)) {
      onChange({ ...value, ageWindows: [...ageWindows, id], maxAgeMin: undefined });
    }
    setShowAgePicker(false);
  }

  const sel = 'bg-p2 border border-p3/40 text-p5 text-[10px] sm:text-xs rounded px-1 sm:px-2 py-0.5 sm:py-1 focus:outline-none focus:border-p4 min-w-0';
  const summary = buildSummary(value, t);

  return (
    <div className="flex w-full flex-col bg-p2/50 border border-p3/20 rounded p-2 gap-2">
      {/* Seletores — sempre em linha única, com scroll horizontal se faltar espaço */}
      <div className="flex w-full items-center gap-1 sm:gap-2 flex-nowrap overflow-x-auto">
        {/* Tipo */}
        <div className="flex items-center gap-1 min-w-0 shrink-0">
          <select
            className={sel}
            value={type}
            onChange={(e) => {
              const newType = e.target.value;
              const next = { ...value, type: newType, params: {} };
              // Vindo de um formulário Momentum (sem `intervals`): começa com 15m em vez de undefined.
              if (!Array.isArray(next.intervals)) next.intervals = ['15m'];
              if (newType === 'maCompare') {
                next.intervals = ['1h'];
                next.ma1Period = '9';
                next.ma2Period = '21';
                next.compare = next.compare ?? 'above';
                next.tolerancePct = '0.5';
              }
              if (newType === 'bollingerPosition') {
                next.intervals = ['4h'];
                next.period = '20';
                next.stdDev = '2';
                next.position = next.position ?? 'near_bottom';
                next.proximityPct = '20';
              }
              if (newType === 'bollingerBandWidth') {
                next.intervals = ['15m'];
                next.period = next.period ?? '20';
                next.stdDev = next.stdDev ?? '2';
                next.lookback = next.lookback ?? '300';
              }
              if (newType === 'bollingerMedianTrend') {
                next.intervals = ['15m'];
                next.period = next.period ?? '20';
                next.stdDev = next.stdDev ?? '2';
                next.lookback = next.lookback ?? '700';
                next.side = next.side ?? 'pos';
              }
              if (newType === 'vwapPosition') {
                next.intervals = ['4h'];
                next.session = next.session ?? 'daily';
                next.bandMultiplier = '2';
                next.position = next.position ?? 'near_bottom';
                next.proximityPct = '20';
              }
              if (newType === 'vwapBandWidth') {
                next.intervals = ['4h'];
                next.session = next.session ?? 'weekly';
                next.lookback = next.lookback ?? '100';
              }
              if (newType === 'vwapBandExpansion') {
                next.intervals = ['15m'];
                next.vwapInterval = next.vwapInterval ?? '4h';
                next.lookback = next.lookback ?? '10';
                next.multiplier = next.multiplier ?? '3';
              }
              if (newType === 'maDistance') {
                next.intervals = ['4h'];
                next.period = '21';
                next.compare = next.compare ?? 'above';
              }
              if (newType === 'gateCoins') {
                next.intervals = [];
                next.minVolumeUsdt = next.minVolumeUsdt ?? '1000000';
                next.maxVolumeUsdt = next.maxVolumeUsdt ?? '';
                next.binancePresence = next.binancePresence ?? 'only_gate';
              }
              if (newType === 'bullishBreakout') {
                next.intervals = ['4h'];
                next.minBodyPct = next.minBodyPct ?? '5';
                next.minVolumeRatio = next.minVolumeRatio ?? '0';
                next.closedOnly = next.closedOnly ?? false;
                // Padrão = como o bot está rodando (config salva).
                if (botBreakoutDefaultsCache) Object.assign(next, botBreakoutDefaultsCache, { regime: { ...botBreakoutDefaultsCache.regime } });
              }
              if (newType === 'nearMiss') {
                next.intervals = [];
                next.period = next.period ?? '7d';
                next.reason = next.reason ?? '';
              }
              if (newType === 'indicatorGrowth') {
                next.intervals = ['4h'];
                next.growthEngine = next.growthEngine ?? 'bollinger';
                next.period = '20';
                next.stdDev = '2';
                next.oversold = '30';
                next.overbought = '70';
                next.period1 = '9';
                next.period2 = '21';
                next.thresholdPct = next.thresholdPct ?? '10';
                next.from = next.from ?? '50';
                next.to = next.to ?? '70';
                next.maxMinutes = next.maxMinutes ?? '45';
              }
              onChange(next);
            }}
            title="Escolha o indicador técnico a ser analisado"
          >
            <option value="">{t('ind.placeholder')}</option>
            <option value="ichimokuCloud">{t('ind.ichimoku')}</option>
            <option value="movingAverage">{t('ind.ma')}</option>
            <option value="maTimeAbove">{t('ind.ma_time_above')}</option>
            <option value="maCrossover">{t('ind.ma_crossover')}</option>
            <option value="maCompare">{t('ind.ma_compare')}</option>
            <option value="maDistance">{t('ind.ma_distance')}</option>
            <option value="relativeStrengthIndex">{t('ind.rsi')}</option>
            <option value="marketCap">{t('ind.marketcap')}</option>
            <option value="botReadiness">{t('ind.bot_readiness')}</option>
            <option value="botReadinessCurated">{t('ind.bot_readiness_curated')}</option>
            <option value="nearMiss">{t('ind.near_miss')}</option>
            <option value="bollingerPosition">{t('ind.bb_position')}</option>
            <option value="bollingerBandWidth">{t('ind.bollinger_band_width')}</option>
            <option value="bollingerMedianTrend">{t('ind.bollinger_median_trend')}</option>
            <option value="vwapPosition">{t('ind.vwap_position')}</option>
            <option value="vwapBandWidth">{t('ind.vwap_band_width')}</option>
            <option value="vwapBandExpansion">{t('ind.vwap_band_expansion')}</option>
            <option value="indicatorGrowth">{t('ind.indicator_growth')}</option>
            <option value="gateCoins">{t('ind.gate_coins')}</option>
            <option value="bullishBreakout">{t('ind.bullish_breakout')}</option>
          </select>
          {type && t(`ind.desc.${indDescKey(type)}`) !== `ind.desc.${indDescKey(type)}` && (
            <HelpIcon text={t(`ind.desc.${indDescKey(type)}`)} />
          )}
        </div>


        {(type === 'botReadiness' || type === 'botReadinessCurated') && (
          <>
            {type === 'botReadinessCurated' && (
              <select className={sel} value={value.symbol ?? ''}
                onChange={(e) => onChange({ ...value, symbol: e.target.value })}
                title={t('ind.momrsi_curated_coin')}>
                {!value.symbol && <option value="">—</option>}
                {(momentumCuratedCoins.length
                  ? momentumCuratedCoins
                  : (value.symbol ? [{ symbol: value.symbol }] : [])
                ).map((c) => <option key={c.symbol} value={c.symbol}>{c.symbol}</option>)}
              </select>
            )}
            <select className={sel} value={value.mode ?? 'ready'}
              onChange={(e) => onChange({ ...value, mode: e.target.value })}
              title={t(`ind.desc.${indDescKey(type)}`)}>
              <option value="ready">{t('ind.bot_readiness_ready')}</option>
              <option value="contention">{t('ind.bot_readiness_contention')}</option>
              <option value="signal">{t('ind.bot_readiness_signal')}</option>
            </select>
            <select className={sel} value={value.tradeInterval ?? ''}
              onChange={(e) => onChange({ ...value, tradeInterval: e.target.value })}
              title={t('ind.momrsi_trade_interval')}>
              <option value="">{t('ind.momrsi_trade_interval')}: —</option>
              {RSI_MOMENTUM_ALL_INTERVALS.map((iv) => <option key={iv} value={iv}>{t('ind.momrsi_trade_interval')}: {iv}</option>)}
            </select>
            <select className={sel} value={value.srInterval ?? ''}
              onChange={(e) => onChange({ ...value, srInterval: e.target.value })}
              title={t('ind.momrsi_sr_interval')}>
              <option value="">S/R iv: —</option>
              {RSI_MOMENTUM_SR_INTERVAL_OPTIONS.map((iv) => <option key={iv} value={iv}>S/R iv: {iv}</option>)}
            </select>
            <select className={sel} value={value.srCandleCount ?? ''}
              onChange={(e) => onChange({ ...value, srCandleCount: e.target.value })}
              title={t('ind.momrsi_sr_candles')}>
              <option value="">S/R candles: —</option>
              {RSI_MOMENTUM_SR_CANDLE_COUNT_OPTIONS.map((n) => <option key={n} value={String(n)}>S/R candles: {n}</option>)}
            </select>
            <select className={sel} value={value.rsiSignal ?? ''}
              onChange={(e) => onChange({ ...value, rsiSignal: e.target.value })}
              title={t('ind.momrsi_rsi_signal')}>
              <option value="">RSI sinal: —</option>
              {MOMENTUM_RSI_SIGNAL_OPTIONS.map((n) => <option key={n} value={String(n)}>RSI sinal: {n}</option>)}
            </select>
          </>
        )}

        {type === 'bullishBreakout' && (
          <BullishBreakoutControls value={value} onChange={onChange} sel={sel} t={t} />
        )}

        {type === 'gateCoins' && (
          <>
            <select
              className={sel}
              value={value.binancePresence ?? 'only_gate'}
              onChange={(e) => onChange({ ...value, binancePresence: e.target.value })}
              title={t('ind.desc.gate_coins')}
            >
              {GATE_PRESENCE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{t(o.labelKey)}</option>
              ))}
            </select>
            <select
              className={sel}
              value={value.minVolumeUsdt ?? '1000000'}
              onChange={(e) => onChange({ ...value, minVolumeUsdt: e.target.value })}
              title={t('gatecoins.tip.vol_min')}
            >
              {GATE_VOLUME_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{t('gatecoins.vol_min')}: {o.label}</option>
              ))}
            </select>
            <select
              className={sel}
              value={value.maxVolumeUsdt ?? ''}
              onChange={(e) => onChange({ ...value, maxVolumeUsdt: e.target.value })}
              title={t('gatecoins.tip.vol_max')}
            >
              {GATE_VOLUME_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{t('gatecoins.vol_max')}: {o.label}</option>
              ))}
            </select>
          </>
        )}

        {type === 'nearMiss' && (
          <>
            <select className={sel} value={value.period ?? '7d'}
              onChange={(e) => onChange({ ...value, period: e.target.value })}
              title={t('ind.desc.near_miss')}>
              {NEAR_MISS_PERIOD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.labelKey)}</option>)}
            </select>
            <select className={sel} value={value.reason ?? ''}
              onChange={(e) => onChange({ ...value, reason: e.target.value })}
              title={t('ind.near_miss_reason_tip')}>
              <option value="">{t('ind.near_miss_reason_all')}</option>
              {NEAR_MISS_REASONS.map((r) => (
                <option key={r} value={r}>{t(`ind.nm_reason_${r}`)} | {nearMissReasonAcronym(r)}</option>
              ))}
            </select>
          </>
        )}

        {type === 'marketCap' && (
          <>
            <select className={sel} value={value.metric ?? 'turnover'}
              onChange={(e) => onChange({ ...value, metric: e.target.value })}
              title="Giro: volume÷market cap. Baixo = preço sem sustentação real. Diluição: tokens ainda não emitidos vs. cap atual.">
              <option value="turnover">{t('mcap.turnover')}</option>
              <option value="dilution">{t('mcap.dilution')}</option>
            </select>
            <select className={sel} value={value.preset ?? 'baixo'}
              onChange={(e) => onChange({ ...value, preset: e.target.value })}
              title={(value.metric ?? 'turnover') === 'turnover' ? t('mcap.tip_t') : t('mcap.tip_d')}>
              <option value="baixo">{(value.metric ?? 'turnover') === 'turnover' ? t('mcap.low_t') : t('mcap.low_d')}</option>
              <option value="medio">{(value.metric ?? 'turnover') === 'turnover' ? t('mcap.mid_t') : t('mcap.mid_d')}</option>
              <option value="alto">{(value.metric ?? 'turnover') === 'turnover'  ? t('mcap.high_t') : t('mcap.high_d')}</option>
            </select>
          </>
        )}

        {type === 'relativeStrengthIndex' && (
          <>
            <select className={sel} value={value.compare1 ?? 'above'}
              onChange={(e) => onChange({ ...value, compare1: e.target.value })}
              title="Primeira condição: Above = RSI acima do valor | Below = RSI abaixo do valor">
              <option value="above">{t('cmp.above')}</option>
              <option value="bellow">{t('cmp.bellow')}</option>
            </select>
            <select className={sel} value={value.line1 ?? '70'}
              onChange={(e) => {
                const v1 = Number(e.target.value);
                const RSI_VALUES = [10,20,30,40,50,60,70,80,90,99];
                const nextIdx = RSI_VALUES.indexOf(v1) + 1;
                const suggested = nextIdx < RSI_VALUES.length ? String(RSI_VALUES[nextIdx]) : '99';
                onChange({ ...value, line1: e.target.value, line2: suggested });
              }}
              title="Valor da primeira condição do RSI (0–100)">
              {[10,20,30,40,50,60,70,80,90,99].map(v => <option key={v} value={String(v)}>{v}</option>)}
            </select>
            <select className={sel} value={value.compare2 ?? 'bellow'}
              onChange={(e) => onChange({ ...value, compare2: e.target.value })}
              title="Segunda condição: Above = RSI acima | Below = RSI abaixo">
              <option value="above">{t('cmp.above')}</option>
              <option value="bellow">{t('cmp.bellow')}</option>
            </select>
            <select className={sel} value={value.line2 ?? '99'}
              onChange={(e) => onChange({ ...value, line2: e.target.value })}
              title="Valor da segunda condição do RSI (0–100)">
              {[10,20,30,40,50,60,70,80,90,99].map(v => <option key={v} value={String(v)}>{v}</option>)}
            </select>
          </>
        )}

        {type === 'ichimokuCloud' && (
          <>
            <select
              className={sel}
              value={value.line1 ?? 'conversion'}
              onChange={(e) => onChange({ ...value, line1: e.target.value })}
              title={Object.entries(ICHIMOKU_LINE_LABELS).map(([k,v]) => `${k}: ${v}`).join('\n')}
            >
              <option value="conversion">{t('ichi.conversion')}</option>
              <option value="base">{t('ichi.base')}</option>
              <option value="spanA">{t('ichi.spanA')}</option>
              <option value="spanB">{t('ichi.spanB')}</option>
              <option value="spanA+B">{t('ichi.spanAB')}</option>
              <option value="high">{t('ichi.high')}</option>
              <option value="close">{t('ichi.close')}</option>
              <option value="low">{t('ichi.low')}</option>
            </select>
            <select
              className={sel}
              value={value.compare ?? 'above'}
              onChange={(e) => onChange({ ...value, compare: e.target.value })}
              title="Above = linha 1 está acima de linha 2 | Below = linha 1 está abaixo de linha 2"
            >
              <option value="above">{t('cmp.above')}</option>
              <option value="bellow">{t('cmp.bellow')}</option>
            </select>
            <select
              className={sel}
              value={value.line2 ?? 'base'}
              onChange={(e) => onChange({ ...value, line2: e.target.value })}
              title="Linha de referência para a comparação"
            >
              <option value="conversion">{t('ichi.conversion')}</option>
              <option value="base">{t('ichi.base')}</option>
              <option value="spanA">{t('ichi.spanA')}</option>
              <option value="spanB">{t('ichi.spanB')}</option>
              <option value="spanA+B">{t('ichi.spanAB')}</option>
              <option value="high">{t('ichi.high')}</option>
              <option value="close">{t('ichi.close')}</option>
              <option value="low">{t('ichi.low')}</option>
            </select>
          </>
        )}

        {type === 'maTimeAbove' && (
          <>
            <select
              className={sel}
              value={value.period ?? '50'}
              onChange={(e) => onChange({ ...value, period: e.target.value })}
              title="Período da média móvel">
              <option value="50">MA50</option>
            </select>
            <select
              className={sel}
              value={value.minPct ?? '70'}
              onChange={(e) => onChange({ ...value, minPct: e.target.value })}
              title="% mínimo do histórico com close acima da MA (igual ao gráfico Binance)">
              {[30, 40, 50, 60, 70, 80, 90].map(v => (
                <option key={v} value={String(v)}>≥{v}%</option>
              ))}
            </select>
          </>
        )}

        {type === 'movingAverage' && (
          <>
            <select
              className={sel}
              value={value.length ?? '200'}
              onChange={(e) => onChange({ ...value, length: e.target.value })}
              title="Número de períodos (candles) para calcular a média móvel. Ex: MA200 = média dos últimos 200 candles."
            >
              <option value="9">9</option>
              <option value="20">20</option>
              <option value="30">30</option>
              <option value="50">50</option>
              <option value="80">80</option>
              <option value="200">200</option>
            </select>
            <select
              className={sel}
              value={value.compare ?? 'above'}
              onChange={(e) => onChange({ ...value, compare: e.target.value })}
              title="Above = preço do candle acima da média (tendência de alta) | Below = preço abaixo da média (tendência de baixa)"
            >
              <option value="above">{t('cmp.above')}</option>
              <option value="bellow">{t('cmp.bellow')}</option>
            </select>
            <select
              className={sel}
              value={value.candle ?? 'close'}
              onChange={(e) => onChange({ ...value, candle: e.target.value })}
              title="Qual preço do candle comparar com a média: Close = fechamento | High = máxima | Low = mínima"
            >
              <option value="high">{t('candle.high_full')}</option>
              <option value="close">{t('candle.close_full')}</option>
              <option value="low">{t('candle.low_full')}</option>
            </select>
          </>
        )}

        {type === 'maCompare' && (
          <>
            <input
              type="number"
              className={sel}
              style={{ width: '3.25rem' }}
              min={MA_CROSS_PERIOD_MIN}
              max={MA_CROSS_PERIOD_MAX}
              value={value.ma1Period ?? '9'}
              onChange={(e) => onChange({ ...value, ma1Period: e.target.value })}
              title={t('macross.tip.ma1')}
            />
            <select
              className={sel}
              value={value.compare ?? 'above'}
              onChange={(e) => onChange({ ...value, compare: e.target.value })}
              title="EMA rápida acima, abaixo ou próxima da EMA lenta"
            >
              <option value="above">{t('cmp.above')}</option>
              <option value="bellow">{t('cmp.bellow')}</option>
              <option value="near_up">{t('macross.mode.near_up')}</option>
              <option value="near_down">{t('macross.mode.near_down')}</option>
            </select>
            <input
              type="number"
              className={sel}
              style={{ width: '3.25rem' }}
              min={MA_CROSS_PERIOD_MIN}
              max={MA_CROSS_PERIOD_MAX}
              value={value.ma2Period ?? '21'}
              onChange={(e) => onChange({ ...value, ma2Period: e.target.value })}
              title={t('macross.tip.ma2')}
            />
            {(value.compare ?? 'above').startsWith('near') ? (
              <select
                className={sel}
                value={value.proximityPct ?? '0.5'}
                onChange={(e) => onChange({ ...value, proximityPct: e.target.value })}
                title={t('macross.tip.proximity')}
              >
                {[0.2, 0.3, 0.5, 1, 1.5, 2, 3].map(v => (
                  <option key={v} value={String(v)}>≤{v}%</option>
                ))}
              </select>
            ) : (
              <select
                className={sel}
                value={value.tolerancePct ?? '0.5'}
                onChange={(e) => onChange({ ...value, tolerancePct: e.target.value })}
                title={t('macross.tip.tolerance')}
              >
                {[0, 0.1, 0.3, 0.5, 1, 2].map(v => (
                  <option key={v} value={String(v)}>±{v}%</option>
                ))}
              </select>
            )}
          </>
        )}

        {type === 'maDistance' && (
          <>
            <select
              className={sel}
              value={value.period ?? '21'}
              onChange={(e) => onChange({ ...value, period: e.target.value })}
              title="Período da EMA (9, 21, 50 ou 200)"
            >
              <option value="9">EMA9</option>
              <option value="21">EMA21</option>
              <option value="50">EMA50</option>
              <option value="200">EMA200</option>
            </select>
            <select
              className={sel}
              value={value.compare ?? 'above'}
              onChange={(e) => onChange({ ...value, compare: e.target.value })}
              title="Above = preço acima da EMA | Below = preço abaixo da EMA"
            >
              <option value="above">{t('cmp.above')}</option>
              <option value="bellow">{t('cmp.bellow')}</option>
            </select>
          </>
        )}

        {type === 'bollingerPosition' && (
          <>
            <select
              className={sel}
              value={value.period ?? '20'}
              onChange={(e) => onChange({ ...value, period: e.target.value })}
              title="Período da Bollinger Bands"
            >
              <option value="10">BB10</option>
              <option value="20">BB20</option>
              <option value="30">BB30</option>
            </select>
            <select
              className={sel}
              value={value.stdDev ?? '2'}
              onChange={(e) => onChange({ ...value, stdDev: e.target.value })}
              title="Desvio padrão das bandas"
            >
              <option value="1">±1σ</option>
              <option value="2">±2σ</option>
              <option value="3">±3σ</option>
            </select>
            <select
              className={sel}
              value={value.position ?? 'near_bottom'}
              onChange={(e) => onChange({ ...value, position: e.target.value })}
              title="Fundo = close perto da banda inferior | Topo = close perto da banda superior"
            >
              <option value="near_bottom">{t('bb.position.bottom')}</option>
              <option value="near_top">{t('bb.position.top')}</option>
            </select>
            <select
              className={sel}
              value={value.proximityPct ?? '20'}
              onChange={(e) => onChange({ ...value, proximityPct: e.target.value })}
              title="Distância máxima da banda, em % da largura da banda"
            >
              {[5, 10, 15, 20, 25, 30].map(v => (
                <option key={v} value={String(v)}>≤{v}%</option>
              ))}
            </select>
          </>
        )}

        {type === 'bollingerBandWidth' && (
          <>
            <select
              className={sel}
              value={value.period ?? '20'}
              onChange={(e) => onChange({ ...value, period: e.target.value })}
              title="Período da Bollinger Bands"
            >
              <option value="10">BB10</option>
              <option value="20">BB20</option>
              <option value="30">BB30</option>
            </select>
            <select
              className={sel}
              value={value.stdDev ?? '2'}
              onChange={(e) => onChange({ ...value, stdDev: e.target.value })}
              title="Desvio padrão das bandas"
            >
              <option value="1">±1σ</option>
              <option value="2">±2σ</option>
              <option value="3">±3σ</option>
            </select>
            <select
              className={sel}
              value={value.lookback ?? '300'}
              onChange={(e) => onChange({ ...value, lookback: e.target.value })}
              title="Quantidade de candles fechados usada pra calcular a largura média das bandas (upper-lower)"
            >
              {[50, 100, 150, 200, 300, 700].map(v => (
                <option key={v} value={String(v)}>{v} candles</option>
              ))}
            </select>
            <select
              className={sel}
              value={value.widthMinPct ?? ''}
              onChange={(e) => onChange({ ...value, widthMinPct: e.target.value })}
              title="Largura mínima da banda, em % — exclui símbolos com banda mais estreita que isso"
            >
              <option value="">Larg cima: —</option>
              {[1, 2, 3, 5, 7, 10, 15, 20, 30, 50].map(v => (
                <option key={v} value={String(v)}>Larg ≥{v}%</option>
              ))}
            </select>
            <select
              className={sel}
              value={value.widthMaxPct ?? ''}
              onChange={(e) => onChange({ ...value, widthMaxPct: e.target.value })}
              title="Largura máxima da banda, em % — exclui símbolos com banda mais larga que isso"
            >
              <option value="">Larg baixo: —</option>
              {[1, 2, 3, 5, 7, 10, 15, 20, 30, 50].map(v => (
                <option key={v} value={String(v)}>Larg ≤{v}%</option>
              ))}
            </select>
          </>
        )}

        {type === 'bollingerMedianTrend' && (
          <>
            <select
              className={sel}
              value={value.period ?? '20'}
              onChange={(e) => onChange({ ...value, period: e.target.value })}
              title="Período da Bollinger Bands"
            >
              <option value="10">BB10</option>
              <option value="20">BB20</option>
              <option value="30">BB30</option>
            </select>
            <select
              className={sel}
              value={value.stdDev ?? '2'}
              onChange={(e) => onChange({ ...value, stdDev: e.target.value })}
              title="Desvio padrão das bandas"
            >
              <option value="1">±1σ</option>
              <option value="2">±2σ</option>
              <option value="3">±3σ</option>
            </select>
            <select
              className={sel}
              value={value.lookback ?? '700'}
              onChange={(e) => onChange({ ...value, lookback: e.target.value })}
              title="Quantidade de candles fechados usada pra simular os trades (compra na banda inferior, venda na superior, filtrados pela tendência da linha mediana)"
            >
              {[50, 100, 150, 200, 300, 700].map(v => (
                <option key={v} value={String(v)}>{v} candles</option>
              ))}
            </select>
            <select
              className={sel}
              value={value.side ?? 'pos'}
              onChange={(e) => onChange({ ...value, side: e.target.value })}
              title="Quais trades entram na média exibida/ordenada: só ganhos, só perdas ou todos"
            >
              <option value="pos">{t('bbtrend.side.pos')}</option>
              <option value="neg">{t('bbtrend.side.neg')}</option>
              <option value="all">{t('bbtrend.side.all')}</option>
            </select>
          </>
        )}

        {type === 'vwapPosition' && (
          <>
            <select
              className={sel}
              value={value.session ?? 'daily'}
              onChange={(e) => onChange({ ...value, session: e.target.value })}
              title="Ancoragem do VWAP: diária (reset 00:00 UTC) ou semanal (reset segunda 00:00 UTC)"
            >
              <option value="daily">{t('vwap.session.daily')}</option>
              <option value="weekly">{t('vwap.session.weekly')}</option>
            </select>
            <select
              className={sel}
              value={value.bandMultiplier ?? '2'}
              onChange={(e) => onChange({ ...value, bandMultiplier: e.target.value })}
              title="Desvio padrão das bandas de VWAP"
            >
              <option value="1">±1σ</option>
              <option value="2">±2σ</option>
              <option value="3">±3σ</option>
            </select>
            <select
              className={sel}
              value={value.position ?? 'near_bottom'}
              onChange={(e) => onChange({ ...value, position: e.target.value })}
              title="Fundo = close perto da banda inferior (exaustão de venda) | Topo = close perto da banda superior (exaustão de compra)"
            >
              <option value="near_bottom">{t('vwap.position.bottom')}</option>
              <option value="near_top">{t('vwap.position.top')}</option>
            </select>
            <select
              className={sel}
              value={value.proximityPct ?? '20'}
              onChange={(e) => onChange({ ...value, proximityPct: e.target.value })}
              title="Distância máxima da banda, em % da largura da banda"
            >
              {[5, 10, 15, 20, 25, 30].map(v => (
                <option key={v} value={String(v)}>≤{v}%</option>
              ))}
            </select>
          </>
        )}

        {type === 'vwapBandWidth' && (
          <>
            <select
              className={sel}
              value={value.session ?? 'weekly'}
              onChange={(e) => onChange({ ...value, session: e.target.value })}
              title="Ancoragem do VWAP: diária (reset 00:00 UTC) ou semanal (reset segunda 00:00 UTC)"
            >
              <option value="daily">{t('vwap.session.daily')}</option>
              <option value="weekly">{t('vwap.session.weekly')}</option>
            </select>
            <select
              className={sel}
              value={value.lookback ?? '100'}
              onChange={(e) => onChange({ ...value, lookback: e.target.value })}
              title="Quantidade de candles fechados usada pra calcular a largura média das bandas (±2σ)"
            >
              {[50, 100, 150, 200, 300].map(v => (
                <option key={v} value={String(v)}>{v} candles</option>
              ))}
            </select>
          </>
        )}

        {type === 'vwapBandExpansion' && (
          <>
            <select
              className={sel}
              value={value.vwapInterval ?? '4h'}
              onChange={(e) => onChange({ ...value, vwapInterval: e.target.value })}
              title="Janela rolante usada pra calcular a VWAP (ex.: VWAP de 4h) — não precisa bater com o intervalo de candle"
            >
              {['15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d'].map(iv => (
                <option key={iv} value={iv}>{iv}</option>
              ))}
            </select>
            <select
              className={sel}
              value={value.lookback ?? '10'}
              onChange={(e) => onChange({ ...value, lookback: e.target.value })}
              title="Quantidade de candles fechados onde procurar o menor afastamento (squeeze) recente"
            >
              {[5, 10, 20, 30, 50, 100].map(v => (
                <option key={v} value={String(v)}>{v} candles</option>
              ))}
            </select>
            <select
              className={sel}
              value={value.multiplier ?? '3'}
              onChange={(e) => onChange({ ...value, multiplier: e.target.value })}
              title="Múltiplo mínimo: afastamento atual ÷ menor afastamento recente"
            >
              {[2, 3, 4, 5, 6, 8, 10].map(v => (
                <option key={v} value={String(v)}>×{v}</option>
              ))}
            </select>
          </>
        )}

        {type === 'indicatorGrowth' && (
          <>
            <select
              className={sel}
              value={value.growthEngine ?? 'bollinger'}
              onChange={(e) => {
                const engine = e.target.value;
                const next = { ...value, growthEngine: engine };
                // arranque de RSI é um conceito de curto prazo — troca o intervalo padrão (4h,
                // usado pelos outros motores) pra 15m só se o usuário ainda não tiver mexido nele,
                // e devolve pra 4h se ele sair do rsiThrust mantendo o 15m intocado.
                const intervals = value.intervals ?? [];
                if (engine === 'rsiThrust' && intervals.length === 1 && intervals[0] === '4h') {
                  next.intervals = ['15m'];
                } else if (engine !== 'rsiThrust' && (value.growthEngine ?? 'bollinger') === 'rsiThrust'
                  && intervals.length === 1 && intervals[0] === '15m') {
                  next.intervals = ['4h'];
                }
                onChange(next);
              }}
              title="Qual indicador define o fundo (entrada) e o topo (saída) do ciclo"
            >
              <option value="bollinger">{t('growth.engine.bollinger')}</option>
              <option value="rsi">{t('growth.engine.rsi')}</option>
              <option value="maCross">{t('growth.engine.maCross')}</option>
              <option value="rsiThrust">{t('growth.engine.rsiThrust')}</option>
            </select>

            {(value.growthEngine ?? 'bollinger') === 'bollinger' && (
              <>
                <select
                  className={sel}
                  value={value.period ?? '20'}
                  onChange={(e) => onChange({ ...value, period: e.target.value })}
                  title="Período da Bollinger Bands"
                >
                  <option value="10">BB10</option>
                  <option value="20">BB20</option>
                  <option value="30">BB30</option>
                </select>
                <select
                  className={sel}
                  value={value.stdDev ?? '2'}
                  onChange={(e) => onChange({ ...value, stdDev: e.target.value })}
                  title="Desvio padrão das bandas"
                >
                  <option value="1">±1σ</option>
                  <option value="2">±2σ</option>
                  <option value="3">±3σ</option>
                </select>
              </>
            )}

            {value.growthEngine === 'rsi' && (
              <>
                <select
                  className={sel}
                  value={value.oversold ?? '30'}
                  onChange={(e) => onChange({ ...value, oversold: e.target.value })}
                  title="RSI de entrada (fundo) — sobrevenda"
                >
                  {[10, 20, 25, 30, 35, 40].map(v => <option key={v} value={String(v)}>RSI&lt;{v}</option>)}
                </select>
                <select
                  className={sel}
                  value={value.overbought ?? '70'}
                  onChange={(e) => onChange({ ...value, overbought: e.target.value })}
                  title="RSI de saída (topo) — sobrecompra"
                >
                  {[60, 65, 70, 75, 80, 90].map(v => <option key={v} value={String(v)}>RSI&gt;{v}</option>)}
                </select>
              </>
            )}

            {value.growthEngine === 'maCross' && (
              <>
                <input
                  type="number"
                  className={sel}
                  style={{ width: '3.25rem' }}
                  min={MA_CROSS_PERIOD_MIN}
                  max={MA_CROSS_PERIOD_MAX}
                  value={value.period1 ?? '9'}
                  onChange={(e) => onChange({ ...value, period1: e.target.value })}
                  title="EMA de entrada (cruza para cima = fundo)"
                />
                <span className="text-p5/50 text-[10px] shrink-0">×</span>
                <input
                  type="number"
                  className={sel}
                  style={{ width: '3.25rem' }}
                  min={MA_CROSS_PERIOD_MIN}
                  max={MA_CROSS_PERIOD_MAX}
                  value={value.period2 ?? '21'}
                  onChange={(e) => onChange({ ...value, period2: e.target.value })}
                  title="EMA de saída (cruza para baixo = topo)"
                />
              </>
            )}

            {value.growthEngine === 'rsiThrust' && (
              <>
                <select
                  className={sel}
                  value={value.from ?? '50'}
                  onChange={(e) => onChange({ ...value, from: e.target.value })}
                  title="RSI de entrada do arranque — cruza pra cima a partir daqui"
                >
                  {[40, 45, 50, 55, 60].map(v => <option key={v} value={String(v)}>RSI≥{v}</option>)}
                </select>
                <span className="text-p5/50 text-[10px] shrink-0">→</span>
                <select
                  className={sel}
                  value={value.to ?? '70'}
                  onChange={(e) => onChange({ ...value, to: e.target.value })}
                  title="RSI alvo do arranque — 'explodiu' quando chega aqui"
                >
                  {[60, 65, 70, 75, 80, 85].map(v => <option key={v} value={String(v)}>RSI≥{v}</option>)}
                </select>
                <input
                  type="number"
                  className={sel}
                  style={{ width: '3.25rem' }}
                  min="1"
                  step="1"
                  value={value.maxMinutes ?? '45'}
                  onChange={(e) => onChange({ ...value, maxMinutes: e.target.value })}
                  title="Só considera arranque rápido: no máximo esses minutos do RSI de entrada até o alvo"
                />
                <span className="text-p5/50 text-[10px] shrink-0">min</span>

                <label className="flex items-center gap-1 text-p5/70 text-[10px] shrink-0 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={!!value.useConfluence}
                    onChange={(e) => onChange({
                      ...value,
                      useConfluence: e.target.checked,
                      confluenceInterval: value.confluenceInterval ?? '5m',
                      confluenceThresholdPct: value.confluenceThresholdPct ?? '5',
                    })}
                  />
                  {t('growth.rsithrust.confluence')}
                </label>
                {value.useConfluence && (
                  <>
                    <select
                      className={sel}
                      value={value.confluenceInterval ?? '5m'}
                      onChange={(e) => onChange({ ...value, confluenceInterval: e.target.value })}
                      title="Timeframe onde mede a amplitude da banda de Bollinger (fundo→topo) — ex.: entrada em 5m"
                    >
                      {['1m', '3m', '5m', '15m', '30m'].map(iv => <option key={iv} value={iv}>{iv}</option>)}
                    </select>
                    <input
                      type="number"
                      className={sel}
                      style={{ width: '3.25rem' }}
                      min="0"
                      step="1"
                      value={value.confluenceThresholdPct ?? '5'}
                      onChange={(e) => onChange({ ...value, confluenceThresholdPct: e.target.value })}
                      title="Amplitude média mínima (%) da banda de Bollinger nesse timeframe"
                    />
                    <span className="text-p5/50 text-[10px] shrink-0">%</span>
                  </>
                )}
              </>
            )}

            {value.growthEngine !== 'rsiThrust' && (
              <>
                <input
                  type="number"
                  className={sel}
                  style={{ width: '3.5rem' }}
                  min="0"
                  step="1"
                  value={value.thresholdPct ?? '10'}
                  onChange={(e) => onChange({ ...value, thresholdPct: e.target.value })}
                  title="Valorização média mínima (%) entre fundo e topo, no período salvo"
                />
                <span className="text-p5/50 text-[10px] shrink-0">%</span>
              </>
            )}
          </>
        )}

        {type === 'maCrossover' && (
          <>
            <input
              type="number"
              className={sel}
              style={{ width: '3.25rem' }}
              min={MA_CROSS_PERIOD_MIN}
              max={MA_CROSS_PERIOD_MAX}
              value={value.ma1Period ?? '9'}
              onChange={(e) => onChange({ ...value, ma1Period: e.target.value })}
              title={t('macross.tip.ma1')}
            />
            <span className="text-p5/50 text-[10px] shrink-0">×</span>
            <input
              type="number"
              className={sel}
              style={{ width: '3.25rem' }}
              min={MA_CROSS_PERIOD_MIN}
              max={MA_CROSS_PERIOD_MAX}
              value={value.ma2Period ?? '21'}
              onChange={(e) => onChange({ ...value, ma2Period: e.target.value })}
              title={t('macross.tip.ma2')}
            />
            <select
              className={sel}
              value={value.signalMode ?? 'cross_up'}
              onChange={(e) => onChange({ ...value, signalMode: e.target.value })}
              title={t('macross.tip.mode')}
            >
              {MA_CROSS_MODES.map(m => (
                <option key={m.id} value={m.id}>{t(m.labelKey)}</option>
              ))}
            </select>
            {(value.signalMode ?? 'cross_up').startsWith('near') ? (
              <select
                className={sel}
                value={value.proximityPct ?? '0.5'}
                onChange={(e) => onChange({ ...value, proximityPct: e.target.value })}
                title={t('macross.tip.proximity')}
              >
                {[0.2, 0.3, 0.5, 1, 1.5, 2, 3].map(v => (
                  <option key={v} value={String(v)}>≤{v}%</option>
                ))}
              </select>
            ) : (
              <select
                className={sel}
                value={value.tolerancePct ?? '0.5'}
                onChange={(e) => onChange({ ...value, tolerancePct: e.target.value })}
                title={t('macross.tip.tolerance')}
              >
                {[0, 0.1, 0.3, 0.5, 1, 2].map(v => (
                  <option key={v} value={String(v)}>±{v}%</option>
                ))}
              </select>
            )}
          </>
        )}
      </div>

      {type === 'maCrossover' && (
        <div className="flex flex-row flex-wrap gap-2 items-center text-[10px]">
          <label className="flex items-center gap-1 text-p5/70 cursor-pointer">
            <input
              type="checkbox"
              checked={!!value.mixedIntervals}
              onChange={(e) => onChange({
                ...value,
                mixedIntervals: e.target.checked,
                ma1Interval: value.ma1Interval ?? intervals[0] ?? '15m',
                ma2Interval: value.ma2Interval ?? intervals[0] ?? '15m',
              })}
              className="accent-p4"
            />
            {t('macross.mixed_intervals')}
          </label>
          {value.mixedIntervals && (
            <>
              <select
                className={sel}
                value={value.ma1Interval ?? intervals[0] ?? '15m'}
                onChange={(e) => onChange({ ...value, ma1Interval: e.target.value })}
                title={t('macross.tip.iv1')}
              >
                {INTERVALS.map(iv => <option key={iv} value={iv}>{iv}</option>)}
              </select>
              <span className="text-p5/40">→</span>
              <select
                className={sel}
                value={value.ma2Interval ?? intervals[0] ?? '15m'}
                onChange={(e) => onChange({ ...value, ma2Interval: e.target.value })}
                title={t('macross.tip.iv2')}
              >
                {INTERVALS.map(iv => <option key={iv} value={iv}>{iv}</option>)}
              </select>
            </>
          )}
        </div>
      )}

      {/* Intervalos de candle das MAs (≠ tempo desde o cruzamento) */}
      {type !== 'marketCap' && type !== 'botReadiness' && type !== 'botReadinessCurated' && type !== 'gateCoins' && type !== 'nearMiss' && !(type === 'maCrossover' && value.mixedIntervals) && (
        <div className="flex flex-row flex-wrap gap-1 items-center">
          {type === 'maCrossover' && (
            <span className="text-[10px] text-p5/60 shrink-0 mr-1" title={t('macross.tip.candle_iv')}>
              {t('macross.label.candles')}:
            </span>
          )}
          {/* Intervalos selecionados como pills removíveis */}
          {intervals.map((iv) => (
            <button
              key={iv}
              onClick={() => toggleInterval(iv)}
              title={`Remover ${INTERVAL_LABELS[iv] ?? iv}`}
              className="text-[10px] px-1.5 py-0.5 rounded bg-p4/25 border border-p4/50 text-p5 hover:bg-red-500/20 hover:border-red-500/40 transition-colors"
            >
              {iv} ×
            </button>
          ))}

          {/* Botão + ou picker horizontal */}
          {!showPicker ? (
            <button
              onClick={() => setShowPicker(true)}
              title="Adicionar intervalo"
              className="text-[10px] px-1.5 py-0.5 rounded bg-p2 border border-p3/40 text-p5 hover:bg-p3/60 transition-colors leading-none"
            >
              +
            </button>
          ) : (
            <div className="flex flex-row flex-wrap gap-1 items-center border border-p3/30 rounded px-1.5 py-1 bg-p1/60">
              {INTERVALS.filter(iv => !intervals.includes(iv)).map(iv => (
                <button
                  key={iv}
                  onClick={() => addInterval(iv)}
                  title={`Adicionar ${INTERVAL_LABELS[iv] ?? iv}`}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-p2 border border-p3/40 text-p5 hover:bg-p4/30 hover:border-p4 transition-colors"
                >
                  {iv}
                </button>
              ))}
              <button
                onClick={() => setShowPicker(false)}
                className="text-[10px] px-1 text-p5/40 hover:text-p5 transition-colors ml-1"
              >
                ✕
              </button>
            </div>
          )}
        </div>
      )}

      {/* Janelas temporais “cruzou há” (≠ intervalo de candle) */}
      {isMacrossCross && (
        <div className="flex flex-row flex-wrap gap-1 items-center">
          <span className="text-[10px] text-p5/60 shrink-0 mr-1" title={t('macross.tip.age')}>
            {t('macross.label.age')}:
          </span>
          {ageWindows.map((id) => (
            <button
              key={id}
              onClick={() => toggleAgeWindow(id)}
              title={`${t('macross.remove_age')} ${macrossAgeLabel(id, t)}`}
              className="text-[10px] px-1.5 py-0.5 rounded bg-p4/25 border border-p4/50 text-p5 hover:bg-red-500/20 hover:border-red-500/40 transition-colors"
            >
              {macrossAgeLabel(id, t)} ×
            </button>
          ))}
          {!showAgePicker ? (
            <button
              onClick={() => setShowAgePicker(true)}
              title={t('macross.add_age')}
              className="text-[10px] px-1.5 py-0.5 rounded bg-p2 border border-p3/40 text-p5 hover:bg-p3/60 transition-colors leading-none"
            >
              +
            </button>
          ) : (
            <div className="flex flex-row flex-wrap gap-1 items-center border border-p3/30 rounded px-1.5 py-1 bg-p1/60">
              {MA_CROSS_AGE_OPTIONS.filter((a) => !ageWindows.includes(a.id)).map((a) => (
                <button
                  key={a.id}
                  onClick={() => addAgeWindow(a.id)}
                  title={`${t('macross.add_age')} ${t(a.labelKey)}`}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-p2 border border-p3/40 text-p5 hover:bg-p4/30 hover:border-p4 transition-colors"
                >
                  {t(a.labelKey)}
                </button>
              ))}
              <button
                onClick={() => setShowAgePicker(false)}
                className="text-[10px] px-1 text-p5/40 hover:text-p5 transition-colors ml-1"
              >
                ✕
              </button>
            </div>
          )}
        </div>
      )}

      {/* Sumário da configuração atual */}
      {summary && (
        <p className="text-[10px] text-p4/70 font-mono leading-none pl-0.5">
          ▶ {summary}
        </p>
      )}
    </div>
  );
}

export default function IndicatorPanel({ open, onToggle }) {
  const { currencies, getBinanceCurrenciesWithUsdt, addFilter } = useCurrency();
  const { t, lang } = useI18n();
  const [indicators, setIndicators] = useState(DEFAULT_INDICATORS);
  const [searching, setSearching] = useState(false);
  const [savedIntervals, setSavedIntervals] = useState(['15m', '1h', '4h']);
  const [recentIndicators, setRecentIndicators] = useState([]);
  const [clearingRecent, setClearingRecent] = useState(false);

  // Explosão de Alta abre com os critérios de como o bot price action está rodando (config salva).
  useEffect(() => {
    loadBotBreakoutDefaults().then((d) => {
      if (!d) return;
      setIndicators((prev) => prev.map((ind) => (
        ind.type === 'bullishBreakout' && !ind.botDefaultsApplied
          ? { ...ind, ...d, regime: { ...d.regime }, botDefaultsApplied: true }
          : ind
      )));
    });
  }, []);

  // Carrega preferências do backend na montagem. O histórico (recent_indicators) não vira mais
  // formulário auto-preenchido — o painel abre só com DEFAULT_INDICATORS.
  useEffect(() => {
    fetchUserPrefs().then(prefs => {
      if (prefs?.intervals?.length) setSavedIntervals(prefs.intervals);
      setRecentIndicators(prefs?.recentIndicators ?? []);
    });
  }, []);

  async function handleClearRecentIndicators() {
    if (!recentIndicators.length) return;
    if (!window.confirm(t('ip.clear_recent_confirm'))) return;
    setClearingRecent(true);
    try {
      await clearRecentIndicators();
      setRecentIndicators([]);
    } catch { /* silencioso */ }
    finally { setClearingRecent(false); }
  }

  function updateIndicator(index, newValOrFn) {
    setIndicators((prev) => prev.map((item, i) => (
      i === index ? (typeof newValOrFn === 'function' ? newValOrFn(item) : newValOrFn) : item
    )));
  }

  function addRow() {
    setIndicators((prev) => [...prev, { type: '', intervals: [...savedIntervals] }]);
  }

  function applyPreset(preset) {
    setIndicators(preset.build());
  }

  function removeLastRow() {
    setIndicators((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }

  async function handleSearch() {
    setSearching(true);
    try {
      const rsiIndicators   = indicators.filter((ind) => ind.type === 'relativeStrengthIndex');
      const mcapIndicators  = indicators.filter((ind) => ind.type === 'marketCap');
      const maIndicators    = indicators.filter((ind) => ind.type === 'movingAverage');
      const maTimeIndicators = indicators.filter((ind) => ind.type === 'maTimeAbove');
      const maCrossIndicators = indicators.filter((ind) => ind.type === 'maCrossover');
      const maCompareIndicators = indicators.filter((ind) => ind.type === 'maCompare');
      const maDistanceIndicators = indicators.filter((ind) => ind.type === 'maDistance');
      const bbPositionIndicators = indicators.filter((ind) => ind.type === 'bollingerPosition');
      const bbBandWidthIndicators = indicators.filter((ind) => ind.type === 'bollingerBandWidth');
      const bbMedianTrendIndicators = indicators.filter((ind) => ind.type === 'bollingerMedianTrend');
      const vwapPositionIndicators = indicators.filter((ind) => ind.type === 'vwapPosition');
      const vwapBandWidthIndicators = indicators.filter((ind) => ind.type === 'vwapBandWidth');
      const vwapBandExpansionIndicators = indicators.filter((ind) => ind.type === 'vwapBandExpansion');
      const growthIndicators = indicators.filter((ind) => ind.type === 'indicatorGrowth');
      const botReadyIndicators = indicators.filter((ind) => ind.type === 'botReadiness' || ind.type === 'botReadinessCurated');
      const nearMissIndicators = indicators.filter((ind) => ind.type === 'nearMiss');
      const gateCoinsIndicators = indicators.filter((ind) => ind.type === 'gateCoins');
      const bullishBreakoutIndicators = indicators.filter((ind) => ind.type === 'bullishBreakout');
      const otherIndicators = indicators.filter((ind) => ind.type && ind.type !== 'relativeStrengthIndex' && ind.type !== 'marketCap' && ind.type !== 'botReadiness' && ind.type !== 'botReadinessCurated' && ind.type !== 'nearMiss' && ind.type !== 'gateCoins' && ind.type !== 'bullishBreakout' && ind.type !== 'movingAverage' && ind.type !== 'maTimeAbove' && ind.type !== 'maCrossover' && ind.type !== 'maCompare' && ind.type !== 'maDistance' && ind.type !== 'bollingerPosition' && ind.type !== 'bollingerBandWidth' && ind.type !== 'bollingerMedianTrend' && ind.type !== 'vwapPosition' && ind.type !== 'vwapBandWidth' && ind.type !== 'vwapBandExpansion' && ind.type !== 'indicatorGrowth');

      // Salva intervalos e análises usadas nas preferências
      const allIntervals = [...new Set(indicators.flatMap(ind => ind.intervals ?? []))];
      if (allIntervals.length) {
        setSavedIntervals(allIntervals);
        saveUserPrefs({ intervals: allIntervals });
      }
      indicators.filter(ind => ind.type).forEach(ind => saveUserPrefs({ indicator: ind }));

      // RSI: pesquisa via novo endpoint do backend (sem enviar candlesticks)
      for (const ind of rsiIndicators) {
        const compare1 = ind.compare1 ?? 'above';
        const line1 = ind.line1 ?? '70';
        const compare2 = ind.compare2 ?? 'bellow';
        const line2 = ind.line2 ?? '99';

        for (const interval of ind.intervals) {
          const query = `${interval}|rsi|${compare1}|${line1}|${compare2}|${line2}`;
          console.log('[frontend-react] RSI query montada:', query);
          const filter = await fetchIndicatorSearch(query, lang);
          console.log('[frontend-react] resultado recebido:', filter.name, '—', filter.list.length, 'moedas:', filter.list);
          addFilter(filter);
        }
      }

      // Market Cap: chama endpoint direto, sem candles
      for (const ind of mcapIndicators) {
        const metric = ind.metric ?? 'turnover';
        const preset = ind.preset ?? 'baixo';
        const filter = await fetchMarketCapFilter(metric, preset);
        addFilter(filter);
      }

      // Momentum RSI (Trade Geral / Trade Exclusivo): varre o mercado com a config que está rodando
      // agora — global (scope=geral) ou do bot curado da moeda (scope=exclusivo) — com os overrides
      // dos seletores, e devolve as moedas mais perto de disparar o sinal (ver fetchRsiMomentumWatchlist.js).
      for (const ind of botReadyIndicators) {
        const mode = ind.mode ?? 'ready';
        const scope = ind.type === 'botReadinessCurated' ? 'exclusivo' : 'geral';
        if (scope === 'exclusivo' && !ind.symbol) {
          alert(t('ind.momrsi_curated_coin_missing'));
          continue;
        }
        const data = await fetchRsiMomentumWatchlist({
          scope,
          symbol: scope === 'exclusivo' ? ind.symbol : undefined,
          tradeInterval: ind.tradeInterval || undefined,
          srInterval: ind.srInterval || undefined,
          srCandleCount: ind.srCandleCount || undefined,
          rsiSignal: ind.rsiSignal || undefined,
        });
        const pick = mode === 'signal'
          ? (c) => c.crossed
          : mode === 'contention'
            ? () => true
            : (c) => c.onlyMissingCross || c.crossed; // 'ready'
        const list = (data.coins ?? []).filter(pick).map((c) => c.symbol);
        const prefix = scope === 'exclusivo' ? `bot|Exclusivo ${ind.symbol}` : 'bot|Geral';
        const ivTag = data.config?.interval ? ` ${data.config.interval}` : '';
        const name = mode === 'signal' ? `${prefix} · Sinal agora${ivTag}`
          : mode === 'contention' ? `${prefix} · No páreo (RSI ~${data.config?.rsiThreshold ?? '?'})`
            : `${prefix} · Prontas (só falta cruzar)${ivTag}`;
        addFilter({ name, list });
      }

      // Quase-compra (RSI Momentum): moedas em que o RSI já cruzou o limiar de entrada mas foi
      // barrado por outro filtro, gravadas pelo scanner do bot (ver nearMissLogger.js) — dentro
      // do período escolhido (hoje / 3 dias / 7 dias / 30 dias / tudo), opcionalmente filtrado
      // por um único motivo (ver fetchRsiMomentumNearMisses.js). Nome prefixado com o intervalo
      // PRINCIPAL do RSI Momentum (entry.interval, 15m por padrão, vem em data.entryInterval) —
      // representa o TRADE em si (a config), não o sub-filtro que bloqueou cada linha. A coluna
      // "Larg%" da tabela continua batendo com o bot: em vez de ler o intervalo do PREFIXO do
      // nome (que agora é o do trade, 15m), CurrencyTable.jsx lê `bandWidth` guardado aqui no
      // próprio filtro (interval/period/stdDev REAIS do bandWidth, 5m por padrão — ver
      // isNearMissFilter/activeNearMissFilter?.bandWidth).
      for (const ind of nearMissIndicators) {
        const period = ind.period || '7d';
        const data = await fetchRsiMomentumNearMisses({ period, reason: ind.reason || undefined });
        const list = (data.coins ?? []).map((c) => c.symbol);
        const periodLabel = NEAR_MISS_PERIOD_OPTIONS.find((o) => o.value === period)?.labelKey
          ? t(NEAR_MISS_PERIOD_OPTIONS.find((o) => o.value === period).labelKey)
          : period;
        const reasonTag = ind.reason ? ` · ${ind.reason}` : '';
        const entryInterval = data.entryInterval || '15m';
        const name = `${entryInterval}|Quase-compra ${periodLabel}${reasonTag}`;
        // meta por símbolo: motivo do bloqueio (coluna "Motivo" da tabela — ver CurrencyTable.jsx)
        // + contagem/data da última ocorrência (tooltip).
        const meta = {};
        for (const c of data.coins ?? []) {
          meta[c.symbol] = { reason: c.lastReason, occurrences: c.occurrences, lastDetectedAt: c.lastDetectedAt };
        }
        addFilter({ name, list, meta, bandWidth: data.bandWidth ?? null });
      }

      // Moedas Gate.io: descoberta de pares pra operar na Gate — filtra por presença na Binance
      // (só Gate / nas duas / tanto faz) + volume 24h da própria Gate (ver fetchGateCoinsFilter.js).
      for (const ind of gateCoinsIndicators) {
        const minVolumeUsdt = ind.minVolumeUsdt ? Number(ind.minVolumeUsdt) : 0;
        const maxVolumeUsdt = ind.maxVolumeUsdt ? Number(ind.maxVolumeUsdt) : null;
        const binancePresence = ind.binancePresence ?? 'only_gate';
        const filter = await fetchGateCoinsFilter({ minVolumeUsdt, maxVolumeUsdt, binancePresence });
        console.log('[frontend-react] moedas Gate:', filter.name, '—', filter.list.length, 'moedas');
        addFilter({ name: filter.name, list: filter.list, meta: filter.details, scannedAt: filter.scannedAt });
      }

      // Explosão de Alta: um candle único de explosão (corpo verde + volume × média + rompeu a
      // máxima dos 20 anteriores) NO candle atual ou no último fechado — ver bullishBreakoutScanner.js.
      // Lista vem ordenada da explosão mais forte pra mais fraca.
      for (const ind of bullishBreakoutIndicators) {
        for (const interval of ind.intervals) {
          const filter = await fetchBullishBreakoutFilter({
            interval, minBodyPct: ind.minBodyPct ?? '5', minVolumeRatio: ind.minVolumeRatio ?? '0', closedOnly: !!ind.closedOnly,
            // Padrão = bot price action: só a 1ª explosão do movimento (firstOfMove).
            firstOfMove: ind.firstOfMove !== false,
            // Padrão = regra do bot no fechamento (v1.187.0): corpo OU padrão de alta, sem padrão de baixa.
            candlePatterns: ind.candlePatterns !== false,
            // Padrão (v1.199.0) = bot: não exige fechar acima da máxima dos 20 anteriores.
            requireBreakout: ind.requireBreakout === true,
            minVolume24h: ind.minVolume24h ?? BULLISH_BREAKOUT_VOL24H_DEFAULT,
            minClosePos: ind.minClosePos ?? '0.4',
            bullishPatterns: Array.isArray(ind.bullishPatterns) ? ind.bullishPatterns : null,
            // Filtros de mercado do bot (ranking de alta usa o mesmo volume 24h do bot).
            regime: ind.regime ?? null,
          });
          const refused = Object.entries(filter.meta?.regimeRefused ?? {});
          if (refused.length) console.log('[frontend-react] explosão barrada pelos filtros de mercado:', Object.fromEntries(refused));
          console.log('[frontend-react] explosão de alta:', filter.name, '—', filter.list.length, 'moedas');
          addFilter({ name: filter.name, list: filter.list, meta: filter.meta?.breakouts, scannedAt: filter.meta?.scannedAt });
        }
      }

      // MA50: cache rsiCache (intervalos 15m/1h/4h aquecidos no servidor)
      for (const ind of maIndicators) {
        const length  = ind.length ?? '50';
        const compare = ind.compare ?? 'above';
        const candle  = ind.candle ?? 'close';
        for (const interval of ind.intervals) {
          const filter = await fetchMaFilter({ interval, period: length, compare, candle, lang });
          addFilter(filter);
        }
      }

      // % tempo acima da MA — cache maTimeAboveCache no servidor
      for (const ind of maTimeIndicators) {
        const period = ind.period ?? '50';
        const minPct = ind.minPct ?? '70';
        for (const interval of ind.intervals) {
          const filter = await fetchMaTimeAboveFilter({ interval, period, minPct });
          console.log('[frontend-react] MA tempo acima:', filter.name, '—', filter.list.length, 'moedas',
            filter.cache ? `(cache: ${filter.cache.cached} frescos, ${filter.cache.computed} calculados)` : '');
          addFilter(filter);
        }
      }

      // Posição EMA vs EMA (ex.: EMA9 acima/abaixo EMA21)
      for (const ind of maCompareIndicators) {
        const p1 = ind.ma1Period ?? '9';
        const p2 = ind.ma2Period ?? '21';
        const compare = ind.compare ?? 'above';
        const isNear = compare === 'near_up' || compare === 'near_down';
        const tolerancePct = ind.tolerancePct ?? '0.5';
        const proximityPct = ind.proximityPct ?? '0.5';
        for (const interval of ind.intervals) {
          const filter = await fetchMaCompareFilter({
            period1: p1, period2: p2, interval, compare,
            tolerancePct, proximityPct, lang,
          });
          const nameOpts = isNear ? { proximityPct } : { tolerancePct };
          const expectedName = buildMaCompareFilterName(interval, p1, p2, compare, lang, nameOpts);
          addFilter({
            name: filter.name ?? expectedName,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
          if (filter.cache) {
            console.log('[frontend-react] MA compare:', filter.name, '—', filter.list.length, 'moedas',
              `(cache: ${filter.cache.hit ? 'hit' : 'miss'}, preset ${filter.cache.preset ?? '—'})`);
          }
        }
      }

      // Distância do preço vs uma única EMA (ex.: acima da EMA21 no 4h)
      for (const ind of maDistanceIndicators) {
        const period = ind.period ?? '21';
        const compare = ind.compare ?? 'above';
        for (const interval of ind.intervals) {
          const filter = await fetchMaDistanceFilter({ period, interval, compare, lang });
          const expectedName = buildMaDistanceFilterName(interval, period, compare, lang);
          addFilter({
            name: filter.name ?? expectedName,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
        }
      }

      // Cruzamento / proximidade de MAs
      for (const ind of maCrossIndicators) {
        const p1 = ind.ma1Period ?? '9';
        const p2 = ind.ma2Period ?? '21';
        const mode = ind.signalMode ?? 'cross_up';
        const tolerancePct = ind.tolerancePct ?? '0.5';
        const proximityPct = ind.proximityPct ?? '0.5';
        const ageList = mode.startsWith('near') ? ['last'] : resolveMacrossAgeWindows(ind);

        for (const { iv1, iv2 } of resolveMacrossIntervalPairs(ind)) {
          for (const maxAgeMin of ageList) {
            const filter = await fetchMaCrossoverFilter({
              period1: p1, interval1: iv1, period2: p2, interval2: iv2,
              mode, maxAgeMin, tolerancePct, proximityPct, live: true,
            });
            const sigIv = finestInterval(iv1, iv2);
            const nameOpts = mode.startsWith('near')
              ? { proximityPct }
              : { maxAgeMin, tolerancePct };
            const expectedName = buildMaCrossFilterName(sigIv, p1, iv1, p2, iv2, mode, nameOpts);
            const name = filter.name?.includes(`|${iv1}|`) ? filter.name : expectedName;
            addFilter({
              name,
              list: filter.list,
              meta: filter.details,
              scannedAt: filter.scannedAt,
            });
          }
        }
      }

      // Posição na Bollinger Bands (%B): mais próximo do fundo ou do topo
      for (const ind of bbPositionIndicators) {
        const period = ind.period ?? '20';
        const stdDev = ind.stdDev ?? '2';
        const position = ind.position ?? 'near_bottom';
        const proximityPct = ind.proximityPct ?? '20';
        for (const interval of ind.intervals) {
          const filter = await fetchBollingerBandPositionFilter({
            interval, period, stdDev, position, proximityPct,
          });
          addFilter({
            name: filter.name,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
        }
      }

      // Largura das Bandas de Bollinger (upper-lower): média nos últimos N candles — mais/menos distantes
      for (const ind of bbBandWidthIndicators) {
        const period = ind.period ?? '20';
        const stdDev = ind.stdDev ?? '2';
        const lookback = ind.lookback ?? '300';
        const widthMinPct = ind.widthMinPct || null;
        const widthMaxPct = ind.widthMaxPct || null;
        for (const interval of ind.intervals) {
          // force:true recalcula do zero (~484 símbolos) a cada clique — inviável em 1m/5m/15m,
          // onde manter todo o mercado fresco esbarra no rate-limit da Binance (fila global de
          // candles) e o clique passa minutos esperando. Nesses três, usa o cache normal:
          // responde na hora, e o próprio backend atualiza em segundo plano (ver ttlMs em
          // bbBandWidthCache.js). Em 1h/4h a varredura completa já é rápida (candles mudam
          // devagar, quase tudo já está fresco em disco), então force:true continua valendo
          // a pena ali pra garantir dado sempre atual.
          const force = !['1m', '5m', '15m'].includes(interval);
          const filter = await fetchBollingerBandWidthFilter({
            interval, period, stdDev, lookback, force, widthMinPct, widthMaxPct,
          });
          const expectedName = buildBollingerBandWidthFilterName(interval, period, stdDev, lookback, { widthMinPct, widthMaxPct });
          addFilter({
            name: filter.name ?? expectedName,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
        }
      }

      // Trades teóricos na Bollinger Band (compra na inferior, vende na superior) filtrados
      // pela regra de tendência da linha mediana — quantidade de trades + média de ganho/perda
      for (const ind of bbMedianTrendIndicators) {
        const period = ind.period ?? '20';
        const stdDev = ind.stdDev ?? '2';
        const lookback = ind.lookback ?? '700';
        const side = ind.side ?? 'pos';
        for (const interval of ind.intervals) {
          const filter = await fetchBollingerMedianTrendFilter({ interval, period, stdDev, lookback, side });
          const expectedName = buildBollingerMedianTrendFilterName(interval, period, stdDev, lookback, side);
          addFilter({
            name: filter.name ?? expectedName,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
        }
      }

      // Exaustão nas bandas de VWAP (%V): preço perto do fundo ou do topo
      for (const ind of vwapPositionIndicators) {
        const session = ind.session ?? 'daily';
        const bandMultiplier = ind.bandMultiplier ?? '2';
        const position = ind.position ?? 'near_bottom';
        const proximityPct = ind.proximityPct ?? '20';
        for (const interval of ind.intervals) {
          const filter = await fetchVwapPositionFilter({
            interval, session, bandMultiplier, position, proximityPct,
          });
          addFilter({
            name: filter.name,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
        }
      }

      // Largura das bandas de VWAP (±2σ): média nos últimos N candles — mais/menos distantes
      for (const ind of vwapBandWidthIndicators) {
        const session = ind.session ?? 'weekly';
        const lookback = ind.lookback ?? '100';
        for (const interval of ind.intervals) {
          const filter = await fetchVwapBandWidthFilter({ interval, session, lookback });
          const expectedName = buildVwapBandWidthFilterName(interval, session, lookback);
          addFilter({
            name: filter.name ?? expectedName,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
        }
      }

      // Expansão do afastamento -1σ/+2σ da VWAP: mínimo recente (squeeze) vs. atual
      for (const ind of vwapBandExpansionIndicators) {
        const vwapInterval = ind.vwapInterval ?? '4h';
        const lookback = ind.lookback ?? '10';
        const multiplier = ind.multiplier ?? '3';
        for (const interval of ind.intervals) {
          const filter = await fetchVwapBandExpansionFilter({ interval, vwapInterval, lookback, multiplier });
          const expectedName = buildVwapBandExpansionFilterName(interval, vwapInterval, lookback, multiplier);
          addFilter({
            name: filter.name ?? expectedName,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
        }
      }

      // Crescimento por ciclo (fundo→topo): Bollinger / RSI / cruzamento EMA / arranque RSI (thrust)
      for (const ind of growthIndicators) {
        const engine = ind.growthEngine ?? 'bollinger';
        const thresholdPct = ind.thresholdPct ?? '10';
        const period = ind.period ?? '20';
        const stdDev = ind.stdDev ?? '2';
        const oversold = ind.oversold ?? '30';
        const overbought = ind.overbought ?? '70';
        const period1 = ind.period1 ?? '9';
        const period2 = ind.period2 ?? '21';
        const from = ind.from ?? '50';
        const to = ind.to ?? '70';
        const maxMinutes = ind.maxMinutes ?? '45';
        const confluenceInterval = ind.useConfluence ? (ind.confluenceInterval ?? '5m') : undefined;
        const confluenceThresholdPct = ind.confluenceThresholdPct ?? '5';

        for (const interval of ind.intervals) {
          const filter = await fetchIndicatorGrowthFilter({
            indicator: engine, interval, thresholdPct,
            period, stdDev, oversold, overbought, period1, period2,
            from, to, maxMinutes, confluenceInterval, confluenceThresholdPct,
          });
          const params = engine === 'bollinger' ? { period, stdDev }
            : engine === 'rsi' ? { oversold, overbought }
            : engine === 'rsiThrust' ? { from, to }
            : { period1, period2 };
          const thresholdForName = engine === 'rsiThrust' ? maxMinutes : thresholdPct;
          const expectedName = buildIndicatorGrowthFilterName(engine, interval, params, thresholdForName);
          addFilter({
            name: filter.name ?? expectedName,
            list: filter.list,
            meta: filter.details,
            scannedAt: filter.scannedAt,
          });
        }
      }

      // Outros indicadores: fluxo original (Ichimoku)
      if (otherIndicators.length > 0) {
        const uniqueIntervals = [...new Set(otherIndicators.flatMap((ind) => ind.intervals))];
        const usdtCurrencies = getBinanceCurrenciesWithUsdt(currencies);
        const candlesData = await fetchCandlesAndIndicators(usdtCurrencies, uniqueIntervals, 200);

        for (const ind of otherIndicators) {
          const { type, intervals } = ind;

          if (type === 'ichimokuCloud') {
            const line1 = ind.line1 ?? 'conversion';
            const compare = ind.compare ?? 'above';
            const line2 = ind.line2 ?? 'base';
            const condition = `ichimokuCloud|${line1}|${compare}|${line2}`;
            const acronym = `i|${line1}|${compare[0]}|${line2}`;

            const cbMap = {
              'ichimokuCloud|conversion|above|high':    conversionAboveHighCandle,
              'ichimokuCloud|conversion|above|close':   conversionAboveCloseCandle,
              'ichimokuCloud|conversion|above|low':     conversionAboveLowCandle,
              'ichimokuCloud|conversion|above|base':    conversionAboveBase,
              'ichimokuCloud|conversion|bellow|base':   conversionBellowBase,
              'ichimokuCloud|conversion|above|spanA':   conversionAboveSpanA,
              'ichimokuCloud|conversion|above|spanB':   conversionAboveSpanB,
              'ichimokuCloud|conversion|above|spanA+B': conversionAboveSpanAAndSpanB,
            };
            const cb = cbMap[condition];
            if (cb) createIchimokuFilter(candlesData, intervals, acronym, cb, addFilter);
            else alert('Ichimoku Cloud ainda não calculado!');
          }
        }
      }
    } catch (err) {
      console.error('Erro na busca de indicadores:', err);
    } finally {
      setSearching(false);
    }
  }

  const btnIcon = 'p-1.5 rounded text-p5 transition-colors hover:text-white hover:bg-p4 disabled:opacity-40';

  return (
    <div className="flex flex-col gap-2 px-4 py-3 h-full">
      <div className="flex flex-row flex-wrap gap-1.5 items-center shrink-0">
        <span className="text-[10px] text-p5/60">{t('ip.presets_label')}</span>
        {QUICK_PRESETS.map((preset) => (
          <Tooltip key={preset.labelKey} text={t(preset.tipKey)}>
            <button
              onClick={() => applyPreset(preset)}
              className="text-[10px] px-2 py-1 rounded bg-p2 border border-p3/40 text-p5 hover:bg-p4/30 hover:border-p4 transition-colors"
            >
              {t(preset.labelKey)}
            </button>
          </Tooltip>
        ))}
        <Tooltip text={t('ip.clear_recent_tip')}>
          <button
            type="button"
            onClick={handleClearRecentIndicators}
            disabled={!recentIndicators.length || clearingRecent}
            className="ml-auto text-[10px] px-2 py-1 rounded border border-p3/40 text-p5/60 hover:text-red-400 hover:border-red-400/40 transition-colors disabled:opacity-40 disabled:cursor-default"
          >
            {clearingRecent
              ? <span className="inline-block w-2.5 h-2.5 border border-p4 border-t-transparent rounded-full animate-spin align-middle" />
              : t('ip.clear_recent')}
          </button>
        </Tooltip>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2">
        {indicators.map((ind, i) => (
          <IndicatorRow key={i} value={ind} onChange={(v) => updateIndicator(i, v)} />
        ))}
      </div>

      <div className="flex gap-2 justify-end pt-1 shrink-0">
        <Tooltip text={t('ip.add_row')}>
          <button onClick={addRow} className={btnIcon}>
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"
              strokeWidth="2" stroke="currentColor" className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
          </button>
        </Tooltip>

        <Tooltip text={t('ip.remove_row')}>
          <button onClick={removeLastRow} className={btnIcon}>
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"
              strokeWidth="2" stroke="currentColor" className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14" />
            </svg>
          </button>
        </Tooltip>

        <Tooltip text={t('ip.search')}>
          <button
            onClick={handleSearch}
            disabled={searching}
            className={`${btnIcon} ${!searching ? 'bg-p4 hover:bg-p3 text-white' : ''}`}
          >
            {searching ? (
              <div className="w-4 h-4 border border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"
                strokeWidth="2" stroke="currentColor" className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
              </svg>
            )}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
