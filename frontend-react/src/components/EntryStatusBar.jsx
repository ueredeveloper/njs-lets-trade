import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { breakoutOutcomeLabel, describeCriterion, entryStatusColors } from '../utils/breakoutStatus';

const GAP = 8;

const fmtBrt = (ms) => new Date(ms).toLocaleString('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

const STATE = {
  bought: { text: 'Entrou', color: '#22c55e' },
  waiting: { text: 'Esperando o candle fechar', color: '#38bdf8' },
  refused: { text: 'Não entrou', color: '#fb923c' },
  none: { text: 'Sem sinal do bot', color: '#94a3b8' },
};

const ICON = { true: ['✓', '#22c55e'], false: ['✗', '#f87171'], null: ['?', '#94a3b8'] };

function StatusDetails({ status }) {
  const st = STATE[status.state] ?? STATE.none;
  const { main } = entryStatusColors(status);
  const outcome = status.order && status.state !== 'waiting' ? breakoutOutcomeLabel(status.order) : null;
  // O que faltou vem primeiro: é o motivo de não ter entrado.
  const order = (c) => (c.ok === false ? 0 : c.ok == null ? 1 : 2);
  const criteria = [...status.criteria].sort((a, b) => order(a) - order(b));
  return (
    <>
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-bold text-white">{status.symbol}</span>
        <span className="font-bold" style={{ color: main }}>{status.met} de {status.total} critérios</span>
      </div>
      <div className="mb-1.5">
        <span style={{ color: st.color }}>{st.text}</span>
        {outcome && outcome !== st.text.toLowerCase() && <> · {outcome}</>}
        {status.order && <span className="text-white/50"> · ordem #{status.order.id}</span>}
        {status.candleOpenTime && <div className="text-white/50">Candle {status.interval} de {fmtBrt(status.candleOpenTime)}</div>}
      </div>
      <ul className="flex flex-col gap-0.5">
        {criteria.map((c) => {
          const { label, detail } = describeCriterion(c);
          const [icon, color] = ICON[String(c.ok ?? null)];
          return (
            <li key={c.key} className="flex items-baseline gap-1.5">
              <span className="w-3 shrink-0 text-center font-bold" style={{ color }}>{icon}</span>
              <span className="flex-1">{label}</span>
              <span className="shrink-0 pl-3 font-mono" style={{ color: c.ok === true ? 'rgba(255,255,255,0.6)' : color }}>{detail}</span>
            </li>
          );
        })}
      </ul>
      {status.order?.error && (
        <div className="mt-1.5 border-t border-white/10 pt-1.5 text-orange-300 break-words">{status.order.error}</div>
      )}
      {status.provisional && (
        <div className="mt-1.5 text-white/50">Prévia: o candle ainda está aberto e pode mudar até fechar.</div>
      )}
      {!status.provisional && !status.recorded && (
        <div className="mt-1.5 text-white/50">Recalculado nos candles da época: esta ordem é anterior ao registro completo.</div>
      )}
    </>
  );
}

/**
 * Barra de status do favorito B: um segmento por critério de entrada do bot Price action, acesos da
 * esquerda (laranja) pra direita (verde) conforme a quantidade atendida; entrou = toda verde. Passar
 * o mouse (ou tocar) abre a lista de critérios e o motivo. Dados: useEntryStatuses.
 * `size`: 'row' (linha da tabela) ou 'chart' (cabeçalho do gráfico, com "6/8" ao lado).
 */
export default function EntryStatusBar({ status, size = 'row' }) {
  const ref = useRef(null);
  const popRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);

  const hide = useCallback(() => { setOpen(false); setPos(null); }, []);
  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener('scroll', hide, true);
    window.addEventListener('pointerdown', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('pointerdown', hide);
    };
  }, [open, hide]);
  // Abaixo da barra; sem espaço, acima. Sempre dentro da janela.
  useLayoutEffect(() => {
    if (!open || !ref.current || !popRef.current) return;
    const b = ref.current.getBoundingClientRect();
    const p = popRef.current.getBoundingClientRect();
    const below = b.bottom + GAP;
    const top = below + p.height <= window.innerHeight - GAP ? below : Math.max(GAP, b.top - GAP - p.height);
    const left = Math.max(GAP, Math.min(b.left, window.innerWidth - p.width - GAP));
    setPos((cur) => (cur?.top === top && cur?.left === left ? cur : { top, left }));
  }, [open, status]);

  if (!status?.total) return null;
  const { segments, main } = entryStatusColors(status);
  const chart = size === 'chart';
  return (
    <>
      <span
        ref={ref}
        role="img"
        aria-label={`${status.symbol}: ${status.met} de ${status.total} critérios de entrada`}
        className={`inline-flex items-center cursor-help ${chart ? 'gap-1.5 px-1 py-1' : 'relative w-full max-w-[90px] -mt-0.5 py-px before:absolute before:inset-x-0 before:-inset-y-1'}`}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={hide}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
      >
        <span className={`flex gap-px ${chart ? 'w-32 h-2' : 'w-full h-[3px]'}`}>
          {segments.map((color, i) => (
            <span
              key={i}
              className="flex-1 first:rounded-l-full last:rounded-r-full"
              style={{ background: color ?? 'rgba(148,163,184,0.25)' }}
            />
          ))}
        </span>
        {chart && <span className="font-mono text-[10px] font-bold" style={{ color: main }}>{status.met}/{status.total}</span>}
      </span>
      {open && createPortal(
        <div
          ref={popRef}
          role="tooltip"
          className="pointer-events-none fixed rounded px-2.5 py-2 bg-[#0d1117] border border-white/10 text-[#c9d1d9] text-xs leading-snug shadow-2xl"
          style={{
            top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden',
            zIndex: 99999, width: 320, maxWidth: 'calc(100vw - 16px)',
          }}
        >
          <StatusDetails status={status} />
        </div>,
        document.body,
      )}
    </>
  );
}
