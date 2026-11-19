import { useCallback, useEffect, useRef, useState } from 'react';
import type { AimEvent } from '../domain/engine';

const MUTE_KEY = 'm7:aim:muted';

/** Efeitos locais sintetizados: um contexto e um master gain, sem arquivos. */
export function useAimSound() {
  const [muted, setMuted] = useState(() => {
    try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
  });
  const mutedRef = useRef(muted);
  const contextRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<GainNode | null>(null);
  const seenRef = useRef(new WeakSet<AimEvent>());

  const unlock = useCallback(() => {
    try {
      if (!contextRef.current) {
        const context = new AudioContext();
        const master = context.createGain();
        master.gain.value = mutedRef.current ? 0 : .32;
        master.connect(context.destination);
        contextRef.current = context;
        masterRef.current = master;
      }
      if (contextRef.current.state === 'suspended') void contextRef.current.resume().catch(() => {});
    } catch { /* WebAudio indisponível não bloqueia o treino. */ }
  }, []);

  const toggleMuted = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    try { localStorage.setItem(MUTE_KEY, mutedRef.current ? '1' : '0'); } catch { /* sessão sem storage */ }
    unlock();
    const context = contextRef.current;
    if (context && masterRef.current) {
      masterRef.current.gain.cancelScheduledValues(context.currentTime);
      masterRef.current.gain.setTargetAtTime(mutedRef.current ? 0 : .32, context.currentTime, .008);
    }
  }, [unlock]);

  const processEvents = useCallback((events: AimEvent[], now: number) => {
    const context = contextRef.current;
    const master = masterRef.current;
    const tone = (hz: number, duration: number, type: OscillatorType, delay = 0, level = .3, endHz?: number) => {
      if (!context || !master) return;
      const at = context.currentTime + delay;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(hz, at);
      if (endHz !== undefined) oscillator.frequency.exponentialRampToValueAtTime(endHz, at + duration);
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(level, at + .004);
      gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
      oscillator.connect(gain); gain.connect(master);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(at); oscillator.stop(at + duration + .005);
    };
    for (const event of events) {
      if (seenRef.current.has(event)) continue;
      seenRef.current.add(event);
      if (mutedRef.current || context?.state !== 'running' || now - event.at > 250) continue;
      if (event.kind === 'hit') {
        tone(660, .06, 'sine');
      } else if (event.kind === 'miss' || event.kind === 'expire') {
        tone(330, .07, 'triangle', 0, .12, 180);
      } else if (event.kind === 'level') {
        [523.25, 659.25, 783.99].forEach((hz, i) => tone(hz, .055, 'sine', i * .045, .18));
      }
    }
  }, []);

  useEffect(() => () => {
    const context = contextRef.current;
    contextRef.current = null;
    masterRef.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }, []);

  return { muted, toggleMuted, unlock, processEvents };
}
