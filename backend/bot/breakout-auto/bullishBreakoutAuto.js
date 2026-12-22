'use strict';

/**
 * Explosão de Alta automática — o mesmo fluxo que dá pra fazer na mão (scanner "Explosão de Alta"
 * em Analisar Indicadores → OCO do gráfico "no fechamento do candle"), rodando sozinho dentro do
 * processo do rsi-momentum-bot:
 *
 *   1. a cada SCAN_EVERY_MS varre os pares USDT da Binance (backend/market/bullishBreakoutScanner.js,
 *      candle 4h EM FORMAÇÃO, critérios padrão do scanner);
 *   2. pra cada moeda nova: adiciona no favorito Binance (favorites_binance) e grava uma ordem em
 *      manual_oco_orders com entry_kind 'candle_close' pro fechamento DAQUELE candle;
 *   3. o manualOcoWatcher executa no fechamento (ver processCandleClose): não compra se o candle
 *      fechou num padrão de baixa OU se a explosão não se confirmou no candle fechado
 *      (close_condition.confirmBreakout — v1.204.0: só compra se fechou num padrão de ALTA,
 *      bullishClosePattern; o corpo mínimo só vale na varredura); senão compra a mercado NO FECHAMENTO (v1.186.0 — a
 *      entrada 5% abaixo do fechamento saiu; ordens antigas com close_condition.entryDiscount
 *      ainda seguem a regra delas) e monta a OCO com close_condition.exit — alvo +15% e stop −15%
 *      (ou a METADE do candle fechado, (máx+mín)/2, se ela estiver mais longe). Só a 1ª explosão
 *      do movimento (scan.firstOfMove).
 *
 * Limites: no máximo MAX_ACTIVE ordens automáticas vivas (aguardando + compradas); uma moeda com
 * qualquer ordem OCO viva (manual ou automática) é pulada; e uma ordem por moeda por candle.
 * Desligar: BULLISH_BREAKOUT_AUTO=off no .env (e reiniciar o bot).
 */

const { sbReq } = require('../shared/supabaseRest');
const { sendWhatsApp } = require('../whatsapp');
const { scanBullishBreakouts } = require('../../market/bullishBreakoutScanner');
const { intervalMs } = require('../shared/candleCloseCondition');
const { DEFAULTS: PA_DEFAULTS, loadPriceActionConfig } = require('./priceActionConfig');
const { checkMarketRegime } = require('./marketRegime');
const { writePriceActionPart } = require('../shared/priceActionStatusJournal');
const PKG_VERSION = (() => { try { return require('../../../package.json').version; } catch { return null; } })();

const SOURCE = 'bullish_breakout_auto';
const ORDERS = 'manual_oco_orders';
const FAVORITES = 'favorites_binance';
const LIVE_STATUSES = ['NEW', 'OPEN', 'CANCEL_REQUESTED', 'FILLED', 'BRACKETED', 'SELLING', 'OCO_FAILED'];

