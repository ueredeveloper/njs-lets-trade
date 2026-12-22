// Explosão de Alta (Analisar indicadores) — opções dos filtros e leitura da config do bot price action.
import { getPriceActionConfig } from '../services/api';
import { BULLISH_PATTERN_FIELDS, FIRST_OF_MOVE_DEFAULT } from '../constants/priceActionFields';

export const BREAKOUT_BODY_OPTIONS = ['2', '3', '4', '5', '7', '10', '15'];
// Corpo máximo no candle fechado (0 = sem limite) — o bot não compra acima dele.
export const BREAKOUT_MAXBODY_OPTIONS = ['0', '10', '12', '15', '20', '30'];
export const BREAKOUT_VOLUME_OPTIONS = ['0', '1.5', '2', '3', '5', '10'];
// Volume 24h mínimo (USDT), 0 = desligado — mesmas opções de Configurações → Price action.
export const BREAKOUT_VOL24H_OPTIONS = ['0', '250000', '500000', '1000000', '2000000', '5000000', '10000000', '20000000', '50000000'];
export const BREAKOUT_VOL24H_DEFAULT = '0'; // v1.202.0 — desligado (igual ao bot)
// Fechamento no alto do range (0–1) e ranking de alta 24h (0 = desligado).
export const BREAKOUT_CLOSEPOS_OPTIONS = ['0', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8'];
export const BREAKOUT_TOP_OPTIONS = ['0', '10', '20', '40', '60', '100'];
export const ALL_BULLISH_PATTERNS = BULLISH_PATTERN_FIELDS.map((f) => f.key);

/** Garante que o valor atual (vindo do bot) apareça entre as opções mesmo fora da lista padrão. */
export const withValue = (list, v) => (v == null || list.some((o) => Number(o) === Number(v))
  ? list
  : [...list, String(v)].sort((a, b) => Number(a) - Number(b)));

export const vol24hLabel = (v) => (Number(v) > 0 ? `${String(+(Number(v) / 1e6).toFixed(3)).replace('.', ',')}M` : 'sem mínimo');

/** Config salva do bot → critérios da busca (o bot só opera no 4h). */
function botBreakoutDefaults(pa) {
  return {
    intervals: ['4h'],
    minBodyPct: String(pa.minBodyPct ?? 5),
    maxBodyPct: String(pa.maxBodyPct ?? 15),
    minVolumeRatio: String(pa.minVolumeRatio ?? 0),
    minClosePos: String(pa.minClosePos ?? 0.4),
    requireBreakout: pa.requireBreakout === true,
    firstOfMove: pa.firstOfMove !== false,
    firstOfMoveCandles: String(pa.firstOfMoveCandles ?? FIRST_OF_MOVE_DEFAULT),
    // O bot avalia o candle em formação na varredura e confere padrões no fechamento.
    closedOnly: false,
    candlePatterns: true,
    bullishPatterns: Array.isArray(pa.bullishPatterns) ? [...pa.bullishPatterns] : [...ALL_BULLISH_PATTERNS],
    minVolume24h: String(pa.minVolume24h ?? BREAKOUT_VOL24H_DEFAULT),
    regime: {
      btcEma50_4h: !!pa.regime?.btcEma50_4h,
      coinEma20_1d: !!pa.regime?.coinEma20_1d,
      coinMacd4h: !!pa.regime?.coinMacd4h,
      btcEma20_1dRising: !!pa.regime?.btcEma20_1dRising,
      topGainers: Number(pa.regime?.topGainers ?? 0),
      minVolume24h: Number(pa.regime?.minVolume24h ?? 1_000_000),
      coinEma200_4h: !!pa.regime?.coinEma200_4h,
      marketBreadth: !!pa.regime?.marketBreadth,
      breadthMinPct: Number(pa.regime?.breadthMinPct ?? 40),
      breadthRising: pa.regime?.breadthRising !== false,
    },
  };
}

// { defaults, config } do último carregamento; `force` relê (config pode ter sido salva em Configurações).
let cached = null;
let pending = null;
export function loadBreakoutBot(force = false) {
  if (!pending || force) {
    pending = getPriceActionConfig().then((config) => {
      cached = { defaults: botBreakoutDefaults(config), config };
      return cached;
    }).catch(() => {
      pending = null;
      return null;
    });
  }
  return pending;
}
export const cachedBreakoutBot = () => cached;

/** Aplica os critérios do bot sobre um indicador do painel. */
export const applyBreakoutBot = (ind, d) => ({
  ...ind, ...d, intervals: [...d.intervals], bullishPatterns: [...d.bullishPatterns], regime: { ...d.regime },
});
