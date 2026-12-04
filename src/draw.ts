import { pinColor, sceneColor, sceneGlow } from './scene-theme';
import { BARREL_LENGTH } from './marble-launcher';
import { drawLauncher } from './launcher-art';
import { drawPersonalSpring } from './personal-spring-art';
import type { MapEntityState } from './types/map-entity';
type ViewBounds = { left: number; right: number; top: number; bottom: number };
const railPaths = new WeakMap<[number, number][], { path: Path2D; bounds: ViewBounds; length: number }>();

function railPath(points: [number, number][]) {
  const cached = railPaths.get(points);
  if (cached && cached.length === points.length) return cached;
  const [x, y] = points[0];
  const path = new Path2D();
  path.moveTo(x, y);
  const bounds = { left: x, right: x, top: y, bottom: y };
  for (let i = 1; i < points.length; i++) {
    const [px, py] = points[i];
    path.lineTo(px, py);
    bounds.left = Math.min(bounds.left, px);
    bounds.right = Math.max(bounds.right, px);
    bounds.top = Math.min(bounds.top, py);
    bounds.bottom = Math.max(bounds.bottom, py);
  }
  const rail = { path, bounds, length: points.length };
  railPaths.set(points, rail);
  return rail;
}

function strokeRailHalo(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  scale: number,
  path?: Path2D
) {
  ctx.save();
  ctx.globalAlpha *= 0.18;
  ctx.lineWidth += sceneGlow(4) / scale;
  if (path) ctx.stroke(path);
  else ctx.stroke();
  ctx.restore();
}

