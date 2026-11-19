/**
 * Pintura da arena de mira em Canvas 2D.
 *
 * Não conhece React: recebe o estado mutável do motor
 * (`features/aim/domain/engine.ts`) e desenha um frame. Quem chama é o loop do
 * `useAimGame`, uma vez por `requestAnimationFrame`.
 *
 * Coordenadas: as mesmas do estado (`state.width`/`state.height`, sempre os
 * 1280×720 lógicos, independentes da janela); o contexto já chega com a
 * transformação de devicePixelRatio aplicada.
 */
import type { AimEvent, AimState, Target } from '../domain/engine';
import { levelOf } from '../domain/engine';
import { aimLevelColor, mixAimColors } from './frames';

const HIT_FADE = 200;
const EVENT_FADE = 680;

export interface AimPointer {
  x: number;
  y: number;
  active: boolean;
  pressed?: boolean;
  trail: Float64Array;
  trailHead: number;
  trailCount: number;
}

const TRAIL_CAPACITY = 16;
const TRAIL_DURATION = 220;

export function createAimPointer(): AimPointer {
  return { x: 0, y: 0, active: false, pressed: false, trail: new Float64Array(TRAIL_CAPACITY * 3), trailHead: 0, trailCount: 0 };
}

/** Um sample por frame; saltos ganham até quatro pontos intermediários no mesmo buffer. */
export function sampleAimPointer(pointer: AimPointer, now: number): void {
  if (!pointer.active) {
    pointer.trailCount = 0;
    return;
  }
  const buffer = pointer.trail;
  const last = ((pointer.trailHead + TRAIL_CAPACITY - 1) % TRAIL_CAPACITY) * 3;
  if (pointer.trailCount && now === buffer[last + 2]) return;
  if (pointer.trailCount && now - buffer[last + 2] > 80) pointer.trailCount = 0;
  const fromX = pointer.trailCount ? buffer[last] : pointer.x;
  const fromY = pointer.trailCount ? buffer[last + 1] : pointer.y;
  const fromAt = pointer.trailCount ? buffer[last + 2] : now;
  const steps = Math.min(4, Math.max(1, Math.ceil(Math.hypot(pointer.x - fromX, pointer.y - fromY) / 32)));
  for (let step = 1; step <= steps; step++) {
    const offset = pointer.trailHead * 3;
    const t = step / steps;
    buffer[offset] = fromX + (pointer.x - fromX) * t;
    buffer[offset + 1] = fromY + (pointer.y - fromY) * t;
    buffer[offset + 2] = fromAt + (now - fromAt) * t;
    pointer.trailHead = (pointer.trailHead + 1) % TRAIL_CAPACITY;
    pointer.trailCount = Math.min(TRAIL_CAPACITY, pointer.trailCount + 1);
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function drawBackground(ctx: CanvasRenderingContext2D, state: AimState): void {
  const { width: w, height: h } = state;
  // O clearRect do frame preserva transparência: fundo oficial vem do Layout.
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  ctx.fillRect(0, 0, w, h);
}

function drawTarget(ctx: CanvasRenderingContext2D, target: Target, now: number, color: string): void {
  const elapsed = now - target.born;
  const remaining = clamp(1 - elapsed / target.life, 0, 1);

  // Anel de aproximação: fecha no corpo do alvo conforme o tempo acaba.
  const ringRadius = target.r * (1 + remaining * 1.4);
  ctx.save();
  ctx.globalAlpha = 0.35 + (1 - remaining) * .5;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(target.x, target.y, ringRadius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();

  if (target.vx || target.vy) {
    const speed = Math.hypot(target.vx, target.vy);
    const tailX = target.x - target.vx / speed * target.r * 2.6;
    const tailY = target.y - target.vy / speed * target.r * 2.6;
    const tail = ctx.createLinearGradient(tailX, tailY, target.x, target.y);
    tail.addColorStop(0, `${color}00`); tail.addColorStop(1, `${color}45`);
    ctx.save(); ctx.strokeStyle = tail; ctx.lineWidth = target.r * 1.2; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(tailX, tailY); ctx.lineTo(target.x, target.y); ctx.stroke(); ctx.restore();
  }
  // Corpo do alvo.
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  const body = ctx.createRadialGradient(
    target.x,
    target.y - target.r * 0.12,
    0,
    target.x,
    target.y,
    target.r,
  );
  body.addColorStop(0, `${color}99`);
  body.addColorStop(0.45, `${color}70`);
  body.addColorStop(0.82, `${color}28`);
  body.addColorStop(1, '#08080e');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(target.x, target.y, target.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.arc(target.x, target.y, Math.max(1, target.r - 4), 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.font = `900 ${Math.max(14, target.r * .85)}px Rajdhani, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = '#000'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 2;
  ctx.fillStyle = '#ffffff'; ctx.fillText(String(target.id), target.x, target.y + 1);
  ctx.restore();
}

function drawHitBurst(ctx: CanvasRenderingContext2D, target: Target, now: number, reduced: boolean, color: string): void {
  if (target.hitAt === undefined || target.hitAt <= 0) return;
  const age = now - target.hitAt;
  if (age < 0 || age > HIT_FADE) return;
  const k = age / HIT_FADE;

  ctx.save();
  if (reduced) {
    ctx.globalAlpha = (1 - k) * .6;
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(target.x, target.y, target.r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.globalAlpha = 1 - k;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  const expansion = 1 - (1 - k) ** 2;
  ctx.arc(target.x, target.y, target.r * (1 + expansion * .65), 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = (1 - k) * 0.8;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(target.x, target.y, target.r * (1 + expansion * .4), 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = color;
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6 + target.id;
    const distance = target.r * (1 + expansion * 1.4);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * (1 - k); ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(target.x + Math.cos(angle) * distance, target.y + Math.sin(angle) * distance);
    ctx.lineTo(target.x + Math.cos(angle) * (distance + 7 * (1 - k)), target.y + Math.sin(angle) * (distance + 7 * (1 - k)));
    ctx.stroke();
  }
  ctx.restore();
}

function drawEvents(ctx: CanvasRenderingContext2D, state: AimState, now: number, reduced: boolean, color: string): void {
  for (const event of state.lastEvents) {
    const age = now - event.at;
    if (age < 0 || age > EVENT_FADE || event.x === undefined || event.y === undefined) continue;
    const k = age / EVENT_FADE;

    if (event.kind === 'hit') {
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.fillStyle = color;
      ctx.font = '900 24px Rajdhani, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`+${event.value ?? 0}`, event.x, event.y - 8 - (reduced ? 0 : k * 24));
      ctx.restore();
      continue;
    }

    if (event.kind === 'miss' || event.kind === 'expire') {
      if (age > 220) continue;
      ctx.save();
      ctx.globalAlpha = (1 - age / 220) * 0.9;
      ctx.strokeStyle = 'rgba(255,86,86,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(event.x - 7, event.y - 7); ctx.lineTo(event.x + 7, event.y + 7);
      ctx.moveTo(event.x + 7, event.y - 7); ctx.lineTo(event.x - 7, event.y + 7);
      ctx.stroke();
      ctx.restore();
      continue;
    }

  }
}

function drawReticle(ctx: CanvasRenderingContext2D, pointer: AimPointer, now: number, reduced: boolean): void {
  if (!pointer.active) return;
  const { x, y } = pointer;

  ctx.save();
  const trail = pointer.trail;
  const oldest = (pointer.trailHead + TRAIL_CAPACITY - pointer.trailCount) % TRAIL_CAPACITY;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Um caminho único e contínuo (dois strokes) em vez de um stroke por segmento:
  // com alpha por segmento apareciam "contas de colar" na cauda.
  if (!reduced && pointer.trailCount > 1) {
    const tailX = trail[oldest * 3];
    const tailY = trail[oldest * 3 + 1];
    const age = clamp(1 - (now - trail[((pointer.trailHead + TRAIL_CAPACITY - 1) % TRAIL_CAPACITY) * 3 + 2]) / TRAIL_DURATION, 0, 1);
    const path = new Path2D();
    path.moveTo(tailX, tailY);
    for (let i = 1; i < pointer.trailCount; i++) {
      const offset = ((oldest + i) % TRAIL_CAPACITY) * 3;
      const next = ((oldest + Math.min(i + 1, pointer.trailCount - 1)) % TRAIL_CAPACITY) * 3;
      const endX = i === pointer.trailCount - 1 ? x : (trail[offset] + trail[next]) / 2;
      const endY = i === pointer.trailCount - 1 ? y : (trail[offset + 1] + trail[next + 1]) / 2;
      path.quadraticCurveTo(trail[offset], trail[offset + 1], endX, endY);
    }
    const grad = ctx.createLinearGradient(tailX, tailY, x, y);
    grad.addColorStop(0, 'rgba(56,232,255,0)');
    grad.addColorStop(0.55, 'rgba(56,232,255,0.34)');
    grad.addColorStop(1, 'rgba(56,232,255,0.78)');
    ctx.globalAlpha = 0.55 + 0.45 * age;
    ctx.strokeStyle = grad;
    ctx.lineWidth = 7;
    ctx.stroke(path);
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = 'rgba(205,250,255,0.5)';
    ctx.stroke(path);
  }
  // O retículo permanece exatamente no ponteiro, independente da suavização da cauda.
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, 1.7, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

const PIXEL_GLYPHS: Record<string, string[]> = {
  L: ['10000','10000','10000','10000','10000','10000','11111'],
  E: ['11111','10000','10000','11110','10000','10000','11111'],
  V: ['10001','10001','10001','10001','10001','01010','00100'],
  '0': ['01110','10001','10011','10101','11001','10001','01110'],
  '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00010','00100','01000','11111'],
  '3': ['11110','00001','00001','01110','00001','00001','11110'],
  '4': ['00010','00110','01010','10010','11111','00010','00010'],
  '5': ['11111','10000','10000','11110','00001','00001','11110'],
  '6': ['01110','10000','10000','11110','10001','10001','01110'],
  '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'],
  '9': ['01110','10001','10001','01111','00001','00001','01110'],
};

function drawLevelBanner(ctx: CanvasRenderingContext2D, state: AimState, now: number, reduced: boolean, color: string, event?: AimEvent): void {
  if (!event?.level) return;
  const age = now - event.at;
  if (age < 0 || age >= 700) return;
  const text = `LEVEL ${event.level}`;
  const pixel = Math.max(2, Math.min(7, Math.floor((state.width - 32) / (text.length * 7))));
  const width = (text.length * 7 - 2) * pixel;
  ctx.save();
  ctx.globalAlpha = Math.min(1, age / 100, (700 - age) / 200) * .9;
  ctx.translate(state.width / 2, state.height / 2 + (reduced ? 0 : 6 * (1 - Math.min(1, age / 120))));
  if (!reduced) { const scale = .97 + .03 * Math.min(1, age / 120); ctx.scale(scale, scale); }
  ctx.fillStyle = color;
  ctx.shadowColor = color; ctx.shadowBlur = 6;
  for (let index = 0; index < text.length; index++) {
    const glyph = PIXEL_GLYPHS[text[index]];
    if (!glyph) continue;
    for (let y = 0; y < glyph.length; y++) {
      for (let x = 0; x < glyph[y].length; x++) {
        if (glyph[y][x] === '1') ctx.fillRect(-width / 2 + (index * 7 + x) * pixel, -3.5 * pixel + y * pixel, pixel, pixel);
      }
    }
  }
  ctx.restore();
}

/** Efeitos só no campo: nunca transforma o body, header, HUD ou cursor. */
export function drawAimScene(
  ctx: CanvasRenderingContext2D,
  state: AimState,
  now: number,
  pointer: AimPointer | null,
): void {
  ctx.clearRect(0, 0, state.width, state.height);
  drawBackground(ctx, state);
  let error: AimEvent | undefined;
  let levelEvent: AimEvent | undefined;
  for (let i = state.lastEvents.length - 1; i >= 0 && (!error || !levelEvent); i--) {
    const event = state.lastEvents[i];
    if (!error && (event.kind === 'miss' || event.kind === 'expire')) error = event;
    if (!levelEvent && event.kind === 'level') levelEvent = event;
  }
  const errorAge = error ? now - error.at : Infinity;
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const color = levelEvent?.level && now - levelEvent.at < 300
    ? mixAimColors(aimLevelColor(levelEvent.level - 1), aimLevelColor(levelEvent.level), (now - levelEvent.at) / 300)
    : aimLevelColor(levelOf(state));
  ctx.save();
  if (!reduced && errorAge >= 0 && errorAge < 140) {
    const decay = 1 - errorAge / 140;
    ctx.translate(Math.sin(errorAge * .12) * 3 * decay, Math.cos(errorAge * .10) * 3 * decay);
  }

  for (const target of state.targets) {
    if (target.hitAt === undefined) drawTarget(ctx, target, now, color);
  }
  for (const target of state.targets) {
    if (target.hitAt !== undefined) drawHitBurst(ctx, target, now, reduced, color);
  }

  drawEvents(ctx, state, now, reduced, color);
  ctx.restore();
  if (errorAge >= 0 && errorAge < 120) {
    ctx.save();
    ctx.globalAlpha = .12 * (1 - errorAge / 120);
    const w = state.width, h = state.height, edge = Math.min(12, w / 2, h / 2);
    for (const [x0, y0, x1, y1, x, y, width, height] of [
      [0, 0, edge, 0, 0, 0, edge, h], [w, 0, w - edge, 0, w - edge, 0, edge, h],
      [0, 0, 0, edge, 0, 0, w, edge], [0, h, 0, h - edge, 0, h - edge, w, edge],
    ]) {
      const flash = ctx.createLinearGradient(x0, y0, x1, y1);
      flash.addColorStop(0, '#ff354f'); flash.addColorStop(1, '#ff354f00');
      ctx.fillStyle = flash; ctx.fillRect(x, y, width, height);
    }
    ctx.restore();
  }
  drawLevelBanner(ctx, state, now, reduced, color, levelEvent);
  if (pointer) drawReticle(ctx, pointer, now, reduced);
}
