// Amplitude do mercado (marketBreadth.js) + filtros coinEma200_4h / marketBreadth do marketRegime.js (v1.207.0).
jest.mock('../binance/fetchKlines', () => jest.fn());
jest.mock('../binance/cachedTicker24hr', () => jest.fn());
jest.mock('../binance/getActiveUsdtPairs', () => ({ getActiveUsdtPairs: jest.fn() }));

const fetchKlines = require('../binance/fetchKlines');
const { getActiveUsdtPairs } = require('../binance/getActiveUsdtPairs');
const { computeBreadthSeries, breadthAt, getBreadthSeries, _test } = require('../bot/breakout-auto/marketBreadth');
const { evaluateRegime, checkMarketRegime, DEFAULT_REGIME } = require('../bot/breakout-auto/marketRegime');
const { normalizePriceActionConfig, DEFAULTS } = require('../bot/breakout-auto/priceActionConfig');

const H4 = 4 * 3600_000;
const D1 = 86_400_000;
const T0 = 3_000 * D1;
const series = (n, f) => Array.from({ length: n }, (_, i) => ({ openTime: T0 - (n - i) * H4, close: f(i) }));
const only = (p) => ({ btcEma50_4h: false, coinEma20_1d: false, coinMacd4h: false, btcEma20_1dRising: false, topGainers: 0, ...p });

describe('computeBreadthSeries / breadthAt', () => {
  // 60 moedas subindo + 40 caindo → 60% acima da EMA120 depois do aquecimento.
  const bySymbol = {};
  for (let k = 0; k < 60; k++) bySymbol[`UP${k}USDT`] = series(200, (i) => 100 + i);
  for (let k = 0; k < 40; k++) bySymbol[`DN${k}USDT`] = series(200, (i) => 300 - i);

  test('% dos pares acima da EMA120, só candles fechados', () => {
    const s = computeBreadthSeries(bySymbol, T0);
    expect(s.length).toBe(200 - 119);
    expect(s[s.length - 1]).toMatchObject({ pct: 60, n: 100 });
    // Candle ainda aberto em `nowMs` não entra.
    expect(computeBreadthSeries(bySymbol, T0 - 1).length).toBe(200 - 120);
  });

  test('menos de 50 pares no timestamp → fora da série', () => {
    const few = Object.fromEntries(Object.entries(bySymbol).slice(0, 30));
    expect(computeBreadthSeries(few, T0)).toEqual([]);
  });

  test('breadthAt: ponto atual e o de 7 dias antes; dado velho → null', () => {
    const s = Array.from({ length: 60 }, (_, i) => ({ openTime: T0 - (60 - i) * H4, pct: 10 + i }));
    const b = breadthAt(s, T0);
    expect(b).toMatchObject({ pct: 69, prevPct: 69 - 42, change: 42 });
    expect(breadthAt(s, T0 + 3 * H4)).toBeNull();
    // Série curta: sem o ponto de 7 dias antes.
    expect(breadthAt(s.slice(-10), T0)).toMatchObject({ pct: 69, prevPct: null });
  });
});

describe('evaluateRegime — amplitude do mercado', () => {
  const mk = (cur, prev) => [
    ...Array.from({ length: 42 }, (_, i) => ({ openTime: T0 - (43 - i) * H4, pct: prev })),
    { openTime: T0 - H4, pct: cur },
  ];
  const cfg = only({ marketBreadth: true, breadthMinPct: 40, breadthRising: true });

  test('acima do mínimo e subindo → libera', () => {
    const r = evaluateRegime({ breadth: mk(45, 30) }, T0, cfg);
    expect(r.ok).toBe(true);
    expect(r.details).toMatchObject({ breadthPct: 45, breadthPrevPct: 30 });
    expect(r.checks).toEqual([{ key: 'marketBreadth', ok: true, value: 45, need: '40+↑' }]);
  });

  test('abaixo do mínimo → barra', () => {
    const r = evaluateRegime({ breadth: mk(25, 10) }, T0, cfg);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/25% < 40%/);
  });

  test('acima do mínimo mas caindo → barra; sem exigir subida → libera', () => {
    expect(evaluateRegime({ breadth: mk(50, 60) }, T0, cfg).reason).toMatch(/caindo/);
    expect(evaluateRegime({ breadth: mk(50, 60) }, T0, { ...cfg, breadthRising: false }).ok).toBe(true);
  });

  test('sem série → não libera (fail-closed)', () => {
    const r = evaluateRegime({}, T0, cfg);
    expect(r.ok).toBe(false);
    expect(r.checks[0]).toMatchObject({ key: 'marketBreadth', ok: null });
  });
});

