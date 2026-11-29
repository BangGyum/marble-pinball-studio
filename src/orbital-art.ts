import { getSceneTheme, sceneColor, sceneGlow } from './scene-theme';
import type { StageDef } from './data/maps';
import { backgroundCache } from './background-cache';
import { orbitalRings, orbitalTransfers } from './data/orbital-lock';
import { drawEntities } from './draw';
import type { ViewBounds } from './art-visibility';
import type { MapEntityState } from './types/map-entity';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// The elevated walls start outside the core; ground marbles pass through their hidden tips.
function bridgeWallMask(ctx: Context, stage: StageDef) {
  const radius = orbitalRings[2].outer;
  ctx.beginPath();
  ctx.rect(-2, -32, (stage.width ?? 64) + 4, stage.goalY + 68);
  ctx.moveTo(32 + radius, 40);
  ctx.arc(32, 40, radius, 0, Math.PI * 2);
}

export function clipOrbitalBridgeWalls(ctx: Context, stage: StageDef) {
  bridgeWallMask(ctx, stage);
  ctx.clip('evenodd');
}

export function drawOrbitalExitWalls(
  ctx: CanvasRenderingContext2D,
  stage: StageDef,
  entities: MapEntityState[],
  scale: number,
  cached: boolean,
  view?: ViewBounds
) {
  if (!cached || typeof OffscreenCanvas === 'undefined') return entities;
  const fixed = new Set(
    (stage.entities ?? []).filter((e) => e.type === 'static' && (e.props.life ?? -1) <= 0).map((e) => e.shape)
  );
  let count = 0;
  for (const { shape } of entities) {
    if (!fixed.has(shape) || shape.type !== 'polyline' || shape.solid) break;
    count++;
  }
  if (!count) return entities;
  const walls = entities.slice(0, count);
  const points = walls.flatMap((e) => {
    if (e.shape.type !== 'polyline' || e.shape.hidden) return [];
    const cos = Math.cos(e.angle),
      sin = Math.sin(e.angle);
    return e.shape.points.map(([x, y]) => [e.x + cos * x - sin * y, e.y + sin * x + cos * y]);
  });
  if (!points.length) return entities;
  // Bucket padding and strokes with zoom; powers of two preserve the 32px glow boundary.
  const wallScale = 2 ** (Math.floor(Math.log2(scale) * 8) / 8);
  const margin = Math.max(0.5, 16 / wallScale),
    left = Math.min(...points.map(([x]) => x)) - margin,
    top = Math.min(...points.map(([, y]) => y)) - margin;
  const width = Math.max(...points.map(([x]) => x)) + margin - left,
    height = Math.max(...points.map(([, y]) => y)) + margin - top;
  if (view && (left + width < view.left || left > view.right || top + height < view.top || top > view.bottom))
    return entities.slice(count);
  const transform = ctx.getTransform();
  backgroundCache.draw(
    ctx,
    stage,
    'orbital/exit-walls/' + wallScale,
    {
      x: left,
      y: top,
      width,
      height,
      density: Math.min(64, Math.ceil(Math.hypot(transform.a, transform.b) / 8) * 8),
      maxPixels: 2 * 1024 * 1024,
    },
    (target) => {
      target.save();
      drawEntities(target, walls, wallScale, -1, wallScale > 3, undefined, true);
      // Mask the completed rails once, including their glow.
      bridgeWallMask(target, stage);
      target.globalCompositeOperation = 'destination-in';
      target.fillStyle = '#fff';
      target.fill('evenodd');
      target.restore();
    }
  );
  return entities.slice(count);
}

export function orbitalWallsNeedClip(entities: MapEntityState[], scale: number) {
  const radius = orbitalRings[2].outer + 0.5 + (scale >= 32 ? 28 : 2) / scale;
  return entities.some((e) => {
    const s = e.shape;
    if (s.hidden) return false;
    const extent =
      s.type === 'circle'
        ? s.radius
        : s.type === 'box'
          ? Math.hypot(s.width, s.height)
          : Math.max(...s.points.map(([x, y]) => Math.hypot(x, y)));
    return Math.hypot(e.x - 32, e.y - 40) - extent <= radius;
  });
}

