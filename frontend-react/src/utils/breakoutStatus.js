import { BULLISH_PATTERN_FIELDS, REGIME_FIELDS } from '../constants/priceActionFields';

/** Nomes em PT dos padrões de alta (backend/bot/shared/candleCloseCondition.js#bullishClosePattern). */
export const BULLISH_PATTERN_PT = Object.fromEntries(BULLISH_PATTERN_FIELDS.map((f) => [f.key, f.label]));

/** Idem, padrões de BAIXA (bearishClosePattern) — sempre barram a compra. */
const BEARISH_PATTERN_PT = {
  'shooting star': 'Estrela cadente',
  'inverted hammer': 'Martelo invertido',
  'gravestone doji': 'Doji lápide',
  'hanging man': 'Enforcado',
  'bearish engulfing': 'Engolfo de baixa',
  'tweezer top': 'Topo pinça',
};

/** O que aconteceu com o sinal da Explosão automática (status/erro da ordem manual_oco_orders). */
export function breakoutOutcomeLabel(order) {
  if (!order) return 'sem ordem';
  const err = String(order.error ?? '');
  if (/insufficient balance/i.test(err)) return 'sem saldo';
  if (/not permitted/i.test(err)) return 'moeda não permitida';
  if (/padrão de baixa/.test(err)) return 'fechou em padrão de baixa';
  if (/não se confirmou/.test(err)) return 'explosão não confirmou';
  if (/filtro de mercado barrou: (.+)$/.test(err)) return `filtro: ${err.match(/filtro de mercado barrou: (.+)$/)[1]}`;
  if (/não encontrado/.test(err)) return 'bot ficou fora';
  if (/expirou/.test(err)) return `entrada −${order.discountPct ?? 5}% expirou`;
  if ((order.status === 'NEW' || order.status === 'OPEN') && order.entryKind === 'limit') {
    return `aguardando −${order.discountPct ?? 5}%`;
  }
  switch (order.status) {
    case 'CLOSED_TARGET': return 'comprou · alvo';
    case 'CLOSED_STOP': return 'comprou · stop';
    case 'SOLD': return 'comprou · vendida';
    case 'BRACKETED': case 'FILLED': case 'SELLING': case 'OCO_FAILED': return 'comprou';
    case 'NEW': case 'OPEN': return 'aguardando fechamento';
    case 'CANCELLED': case 'CANCEL_REQUESTED': return 'cancelada';
    case 'CLOSED': return 'não entrou';
    case 'FAILED': return 'entrada falhou';
    default: return order.status;
  }
}

const n = (v, d = 2) => Number(v).toFixed(d).replace('.', ',');
const signed = (v) => `${Number(v) >= 0 ? '+' : '−'}${n(Math.abs(Number(v)))}%`;
const regimeLabel = (key) => REGIME_FIELDS.find((f) => f.key === key)?.label ?? key;

/** Critério gravado pelo bot (`{ key, ok, value, need }` — backend/bot/breakout-auto/entryCriteria.js)
 *  → texto do que se exige (`label`) e do que a moeda tinha (`detail`). */
export function describeCriterion({ key, ok, value, need }) {
  const none = ok == null ? 'sem dado' : '';
  switch (key) {
    case 'alert': return { label: `Subiu ${need}% ou mais no candle`, detail: value != null ? signed(value) : none };
    case 'firstOfMove': return { label: `1ª explosão${need ? ` em ${need} candles` : ''}`, detail: none };
    case 'green': return { label: 'Candle verde', detail: value != null ? signed(value) : none };
    case 'closePos': return { label: `Preço na parte alta do candle (mín. ${Math.round(need * 100)}%)`, detail: value != null ? `${Math.round(value * 100)}%` : none };
    case 'volume': return { label: `Volume ${need}× a média`, detail: value != null ? `${n(value, 1)}×` : none };
    case 'breakout': return { label: 'Rompeu a máxima dos 20 candles', detail: value != null ? signed(value) : none };
    case 'maxBody': return { label: `Corpo de até ${need}%`, detail: value != null ? signed(value) : none };
    case 'noBearish': return { label: 'Sem padrão de baixa', detail: value ? (BEARISH_PATTERN_PT[value] ?? value) : none };
    case 'bullishPattern': return { label: 'Padrão de alta', detail: value ? (BULLISH_PATTERN_PT[value] ?? value) : 'nenhum' };
    case 'bodyOrPattern': return {
      label: `Corpo de ${need}% ou padrão de alta`,
      detail: typeof value === 'string' ? (BULLISH_PATTERN_PT[value] ?? value) : value != null ? signed(value) : none,
    };
    case 'topGainers': return { label: `Entre as ${need} maiores altas 24h`, detail: value != null ? `#${value}` : ok == null ? 'sem dado' : 'fora da lista' };
    case 'marketBreadth': {
      const rising = typeof need === 'string' && need.endsWith('↑');
      return {
        label: `Amplitude do mercado ≥ ${parseFloat(need)}%${rising ? ' e subindo em 7 dias' : ''}`,
        detail: value != null ? `${n(value, 0)}% dos pares acima da EMA120 4h` : none,
      };
    }
    case 'coinMacd4h': return { label: regimeLabel(key), detail: value != null ? Number(value).toPrecision(2).replace('.', ',') : none };
    default: return { label: regimeLabel(key), detail: value != null ? signed(value) : none };
  }
}

// Da esquerda pra direita: laranjas → amarelos → verdes.
const SCALE = ['#f59e0b', '#fbbf24', '#facc15', '#d4d935', '#a3d93b', '#65c83f', '#22c55e'];
const BOUGHT_COLOR = '#22c55e';

/** Cor do segmento `i` de `total`: os 2 primeiros sempre laranja, o último sempre verde. */
export function segmentColor(i, total) {
  if (i >= total - 1) return SCALE[SCALE.length - 1];
  if (i < 2) return i === 0 ? '#ea580c' : '#f97316';
  return SCALE[Math.round(((i - 2) / Math.max(1, total - 3)) * (SCALE.length - 1))];
}

/** Cores dos segmentos acesos + cor do resumo ("6/8"). Entrou no trade = tudo verde. */
export function entryStatusColors(status) {
  const { state, met = 0, total = 0 } = status ?? {};
  if (state === 'bought') return { segments: Array(total).fill(BOUGHT_COLOR), main: BOUGHT_COLOR };
  const segments = Array.from({ length: total }, (_, i) => (i < met ? segmentColor(i, total) : null));
  return { segments, main: met > 0 ? segmentColor(met - 1, total) : '#94a3b8' };
}
