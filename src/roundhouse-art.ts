import { sceneColor } from './scene-theme';
import type { StageDef } from './data/maps';
import { visibleArt, type ViewBounds } from './art-visibility';
import type { MapEntityState } from './types/map-entity';
import { yards } from './data/roundhouse';
import { trainCars } from './data/roundhouse-train';
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Car = (typeof trainCars)[keyof typeof trainCars];
function carTransform(corners: [number, number][], car: Car) {
  const [[x, y], [nextX, nextY]] = corners;
  const width = car.hull[1][0] - car.hull[0][0];
  return { x, y, a: (nextX - x) / width, b: (nextY - y) / width };
}
function railRadii(stage: StageDef, yardY: number) {
  const shape = stage.entities?.find(
    (e) => e.position.y === yardY && e.shape.type === 'polyline' && e.shape.trainCar
  )?.shape;
  if (shape?.type !== 'polyline' || !shape.trainCar) return [12.25, 16.6];
  // Saved maps carry their original wheel positions in the collision hull.
  const car = trainCars[shape.trainCar];
  const { x, y, a, b } = carTransform(shape.points, car);
  const dx = car.axleX + car.wheelbase / 2 - car.hull[0][0];
  const radius = (dy: number) => Math.hypot(x + a * dx - b * dy, y + b * dx + a * dy);
  const centerY = car.axleY - car.hull[0][1];
  return [radius(centerY - car.gauge / 2), radius(centerY + car.gauge / 2)].sort((l, r) => l - r);
}
function circle(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}
const sleeperColors = ['#62513a', '#4c4030'];
const sleeperPaths = new WeakMap<StageDef, { inner: number; outer: number; paths: Path2D[] }[]>();

function drawSleepers(ctx: Ctx, stage: StageDef, index: number, x: number, y: number, inner: number, outer: number) {
  const left = inner - 0.55,
    right = outer + 0.55;
  if (typeof Path2D === 'undefined') {
    for (let i = 0; i < 100; i++) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((i * Math.PI * 2) / 100);
      ctx.fillStyle = sceneColor(sleeperColors[i % 2]);
      ctx.fillRect(left, -0.12, right - left, 0.24);
      ctx.restore();
    }
    return;
  }
  let byYard = sleeperPaths.get(stage);
  if (!byYard) {
    byYard = [];
    sleeperPaths.set(stage, byYard);
  }
  let cached = byYard[index];
  if (!cached || cached.inner !== inner || cached.outer !== outer) {
    const paths = sleeperColors.map(() => new Path2D());
    for (let i = 0; i < 100; i++) {
      const angle = (i * Math.PI * 2) / 100,
        a = Math.cos(angle),
        b = Math.sin(angle),
        path = paths[i % 2];
      path.moveTo(x + a * left + b * 0.12, y + b * left - a * 0.12);
      path.lineTo(x + a * right + b * 0.12, y + b * right - a * 0.12);
      path.lineTo(x + a * right - b * 0.12, y + b * right + a * 0.12);
      path.lineTo(x + a * left - b * 0.12, y + b * left + a * 0.12);
      path.closePath();
    }
    cached = byYard[index] = { inner, outer, paths };
  }
  cached.paths.forEach((path, color) => {
    ctx.fillStyle = sceneColor(sleeperColors[color]);
    ctx.fill(path);
  });
}