export function drawOrbitalArt(
  ctx: Context,
  stage: StageDef,
  layer: 1 | 2 = 1,
  cacheBackground = true,
  mainView = layer === 1
) {
  const paint = layer === 2 ? paintOrbitalBridge : paintOrbitalArt;
  if (!cacheBackground || typeof OffscreenCanvas === 'undefined') {
    paint(ctx, stage);
    return;
  }
  const transform = ctx.getTransform();
  // Ready and running screens share the main textures across zoom and DPR changes.
  const resolution = mainView ? 24 : Math.min(24, Math.max(8, Math.ceil(Math.hypot(transform.a, transform.b) / 8) * 8));
  const width = (stage.width ?? 64) + 4,
    height = stage.goalY + 36;
  let bounds = { x: -2, y: -32, width, height };
  if (layer === 2 && stage.exitBridge) {
    const points = stage.exitBridge.deck;
    const left = Math.max(-2, Math.min(24, Math.min(...points.map(([x]) => x)) - 3)),
      top = Math.max(-32, Math.min(...points.map(([, y]) => y)) - 3);
    const right = Math.min((stage.width ?? 64) + 2, Math.max(56, Math.max(...points.map(([x]) => x)) + 3));
    if (right > left && top < stage.goalY + 4)
      bounds = { x: left, y: top, width: right - left, height: stage.goalY + 4 - top };
  }
  // Two main layers and the minimap bridge must fit together in the shared 24M pixel budget.
  backgroundCache.draw(
    ctx,
    stage,
    'orbital/' + layer,
    { ...bounds, density: resolution, maxPixels: 8 * 1024 * 1024 },
    (target) => paint(target, stage)
  );
}