export function drawEntities(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  entities: MapEntityState[],
  scale: number,
  selected = -1,
  glow: boolean | 'rail-outline' = true,
  view?: ViewBounds,
  glass = false,
  customDevices = false
) {
  // Small distant geometry keeps its bright edges without per-frame shadow filters.
  const outlined = glow === 'rail-outline' && scale >= 32;
  glow = !!glow && scale >= 32;
  const plainCircles = !glow && !glass;
  if (plainCircles) {
    ctx.save();
    ctx.shadowBlur = 0;
  }
  entities.forEach((e, i) => {
    const shape = e.shape;
    if (shape.hidden && i !== selected) return;
    // A map overlay can supply the complete spring/boost skin, including at minimap scale.
    if (customDevices && shape.type === 'box' && (shape.spring || shape.boostSpeed !== undefined) && i !== selected)
      return;
    if (plainCircles && shape.type === 'circle' && !shape.launcher && i !== selected) {
      const r = shape.radius + 16 / scale;
      if (view && (e.x + r < view.left || e.x - r > view.right || e.y + r < view.top || e.y - r > view.bottom)) return;
      ctx.fillStyle = pinColor(shape.color ?? '#59eada');
      ctx.beginPath();
      ctx.arc(e.x, e.y, shape.radius, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    let bounds: ViewBounds | undefined;
    if (view) {
      // Conservative viewport in the entity's local coordinates, including the glow.
      const cos = Math.cos(e.angle),
        sin = Math.sin(e.angle);
      const x = (view.left + view.right) / 2 - e.x;
      const y = (view.top + view.bottom) / 2 - e.y;
      const halfWidth = (view.right - view.left) / 2;
      const halfHeight = (view.bottom - view.top) / 2;
      const extentX = Math.abs(cos) * halfWidth + Math.abs(sin) * halfHeight + 16 / scale;
      const extentY = Math.abs(sin) * halfWidth + Math.abs(cos) * halfHeight + 16 / scale;
      const localX = cos * x + sin * y,
        localY = -sin * x + cos * y;
      bounds = { left: localX - extentX, right: localX + extentX, top: localY - extentY, bottom: localY + extentY };
      if (shape.type !== 'polyline') {
        const radius =
          shape.type === 'circle'
            ? shape.launcher
              ? BARREL_LENGTH + 0.7
              : shape.radius
            : Math.hypot(
                shape.width,
                shape.spring?.personal
                  ? Math.hypot(e.x - shape.spring.personal.x, e.y - shape.spring.personal.y) + 0.7
                  : shape.height
              );
        if (bounds.left > radius || bounds.right < -radius || bounds.top > radius || bounds.bottom < -radius) return;
      }
    }
    let path: Path2D | undefined;
    if (
      shape.type === 'polyline' &&
      !shape.gondola &&
      !glass &&
      shape.points.length >= 8 &&
      typeof Path2D !== 'undefined'
    ) {
      const rail = railPath(shape.points);
      const { left, right, top, bottom } = rail.bounds;
      if (bounds && (right < bounds.left || left > bounds.right || bottom < bounds.top || top > bounds.bottom)) return;
      // Partially visible rails retain segment clipping, including its limit on the glow area.
      if (!bounds || (left >= bounds.left && right <= bounds.right && top >= bounds.top && bottom <= bounds.bottom))
        path = rail.path;
    }
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.rotate(e.angle);
    const color = i === selected ? '#ffffff' : (shape.color ?? (shape.type === 'polyline' ? '#b5edeb' : '#59eada'));
    ctx.fillStyle = shape.type === 'circle' && !shape.launcher ? pinColor(color) : sceneColor(color);
    ctx.strokeStyle = sceneColor(color);
    ctx.lineWidth = (i === selected ? 3 : 1.6) / scale;
    ctx.shadowColor = sceneColor(color);
    const railHalo = outlined && shape.type === 'polyline' && !shape.gondola && !glass;
    ctx.shadowBlur = sceneGlow(glow && !railHalo ? (shape.type === 'polyline' ? 7 : 13) : 0);
    if (shape.type === 'box') {
      ctx.rotate(shape.rotation);
      if (shape.spring) {
        if (shape.spring.personal) {
          const base = shape.spring.personal,
            extension = Math.max(
              0,
              (e.x - base.x) * Math.cos(shape.spring.direction) + (e.y - base.y) * Math.sin(shape.spring.direction)
            );
          drawPersonalSpring(ctx, shape.width, shape.height, extension, scale, color);
          ctx.restore();
          return;
        }
        ctx.shadowBlur = sceneGlow(glow ? 8 : 0);
        const springMetal = ctx.createLinearGradient(0, -shape.height, 0, shape.height);
        springMetal.addColorStop(0, sceneColor('#448596'));
        springMetal.addColorStop(0.4, sceneColor('#17313c'));
        springMetal.addColorStop(1, sceneColor('#0b1a24'));
        ctx.fillStyle = springMetal;
        ctx.fillRect(-shape.width, -shape.height, shape.width * 2, shape.height * 2);
        ctx.strokeStyle = sceneColor(color);
        ctx.lineWidth = 0.08 + 1 / scale;
        ctx.strokeRect(-shape.width, -shape.height, shape.width * 2, shape.height * 2);
        ctx.fillStyle = sceneColor(color);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '600 ' + Math.max(0.28, 10 / scale) + 'px sans-serif';
        ctx.fillText('SPACE', 0, 0);
        ctx.rotate(shape.spring.direction - e.angle - shape.rotation);
        ctx.beginPath();
        ctx.moveTo(0.9, -0.24);
        ctx.lineTo(1.25, 0);
        ctx.lineTo(0.9, 0.24);
        ctx.stroke();
        ctx.restore();
        return;
      }
      if (shape.boostSpeed !== undefined) {
        ctx.fillStyle = sceneColor('#251c0ddd');
        ctx.fillRect(-shape.width, -shape.height, shape.width * 2, shape.height * 2);
        ctx.strokeStyle = sceneColor(color);
        ctx.lineWidth = 0.08 + 1 / scale;
        ctx.strokeRect(-shape.width, -shape.height, shape.width * 2, shape.height * 2);
        ctx.fillStyle = sceneColor(color);
        for (const offset of [-0.55, 0, 0.55]) {
          const x = offset * shape.width,
            w = shape.width * 0.22,
            h = shape.height * 0.62;
          ctx.beginPath();
          ctx.moveTo(x - w, -h);
          ctx.lineTo(x, -h);
          ctx.lineTo(x + w, 0);
          ctx.lineTo(x, h);
          ctx.lineTo(x - w, h);
          ctx.lineTo(x, 0);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        return;
      }
      ctx.fillRect(-shape.width, -shape.height, shape.width * 2, shape.height * 2);
      if (glass) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = sceneColor('#f4e7ff');
        ctx.lineWidth = 1 / scale;
        ctx.strokeRect(-shape.width, -shape.height, shape.width * 2, shape.height * 2);
        ctx.fillStyle = sceneColor('#080e2540');
        ctx.fillRect(-shape.width + 0.12, 0, Math.max(0, shape.width * 2 - 0.24), shape.height);
        if (shape.width > 1) {
          ctx.beginPath();
          ctx.arc(0, 0, 0.36, 0, Math.PI * 2);
          ctx.fillStyle = sceneColor('#413663');
          ctx.fill();
          ctx.stroke();
        }
      }
      if (i === selected)
        ctx.strokeRect(-shape.width - 0.08, -shape.height - 0.08, shape.width * 2 + 0.16, shape.height * 2 + 0.16);
    } else if (shape.type === 'circle' && shape.launcher) {
      drawLauncher(ctx, color, scale, shape.launcher !== true);
    } else if (shape.type === 'circle') {
      ctx.beginPath();
      ctx.arc(0, 0, shape.radius, 0, Math.PI * 2);
      ctx.fill();
      if (glass) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = sceneColor('#fff3d4');
        ctx.lineWidth = 1.5 / scale;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(-shape.radius * 0.2, -shape.radius * 0.25, shape.radius * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = sceneColor('#fff2bc80');
        ctx.fill();
      }
      if (i === selected) {
        ctx.beginPath();
        ctx.arc(0, 0, shape.radius + 0.15, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (shape.gondola) {
      ctx.shadowBlur = 0;
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.lineWidth = 0.075 + 0.5 / scale;
      // The carriage tips about its trolley wheel. Keep its open top and both seats visible.
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 0.42);
      ctx.lineTo(0.82, 0.66);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 0.2, 0, Math.PI * 2);
      ctx.fillStyle = sceneColor('#213c42');
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(...shape.points[0]);
      for (const p of shape.points.slice(1)) ctx.lineTo(...p);
      ctx.fillStyle = sceneColor('#396454');
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-0.78, 1.49);
      ctx.lineTo(0.78, 1.49);
      ctx.stroke();
    } else if (path) {
      if (railHalo) strokeRailHalo(ctx, scale, path);
      ctx.stroke(path);
    } else if (shape.points.length) {
      ctx.beginPath();
      if (glass && shape.solid) {
        ctx.moveTo(...shape.points[0]);
        shape.points.slice(1).forEach((p) => {
          ctx.lineTo(...p);
        });
        ctx.fill();
      }
      ctx.beginPath();
      let connected = false;
      let visibleSegments = false;
      for (let j = 1; j < shape.points.length; j++) {
        const a = shape.points[j - 1],
          b = shape.points[j];
        if (
          bounds &&
          (Math.max(a[0], b[0]) < bounds.left ||
            Math.min(a[0], b[0]) > bounds.right ||
            Math.max(a[1], b[1]) < bounds.top ||
            Math.min(a[1], b[1]) > bounds.bottom)
        ) {
          connected = false;
          continue;
        }
        if (!connected) ctx.moveTo(...a);
        ctx.lineTo(...b);
        connected = true;
        visibleSegments = true;
      }
      if (!visibleSegments) {
        ctx.restore();
        return;
      }
      if (railHalo) strokeRailHalo(ctx, scale);
      if (glass && i !== selected) {
        ctx.strokeStyle = sceneColor('#2d6077');
        ctx.lineWidth = 0.2;
        ctx.stroke();
        ctx.strokeStyle = sceneColor(color);
        ctx.lineWidth = 0.08 + 0.8 / scale;
        ctx.stroke();
        ctx.strokeStyle = sceneColor('#e8fbff');
        ctx.lineWidth = 0.025 + 0.4 / scale;
      }
      ctx.stroke();
    }
    ctx.restore();
  });
  if (plainCircles) ctx.restore();
}
