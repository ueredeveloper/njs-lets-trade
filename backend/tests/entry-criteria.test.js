// Critérios de entrada do Price action: registro completo no banco + barra de status do favorito B.
jest.mock('../bot/whatsapp', () => ({ sendWhatsApp: jest.fn(() => Promise.resolve()) }));
jest.mock('../bot/whatsappApiClient', () => ({ sendText: jest.fn(() => Promise.resolve()) }));
jest.mock('../bot/shared/supabaseRest', () => ({ sbReq: jest.fn() }));
jest.mock('../bot/shared/buildAdapter', () => ({ buildAdapter: jest.fn() }));
jest.mock('../binance/fetchKlines', () => jest.fn());

const fetchKlines = require('../binance/fetchKlines');
const { sbReq } = require('../bot/shared/supabaseRest');
const { buildAdapter } = require('../bot/shared/buildAdapter');
const { candleMetrics, buildEntryCriteria } = require('../bot/breakout-auto/entryCriteria');
const { evaluateRegime } = require('../bot/breakout-auto/marketRegime');
const { entryStatusFor, _test: { clearCache } } = require('../market/entryStatus');
const { _test: { processRow } } = require('../bot/manual-oco/manualOcoWatcher');

const H4 = 4 * 3600_000;
const CLOSE_AT = 500_000 * H4;
const OPEN_T = CLOSE_AT - H4;
const flat = (n) => Array.from({ length: n }, (_, i) => ({
  openTime: OPEN_T - (n - i) * H4, open: 100, high: 101, low: 99, close: i % 2 ? 100.5 : 99.5, volume: 10,
}));
const withLast = (c) => [...flat(40), { openTime: OPEN_T, volume: 50, ...c }];
const MARUBOZU = { open: 100, high: 108.1, low: 99.9, close: 108 };
const SHOOTING = { open: 100, high: 112, low: 97.5, close: 98 };
const OPTS = { lookback: 20, minBodyPct: 5, maxBodyPct: 15, minClosePos: 0.4, minVolumeRatio: 0, requireBreakout: false, firstOfMove: true, firstOfMoveCandles: 10 };
const REGIME_OFF = { btcEma50_4h: false, coinEma20_1d: false, coinMacd4h: false, btcEma20_1dRising: false, topGainers: 0 };
const byKey = (list) => Object.fromEntries(list.map((c) => [c.key, c.ok]));

const order = (extra = {}) => ({
  id: 1, symbol: 'XUSDT', exchange: 'binance', usdt: 20, status: 'OPEN', entry_kind: 'candle_close',
  entry_price: 108, target_price: 124, stop_price: 75,
  close_condition: {
    interval: '4h', candleOpenTime: OPEN_T, closeAt: CLOSE_AT, source: 'bullish_breakout_auto',
    confirmBreakout: OPTS, regime: REGIME_OFF, detected: { bodyPct: 6 }, exit: { targetPct: 15, stopMode: 'candleMid', minStopPct: 30 },
  },
  ...extra,
});

beforeEach(() => { jest.clearAllMocks(); clearCache(); sbReq.mockImplementation(async () => [{}]); });
afterEach(() => jest.restoreAllMocks());

test('critérios: só os ligados entram, com valor e mínimo', () => {
  const list = buildEntryCriteria(candleMetrics(withLast(MARUBOZU)), OPTS, { firstOfMove: true });
  expect(byKey(list)).toEqual({ alert: true, firstOfMove: true, green: true, closePos: true, maxBody: true, noBearish: true, bullishPattern: true });
  expect(list.find((c) => c.key === 'bullishPattern').value).toBe('bullish marubozu');
  const more = byKey(buildEntryCriteria(candleMetrics(withLast(MARUBOZU)), { ...OPTS, minVolumeRatio: 6, requireBreakout: true }));
  expect(more).toMatchObject({ volume: false, breakout: true });
});

test('histórico curto → volume/rompimento sem dado (null), não reprovado', () => {
  const c = byKey(buildEntryCriteria(candleMetrics(withLast(MARUBOZU).slice(-5)), { ...OPTS, minVolumeRatio: 3, requireBreakout: true }));
  expect(c).toMatchObject({ volume: null, breakout: null });
});