function paintOrbitalBridge(ctx: Context, stage: StageDef) {
  if (!stage.exitBridge) return;
  const points = stage.exitBridge.deck;
  const deck = () => {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    points.slice(1).forEach((p) => {
      ctx.lineTo(...p);
    });
    ctx.closePath();
  };
  ctx.save();
  // An offset shadow and a shallow fascia separate the overpass from the continuous rings below.
  ctx.save();
  ctx.translate(0.8, 1.1);
  deck();
  const beige = getSceneTheme() === 'beige';
  ctx.fillStyle = beige ? '#7c633e30' : '#02060dd9';
  ctx.shadowColor = beige ? '#654b3126' : '#000b';
  ctx.shadowBlur = beige ? 4 : 12;
  ctx.lineWidth = 0.65;
  ctx.strokeStyle = beige ? '#7c633e20' : '#02060d99';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.save();
  clipOrbitalBridgeWalls(ctx, stage);
  for (const entity of stage.entities ?? []) {
    const shape = entity.shape;
    if (shape.type !== 'polyline' || shape.solid || shape.hidden || shape.collisionLayer !== 2) continue;
    ctx.beginPath();
    ctx.moveTo(...shape.points[0]);
    shape.points.slice(1).forEach((p) => {
      ctx.lineTo(...p);
    });
    for (const [x, y] of shape.points.slice().reverse()) {
      const lift = Math.min(1, Math.max(0, (y - points[0][1]) / 4));
      ctx.lineTo(x + 0.55 * lift, y + 0.7 * lift);
    }
    ctx.closePath();
    ctx.fillStyle = sceneColor('#153544');
    ctx.fill();
    ctx.strokeStyle = sceneColor('#427083');
    ctx.lineWidth = 0.09;
    ctx.stroke();
  }
  ctx.restore();
  deck();
  const surface = ctx.createLinearGradient(30, 0, 34, 0);
  surface.addColorStop(0, sceneColor('#254656'));
  surface.addColorStop(0.18, sceneColor('#163442'));
  surface.addColorStop(0.7, sceneColor('#122b39'));
  surface.addColorStop(1, sceneColor('#203e4d'));
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.save();
  deck();
  ctx.clip();
  // Fade into the core at the open mouth; no luminous crossbar suggests a closed gate.
  const ramp = ctx.createLinearGradient(0, 46.7, 0, 51);
  ramp.addColorStop(0, sceneColor('#12344100'));
  ramp.addColorStop(0.5, sceneColor('#75c9d226'));
  ramp.addColorStop(1, sceneColor('#75c9d200'));
  ctx.fillStyle = ramp;
  ctx.fillRect(30, 46.7, 4, 4.3);
  ctx.strokeStyle = sceneColor('#b5dfed15');
  ctx.lineWidth = 0.04;
  for (let y = 51; y < 89; y += 2) {
    ctx.beginPath();
    ctx.moveTo(27, y);
    ctx.lineTo(48, y);
    ctx.stroke();
  }
  ctx.restore();
  drawOrbitalRims(ctx, stage, 2);
  ctx.strokeStyle = sceneColor('#ffd17a');
  ctx.lineWidth = 0.16;
  ctx.setLineDash([0.55, 0.55]);
  ctx.beginPath();
  ctx.moveTo(32, 50.5);
  ctx.lineTo(32, 70);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 0.17;
  for (const y of [47.7, 49]) {
    ctx.beginPath();
    ctx.moveTo(31.35, y - 0.35);
    ctx.lineTo(32, y + 0.2);
    ctx.lineTo(32.65, y - 0.35);
    ctx.stroke();
  }
  ctx.fillStyle = sceneColor('#d8f8f5');
  ctx.font = '600 0.65px system-ui';
  ctx.textAlign = 'left';
  ctx.fillText('상부 출구', 36, 50.5);
  ctx.strokeStyle = sceneColor('#87b7c3');
  ctx.lineWidth = 0.06;
  ctx.beginPath();
  ctx.moveTo(35.5, 50.3);
  ctx.lineTo(34.7, 50.3);
  ctx.lineTo(34.15, 51);
  ctx.stroke();
  ctx.fillStyle = sceneColor('#79b7b5');
  ctx.fillText('하부 궤도', 38, 60);
  ctx.beginPath();
  ctx.moveTo(37.5, 59.8);
  ctx.lineTo(36.5, 59.8);
  ctx.lineTo(36.2, 56.7);
  ctx.stroke();
  ctx.fillStyle = sceneColor('#d8f8f5');
  ctx.font = '600 0.9px system-ui';
  ctx.fillText('찰나의 직행', 48.5, 74);
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 10; col++) {
      ctx.fillStyle = sceneColor((row + col) % 2 ? '#0a141e' : '#d8fff5');
      ctx.fillRect(27 + col * 0.7, stage.goalY - 1.4 + row * 0.7, 0.7, 0.7);
    }
  ctx.fillStyle = sceneColor('#a9fff2');
  ctx.font = '700 1.1px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText('FINISH', 30.5, 92);
  ctx.restore();
}

