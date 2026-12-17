// Explosão automática com entrada 5% abaixo do fechamento (close_condition.entryDiscount).
jest.mock('../bot/whatsapp', () => ({ sendWhatsApp: jest.fn(() => Promise.resolve()) }));
jest.mock('../bot/whatsappApiClient', () => ({ sendText: jest.fn(() => Promise.resolve()) }));
jest.mock('../bot/shared/supabaseRest', () => ({ sbReq: jest.fn() }));
jest.mock('../bot/shared/livePrice', () => ({ fetchLivePrice: jest.fn() }));
jest.mock('../bot/shared/buildAdapter', () => ({ buildAdapter: jest.fn() }));
jest.mock('../binance/fetchKlines', () => jest.fn());
jest.mock('../bot/shared/candleCloseCondition', () => ({
  ...jest.requireActual('../bot/shared/candleCloseCondition'),
  fetchClosedCandle: jest.fn(),
  bearishClosePattern: jest.fn(() => null),
}));
jest.mock('../market/bullishBreakoutScanner', () => ({
  ...jest.requireActual('../market/bullishBreakoutScanner'),
  evaluateBullishBreakout: jest.fn(() => ({ ok: true })),
}));

const { sbReq } = require('../bot/shared/supabaseRest');
const { fetchLivePrice } = require('../bot/shared/livePrice');
const { buildAdapter } = require('../bot/shared/buildAdapter');
const fetchKlines = require('../binance/fetchKlines');
const { fetchClosedCandle } = require('../bot/shared/candleCloseCondition');
const { _test: { processRow } } = require('../bot/manual-oco/manualOcoWatcher');

const H4 = 4 * 3600_000;
const OPEN_T = 1_000 * H4;
const log = () => {};

let adapter;
beforeEach(() => {
  jest.clearAllMocks();
  adapter = {
    marketBuy: jest.fn(async () => ({ filledQty: 1, quoteQty: 25, avgPrice: 95 })),
    placeExitBracket: jest.fn(async (qty, target, stop) => ({ targetPrice: target, stopPrice: stop })),
  };
  buildAdapter.mockReturnValue(adapter);
  sbReq.mockImplementation(async () => [{}]);
});

function autoRow(extra = {}) {
  return {
    id: 1, symbol: 'XUSDT', exchange: 'binance', usdt: 25, status: 'OPEN', entry_kind: 'candle_close',
    entry_price: 100, target_price: 110, stop_price: 90,
    close_condition: {
      interval: '4h', candleOpenTime: OPEN_T, closeAt: OPEN_T + H4, source: 'bullish_breakout_auto',
      confirmBreakout: { lookback: 20 },
      exit: { targetPct: 10, stopMode: 'candleMid', minStopPct: 10 },
      entryDiscount: { discountPct: 5, waitHours: 12 },
    },
    ...extra,
  };
}

test('no fechamento confirmado NÃO compra: arma limit 5% abaixo com prazo de 12h', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
  fetchClosedCandle.mockResolvedValue({ open: 90, high: 100.5, low: 89.5, close: 100, prev: [] });
  fetchKlines.mockResolvedValue([{ openTime: OPEN_T }]);
  await processRow(autoRow(), log);
  expect(adapter.marketBuy).not.toHaveBeenCalled();
  const patch = sbReq.mock.calls.find(([m]) => m === 'PATCH')[2];
  expect(patch.entry_kind).toBe('limit');
  expect(patch.entry_price).toBeCloseTo(95);
  expect(patch.target_price).toBeCloseTo(104.5);
  expect(patch.stop_price).toBeCloseTo(85.5); // metade do candle 95 > piso 85,5
  expect(patch.close_condition.limitExpiresAt).toBe(OPEN_T + H4 + 12 * 3600_000);
  expect(patch.close_condition.exitCandle).toEqual({ high: 100.5, low: 89.5, close: 100 });
  Date.now.mockRestore();
});