/** Config efetiva a partir da config do painel (priceActionConfig.js — Configurações → Price action). */
function buildConfig(pa = PA_DEFAULTS) {
  return {
    interval: '4h',
    enabled: pa.enabled,
    usdt: pa.usdt,
    maxActive: pa.maxActive,
    // Critérios do scanner (o resto fica no padrão de bullishBreakoutScanner.js#DEFAULTS): corpo
    // verde >= minBodyPct e volume 24h >= minVolume24h. O volume 24h só filtra na varredura (candle
    // aberto) — a reconferência do fechamento (confirmBreakout) olha só o candle.
    // firstOfMove: só a 1ª explosão do movimento (2ª/3ª seguidas, como a INITUSDT 09–10/11, ficam de fora).
    // v1.200.0: volume N× a média, fechamento no alto do range e rompimento da máxima dos 20
    // anteriores vêm do painel (eram fixos; rompimento desligado desde v1.199.0 — REUSDT 30/11 01:00
    // BRT fechou 0,14% abaixo). Valem na varredura, no fechamento (confirmBreakout herda) e no firstOfMove.
    scan: {
      minBodyPct: pa.minBodyPct, maxBodyPct: pa.maxBodyPct, minVolume24h: pa.minVolume24h, firstOfMove: pa.firstOfMove, firstOfMoveCandles: pa.firstOfMoveCandles,
      minVolumeRatio: pa.minVolumeRatio, minClosePos: pa.minClosePos, requireBreakout: pa.requireBreakout,
    },
    // Alvo +targetPct / stop −stopPct do preço comprado (v1.191.0: +15% / −30%; era −15% até
    // v1.190.0). Stop = o mais longe entre −minStopPct% e a metade do candle de explosão.
    // onDrop (v1.193.0): queda de X% depois da compra → alvo vai pra entrada / martingale — vai em
    // close_condition.exit.onDrop e o watcher executa (processOnDrop). 'off' = não grava.
    exit: {
      targetPct: pa.targetPct, stopMode: 'candleMid', minStopPct: pa.stopPct,
      ...(pa.onDrop && pa.onDrop.mode !== 'off' && { onDrop: { ...pa.onDrop } }),
    },
    // Filtros de mercado (marketRegime.js) — conferidos na varredura E no fechamento do candle.
    regime: pa.regime,
    // Padrões de alta ligados no painel (o watcher só aceita estes no fechamento).
    bullishPatterns: pa.bullishPatterns,
    // Entrada: compra a mercado no fechamento do candle (sem desconto). Até v1.185.0 armava a entrada
    // 5% abaixo do fechamento por 12h ({ discountPct: 5, waitHours: 12 }); null = sem desconto. O
    // watcher ainda honra close_condition.entryDiscount das ordens já gravadas.
    entry: null,
  };
}
const CONFIG = buildConfig();
const SCAN_EVERY_MS = 15 * 60_000;
const FIRST_SCAN_DELAY_MS = 60_000;
// Varredura pós-fechamento: roda POST_CLOSE_DELAY_MS depois do fechamento de cada candle (a Binance
// leva alguns segundos pra fechar o candle) e tenta de novo, se falhar/estiver ocupada, até
// POST_CLOSE_WINDOW_MS depois do fechamento.
const POST_CLOSE_DELAY_MS = 30_000;
const POST_CLOSE_RETRY_MS = 30_000;
const POST_CLOSE_WINDOW_MS = 5 * 60_000;

function fmt(p) {
  return Number.isFinite(Number(p)) ? String(Number(Number(p).toPrecision(6))) : '—';
}

