import { useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { AIM_ALTURA_LOGICA, AIM_LARGURA_LOGICA } from '../domain/engine';

interface AimCanvasProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  playing: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLCanvasElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLCanvasElement>) => void;
  onPointerLeave: () => void;
  onPointerUp: () => void;
  children?: ReactNode;
  label: string;
}

/**
 * Campo sem moldura, centralizado abaixo do HUD. O canvas é um letterbox 16:9
 * (1280×720 lógicos) e nunca estica: sobra espaço horizontal ou vertical, as
 * barras ficam vazias. O elemento tem exatamente o tamanho do desenho, então
 * `getBoundingClientRect` no clique continua batendo com o campo.
 */
export function AimCanvas({ canvasRef, playing, onPointerDown, onPointerMove, onPointerLeave, onPointerUp, children, label }: AimCanvasProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const fit = () => {
      const rect = box.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const scale = Math.min(rect.width / AIM_LARGURA_LOGICA, rect.height / AIM_ALTURA_LOGICA);
      const next = {
        w: Math.max(1, Math.min(Math.floor(rect.width), Math.round(AIM_LARGURA_LOGICA * scale))),
        h: Math.max(1, Math.min(Math.floor(rect.height), Math.round(AIM_ALTURA_LOGICA * scale))),
      };
      setSize((previous) => (previous && previous.w === next.w && previous.h === next.h ? previous : next));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={boxRef}
      className={`relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-transparent ${playing ? 'cursor-none' : 'cursor-default'}`}
    >
      <canvas ref={canvasRef} role="img" aria-label={label}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave} onPointerUp={onPointerUp}
        onPointerCancel={onPointerLeave} onLostPointerCapture={onPointerUp}
        style={size ? { width: size.w, height: size.h } : { width: '100%', maxWidth: '100%', aspectRatio: '16 / 9', maxHeight: '100%' }}
        className="block touch-none select-none"
      />
      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">{children}</div>
    </div>
  );
}