test('preço cai até a limite → compra e OCO usa o candle da explosão sobre o preço comprado', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 3600_000);
  fetchLivePrice.mockResolvedValue(94.9);
  adapter.marketBuy.mockResolvedValue({ filledQty: 1, quoteQty: 25, avgPrice: 94 });
  const row = autoRow({
    entry_kind: 'limit', entry_price: 95, target_price: 104.5, stop_price: 85.5,
    close_condition: { ...autoRow().close_condition, exitCandle: { high: 104, low: 60, close: 100 }, limitExpiresAt: OPEN_T + H4 + 12 * 3600_000 },
  });
  await processRow(row, log);
  expect(adapter.marketBuy).toHaveBeenCalledWith(25);
  const [, target, stop] = adapter.placeExitBracket.mock.calls[0];
  expect(target).toBeCloseTo(103.4); // 94 × 1,10
  expect(stop).toBeCloseTo(82); // metade (104+60)/2 = 82 < piso 84,6
  Date.now.mockRestore();
});

test('prazo vencido sem encher → CLOSED, sem comprar', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 13 * 3600_000);
  const row = autoRow({
    entry_kind: 'limit', entry_price: 95,
    close_condition: { ...autoRow().close_condition, limitExpiresAt: OPEN_T + H4 + 12 * 3600_000 },
  });
  await processRow(row, log);
  expect(fetchLivePrice).not.toHaveBeenCalled();
  expect(adapter.marketBuy).not.toHaveBeenCalled();
  const patch = sbReq.mock.calls.find(([m]) => m === 'PATCH')[2];
  expect(patch.status).toBe('CLOSED');
  expect(patch.error).toMatch(/expirou/);
  Date.now.mockRestore();
});

test('ordem sem entryDiscount (antiga) continua comprando a mercado no fechamento', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
  fetchClosedCandle.mockResolvedValue({ open: 90, high: 100.5, low: 89.5, close: 100, prev: [] });
  fetchKlines.mockResolvedValue([{ openTime: OPEN_T }]);
  const row = autoRow();
  delete row.close_condition.entryDiscount;
  await processRow(row, log);
  expect(adapter.marketBuy).toHaveBeenCalledWith(25);
  Date.now.mockRestore();
});

// OCO manual do gráfico ("no fechamento" + "X% abaixo do fechamento"): sem source/exit/confirmBreakout.
function manualRow(extra = {}) {
  return {
    id: 2, symbol: 'YUSDT', exchange: 'binance', usdt: 40, status: 'OPEN', entry_kind: 'candle_close',
    entry_price: 100, target_price: 115, stop_price: 85, // desenhado: +15% / −15%
    close_condition: {
      interval: '4h', candleOpenTime: OPEN_T, closeAt: OPEN_T + H4,
      entryDiscount: { discountPct: 3, waitHours: 12 },
    },
    ...extra,
  };
}

test('OCO manual com desconto: arma 3% abaixo do fechamento mantendo os % desenhados', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
  fetchClosedCandle.mockResolvedValue({ open: 180, high: 205, low: 178, close: 200 });
  await processRow(manualRow(), log);
  expect(fetchKlines).not.toHaveBeenCalled(); // sem confirmBreakout
  expect(adapter.marketBuy).not.toHaveBeenCalled();
  const patch = sbReq.mock.calls.find(([m]) => m === 'PATCH')[2];
  expect(patch.entry_kind).toBe('limit');
  expect(patch.entry_price).toBeCloseTo(194);
  expect(patch.target_price).toBeCloseTo(223.1); // 194 × 1,15 — não o +10% do automático
  expect(patch.stop_price).toBeCloseTo(164.9); // 194 × 0,85 (já além do mínimo de 10%)
  expect(patch.close_condition.limitExpiresAt).toBe(OPEN_T + H4 + 12 * 3600_000);
  Date.now.mockRestore();
});

test('OCO manual com stop desenhado curto: stop respeita o mínimo de 10% sobre a limite', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
  fetchClosedCandle.mockResolvedValue({ open: 90, high: 101, low: 89, close: 100 });
  await processRow(manualRow({ stop_price: 97 }), log);
  const patch = sbReq.mock.calls.find(([m]) => m === 'PATCH')[2];
  expect(patch.entry_price).toBeCloseTo(97);
  expect(patch.stop_price).toBeCloseTo(87.3); // 97 × 0,90
  Date.now.mockRestore();
});

