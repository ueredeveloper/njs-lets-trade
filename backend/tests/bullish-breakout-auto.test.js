jest.mock('../bot/whatsapp', () => ({ sendWhatsApp: jest.fn(() => Promise.resolve()) }));
jest.mock('../bot/shared/supabaseRest', () => ({ sbReq: jest.fn() }));

const { exitLevels, CONFIG } = require('../bot/breakout-auto/bullishBreakoutAuto');

describe('exitLevels — alvo/stop sobre o preço comprado, stop na metade do candle se mais longe', () => {
  const EXIT10 = { targetPct: 10, stopMode: 'candleMid', minStopPct: 10 };

  test('metade do candle mais longe que 10% → stop na metade', () => {
    // candle máx 130, mín 90: metade 110; comprou a 125 → piso 10% = 112,5 → stop 110
    const lv = exitLevels(125, { high: 130, low: 90 }, EXIT10);
    expect(lv.target).toBeCloseTo(137.5);
    expect(lv.stop).toBeCloseTo(110);
  });

  test('metade do candle a menos de 10% → stop vai pra −10%', () => {
    // candle máx 106, mín 100: metade 103; comprou a 105 → piso 94,5 → stop 94,5
    const lv = exitLevels(105, { high: 106, low: 100 }, EXIT10);
    expect(lv.stop).toBeCloseTo(94.5);
    expect(lv.target).toBeCloseTo(115.5);
  });

  test('metade ACIMA do preço comprado (gap pra baixo) → stop −10%', () => {
    const lv = exitLevels(100, { high: 130, low: 110 }, EXIT10);
    expect(lv.stop).toBeCloseTo(90);
  });

  test('config padrão (v1.191.0): alvo +15% / stop −30% → comprou a 100: alvo 115, stop 70', () => {
    const lv = exitLevels(100, { high: 106, low: 100 });
    expect(lv.target).toBeCloseTo(115);
    expect(lv.stop).toBeCloseTo(70);
  });

  test('config padrão: 20 USDT, máx. 3 ordens, 4h, corpo >= 5%, volume 24h e volume N× desligados, só 1ª explosão, compra no fechamento', () => {
    expect(CONFIG).toMatchObject({
      interval: '4h', usdt: 20, maxActive: 3,
      scan: {
        minBodyPct: 5, minVolume24h: 0, minVolumeRatio: 0, firstOfMove: true, firstOfMoveCandles: 10,
        minClosePos: 0.4, requireBreakout: false,
      },
      exit: { targetPct: 15, minStopPct: 30 },
      regime: { topGainers: 40, btcEma20_1dRising: true },
    });
    expect(CONFIG.entry).toBeNull();
  });

  test('volume N×, fechamento no alto e rompimento vêm da config do painel', () => {
    const { buildConfig } = require('../bot/breakout-auto/bullishBreakoutAuto');
    const { normalizePriceActionConfig } = require('../bot/breakout-auto/priceActionConfig');
    const c = buildConfig(normalizePriceActionConfig({ minVolumeRatio: 2, minClosePos: 0.6, requireBreakout: true }));
    expect(c.scan).toMatchObject({ minVolumeRatio: 2, minClosePos: 0.6, requireBreakout: true });
    expect(normalizePriceActionConfig({ minVolumeRatio: 999, minClosePos: -1 }))
      .toMatchObject({ minVolumeRatio: 50, minClosePos: 0, requireBreakout: false });
    // 0 = desligado (v1.202.0) — antes o piso era 1×.
    expect(normalizePriceActionConfig({ minVolumeRatio: 0, minVolume24h: 0 })).toMatchObject({ minVolumeRatio: 0, minVolume24h: 0 });
  });

  test('volume N× e vol 24h em 0 não barram a explosão (caso ALLOUSDT 02/12)', () => {
    const { normalizeOptions } = require('../market/bullishBreakoutScanner');
    const o = normalizeOptions({ minVolumeRatio: 0, minVolume24h: 0 });
    expect(o).toMatchObject({ minVolumeRatio: 0, minVolume24h: 0 });
  });
});

describe('postCloseWindow — varredura até 5 min depois do fechamento (caso CITYUSDT 12/12)', () => {
  const { postCloseWindow, POST_CLOSE_WINDOW_MS } = require('../bot/breakout-auto/bullishBreakoutAuto');
  const H4 = 4 * 3600_000;
  const close = Date.UTC(2026, 11, 12, 12, 0, 0); // 09:00 BRT

  test('30s depois do fechamento → janela aberta no candle que acabou de fechar', () => {
    expect(postCloseWindow(close + 30_000, H4)).toEqual({ openTime: close - H4, closeAt: close, open: true });
  });

  test('janela de 5 min: aberta no limite, fechada depois', () => {
    expect(POST_CLOSE_WINDOW_MS).toBe(5 * 60_000);
    expect(postCloseWindow(close + POST_CLOSE_WINDOW_MS, H4).open).toBe(true);
    expect(postCloseWindow(close + POST_CLOSE_WINDOW_MS + 1, H4).open).toBe(false);
    expect(postCloseWindow(close - 1, H4).open).toBe(false);
  });
});
