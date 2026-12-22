import { useEffect, useId, useState } from 'react';
import CandlePatternIcon from './CandlePatternIcon';
import { ALERT_LABEL, BREADTH_MIN_DEFAULT, BREADTH_MIN_OPTIONS, BULLISH_PATTERN_FIELDS, FIRST_OF_MOVE_DEFAULT, FIRST_OF_MOVE_OPTIONS, MAX_BODY_LABEL, PATTERNS_LABEL, REGIME_FIELDS, priceActionRuleSteps } from '../constants/priceActionFields';
import {
  BREAKOUT_BODY_OPTIONS, BREAKOUT_MAXBODY_OPTIONS, BREAKOUT_VOLUME_OPTIONS, BREAKOUT_VOL24H_OPTIONS, BREAKOUT_VOL24H_DEFAULT,
  BREAKOUT_CLOSEPOS_OPTIONS, BREAKOUT_TOP_OPTIONS, ALL_BULLISH_PATTERNS,
  withValue, vol24hLabel, loadBreakoutBot, cachedBreakoutBot, applyBreakoutBot,
} from '../utils/bullishBreakout';

// Analisar indicadores → Explosão de Alta: os mesmos critérios do bot price action (Configurações →
// Price action). Abre com a config salva do bot; filtro diferente dela leva a marca "bot: X".
// Cores só da paleta ativa (p1..p5 / pnl-*), pra valer nos temas claros também.

const YES_NO = [{ v: false, label: 'Não' }, { v: true, label: 'Sim' }];
const num = (v) => String(Number(v));
const opts = (list, value, label) => withValue(list, value).map((o) => ({ v: num(o), label: label(o) }));
const pct = (v) => `${String(v).replace('.', ',')}%`;

/** Cartão de seção. */
function Section({ title, right, children, className = '' }) {
  return (
    <section className={`min-w-0 rounded-lg border border-p3/30 bg-p1/40 ${className}`}>
      <header className="flex items-center justify-between gap-2 px-3 py-2 border-b border-p3/20">
        <h4 className="text-[11px] font-semibold text-p5">{title}</h4>
        {right}
      </header>
      <div className="flex flex-col gap-3 p-3">{children}</div>
    </section>
  );
}