function fmtBrt(ms) {
  return new Date(ms).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

/** Alvo/stop da OCO a partir do preço comprado e do candle de explosão (fechado ou, na prévia
 *  gravada na criação, ainda aberto). Stop = metade do candle, mas no mínimo minStopPct abaixo. */
function exitLevels(buyPrice, candle, exit = CONFIG.exit) {
  const target = buyPrice * (1 + exit.targetPct / 100);
  const floor = buyPrice * (1 - exit.minStopPct / 100);
  const mid = (Number(candle.high) + Number(candle.low)) / 2;
  const stop = Number.isFinite(mid) && mid > 0 ? Math.min(mid, floor) : floor;
  return { target, stop };
}

async function ensureBinanceFavorite(userId, symbol) {
  const rows = await sbReq('GET', FAVORITES, null, `?user_id=eq.${userId}&symbol=eq.${symbol}&select=symbol&limit=1`);
  if (rows?.length) return false;
  await sbReq('POST', FAVORITES, { user_id: userId, symbol });
  return true;
}

/** Texto curto dos filtros de mercado ligados (log/WhatsApp). */
/** Texto curto da regra de queda (log/WhatsApp). */
function onDropLabel(od) {
  if (!od || od.mode === 'off') return '';
  return od.mode === 'martingale'
    ? ` · caiu ${od.dropPct}%: alvo → entrada + martingale ${od.martingaleUsdt} USDT (stop −${od.martingaleStopPct}%)`
    : ` · caiu ${od.dropPct}%: alvo → entrada`;
}

function regimeLabel(rg) {
  if (!rg) return 'sem filtro de mercado';
  const p = [];
  if (rg.btcEma50_4h) p.push('BTC 4h > EMA50');
  if (rg.coinEma20_1d) p.push('moeda > EMA20 1d');
  if (rg.coinMacd4h) p.push('MACD 4h > 0');
  if (rg.btcEma20_1dRising) p.push('EMA20 1d do BTC subindo');
  if (rg.topGainers > 0) p.push(`top ${rg.topGainers} altas 24h`);
  if (rg.coinEma200_4h) p.push('moeda > EMA200 4h');
  if (rg.marketBreadth) p.push(`amplitude ≥ ${rg.breadthMinPct ?? 40}%${rg.breadthRising !== false ? ' e subindo' : ''}`);
  return p.length ? p.join(' · ') : 'sem filtro de mercado';
}

/** Regras efetivas → price-action-status.json (o /log do WhatsApp resume daqui). */
function journalRules(c, extra = {}) {
  writePriceActionPart('rules', {
    version: PKG_VERSION,
    enabled: c.enabled,
    interval: c.interval,
    scanEveryMin: SCAN_EVERY_MS / 60_000,
    usdt: c.usdt,
    maxActive: c.maxActive,
    minBodyPct: c.scan.minBodyPct,
    maxBodyPct: c.scan.maxBodyPct,
    minVolume24h: c.scan.minVolume24h,
    minVolumeRatio: c.scan.minVolumeRatio,
    minClosePos: c.scan.minClosePos,
    requireBreakout: c.scan.requireBreakout !== false,
    firstOfMove: !!c.scan.firstOfMove,
    firstOfMoveCandles: c.scan.firstOfMoveCandles,
    entry: c.entry ? `limite −${c.entry.discountPct}% (até ${c.entry.waitHours}h)` : 'a mercado no fechamento do candle',
    targetPct: c.exit.targetPct,
    stopPct: c.exit.minStopPct,
    onDrop: c.exit.onDrop ?? null,
    regime: regimeLabel(c.regime),
    bullishPatterns: Array.isArray(c.bullishPatterns) ? c.bullishPatterns.length : null,
    ...extra,
  });
}

// Moeda+candle já recusada pelo filtro de mercado — loga uma vez só por candle (a varredura roda a cada 15 min).
const regimeRefused = new Map();

async function runCycle(log) {
  const CONFIG = buildConfig(await loadPriceActionConfig(sbReq, process.env.SUPABASE_DEFAULT_USER_ID));
  journalRules(CONFIG, { lastScanAt: CONFIG.enabled ? new Date().toISOString() : null });
  if (!CONFIG.enabled) return;
  const { list, meta } = await scanBullishBreakouts({
    interval: CONFIG.interval, ...CONFIG.scan, withinCandles: 1, closedOnly: false,
  });
  await createOrders(list, meta, CONFIG, log, { postClose: false });
}

/**
 * Janela da varredura pós-fechamento: o candle que fechou por último e se ainda estamos a até
 * POST_CLOSE_WINDOW_MS do fechamento dele. Função pura (testada).
 */
function postCloseWindow(nowMs, ivMs, windowMs = POST_CLOSE_WINDOW_MS) {
  const closeAt = Math.floor(nowMs / ivMs) * ivMs;
  return { openTime: closeAt - ivMs, closeAt, open: nowMs - closeAt <= windowMs };
}

/**
 * Varredura PÓS-FECHAMENTO (caso CITYUSDT 12/12 05:00 BRT): a varredura de 15 em 15 min só cria a
 * ordem se pegar o candle ABERTO com corpo >= minBodyPct naquele instante — uma explosão que dura
 * poucos minutos ou vem no fim do candle passa entre duas varreduras e nunca vira ordem, mesmo
 * fechando num padrão de alta. Esta passa logo depois do fechamento (até 5 min) olhando o candle
 * FECHADO com a regra do fechamento (candlePatterns: padrão de alta marcado + máxima >= minBodyPct,
 * corpo <= maxBodyPct, sem padrão de baixa) e cria a ordem 'candle_close' que faltou — o watcher
 * reconfere e compra a mercado no próximo passe (closeAt já passou). Moeda que já tem ordem daquele
 * candle é pulada (a varredura normal pegou).
 */
async function runPostCloseCycle(log) {
  const CONFIG = buildConfig(await loadPriceActionConfig(sbReq, process.env.SUPABASE_DEFAULT_USER_ID));
  if (!CONFIG.enabled) return;
  const w = postCloseWindow(Date.now(), intervalMs(CONFIG.interval));
  if (!w.open) return;
  const { list, meta } = await scanBullishBreakouts({
    interval: CONFIG.interval, ...CONFIG.scan, withinCandles: 1, closedOnly: true,
    candlePatterns: true, bullishPatterns: CONFIG.bullishPatterns,
  });
  const fresh = list.filter((sym) => meta.breakouts[sym].openTime === w.openTime);
  log(`🔎 [Explosão auto] varredura pós-fechamento do candle ${CONFIG.interval} de ${fmtBrt(w.openTime)}: ${fresh.length} com padrão de alta${fresh.length ? ` (${fresh.join(', ')})` : ''}`);
  await createOrders(fresh, meta, CONFIG, log, { postClose: true });
}

async function createOrders(list, meta, CONFIG, log, { postClose }) {
  if (!list.length) return;

  const live = await sbReq('GET', ORDERS, null,
    `?status=in.(${LIVE_STATUSES.join(',')})&select=id,symbol,close_condition`) ?? [];
  const liveSymbols = new Set(live.map((o) => o.symbol));
  let activeAuto = live.filter((o) => o.close_condition?.source === SOURCE).length;
  const userId = process.env.SUPABASE_DEFAULT_USER_ID;
  for (const [k, at] of regimeRefused) if (Date.now() - at > 8 * 3600_000) regimeRefused.delete(k);
  const ivMs = intervalMs(CONFIG.interval);

  for (const symbol of list) {
    const b = meta.breakouts[symbol];
    if (liveSymbols.has(symbol)) continue;
    // Uma ordem por moeda por candle: se já fechou sem comprar (padrão de baixa), não recria.
    const same = await sbReq('GET', ORDERS, null,
      `?symbol=eq.${symbol}&close_condition->>source=eq.${SOURCE}&close_condition->>candleOpenTime=eq.${b.openTime}&select=id&limit=1`);
    if (same?.length) continue;
    const what = postClose
      ? `fechou em ${b.bullishPattern} (corpo +${b.bodyPct}%, máx. +${b.risePct}%)`
      : `explodiu (corpo +${b.bodyPct}%, vol ${b.volumeRatio}×)`;
    if (activeAuto >= CONFIG.maxActive) {
      log(`🚀 [Explosão auto] ${symbol} ${what} mas já há ${activeAuto}/${CONFIG.maxActive} ordens automáticas — pulada`);
      continue;
    }
    // Filtros de mercado (v1.191.0). Varredura normal: estado ATUAL (MACD 4h já com o preço do candle
    // aberto — v1.203.0). Pós-fechamento: só candles fechados até o fechamento, igual ao watcher.
    const closeAt = b.openTime + ivMs;
    const rg = postClose
      ? await checkMarketRegime(symbol, closeAt, CONFIG.regime)
      : await checkMarketRegime(symbol, Date.now(), CONFIG.regime, { liveCandle: true });
    if (!rg.ok) {
      const key = `${symbol}|${b.openTime}`;
      if (!regimeRefused.has(key)) {
        regimeRefused.set(key, Date.now());
        log(`⏭️  [Explosão auto] ${symbol} ${what} mas o filtro de mercado barrou: ${rg.reason}`);
      }
      continue;
    }

    const preview = exitLevels(b.close, b);
    const [row] = await sbReq('POST', ORDERS, {
      symbol, exchange: 'binance', usdt: CONFIG.usdt,
      entry_price: b.close, target_price: preview.target, stop_price: preview.stop,
      entry_kind: 'candle_close',
      close_condition: {
        interval: CONFIG.interval, candleOpenTime: b.openTime, closeAt,
        source: SOURCE,
        // candlePatterns fica de fora: o watcher faz a regra do fechamento ele mesmo.
        confirmBreakout: { ...meta.options, withinCandles: 1, closedOnly: false, candlePatterns: false },
        exit: CONFIG.exit,
        ...(CONFIG.regime && { regime: CONFIG.regime }),
        bullishPatterns: CONFIG.bullishPatterns,
        ...(CONFIG.entry && { entryDiscount: CONFIG.entry }),
        detected: {
          bodyPct: b.bodyPct, volumeRatio: b.volumeRatio, closePos: b.closePos, breakoutPct: b.breakoutPct,
          risePct: b.risePct, volume24h: b.volume24h ?? null,
          candle: { open: b.open, high: b.high, low: b.low, close: b.close },
          regime: rg.details,
          ...(postClose && { postClose: true, bullishPattern: b.bullishPattern }),
        },
      },
    }) ?? [];
    if (!row) continue;
    activeAuto++;
    liveSymbols.add(symbol);

    let favTxt = '';
    if (userId) {
      try {
        if (await ensureBinanceFavorite(userId, symbol)) favTxt = ' · adicionada ao favorito Binance';
      } catch (err) {
        log(`⚠️  [Explosão auto] ${symbol}: favorito Binance falhou (${err.message})`);
      }
    }
    const tail = `alvo +${CONFIG.exit.targetPct}% / stop −${CONFIG.exit.minStopPct}%${onDropLabel(CONFIG.exit.onDrop)}`
      + `${rg.details.gainerRank ? ` · #${rg.details.gainerRank} em alta 24h` : ''} · filtros: ${regimeLabel(CONFIG.regime)}${favTxt}`;
    const txt = postClose
      ? `${symbol} ${CONFIG.interval} ${what} às ${fmtBrt(closeAt)} — a varredura do candle aberto não pegou; `
        + `ordem #${row.id} de ${CONFIG.usdt} USDT: compra a mercado agora (pós-fechamento) · ${tail}`
      : `${symbol} ${CONFIG.interval} explodiu (corpo +${b.bodyPct}%, vol ${b.volumeRatio}×, rompeu +${b.breakoutPct}%) — `
        + `ordem #${row.id} de ${CONFIG.usdt} USDT: no fechamento ${fmtBrt(closeAt)}, se fechar em padrão de alta`
        + `${CONFIG.scan.maxBodyPct > 0 ? ` com corpo até ${CONFIG.scan.maxBodyPct}%` : ''}, ${CONFIG.entry
          ? `arma a entrada ${CONFIG.entry.discountPct}% abaixo do fechamento (espera até ${CONFIG.entry.waitHours}h)`
          : 'compra a mercado'} · ${tail}`;
    log(`🚀 [Explosão auto] ${txt}`);
    sendWhatsApp(`🚀 Explosão de Alta: ${txt}`).catch((err) => log(`⚠️  [Explosão auto] WhatsApp falhou: ${err.message}`));
  }
}

function startBullishBreakoutAuto({ log = console.log } = {}) {
  if (String(process.env.BULLISH_BREAKOUT_AUTO ?? '').toLowerCase() === 'off') {
    log('⏸️  [Explosão auto] desligada (BULLISH_BREAKOUT_AUTO=off)');
    return null;
  }
  if (!process.env.SUPABASE_DEFAULT_USER_ID) {
    log('⚠️  [Explosão auto] SUPABASE_DEFAULT_USER_ID ausente no .env — ordens seguem, mas sem favorito Binance');
  }
  loadPriceActionConfig(sbReq, process.env.SUPABASE_DEFAULT_USER_ID).then((pa) => {
    const c = buildConfig(pa);
    journalRules(c, { startedAt: new Date().toISOString() });
    log(`🚀 [Explosão auto] ${c.enabled ? 'ligada' : 'DESLIGADA no painel (Configurações → Price action)'} — scanner ${c.interval} a cada ${SCAN_EVERY_MS / 60_000} min, `
      + `${c.usdt} USDT/ordem, máx. ${c.maxActive} ordens, alvo +${c.exit.targetPct}% / stop −${c.exit.minStopPct}%${onDropLabel(c.exit.onDrop)} · filtros: ${regimeLabel(c.regime)}`);
  });
  let running = false;
  const pass = async () => {
    if (running) return;
    running = true;
    try {
      await runCycle(log);
    } catch (err) {
      log(`⚠️  [Explosão auto] ciclo falhou: ${err.message}`);
    } finally {
      running = false;
    }
  };
  setTimeout(pass, FIRST_SCAN_DELAY_MS);

  // Pós-fechamento: uma vez por candle, logo depois de ele fechar (ver runPostCloseCycle). Divide a
  // trava com a varredura normal — ocupada ou falhou, tenta de novo enquanto a janela de 5 min durar.
  const ivMs = intervalMs(CONFIG.interval);
  let postCloseDone = null;
  let postCloseTimer = null;
  const schedulePostClose = (delayMs) => {
    clearTimeout(postCloseTimer);
    postCloseTimer = setTimeout(postClosePass, delayMs);
    postCloseTimer.unref?.();
  };
  const nextClose = () => {
    const now = Date.now();
    return Math.floor(now / ivMs) * ivMs + ivMs + POST_CLOSE_DELAY_MS - now;
  };
  async function postClosePass() {
    const w = postCloseWindow(Date.now(), ivMs);
    if (!w.open || postCloseDone === w.openTime) return schedulePostClose(nextClose());
    if (running) return schedulePostClose(POST_CLOSE_RETRY_MS);
    running = true;
    try {
      await runPostCloseCycle(log);
      postCloseDone = w.openTime;
    } catch (err) {
      log(`⚠️  [Explosão auto] varredura pós-fechamento falhou: ${err.message}`);
    } finally {
      running = false;
    }
    schedulePostClose(postCloseDone === w.openTime ? nextClose() : POST_CLOSE_RETRY_MS);
  }
  // Bot subiu dentro da janela de um fechamento → já confere aquele candle.
  schedulePostClose(postCloseWindow(Date.now(), ivMs).open ? POST_CLOSE_DELAY_MS : nextClose());

  return setInterval(pass, SCAN_EVERY_MS);
}

module.exports = { startBullishBreakoutAuto, exitLevels, buildConfig, regimeLabel, postCloseWindow, CONFIG, SOURCE, POST_CLOSE_WINDOW_MS };
