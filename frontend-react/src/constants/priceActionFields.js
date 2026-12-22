/** As duas etapas da entrada — MESMO texto em Configurações, Analisar indicadores e caixa do gráfico. */
export function priceActionRuleSteps({ minBodyPct, maxBodyPct }) {
  const p = (v) => `${String(v).replace('.', ',')}%`;
  return [
    { label: 'Alerta', text: `candle aberto subindo ${p(minBodyPct)} ou mais. Ainda não compra.` },
    {
      label: 'Compra',
      text: `quando o candle fecha, só em padrão de alta${Number(maxBodyPct) > 0 ? ` e com corpo de até ${p(maxBodyPct)}` : ''}.`,
    },
  ];
}
// "Só a 1ª explosão": quantos candles anteriores são conferidos (= bot, priceActionConfig.js).
export const FIRST_OF_MOVE_OPTIONS = [5, 10, 15, 20, 25];
export const FIRST_OF_MOVE_DEFAULT = 10;
export const ALERT_LABEL = 'Alta para o alerta';
export const MAX_BODY_LABEL = 'Corpo máximo na compra';
export const PATTERNS_LABEL = 'Padrões de alta que autorizam a compra';

// Campos do bot Price action compartilhados entre Configurações → Price action (PriceActionSettings.jsx)
// e Analisar indicadores → Explosão de Alta (IndicatorPanel.jsx).

// Padrões de ALTA no fechamento (backend/bot/shared/candleCloseCondition.js#bullishClosePattern):
// só eles autorizam a compra (v1.204.0). Padrão de BAIXA sempre barra (não é opção).
export const BULLISH_PATTERN_FIELDS = [
  { key: 'hammer', label: 'Martelo', hint: 'pavio inferior longo: venderam, mas os compradores devolveram a queda' },
  { key: 'morning star', label: 'Estrela da manhã', hint: 'vermelho forte, indecisão e um verde acima do meio do 1º' },
  { key: 'three white soldiers', label: 'Três soldados', hint: 'três verdes em escada, cada um fechando mais alto' },
  { key: 'bullish engulfing', label: 'Engolfo de alta', hint: 'o corpo verde cobre o vermelho anterior inteiro' },
  { key: 'piercing line', label: 'Linha de perfuração', hint: 'o verde recupera mais da metade do vermelho anterior' },
  { key: 'tweezer bottom', label: 'Fundo pinça', hint: 'duas mínimas iguais: o suporte segurou duas vezes' },
  { key: 'bullish marubozu', label: 'Marubozu de alta', hint: 'corpo verde quase sem pavio: comprou do início ao fim' },
];

export const REGIME_FIELDS = [
  { key: 'btcEma50_4h', label: 'BTC 4h acima da EMA50', hint: 'o mercado em alta no 4h' },
  { key: 'coinEma20_1d', label: 'Moeda acima da EMA20 1d', hint: 'fechamento diário da moeda acima da média de 20 dias' },
  { key: 'coinMacd4h', label: 'MACD 4h da moeda > 0', hint: 'histograma MACD(12,26,9) 4h positivo' },
  { key: 'btcEma20_1dRising', label: 'Período de baixa: EMA20 1d do BTC subindo', hint: 'só entra com a EMA20 diária do BTC acima da de 5 dias antes' },
  // v1.207.0 — desligados por padrão (estudo 21/12/2026, backend/bot/breakout-auto/marketBreadth.js).
  { key: 'coinEma200_4h', label: 'Moeda acima da EMA200 4h', hint: 'tendência de fundo da moeda em alta (~33 dias)' },
  { key: 'marketBreadth', label: 'Amplitude do mercado', hint: '% dos pares USDT da Binance acima da própria EMA120 4h (~20 dias): mínimo e, se marcado, subindo em 7 dias' },
];

// Amplitude do mercado (regime.breadthMinPct / regime.breadthRising) — padrão 40% e subindo.
export const BREADTH_MIN_OPTIONS = [20, 30, 40, 50, 60];
export const BREADTH_MIN_DEFAULT = 40;