test('regime: avalia todos os filtros mesmo depois do 1º que barra', () => {
  const r = evaluateRegime({ btc4h: [], btc1d: [], coin4h: [], coin1d: [] }, CLOSE_AT);
  expect(r).toMatchObject({ ok: false, reason: 'sem dado do BTC 4h' });
  expect(r.checks.map((c) => c.key)).toEqual(['btcEma50_4h', 'btcEma20_1dRising', 'coinEma20_1d', 'coinMacd4h']);
});

describe('watcher grava o registro completo', () => {
  let adapter;
  const run = async (candle) => {
    adapter = {
      marketBuy: jest.fn(async () => ({ filledQty: 1, quoteQty: 20, avgPrice: candle.close })),
      placeExitBracket: jest.fn(async (q, t, s) => ({ targetPrice: t, stopPrice: s })),
    };
    buildAdapter.mockReturnValue(adapter);
    jest.spyOn(Date, 'now').mockReturnValue(CLOSE_AT + 60_000);
    fetchKlines.mockImplementation(async (_s, _i, n) => withLast(candle).slice(-n));
    await processRow(order(), () => {});
    return sbReq.mock.calls.find(([m, , b]) => m === 'PATCH' && b?.close_condition?.closeCheck)?.[2];
  };

  test('comprou → critérios todos ok', async () => {
    const p = await run(MARUBOZU);
    expect(adapter.marketBuy).toHaveBeenCalled();
    expect(p.close_condition.closeCheck).toMatchObject({ authorizedBy: 'pattern', bullishPattern: 'bullish marubozu', volumeRatio: 5, candle: MARUBOZU });
    expect(p.close_condition.closeCheck.criteria.every((c) => c.ok)).toBe(true);
  });

  test('padrão de baixa → não compra e grava o padrão e o que falhou', async () => {
    const p = await run(SHOOTING);
    expect(adapter.marketBuy).not.toHaveBeenCalled();
    expect(p.status).toBe('CLOSED');
    expect(p.close_condition.closeCheck.bearishPattern).toBe('shooting star');
    expect(byKey(p.close_condition.closeCheck.criteria)).toMatchObject({ green: false, noBearish: false, bullishPattern: false, maxBody: true });
  });

  test('falha ao montar o registro não impede a recusa', async () => {
    buildAdapter.mockReturnValue({});
    jest.spyOn(Date, 'now').mockReturnValue(CLOSE_AT + 60_000);
    let n = 0;
    fetchKlines.mockImplementation(async (_s, _i, k) => { if (n++) throw new Error('rede'); return withLast(SHOOTING).slice(-k); });
    await processRow(order(), () => {});
    const p = sbReq.mock.calls.find(([m]) => m === 'PATCH')[2];
    expect(p).toMatchObject({ status: 'CLOSED', close_condition: { closeCheck: { bearishPattern: 'shooting star' } } });
  });
});

describe('entryStatusFor', () => {
  const cfg = { interval: '4h', scan: OPTS, regime: REGIME_OFF, bullishPatterns: null };

  test('usa o gravado quando existe', async () => {
    const o = order({ status: 'BRACKETED' });
    o.close_condition.closeCheck = { criteria: [{ key: 'green', ok: true }, { key: 'bullishPattern', ok: false }] };
    expect(await entryStatusFor('XUSDT', o, cfg)).toMatchObject({ state: 'bought', recorded: true, met: 1, total: 2 });
    expect(fetchKlines).not.toHaveBeenCalled();
  });

  test('ordem antiga → recalcula; sem maxBodyPct vale a regra "corpo ou padrão"', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(CLOSE_AT + H4);
    fetchKlines.mockResolvedValue(withLast({ open: 100, high: 112, low: 98, close: 108 }));
    const o = order({ status: 'SOLD' });
    o.close_condition.confirmBreakout = { ...OPTS, maxBodyPct: undefined };
    const r = await entryStatusFor('XUSDT', o, cfg);
    expect(r).toMatchObject({ state: 'bought', recorded: false, provisional: false });
    expect(byKey(r.criteria)).toMatchObject({ bodyOrPattern: true });
  });

  test('candle aberto → prévia; sem ordem → candle de agora', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(CLOSE_AT - 60_000);
    fetchKlines.mockResolvedValue(withLast(MARUBOZU));
    expect(await entryStatusFor('XUSDT', order(), cfg)).toMatchObject({ state: 'waiting', provisional: true, met: 7, total: 7 });
    expect(await entryStatusFor('XUSDT', null, cfg)).toMatchObject({ state: 'none', provisional: true, met: 7, total: 7 });
  });
});
