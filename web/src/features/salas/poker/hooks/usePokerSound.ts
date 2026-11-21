/**
 * Som da mesa: usa os efeitos já existentes do projeto (`useSound`) e guarda a
 * preferência de mudo no navegador. Botão de som da sala lê/escreve aqui.
 */
import { useCallback, useState } from 'react';
import { useSound } from '../../../../hooks/useSound';

const CHAVE = 'm7.poker.som';

function lerMudo(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(CHAVE) === 'off';
  } catch {
    return false;
  }
}

export function usePokerSound() {
  const { playSound } = useSound();
  const [mudo, setMudo] = useState(lerMudo);

  const alternar = useCallback(() => {
    setMudo((atual) => {
      const proximo = !atual;
      try {
        window.localStorage.setItem(CHAVE, proximo ? 'off' : 'on');
      } catch {
        /* navegador bloqueou storage: vale só nesta sessão */
      }
      return proximo;
    });
  }, []);

  /** `ficha` ao apostar, `vitoria` ao levar o pote, `erro` em recusa. */
  const tocar = useCallback(
    (tipo: 'ficha' | 'vitoria' | 'erro') => {
      if (mudo) return;
      playSound(tipo === 'vitoria' ? 'success' : tipo === 'erro' ? 'error' : 'click');
    },
    [mudo, playSound],
  );

  return { mudo, alternar, tocar };
}