function paintOrbitalArt(ctx: Context, stage: StageDef) {
  ctx.save();
  // Steel spokes and mounting brackets sit behind the glass tracks.
  ctx.strokeStyle = sceneColor('#293a55');
  ctx.fillStyle = sceneColor('#101d31');
  ctx.lineWidth = 0.16;
  for (let i = 0; i < 12; i++) {
    ctx.save();
    ctx.translate(32, 40);
    ctx.rotate((i * Math.PI) / 6);
    ctx.beginPath();
    ctx.moveTo(8, -0.12);
    ctx.lineTo(28.7, -0.12);
    ctx.moveTo(8, 0.12);
    ctx.lineTo(28.7, 0.12);
    ctx.stroke();
    for (const x of [8.5, 12.4, 18.5, 22.4, 28.5]) {
      ctx.fillRect(x - 0.45, -0.7, 0.9, 1.4);
      ctx.strokeRect(x - 0.45, -0.7, 0.9, 1.4);
      ctx.beginPath();
      ctx.arc(x, 0, 0.17, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  for (const x of [7, 57]) {
    ctx.strokeRect(x - 0.35, 56, 0.7, 14);
    ctx.beginPath();
    ctx.moveTo(x, 70);
    ctx.lineTo(x < 32 ? 18 : 46, 62);
    ctx.stroke();
  }
  for (const ring of orbitalRings) {
    ctx.beginPath();
    ctx.arc(32, 40, ring.outer, 0, Math.PI * 2);
    if (ring.inner) {
      ctx.moveTo(32 + ring.inner, 40);
      ctx.arc(32, 40, ring.inner, 0, Math.PI * 2, true);
    }
    const fill = ctx.createLinearGradient(4, 12, 60, 68);
    fill.addColorStop(0, sceneColor('#133445'));
    fill.addColorStop(0.35, sceneColor('#091725'));
    fill.addColorStop(0.65, sceneColor('#102c3b'));
    fill.addColorStop(1, sceneColor('#09131e'));
    ctx.fillStyle = fill;
    ctx.fill('evenodd');
    ctx.strokeStyle = sceneColor('#557e9333');
    ctx.lineWidth = 0.07;
    for (const r of [ring.outer - 0.5, ring.outer - 0.9, ring.inner + 0.5]) {
      ctx.beginPath();
      ctx.arc(32, 40, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (ring.inner) {
      const r = (ring.outer + ring.inner) / 2;
      ctx.strokeStyle = sceneColor('#a475ed');
      ctx.lineWidth = 0.24;
      for (const degrees of [35, 135, 220]) {
        ctx.save();
        ctx.translate(32, 40);
        ctx.rotate((degrees * Math.PI) / 180);
        for (const y of [-0.8, 0, 0.8]) {
          ctx.beginPath();
          ctx.moveTo(r - 0.6, y - 0.45);
          ctx.lineTo(r, y + 0.2);
          ctx.lineTo(r + 0.6, y - 0.45);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }
  ctx.fillStyle = sceneColor('#102736');
  for (const points of orbitalTransfers) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    points.slice(1).forEach((p) => {
      ctx.lineTo(...p);
    });
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(26, -20);
  ctx.lineTo(38, -20);
  ctx.lineTo(38, 3);
  ctx.lineTo(36, 7);
  ctx.lineTo(36, 12);
  ctx.lineTo(28, 12);
  ctx.lineTo(28, 7);
  ctx.lineTo(26, 3);
  ctx.closePath();
  ctx.fill();
  drawOrbitalRims(ctx, stage, 1);
  ctx.textAlign = 'center';
  ctx.fillStyle = sceneColor('#a9fff2');
  ctx.font = '700 1.35px system-ui';
  ctx.fillText('START', 32, 1.8);
  ctx.font = '700 1.2px system-ui';
  ctx.fillText('오비탈 락', 11, 7);
  ctx.textAlign = 'left';
  ctx.font = '600 0.9px system-ui';
  ctx.fillStyle = sceneColor('#d8f8f5');
  ctx.fillText('회전 탈출', 48, 17.5);
  ctx.strokeStyle = sceneColor('#d8f8f5');
  ctx.lineWidth = 0.08;
  ctx.beginPath();
  ctx.moveTo(47.5, 17.3);
  ctx.lineTo(46.4, 17.3);
  ctx.lineTo(44.8, 20.2);
  ctx.stroke();
  ctx.strokeStyle = sceneColor('#ffc653');
  ctx.lineWidth = 0.16;
  ctx.setLineDash([0.6, 0.55]);
  ctx.beginPath();
  ctx.moveTo(42.5, 19.7);
  ctx.lineTo(35.3, 33.3);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

export function drawOrbitalRims(ctx: Context, stage: StageDef, layer: 1 | 2) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (layer === 2) clipOrbitalBridgeWalls(ctx, stage);
  ctx.strokeStyle = sceneColor('#72ffe5');
  ctx.shadowColor = sceneColor('#35e6d1');
  ctx.shadowBlur = sceneGlow(9);
  ctx.lineWidth = 0.4;
  for (const entity of stage.entities ?? []) {
    const shape = entity.shape;
    if (shape.type !== 'polyline' || shape.solid || shape.hidden || (shape.collisionLayer ?? 1) !== layer) continue;
    ctx.beginPath();
    ctx.moveTo(...shape.points[0]);
    shape.points.slice(1).forEach((p) => {
      ctx.lineTo(...p);
    });
    ctx.stroke();
  }
  ctx.restore();
}