export function drawRoundhouseArt(ctx: Ctx, stage: StageDef, view?: ViewBounds) {
  ctx.save();
  ctx.fillStyle = sceneColor('#172724');
  ctx.fillRect(20, -3, 8, 15);
  ctx.fillRect(21.8, 44, 4.4, 12);
  const outlet = stage.art?.contours[0];
  if (outlet?.length) {
    ctx.beginPath();
    ctx.moveTo(...outlet[0]);
    for (let i = 1; i < outlet.length; i++) ctx.lineTo(...outlet[i]);
    ctx.closePath();
    ctx.fill();
  } else ctx.fillRect(21.8, 88, 4.4, 15);
  for (const [index, yard] of yards.entries()) {
    const { x, y, color } = yard;
    const [inner, outer] = railRadii(stage, y);
    const radius = Math.max(20, outer + 0.6);
    if (
      view &&
      (x + radius < view.left || x - radius > view.right || y + radius < view.top || y - radius > view.bottom)
    )
      continue;
    const surface = ctx.createRadialGradient(x, y, 10, x, y, 19);
    surface.addColorStop(0, sceneColor('#28322c'));
    surface.addColorStop(0.5, sceneColor('#142520'));
    surface.addColorStop(1, sceneColor('#080e13'));
    circle(ctx, x, y, 18.6);
    ctx.fillStyle = surface;
    ctx.fill();
    drawSleepers(ctx, stage, index, x, y, inner, outer);
    for (const r of [inner, outer]) {
      circle(ctx, x, y, r);
      ctx.strokeStyle = sceneColor('#0a0c0b');
      ctx.lineWidth = 0.62;
      ctx.stroke();
      ctx.strokeStyle = sceneColor('#caa16b');
      ctx.lineWidth = 0.2;
      ctx.stroke();
      circle(ctx, x, y, r + 0.16);
      ctx.strokeStyle = sceneColor('#ffe3a2');
      ctx.lineWidth = 0.045;
      ctx.stroke();
    }
    circle(ctx, x, y, 10.8);
    const hub = ctx.createRadialGradient(x - 3, y - 4, 1, x, y, 11);
    hub.addColorStop(0, sceneColor('#31443e'));
    hub.addColorStop(1, sceneColor('#101b1a'));
    ctx.fillStyle = hub;
    ctx.fill();
    ctx.strokeStyle = sceneColor(color);
    ctx.lineWidth = 0.15;
    ctx.stroke();
    circle(ctx, x, y, 9.7);
    ctx.strokeStyle = sceneColor('#a887504f');
    ctx.lineWidth = 0.1;
    ctx.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      circle(ctx, x + 10.2 * Math.cos(a), y + 10.2 * Math.sin(a), 0.13);
      ctx.fillStyle = sceneColor('#dcc69e');
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = sceneColor('#ead5ad');
    ctx.font = 'bold 1.25px system-ui';
    ctx.fillText(index ? 'SOUTH DEPOT' : 'NORTH DEPOT', x, y - 1);
    ctx.fillStyle = sceneColor(color);
    ctx.font = '0.8px system-ui';
    ctx.fillText(index ? 'TRAIN ↻  /  WIND ↺' : 'TRAIN ↺  /  WIND ↻', x, y + 0.8);
    ctx.font = 'bold 3px system-ui';
    ctx.fillText(index ? '↷' : '↶', x, y + 4.4);
    // Signals mark the actual outlet rather than a decorative dead end.
    const signalY = index === 1 ? (outlet?.[1]?.[1] ?? y + 18) : y + 18;
    for (const side of [-1, 1]) {
      ctx.fillStyle = sceneColor('#566460');
      ctx.fillRect(x + side * 3 - 0.12, signalY, 0.24, 2);
      circle(ctx, x + side * 3, signalY, 0.3);
      ctx.fillStyle = sceneColor(color);
      ctx.fill();
    }
  }
  ctx.textAlign = 'center';
  ctx.font = 'bold 1.6px system-ui';
  ctx.fillStyle = sceneColor('#f4d798');
  ctx.fillText('회전 차고지', 24, 0);
  ctx.font = '0.7px system-ui';
  ctx.fillStyle = sceneColor('#89d5bd');
  ctx.fillText('ROUNDHOUSE RUSH', 24, 1.6);
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 8; col++) {
      ctx.fillStyle = sceneColor((row + col) % 2 ? '#13231f' : '#f4e5c2');
      ctx.fillRect(21.8 + col * 0.55, 98 + row * 0.55, 0.55, 0.55);
    }
  ctx.restore();
}
export function drawRoundhouseTrains(ctx: CanvasRenderingContext2D, entities: MapEntityState[], view?: ViewBounds) {
  const atlas = globalThis.document?.getElementById?.('roundhouse-train') as HTMLImageElement | null | undefined;
  for (const entity of entities) {
    if (!visibleArt(entity, view)) continue;
    if (entity.shape.type !== 'polyline' || !entity.shape.solid || !entity.shape.hidden) continue;
    const corners = entity.shape.points;
    if (entity.shape.trainCar) {
      const car = trainCars[entity.shape.trainCar];
      ctx.save();
      ctx.translate(entity.x, entity.y);
      ctx.rotate(entity.angle);
      if (atlas?.complete && atlas.naturalWidth) {
        const { x, y, a, b } = carTransform(corners, car);
        ctx.transform(a, b, -b, a, x, y);
        ctx.drawImage(
          atlas,
          0,
          car.row,
          atlas.naturalWidth,
          car.rowHeight,
          -car.hull[0][0],
          -car.hull[0][1],
          car.width,
          car.height
        );
      } else {
        ctx.fillStyle = sceneColor('#847356');
        ctx.beginPath();
        ctx.moveTo(...corners[0]);
        for (const point of corners.slice(1)) ctx.lineTo(...point);
        ctx.fill();
      }
      ctx.restore();
      continue;
    }
    // Locally saved layouts can still contain the original, wider rectangular carriages.
    const phase = Math.atan2(corners[0][1] + corners[2][1], corners[0][0] + corners[2][0]);
    const car = Math.round(Math.abs(phase) / 0.48);
    const accent = entity.shape.color ?? '#65efcf';
    ctx.save();
    ctx.translate(entity.x, entity.y);
    ctx.rotate(entity.angle + phase);
    ctx.translate(14.7, 0);
    ctx.scale(1, entity.y < 50 ? -1 : 1);

    const panel = (
      x: number,
      y: number,
      width: number,
      height: number,
      radius: number,
      fill: string | CanvasGradient,
      edge = '#cba976'
    ) => {
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, radius);
      ctx.fillStyle = typeof fill === 'string' ? sceneColor(fill) : fill;
      ctx.fill();
      ctx.strokeStyle = sceneColor(edge);
      ctx.lineWidth = 0.09;
      ctx.stroke();
    };
    // Couplers bridge the small gap between cars. Wheels and pilot use the full collision width.
    panel(-0.18, -3.5, 0.36, 7, 0.1, '#71817e', '#d7bd82');
    panel(-2.4, -3, 4.8, 6, 0.22, '#0b151a', '#e8c188');
    for (const side of [-1, 1]) {
      for (const y of [-2.15, 0, 2.15]) {
        panel(side * 2.1 - 0.26, y - 0.55, 0.52, 1.1, 0.18, '#677b80', '#d7e6d8');
        panel(side * 2.1 - 0.11, y - 0.22, 0.22, 0.44, 0.1, '#192b32', '#acc3bd');
      }
      ctx.strokeStyle = sceneColor('#e4bb72');
      ctx.lineWidth = 0.12;
      ctx.beginPath();
      ctx.moveTo(side * 2.1, -2.15);
      ctx.lineTo(side * 2.1, 2.15);
      ctx.stroke();
    }
    const roof = ctx.createLinearGradient(-1.8, 0, 1.8, 0);
    roof.addColorStop(0, sceneColor('#162d32'));
    roof.addColorStop(0.22, sceneColor(accent));
    roof.addColorStop(0.42, sceneColor('#446466'));
    roof.addColorStop(1, sceneColor('#10242a'));
    panel(-1.8, -2.75, 3.6, 5.5, 0.38, roof, '#f0cb83');
    if (car === 0) {
      // Steam engine from above: rear cab, long boiler, smokestack, headlamps, cowcatcher.
      panel(-1.65, -2.65, 3.3, 1.65, 0.24, '#263e47', '#ffd38e');
      panel(-1.36, -2.35, 2.72, 0.86, 0.16, '#93deed', '#d7faff');
      ctx.fillStyle = sceneColor('#446a78');
      ctx.fillRect(-0.09, -2.35, 0.18, 0.86);
      const boiler = ctx.createLinearGradient(-1.25, 0, 1.25, 0);
      boiler.addColorStop(0, sceneColor('#142830'));
      boiler.addColorStop(0.38, sceneColor('#6d9193'));
      boiler.addColorStop(0.7, sceneColor('#344f57'));
      boiler.addColorStop(1, sceneColor('#101f28'));
      panel(-1.22, -1.05, 2.44, 3.46, 0.95, boiler, '#d9b676');
      for (const y of [-0.65, 0.28, 1.25, 2.08]) {
        ctx.strokeStyle = sceneColor('#cba96a');
        ctx.lineWidth = 0.12;
        ctx.beginPath();
        ctx.moveTo(-1.13, y);
        ctx.lineTo(1.13, y);
        ctx.stroke();
      }
      circle(ctx, 0, 1.48, 0.66);
      ctx.fillStyle = sceneColor('#a9864a');
      ctx.fill();
      circle(ctx, 0, 1.48, 0.44);
      ctx.fillStyle = sceneColor('#202a30');
      ctx.fill();
      circle(ctx, 0, 1.48, 0.22);
      ctx.fillStyle = sceneColor('#303f43');
      ctx.fill();
      // Wedge-shaped nose stays inside the engine's physical collision rectangle.
      ctx.beginPath();
      ctx.moveTo(-2.38, 2.48);
      ctx.lineTo(2.38, 2.48);
      ctx.lineTo(1.12, 2.96);
      ctx.lineTo(-1.12, 2.96);
      ctx.closePath();
      ctx.fillStyle = sceneColor('#c99545');
      ctx.fill();
      ctx.strokeStyle = sceneColor('#ffe4a4');
      ctx.stroke();
      for (const x of [-1.55, 1.55]) {
        circle(ctx, x, 2.31, 0.31);
        ctx.fillStyle = sceneColor('#fff2bc');
        ctx.fill();
        circle(ctx, x, 2.31, 0.47);
        ctx.strokeStyle = sceneColor('#ffdb81');
        ctx.stroke();
      }
    } else if (car === 1) {
      // Passenger coach: long roof, repeated window bays, and a centre skylight.
      panel(-1.57, -2.5, 3.14, 5, 0.22, '#1a3038', '#d5ad6f');
      for (const y of [-1.84, -0.62, 0.62, 1.84]) {
        panel(-1.36, y - 0.4, 2.72, 0.8, 0.12, '#79b8c7', '#d6f2ef');
        ctx.fillStyle = sceneColor('#d6fcfa');
        ctx.fillRect(-0.05, y - 0.36, 0.1, 0.72);
      }
      for (const side of [-1, 1]) {
        ctx.fillStyle = sceneColor('#ffe0a1');
        for (const y of [-1.78, -0.58, 0.62, 1.82]) ctx.fillRect(side * 1.77 - 0.05, y - 0.32, 0.1, 0.64);
      }
    } else {
      // Freight wagon: ribbed metal cover rather than another square pile of circles.
      panel(-1.58, -2.52, 3.16, 5.04, 0.22, '#243740', '#d5ad6f');
      panel(-1.3, -2.25, 2.6, 4.5, 0.14, '#14242b', '#8db9bd');
      for (const y of [-1.85, -1.18, -0.51, 0.16, 0.83, 1.5]) {
        ctx.fillStyle = sceneColor(y > 0 ? '#536a6d' : '#40565a');
        ctx.fillRect(-1.2, y, 2.4, 0.38);
        ctx.fillStyle = sceneColor('#a3bbb3');
        ctx.fillRect(-1.2, y, 2.4, 0.05);
      }
      panel(-0.48, -0.46, 0.96, 0.92, 0.1, '#8eb5b1', '#f1d18a');
    }
    ctx.restore();
  }
}
