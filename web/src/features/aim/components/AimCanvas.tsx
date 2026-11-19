import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';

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

/** Campo sem moldura: ocupa todo o espaço disponível abaixo do HUD. */
export function AimCanvas({ canvasRef, playing, onPointerDown, onPointerMove, onPointerLeave, onPointerUp, children, label }: AimCanvasProps) {
  return (
    <div className="relative min-h-0 w-full flex-1 bg-transparent">
      <canvas ref={canvasRef} role="img" aria-label={label}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave} onPointerUp={onPointerUp}
        onPointerCancel={onPointerLeave} onLostPointerCapture={onPointerUp}
        className={`absolute inset-0 block h-full w-full touch-none select-none ${playing ? 'cursor-none' : 'cursor-default'}`}
      />
      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">{children}</div>
    </div>
  );
}
