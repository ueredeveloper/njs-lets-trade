import { useEffect, useState } from 'react';
import { fetchEntryStatuses } from '../services/api';

const POLL_MS = 60_000;
const EMPTY = {};

/** Critérios de entrada do bot Price action por moeda (barra de status do favorito B).
 *  `symbols` vazio = não busca. Atualiza a cada 60s; erro mantém o que já estava na tela. */
export function useEntryStatuses(symbols) {
  const key = [...symbols].sort().join(',');
  const [state, setState] = useState({ key: '', statuses: EMPTY });
  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    const load = () => fetchEntryStatuses(key.split(','))
      .then((statuses) => { if (!cancelled) setState({ key, statuses }); })
      .catch((err) => console.warn('[useEntryStatuses]', err.message));
    load();
    const id = setInterval(load, POLL_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [key]);
  return key ? state.statuses : EMPTY;
}