/** Um filtro: rótulo + radio buttons. `bot` = valor do bot (undefined = ainda não carregou). */
function RadioField({ label, hint, value, options, onChange, bot, inline = false }) {
  const name = useId();
  const differs = bot !== undefined && bot !== value;
  const botLabel = options.find((o) => o.v === bot)?.label ?? String(bot);
  return (
    <fieldset className={`min-w-0 ${inline ? 'flex items-start justify-between gap-3' : ''}`}>
      <div className={`min-w-0 ${inline ? '' : 'mb-1.5'}`}>
        <legend className="float-left text-[11px] leading-snug text-p5">
          {label}
          {differs && <span className="ml-1.5 text-[10px] text-pnl-warn whitespace-nowrap">bot: {botLabel}</span>}
        </legend>
        {hint && <p className="clear-both text-[10px] leading-snug text-p5/60">{hint}</p>}
        {!hint && <div className="clear-both" />}
      </div>
      <div className={`flex gap-1 ${inline ? 'shrink-0' : 'flex-wrap'}`}>
        {options.map((o) => {
          const on = o.v === value;
          return (
            <label
              key={String(o.v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] leading-none cursor-pointer select-none transition-colors
                focus-within:ring-1 focus-within:ring-p4
                ${on ? 'border-p4 bg-p4/25 text-p5 font-medium' : 'border-p3/30 text-p5/70 hover:border-p4/70 hover:text-p5'}`}
            >
              <input
                type="radio" name={name} checked={on} onChange={() => onChange(o.v)}
                className="appearance-none m-0 w-3 h-3 shrink-0 rounded-full border border-p5/50 checked:border-[3.5px] checked:border-p4 checked:bg-p5 outline-none cursor-pointer"
              />
              <span className="whitespace-nowrap">{o.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** O que o bot faz DEPOIS do sinal — não filtra moeda, só informa. */
function botExecutionText(c) {
  const od = c.onDrop ?? {};
  const drop = od.mode === 'martingale' ? `caiu ${pct(od.dropPct)}: martingale ${od.martingaleUsdt} USDT`
    : od.mode === 'breakeven' ? `caiu ${pct(od.dropPct)}: alvo na entrada` : null;
  return [`${c.usdt} USDT por ordem`, `até ${c.maxActive} abertas`, `alvo +${pct(c.targetPct)}`, `stop −${pct(c.stopPct)}`, drop]
    .filter(Boolean).join(' · ');
}

export default function BullishBreakoutControls({ value, onChange, t }) {
  const [bot, setBot] = useState(cachedBreakoutBot);
  const [status, setStatus] = useState('idle'); // idle | loading | error

  // Relê ao abrir: a config pode ter sido salva em Configurações depois do último carregamento.
  useEffect(() => {
    let cancelled = false;
    loadBreakoutBot(true).then((b) => { if (!cancelled && b) setBot(b); });
    return () => { cancelled = true; };
  }, []);

  const restoreBotConfig = async () => {
    setStatus('loading');
    const b = await loadBreakoutBot(true);
    if (!b) { setStatus('error'); return; }
    setBot(b);
    onChange((cur) => applyBreakoutBot(cur, b.defaults));
    setStatus('idle');
  };

  // Valores normalizados (campo ausente = padrão da busca) — os mesmos da tela, pra comparar com o bot.
  const view = (src) => ({
    minBodyPct: num(src.minBodyPct ?? 5),
    maxBodyPct: num(src.maxBodyPct ?? 15),
    minVolumeRatio: num(src.minVolumeRatio ?? 0),
    minClosePos: num(src.minClosePos ?? 0.4),
    minVolume24h: num(src.minVolume24h ?? BREAKOUT_VOL24H_DEFAULT),
    requireBreakout: src.requireBreakout === true,
    closedOnly: !!src.closedOnly,
    firstOfMove: src.firstOfMove !== false,
    firstOfMoveCandles: num(src.firstOfMoveCandles ?? FIRST_OF_MOVE_DEFAULT),
    candlePatterns: src.candlePatterns !== false,
    btcEma50_4h: !!src.regime?.btcEma50_4h,
    coinEma20_1d: !!src.regime?.coinEma20_1d,
    coinMacd4h: !!src.regime?.coinMacd4h,
    btcEma20_1dRising: !!src.regime?.btcEma20_1dRising,
    topGainers: num(src.regime?.topGainers ?? 0),
    regimeVolume: num(src.regime?.minVolume24h ?? 1_000_000),
    coinEma200_4h: !!src.regime?.coinEma200_4h,
    marketBreadth: !!src.regime?.marketBreadth,
    breadthMinPct: num(src.regime?.breadthMinPct ?? BREADTH_MIN_DEFAULT),
    breadthRising: src.regime?.breadthRising !== false,
  });
  const v = view(value);
  const b = bot ? view(bot.defaults) : {};
  const patterns = Array.isArray(value.bullishPatterns) ? value.bullishPatterns : ALL_BULLISH_PATTERNS;
  const botPatterns = bot?.defaults.bullishPatterns;

  // Filtro que não age não conta: padrões e corpo máximo com "só corpo", volume do ranking com o ranking desligado.
  const patternsDiffer = !!botPatterns && v.candlePatterns && ALL_BULLISH_PATTERNS.some((k) => patterns.includes(k) !== botPatterns.includes(k));
  const intervalDiffers = !!bot && (value.intervals ?? []).join() !== bot.defaults.intervals.join();
  const diffs = !bot ? 0 : Object.keys(v).filter((k) => v[k] !== b[k] && !(k === 'regimeVolume' && v.topGainers === '0') && !(k === 'maxBodyPct' && !v.candlePatterns) && !(k === 'firstOfMoveCandles' && !v.firstOfMove)
    && !((k === 'breadthMinPct' || k === 'breadthRising') && !v.marketBreadth)).length
    + (patternsDiffer ? 1 : 0) + (intervalDiffers ? 1 : 0);

  const set = (p) => onChange((cur) => ({ ...cur, ...p }));
  const setRegime = (p) => onChange((cur) => ({ ...cur, regime: { ...cur.regime, ...p } }));
  const setPatterns = (has) => set({ bullishPatterns: ALL_BULLISH_PATTERNS.filter(has) });
  const linkBtn = 'text-[10px] text-p5/70 hover:text-p5 underline underline-offset-2 cursor-pointer';

  return (
    <div className="flex flex-col gap-2 min-w-0">
      {/* Estado em relação ao bot */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-p3/30 bg-p1/40 px-3 py-2">
        <div className="flex-1 min-w-[220px]">
          <p className="flex items-center gap-2 text-[11px] font-medium text-p5">
            <span className={`w-2 h-2 rounded-full shrink-0 ${!bot ? 'bg-p5/40' : diffs ? 'bg-pnl-warn' : 'bg-pnl-on'}`} />
            {!bot ? 'Config do bot ainda não carregada'
              : diffs ? `${diffs} ${diffs === 1 ? 'filtro diferente' : 'filtros diferentes'} do bot${intervalDiffers ? ' (o bot só opera no 4h)' : ''}`
                : 'Mesmos filtros do bot'}
            {bot && !bot.config.enabled && <span className="text-pnl-danger">· bot desligado</span>}
          </p>
          {bot && <p className="text-[10px] leading-snug text-p5/60 mt-0.5">Depois do sinal o bot usa: {botExecutionText(bot.config)}</p>}
          {v.candlePatterns && (
            <ol className="mt-1 text-[10px] leading-snug text-p5/80">
              {priceActionRuleSteps({ minBodyPct: v.minBodyPct, maxBodyPct: v.maxBodyPct }).map((s, i) => (
                <li key={s.label}><b>{i + 1}. {s.label}:</b> {s.text}</li>
              ))}
            </ol>
          )}
          {status === 'error' && <p className="text-[10px] text-pnl-danger mt-0.5">Não deu para carregar a config do bot. Tente de novo.</p>}
        </div>
        <button
          type="button" onClick={restoreBotConfig} disabled={status === 'loading'}
          title="Recarrega os critérios salvos em Configurações → Price action"
          className="shrink-0 rounded-md border border-p4 bg-p4/20 px-2.5 py-1.5 text-[11px] leading-none text-p5 hover:bg-p4/40 transition-colors disabled:opacity-50 cursor-pointer"
        >
          {status === 'loading' ? 'Carregando…' : 'Usar config do bot'}
        </button>
      </div>

      <div className="grid gap-2 items-start" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))' }}>
        <Section title="Candle de explosão">
          <RadioField label={ALERT_LABEL} hint="Quanto o candle aberto precisa subir, da abertura até o preço atual" value={v.minBodyPct} bot={b.minBodyPct}
            options={opts(BREAKOUT_BODY_OPTIONS, value.minBodyPct, pct)} onChange={(x) => set({ minBodyPct: x })} />
          <RadioField label="Fechamento no alto" hint="Posição do preço entre a mínima e a máxima do candle" value={v.minClosePos} bot={b.minClosePos}
            options={opts(BREAKOUT_CLOSEPOS_OPTIONS, value.minClosePos, (o) => (Number(o) > 0 ? `${Math.round(Number(o) * 100)}%` : 'Não'))}
            onChange={(x) => set({ minClosePos: x })} />
          <RadioField label="Volume do candle" hint={t('ind.bb_out_volume_tip')} value={v.minVolumeRatio} bot={b.minVolumeRatio}
            options={opts(BREAKOUT_VOLUME_OPTIONS, value.minVolumeRatio, (o) => (Number(o) > 0 ? `${String(o).replace('.', ',')}×` : 'Não'))}
            onChange={(x) => set({ minVolumeRatio: x })} />
          <RadioField label="Volume 24h da moeda (USDT)" value={v.minVolume24h} bot={b.minVolume24h}
            options={opts(BREAKOUT_VOL24H_OPTIONS, value.minVolume24h, (o) => (Number(o) > 0 ? vol24hLabel(o) : 'Sem mínimo'))}
            onChange={(x) => set({ minVolume24h: x })} />
        </Section>

        <Section title="Filtros de mercado">
          {REGIME_FIELDS.map((f) => (
            <RadioField key={f.key} inline label={f.label} hint={f.hint} value={v[f.key]} bot={b[f.key]}
              options={YES_NO} onChange={(x) => setRegime({ [f.key]: x })} />
          ))}
          {v.marketBreadth && (
            <>
              <RadioField label="Amplitude mínima" hint="Na hora da checagem; a 1ª busca do candle 4h confere ~400 pares e leva uns segundos"
                value={v.breadthMinPct} bot={b.breadthMinPct}
                options={opts(BREADTH_MIN_OPTIONS, v.breadthMinPct, (o) => `${o}%`)} onChange={(x) => setRegime({ breadthMinPct: Number(x) })} />
              <RadioField inline label="Amplitude subindo em 7 dias" value={v.breadthRising} bot={b.breadthRising}
                options={YES_NO} onChange={(x) => setRegime({ breadthRising: x })} />
            </>
          )}
          <RadioField label="Entre as maiores altas 24h da Binance" value={v.topGainers} bot={b.topGainers}
            options={opts(BREAKOUT_TOP_OPTIONS, v.topGainers, (o) => (Number(o) > 0 ? `Top ${o}` : 'Não'))}
            onChange={(x) => setRegime({ topGainers: Number(x) })} />
          {v.topGainers !== '0' && (
            <RadioField label="Volume 24h para entrar no ranking (USDT)" value={v.regimeVolume} bot={b.regimeVolume}
              options={opts(BREAKOUT_VOL24H_OPTIONS, v.regimeVolume, (o) => (Number(o) > 0 ? vol24hLabel(o) : 'Sem mínimo'))}
              onChange={(x) => setRegime({ minVolume24h: Number(x) })} />
          )}
        </Section>

        <Section title="Regra de entrada">
          <RadioField label="Candle analisado" hint={t('ind.bb_out_candle_tip')} value={v.closedOnly} bot={b.closedOnly}
            options={[{ v: false, label: t('ind.bb_out_candle_current') }, { v: true, label: t('ind.bb_out_candle_closed') }]}
            onChange={(x) => set({ closedOnly: x })} />
          <RadioField inline label="Só a 1ª explosão" hint="Tira a moeda que já explodiu nos candles anteriores" value={v.firstOfMove} bot={b.firstOfMove}
            options={YES_NO} onChange={(x) => set({ firstOfMove: x })} />
          {v.firstOfMove && (
            <RadioField label="Candles anteriores conferidos" value={v.firstOfMoveCandles} bot={b.firstOfMoveCandles}
              options={opts(FIRST_OF_MOVE_OPTIONS, v.firstOfMoveCandles, String)} onChange={(x) => set({ firstOfMoveCandles: x })} />
          )}
          <RadioField inline label="Exigir rompimento" hint="Preço acima da máxima dos 20 candles anteriores" value={v.requireBreakout} bot={b.requireBreakout}
            options={YES_NO} onChange={(x) => set({ requireBreakout: x })} />
          <RadioField label="O que confirma no fechamento"
            hint={v.candlePatterns ? 'Igual ao bot: só padrão de alta; padrão de baixa sempre barra' : 'Vale só a alta do alerta; não confere o padrão do candle'}
            value={v.candlePatterns} bot={b.candlePatterns}
            options={[{ v: true, label: 'Padrão de alta' }, { v: false, label: 'Só corpo' }]}
            onChange={(x) => set({ candlePatterns: x })} />
          {v.candlePatterns && (
            <RadioField label={MAX_BODY_LABEL} hint="Da abertura ao fechamento; só vale no candle já fechado" value={v.maxBodyPct} bot={b.maxBodyPct}
              options={opts(BREAKOUT_MAXBODY_OPTIONS, value.maxBodyPct, (o) => (Number(o) > 0 ? `${o}%` : 'Não'))} onChange={(x) => set({ maxBodyPct: x })} />
          )}
        </Section>

        {v.candlePatterns && (
          <Section
            title={`${PATTERNS_LABEL} (${patterns.length} de ${ALL_BULLISH_PATTERNS.length})`}
            right={(
              <div className="flex gap-2.5 shrink-0">
                <button type="button" className={linkBtn} onClick={() => setPatterns(() => true)}>todos</button>
                <button type="button" className={linkBtn} onClick={() => setPatterns(() => false)}>nenhum</button>
              </div>
            )}
          >
            {!patterns.length && <p className="text-[10px] text-pnl-danger">Nenhum marcado: nenhum candle fechado passa.</p>}
            <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
              {BULLISH_PATTERN_FIELDS.map((f) => {
                const on = patterns.includes(f.key);
                const differs = botPatterns && botPatterns.includes(f.key) !== on;
                return (
                  <label
                    key={f.key} title={f.hint}
                    className={`flex items-center gap-2 min-w-0 rounded-md border p-1.5 text-[11px] leading-snug cursor-pointer select-none transition-colors
                      focus-within:ring-1 focus-within:ring-p4
                      ${on ? 'border-p4 bg-p4/25 text-p5' : 'border-p3/30 text-p5/70 hover:border-p4/70 hover:text-p5'}`}
                  >
                    <input
                      type="checkbox" checked={on} className="m-0 w-3 h-3 shrink-0 accent-p4 cursor-pointer"
                      onChange={() => setPatterns((k) => (k === f.key ? !on : patterns.includes(k)))}
                    />
                    <CandlePatternIcon pattern={f.key} className={on ? '' : 'opacity-40 grayscale'} />
                    <span className="min-w-0">
                      {f.label}
                      {differs && <span className="block text-[10px] text-pnl-warn">bot: {on ? 'desmarcado' : 'marcado'}</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