describe('evaluateRegime — moeda acima da EMA200 4h', () => {
  test('subindo → libera; caindo → barra; pouco candle → sem dado', () => {
    const up = series(300, (i) => 100 + i);
    const dn = series(300, (i) => 500 - i);
    const cfg = only({ coinEma200_4h: true });
    expect(evaluateRegime({ coin4h: up }, T0, cfg).ok).toBe(true);
    expect(evaluateRegime({ coin4h: dn }, T0, cfg).reason).toMatch(/EMA200 4h/);
    expect(evaluateRegime({ coin4h: up.slice(-150) }, T0, cfg).checks[0]).toMatchObject({ ok: null });
  });

  test('não liga o MACD junto', () => {
    const r = evaluateRegime({ coin4h: series(300, (i) => 100 + i) }, T0, only({ coinEma200_4h: true }));
    expect(r.checks.map((c) => c.key)).toEqual(['coinEma200_4h']);
  });
});

describe('desligados por padrão', () => {
  test('DEFAULT_REGIME e config do painel', () => {
    expect(DEFAULT_REGIME).toMatchObject({ coinEma200_4h: false, marketBreadth: false, breadthMinPct: 40, breadthRising: true });
    expect(DEFAULTS.regime).toMatchObject({ coinEma200_4h: false, marketBreadth: false });
    // Config salva antes da v1.207.0 (sem os campos) continua sem os filtros.
    expect(normalizePriceActionConfig({ regime: { coinMacd4h: true } }).regime)
      .toMatchObject({ coinMacd4h: true, coinEma200_4h: false, marketBreadth: false, breadthMinPct: 40, breadthRising: true });
    expect(normalizePriceActionConfig({ regime: { marketBreadth: true, breadthMinPct: 55, breadthRising: false } }).regime)
      .toMatchObject({ marketBreadth: true, breadthMinPct: 55, breadthRising: false });
  });

  test('filtro desligado não busca a amplitude', async () => {
    fetchKlines.mockReset();
    getActiveUsdtPairs.mockReset();
    const r = await checkMarketRegime('XUSDT', T0, only({}));
    expect(r.ok).toBe(true);
    expect(getActiveUsdtPairs).not.toHaveBeenCalled();
  });
});

describe('getBreadthSeries (cache)', () => {
  beforeEach(() => { _test.resetCache(); fetchKlines.mockReset(); getActiveUsdtPairs.mockReset(); });

  test('busca todos os pares uma vez por candle 4h; stablecoin fica de fora', async () => {
    const list = [...Array.from({ length: 60 }, (_, k) => `C${k}USDT`), 'USDCUSDT'];
    getActiveUsdtPairs.mockResolvedValue({ list });
    const now = Date.now();
    fetchKlines.mockImplementation(async () => Array.from({ length: 300 }, (_, i) => ({ openTime: now - (301 - i) * H4, close: 100 + i })));
    const [a, b] = await Promise.all([getBreadthSeries(), getBreadthSeries()]);
    expect(a).toBe(b);
    expect(fetchKlines).toHaveBeenCalledTimes(60);
    expect(a.series[a.series.length - 1].pct).toBe(100);
    await getBreadthSeries();
    expect(fetchKlines).toHaveBeenCalledTimes(60);
  });

  test('muitos pares falhando → erro (o filtro não libera)', async () => {
    getActiveUsdtPairs.mockResolvedValue({ list: Array.from({ length: 60 }, (_, k) => `C${k}USDT`) });
    fetchKlines.mockRejectedValue(new Error('rede'));
    await expect(getBreadthSeries()).rejects.toThrow(/sem candles/);
  });
});