describe('Explosão automática: corpo abaixo de 5% mas candle de alta (v1.187.0)', () => {
  const { evaluateBullishBreakout } = require('../market/bullishBreakoutScanner');
  const noDiscount = () => { const r = autoRow(); delete r.close_condition.entryDiscount; return r; };
  // Só passa no critério sem corpo mínimo (o resto da explosão confirmado).
  beforeEach(() => evaluateBullishBreakout.mockImplementation((_h, o) => (o.minBodyPct === 0 ? { ok: true } : null)));
  afterAll(() => evaluateBullishBreakout.mockImplementation(() => ({ ok: true })));

  test('marubozu de +3% → compra a mercado', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
    fetchClosedCandle.mockResolvedValue({ open: 100, high: 103.1, low: 99.95, close: 103, prev: [] });
    fetchKlines.mockResolvedValue([{ openTime: OPEN_T }]);
    await processRow(noDiscount(), log);
    expect(adapter.marketBuy).toHaveBeenCalledWith(25);
    // grava qual regra autorizou (seta do gráfico mostra "entrou por Marubozu de alta")
    const patch = sbReq.mock.calls.find(([m, , b]) => m === 'PATCH' && b?.close_condition?.closeCheck)[2];
    expect(patch.close_condition.closeCheck).toMatchObject({ authorizedBy: 'pattern', bullishPattern: 'bullish marubozu', bodyPct: 3 });
    Date.now.mockRestore();
  });

  test('corpo +12% sem padrão de alta → CLOSED, não compra (v1.204.0)', async () => {
    evaluateBullishBreakout.mockImplementation(() => ({ ok: true }));
    jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
    fetchClosedCandle.mockResolvedValue({ open: 100, high: 118, low: 98, close: 112, prev: [] });
    fetchKlines.mockResolvedValue([{ openTime: OPEN_T }]);
    await processRow(noDiscount(), log);
    expect(adapter.marketBuy).not.toHaveBeenCalled();
    const patch = sbReq.mock.calls.find(([m]) => m === 'PATCH')[2];
    expect(patch.status).toBe('CLOSED');
    expect(patch.error).toMatch(/sem padrão de alta/);
    Date.now.mockRestore();
  });

  test.each([[115, true], [119, false]])('marubozu de 100 → %d: compra = %s (corpo máximo 15%%)', async (close, buys) => {
    evaluateBullishBreakout.mockImplementation(() => ({ ok: true }));
    jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
    fetchClosedCandle.mockResolvedValue({ open: 100, high: close + 0.2, low: 99.9, close, prev: [] });
    fetchKlines.mockResolvedValue([{ openTime: OPEN_T }]);
    await processRow(noDiscount(), log);
    expect(adapter.marketBuy).toHaveBeenCalledTimes(buys ? 1 : 0);
    if (!buys) expect(sbReq.mock.calls.find(([m]) => m === 'PATCH')[2]).toMatchObject({ status: 'CLOSED', error: expect.stringMatching(/subiu demais/) });
    Date.now.mockRestore();
  });

  test('corpo máximo 0 = desligado', async () => {
    evaluateBullishBreakout.mockImplementation(() => ({ ok: true }));
    jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
    fetchClosedCandle.mockResolvedValue({ open: 100, high: 119.2, low: 99.9, close: 119, prev: [] });
    fetchKlines.mockResolvedValue([{ openTime: OPEN_T }]);
    const row = noDiscount();
    row.close_condition.confirmBreakout.maxBodyPct = 0;
    await processRow(row, log);
    expect(adapter.marketBuy).toHaveBeenCalled();
    Date.now.mockRestore();
  });

  test('corpo +3% sem padrão de alta → CLOSED, não compra', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(OPEN_T + H4 + 60_000);
    fetchClosedCandle.mockResolvedValue({ open: 100, high: 105, low: 98, close: 103, prev: [] });
    fetchKlines.mockResolvedValue([{ openTime: OPEN_T }]);
    await processRow(noDiscount(), log);
    expect(adapter.marketBuy).not.toHaveBeenCalled();
    const patch = sbReq.mock.calls.find(([m]) => m === 'PATCH')[2];
    expect(patch.status).toBe('CLOSED');
    Date.now.mockRestore();
  });
});
