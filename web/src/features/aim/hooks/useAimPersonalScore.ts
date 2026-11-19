import { useSyncExternalStore } from 'react';
import type { ApiAimSubmitResult } from '../../../lib/api';

// Só respostas confirmadas nesta sessão. Não substitui consulta histórica da API.
const confirmed = new Map<string, ApiAimSubmitResult>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function rememberAimScore(userId: string, result: ApiAimSubmitResult): void {
  if (!result.ok || !result.row) return;
  confirmed.set(userId, result);
  listeners.forEach((listener) => listener());
}

/** Preserva a própria linha confirmada ao voltar do treino para a vitrine. */
export function useAimPersonalScore(userId?: string) {
  return useSyncExternalStore(subscribe, () => userId ? confirmed.get(userId) ?? null : null, () => null);
}
