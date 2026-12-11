import { useEffect, useState } from 'react';
import { cancelManualOcoOrder, sellManualOcoOrder, dropNowManualOcoOrder, reviewManualOcoOrder } from '../services/api';
import { manualOcoLevels, isMartingaleChild } from '../utils/manualOco';
import { computePositionSignals } from '../utils/positionSignals';

const TONE_DOT = { green: 'bg-green-500', yellow: 'bg-yellow-400', red: 'bg-red-500' };
const TONE_TEXT = { green: 'text-green-400', yellow: 'text-yellow-300', red: 'text-red-400' };
const SIGNALS_REFRESH_MS = 2 * 60e3;

/**
 * Acordeão "Sinais" (fechado) de uma posição comprada: sair ou deixar correr? Busca os candles do
 * intervalo da ordem (close_condition.interval, padrão 4h) e mostra cada indicador com bolinha
 * verde/amarela/vermelha + decisão (regras em utils/positionSignals.js). Atualiza a cada 2 min.
 */
function PositionSignals({ order, entry }) {
  const interval = order.close_condition?.interval || '4h';
  const fillAtMs = order.fill?.at ? Date.parse(order.fill.at) : NaN;
  const [state, setState] = useState({ data: null, error: null });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const url = `/services/candles/?symbol=${order.symbol}&limit=200&interval=${interval}${order.exchange === 'gate' ? '&source=gate' : ''}`;
        const raw = await fetch(url).then((r) => r.json());
        if (!Array.isArray(raw)) throw new Error('candles indisponíveis');
        const candles = [...raw].sort((a, b) => a.openTime - b.openTime);
        const data = computePositionSignals(candles, { interval, entryPrice: entry, fillAtMs });
        if (alive) setState({ data, error: data ? null : 'candles insuficientes' });
      } catch (err) {
        if (alive) setState({ data: null, error: err.message });
      }
    };
    load();
    const id = setInterval(load, SIGNALS_REFRESH_MS);
    return () => { alive = false; clearInterval(id); };
  }, [order.symbol, order.exchange, interval, entry, fillAtMs]);

  const rows = state.data?.rows ?? [];
  const count = (t) => rows.filter((r) => r.tone === t).length;
  return (
    <details className="mt-1 rounded border border-slate-700">
      <summary className="cursor-pointer select-none px-1 py-0.5 text-slate-300 hover:text-white">
        Sinais {interval}
        {rows.length > 0 && (
          <span>
            {' · '}<span className="text-green-400">{count('green')}●</span>
            {' '}<span className="text-yellow-300">{count('yellow')}●</span>
            {count('red') > 0 && <>{' '}<span className="text-red-400">{count('red')}●</span></>}
          </span>
        )}
      </summary>
      <div className="px-1 pb-1">
        {state.error && <div className="text-red-400">{state.error}</div>}
        {!state.data && !state.error && <div className="text-slate-400">carregando…</div>}
        {rows.map((r) => (
          <div key={r.key} className="border-b border-slate-800 py-0.5 last:border-b-0">
            <div className="flex items-center gap-1">
              <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${TONE_DOT[r.tone]}`} />
              <span className="font-bold">{r.name}</span>
              <span className="ml-auto text-slate-400">{r.value}</span>
            </div>
            <div className={`pl-3 ${TONE_TEXT[r.tone]}`}>{r.decision}</div>
          </div>
        ))}
        {state.data && (
          <div className="mt-0.5 text-slate-500">
            só candles fechados · último fechou {new Date(state.data.closedAt).toLocaleString('pt-BR', {
              timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
            })}
          </div>
        )}
      </div>
    </details>
  );
}

const STATUS_LABEL = {
  NEW: 'aguardando bot',
  OPEN: 'bot vigiando',
  CANCEL_REQUESTED: 'cancelando…',
  FILLED: 'comprou · pondo OCO',
  BRACKETED: 'OCO montada',
  SELLING: 'vendendo…',
  OCO_FAILED: 'SEM OCO!',
};

function fmtPrice(p) {
  const n = Number(p);
  return Number.isFinite(n) ? String(Number(n.toPrecision(6))) : '—';
}

// Hora da compra em BRT, ex.: "12/09 15:30".
function fmtBuyTime(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
}

// Entrada "no fechamento do candle": "fecha 4h 13:00 sem padrão de baixa".
function candleCloseLabel(o) {
  const cc = o.close_condition ?? {};
  const at = cc.closeAt ? new Date(cc.closeAt).toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit',
  }) : '?';
  const disc = Number(cc.entryDiscount?.discountPct);
  return `fecha ${cc.interval ?? ''} ${at} sem padrão de baixa${disc > 0 ? ` → entrada −${disc}%` : ''}`;
}

// Entrada com desconto já armada (fechou sem padrão de baixa): prazo da limite em BRT.
function limitExpiryLabel(o) {
  const ms = Number(o.close_condition?.limitExpiresAt);
  return ms > 0 ? ` · até ${fmtBuyTime(new Date(ms).toISOString())}` : '';
}

// Regra de queda da Explosão automática (close_condition.exit.onDrop): o que já aconteceu / o que
// o botão "agora" adianta. null = ordem sem regra (manual, antiga ou 'off').
const DROP_STAGE_LABEL = {
  moving: 'movendo o alvo…', moved: 'alvo na entrada · comprando…', buying: 'comprando o martingale…',
  done: 'regra de queda executada', failed: 'regra de queda falhou',
};
function dropRule(o) {
  const cc = o.close_condition ?? {};
  const od = cc.exit?.onDrop;
  if (!od || !['martingale', 'breakeven'].includes(od.mode)) return null;
  return { od, state: cc.dropState ?? null, forced: !!cc.forceDrop, martingale: od.mode === 'martingale' };
}

function fmtPct(base, price) {
  const pct = ((price - base) / base) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

/**
 * Ordens ATIVAS da OCO manual da moeda aberta no gráfico (manual_oco_orders) — aparecem ao clicar
 * na moeda, junto com as linhas/faixas desenhadas em CandlestickChartLW.jsx:
 *  - OCO montada (comprou): verde/vermelho + "Vender agora" (cancela a OCO e vende a mercado).
 *  - Ainda na compra: previsão azul (alvo) / laranja (stop) + "Cancelar compra".
 */
export default function ManualOcoOrdersPanel({ orders, marketPrice, onChanged }) {
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState(null); // { ok, text }
  // "Revisar OCO": { id, data } — data = resposta de /oco-review (diagnóstico) ou /fix (resultado).
  const [review, setReview] = useState(null);

  if (!orders?.length) return null;

  const runReview = async (o, fix) => {
    if (busyId) return;
    if (fix && !window.confirm(
      `Corrigir as OCOs de ${o.symbol} (#${review?.data?.rootId ?? o.id} + martingale)?\n\n`
      + ((review?.fixed ? (review.data?.after ?? review.data?.before) : review?.data?.before)?.steps ?? [])
        .map((s) => `• ${s}`).join('\n'))) return;
    setBusyId(o.id);
    setMessage(null);
    try {
      setReview({ id: o.id, data: await reviewManualOcoOrder(o.id, fix), fixed: fix });
    } catch (err) {
      setReview({ id: o.id, error: err.message });
    } finally {
      setBusyId(null);
      if (fix) onChanged?.();
    }
  };

  // confirmText null = sem confirmação (Cancelar compra — nada foi comprado ainda).
  const run = async (id, action, confirmText, spent, okText) => {
    if (busyId || (confirmText && !window.confirm(confirmText))) return;
    setBusyId(id);
    setMessage(null);
    try {
      const r = await action(id);
      setMessage({
        ok: true,
        text: okText ? okText : r?.status === 'SOLD'
          ? `#${id} vendida a ~${fmtPrice(r.exit?.exitPrice)} (${fmtPrice(r.exit?.usdtOut)} USDT${
            spent > 0 && Number.isFinite(Number(r.exit?.usdtOut))
              ? ` · ${fmtPct(spent, Number(r.exit.usdtOut))}`
              : ''})`
          : `#${id}: cancelamento enviado`,
      });
    } catch (err) {
      setMessage({ ok: false, text: err.message });
    } finally {
      setBusyId(null);
      onChanged?.();
    }
  };

  return (
    <div
      className="absolute bottom-10 right-[5.5rem] z-30 w-60 max-w-[calc(100%-6rem)] rounded-md border border-slate-600 bg-slate-900/95 p-2 text-[10px] font-mono text-slate-200 shadow-xl"
      onClick={(e) => e.stopPropagation()}
    >
      {orders.map((o) => {
        const { mounted, entry, target, stop, noOco } = manualOcoLevels(o);
        const busy = busyId === o.id;
        // Resultado estimado da venda imediata a mercado (preço atual × preço médio da compra; sem
        // taxa nem slippage) — em % e em USDT sobre o valor gasto na compra.
        const sellPct = mounted && marketPrice && entry > 0 ? ((marketPrice - entry) / entry) * 100 : null;
        const spent = Number(o.fill?.quoteQty) || Number(o.usdt);
        const sellTxt = sellPct != null
          ? `${sellPct >= 0 ? '+' : ''}${sellPct.toFixed(2)}% · ${sellPct >= 0 ? '+' : ''}${(spent * sellPct / 100).toFixed(2)} USDT`
          : null;
        return (
          <div key={o.id} className="border-b border-slate-700 py-1 last:border-b-0">
            {/* Detalhes da ordem (compra/alvo/stop/regra de queda) num acordeão FECHADO: o resumo
                fica no título (#id · USDT · status · agora %) pra não cobrir o gráfico. <details> é
                estado do DOM, então continua aberto nos re-renders do poll de 10s. */}
            <details className="rounded border border-slate-700">
              <summary className="cursor-pointer select-none px-1 py-0.5 hover:text-white">
                <span className="font-bold">
                  #{o.id} · {Number(o.usdt)} USDT
                  {isMartingaleChild(o) && <span className="text-cyan-400"> · mg da #{o.close_condition.parentId}</span>}
                </span>
                {' · '}
                <span className={noOco ? 'font-bold text-red-400' : mounted ? 'text-green-400' : 'text-sky-300'}>
                  {STATUS_LABEL[o.status] ?? o.status}
                </span>
                {mounted && marketPrice && entry > 0 && (
                  <span className={marketPrice >= entry ? 'text-green-400' : 'text-red-400'}>
                    {' · '}<span className="font-bold">{fmtPct(entry, marketPrice)}</span>
                  </span>
                )}
              </summary>
              <div className="px-1 pb-1">
            {mounted ? (
              <div>
                compra {fmtPrice(entry)}
                {fmtBuyTime(o.fill?.at) && <span className="text-slate-400"> · {fmtBuyTime(o.fill?.at)}</span>}
                {marketPrice && entry > 0 && (
                  <span className={marketPrice >= entry ? 'text-green-400' : 'text-red-400'}>
                    {' · agora '}<span className="text-[13px] font-bold">{fmtPct(entry, marketPrice)}</span>
                  </span>
                )}
              </div>
            ) : (
              <div className="text-yellow-300">
                {o.entry_kind === 'candle_close' ? candleCloseLabel(o) : <>{o.entry_kind === 'trigger' ? 'rompimento' : o.buy_handle ? 'limite' : 'na queda'} {fmtPrice(entry)}{limitExpiryLabel(o)}</>}
                {marketPrice && entry > 0 && <span className="text-slate-400"> · preço {fmtPct(marketPrice, entry)}</span>}
              </div>
            )}
            {!noOco && (
              <div>
                <span className={mounted ? 'text-green-400' : 'text-blue-400'}>alvo {fmtPrice(target)}</span>
                {' / '}
                <span className={mounted ? 'text-red-400' : 'text-orange-400'}>stop {fmtPrice(stop)}</span>
              </div>
            )}
            {(() => {
              const rule = mounted && dropRule(o);
              if (!rule) return null;
              const { od, state, forced, martingale } = rule;
              const what = martingale ? `martingale ${Number(od.martingaleUsdt)} USDT` : 'alvo na entrada';
              return (
                <div className="mt-0.5 text-slate-400">
                  se cair {Number(od.dropPct)}%: {what}
                  {state && <span className={state.stage === 'failed' ? ' text-red-400' : ' text-amber-300'}>
                    {' · '}{DROP_STAGE_LABEL[state.stage] ?? state.stage}{state.forced ? ' (adiantado)' : ''}
                  </span>}
                  {forced && !state && <span className="text-amber-300"> · adiantado — bot executa em até 15s</span>}
                </div>
              );
            })()}
              </div>
            </details>
            {o.error && <div className={`break-words ${noOco ? 'text-red-400' : 'text-amber-300'}`}>{o.error}</div>}
            {/* Ações da posição comprada (martingale/alvo na entrada agora, vender, revisar) num
                acordeão FECHADO — ficam à mão sem ocupar o card (e o gráfico). <details> é estado do
                DOM, então continua aberto nos re-renders do poll de 10s. */}
            {mounted && !noOco && o.status !== 'SELLING' && entry > 0 && (
              <PositionSignals order={o} entry={entry} />
            )}
            {mounted && o.status !== 'SELLING' && (() => {
              const rule = dropRule(o);
              const od = rule?.od;
              const martingale = rule?.martingale;
              const what = martingale ? `martingale ${Number(od?.martingaleUsdt)} USDT` : 'alvo na entrada';
              const below = marketPrice && entry > 0 && marketPrice < entry;
              const canForce = rule && o.status === 'BRACKETED' && !rule.state && !rule.forced;
              return (
                <details className="mt-1 rounded border border-slate-700">
                  <summary className="cursor-pointer select-none px-1 py-0.5 text-slate-300 hover:text-white">
                    Ações{sellTxt ? <span className={sellPct >= 0 ? 'text-green-400' : 'text-red-400'}> · venda {sellTxt}</span> : ''}
                  </summary>
                  <div className="px-1 pb-1">
                  {canForce && (
                    <button
                      onClick={() => run(o.id, dropNowManualOcoOrder,
                        `Adiantar AGORA a regra de queda da #${o.id} de ${o.symbol}?\n\n`
                        + `A regra espera −${Number(od.dropPct)}%; agora está em ${marketPrice && entry > 0 ? fmtPct(entry, marketPrice) : '?'}.\n\n`
                        + (martingale
                          ? `O bot move o alvo da OCO pra entrada (${fmtPrice(entry)}) e COMPRA ${Number(od.martingaleUsdt)} USDT a mercado, com alvo na 1ª entrada e stop −${Number(od.martingaleStopPct)}% da 2ª.`
                          : `O bot move o alvo da OCO pra entrada (${fmtPrice(entry)}), stop igual.`)
                        + '\n\nExecuta no próximo passe do bot (até 15s).',
                        0, `#${o.id}: ${what} adiantado — o bot executa em até 15s`)}
                      disabled={busy || !below}
                      title={below ? '' : 'só com o preço abaixo da compra'}
                      className="mt-1 w-full rounded bg-amber-600 py-0.5 font-bold text-white hover:bg-amber-500 disabled:opacity-40"
                    >
                      {busy ? 'Enviando…' : `${martingale ? 'Martingale agora' : 'Alvo na entrada agora'}${below ? ` (${fmtPct(entry, marketPrice)})` : ''}`}
                    </button>
                  )}
              <button
                onClick={() => run(o.id, sellManualOcoOrder,
                  `Vender AGORA a mercado a posição #${o.id} de ${o.symbol}?\n\n`
                  + (sellTxt ? `Resultado estimado: ${sellTxt} (~${fmtPrice(marketPrice)}, sem taxa)\n\n` : '')
                  + 'A OCO (alvo/stop) é cancelada antes da venda.', spent)}
                disabled={busy}
                className="mt-1 w-full rounded bg-red-600 py-0.5 font-bold text-white hover:bg-red-500 disabled:opacity-40"
              >
                {busy ? 'Vendendo…' : `Vender agora${marketPrice ? ` (~${fmtPrice(marketPrice)})` : ''}`}
              </button>
            {o.exchange !== 'gate' && (
              <button
                onClick={() => runReview(o, false)}
                disabled={busy}
                title="Confere esta compra e as do martingale contra as OCOs abertas na Binance"
                className="mt-1 w-full rounded bg-slate-600 py-0.5 font-bold text-white hover:bg-slate-500 disabled:opacity-40"
              >
                {busy ? 'Revisando…' : 'Revisar OCO'}
              </button>
            )}
            {review?.id === o.id && (() => {
              if (review.error) return <div className="mt-1 break-words text-red-400">{review.error}</div>;
              const d = review.data;
              const diag = review.fixed ? (d.after ?? d.before) : d.before;
              return (
                <div className="mt-1 rounded border border-slate-600 p-1">
                  {diag.legs.map((l) => (
                    <div key={l.id} className={l.ok ? 'text-green-400' : 'text-red-400'}>
                      #{l.id}{l.parentId ? ' (mg)' : ''} {fmtPrice(l.qty)} · {l.ok ? `OCO ${l.orderListId} ok` : 'SEM OCO'}
                    </div>
                  ))}
                  {diag.unknown.map((g) => (
                    <div key={g.orderListId} className="text-amber-300">
                      OCO {g.orderListId} ({fmtPrice(g.qty)}) sem dono — não mexo
                    </div>
                  ))}
                  {review.fixed && d.done.map((s) => <div key={s} className="text-green-400">✓ {s}</div>)}
                  {review.fixed && d.errors.map((s) => <div key={s} className="break-words text-red-400">✗ {s}</div>)}
                  {diag.ok
                    ? <div className="text-green-400">tudo certo{diag.busy ? ' (martingale em andamento)' : ''}</div>
                    : (
                      <>
                        {diag.steps.map((s) => <div key={s} className="break-words text-amber-300">• {s}</div>)}
                        <button
                          onClick={() => runReview(o, true)}
                          disabled={busy || diag.busy}
                          title={diag.busy ? 'martingale em andamento — espere e revise de novo' : ''}
                          className="mt-1 w-full rounded bg-amber-600 py-0.5 font-bold text-white hover:bg-amber-500 disabled:opacity-40"
                        >
                          {busy ? 'Corrigindo…' : 'Corrigir (cancelar e refazer)'}
                        </button>
                      </>
                    )}
                  <div className="text-slate-400">livre {fmtPrice(diag.free)} · <button className="underline" onClick={() => setReview(null)}>fechar</button></div>
                </div>
              );
            })()}
                  </div>
                </details>
              );
            })()}
            {(o.status === 'NEW' || o.status === 'OPEN') && (
              <button
                onClick={() => run(o.id, cancelManualOcoOrder, null)}
                disabled={busy}
                className="mt-1 w-full rounded bg-orange-600 py-0.5 font-bold text-white hover:bg-orange-500 disabled:opacity-40"
              >
                {busy ? 'Cancelando…' : 'Cancelar compra'}
              </button>
            )}
          </div>
        );
      })}
      {message && (
        <div className={`mt-1 break-words ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</div>
      )}
    </div>
  );
}
