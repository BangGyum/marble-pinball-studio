import { drawSeesawCabinet } from './seesaw-art';
import { drawLadderArt } from './ladder-art';
import { drawCascadeArt } from './cascade-art';
import { drawFunnelArt } from './funnel-art';
import { drawTwinFunnelArt } from './twin-funnel-art';
import { drawCanyonArt } from './canyon-art';
import { drawOrbitingGateArt } from './orbiting-gate-art';
import { drawGoalArea } from './finish';
import { drawWater } from './water-render';
import type { Ball } from './game';
import type { StageDef } from './data/maps';
import type { MapEntityState } from './types/map-entity';
import { drawEntities } from './draw';
import { drawMarble, marbleLabelFont, marbleLabelOffset } from './marble-art';
import { getMarbleDesign } from './marble-design';
import type { MarbleSquash } from './marble-elasticity';
import { getSceneTheme, type SceneTheme } from './scene-theme';

type Sprite = { canvas: OffscreenCanvas; width: number; height: number; left: number; top: number };
const MARBLE_ATLAS_COLUMNS = 16;
type MarbleAtlas = {
  balls: readonly Ball[];
  key: string;
  resolution: number;
  cell: number;
  canvas: OffscreenCanvas;
  bitmap?: ImageBitmap;
  ready: number;
};

function drawMinimapArt(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  stage: StageDef,
  scale: number
) {
  // These maps use scenery in place of hidden collision rails. The minimap caches it once.
  if (stage.art?.style === 'reversal-ladder') drawLadderArt(ctx, stage, false);
  if (stage.art?.style === 'seesaw-valley') drawSeesawCabinet(ctx, stage, false);
  if (stage.art?.style === 'shortcut-cascade') drawCascadeArt(ctx, stage, false);
  if (stage.art?.style === 'infinite-funnel') drawFunnelArt(ctx, stage, 1, false);
  if (stage.art?.style === 'twin-funnel') drawTwinFunnelArt(ctx, stage, 1, false);
  if (stage.art?.style === 'fracture-canyon') drawCanyonArt(ctx, stage, false);
  if (stage.art?.style === 'orbiting-gate') drawOrbitingGateArt(ctx, stage, false);
  if (stage.waterZones) drawWater(ctx, stage.waterZones, scale);
  drawGoalArea(ctx, stage, scale);
}

export class RenderCache {
  private balls = new WeakMap<Ball, { key: string; resolution: number; density: number; sprite: Sprite }>();
  private labels = new WeakMap<Ball, { key: string; font: number; density: number; sprite: Sprite }>();
  private marbleAtlas?: MarbleAtlas;
  private minimap?: {
    stage: StageDef;
    scale: number;
    dpr: number;
    theme: SceneTheme;
    textured: boolean;
    canvas: OffscreenCanvas;
    fixed: Set<MapEntityState['shape']>;
  };
  private deadline = Infinity;
  private warmScale = 0;
  warming = false;

  beginFrame(warmScale = 0) {
    this.deadline = performance.now() + 2;
    this.warmScale = warmScale;
    this.warming = false;
  }

  reuseMarbleSprites(previous: Ball, next: Ball) {
    if (previous.color !== next.color) return;
    const body = this.balls.get(previous);
    if (body) this.balls.set(next, body);
    const label = this.labels.get(previous);
    if (label && previous.name === next.name) this.labels.set(next, label);
  }

  prepareMarbleAtlas(balls: readonly Ball[], scale: number, dpr: number) {
    if (typeof OffscreenCanvas === 'undefined') return;
    const key = `${getMarbleDesign()}/${getSceneTheme()}`;
    const resolution = Math.max(8, Math.min(128, Math.ceil((scale * dpr) / 8) * 8));
    let atlas = this.marbleAtlas;
    if (!atlas || atlas.balls !== balls || atlas.key !== key || atlas.resolution < resolution) {
      atlas?.bitmap?.close();
      const cell = resolution / 2 + 2;
      const canvas = new OffscreenCanvas(
        MARBLE_ATLAS_COLUMNS * cell,
        Math.ceil(balls.length / MARBLE_ATLAS_COLUMNS) * cell
      );
      atlas = this.marbleAtlas = { balls, key, resolution, cell, canvas, ready: 0 };
    }
    if (atlas.ready === balls.length) return;
    const ctx = atlas.canvas.getContext('2d')!;
    const { cell } = atlas;
    while (atlas.ready < balls.length && performance.now() < this.deadline) {
      const i = atlas.ready++;
      const x = (i % MARBLE_ATLAS_COLUMNS) * cell + cell / 2;
      const y = Math.floor(i / MARBLE_ATLAS_COLUMNS) * cell + cell / 2;
      drawMarble(ctx, x, y, atlas.resolution / 4, balls[i].color);
    }
    if (atlas.ready < balls.length) this.warming = true;
    else atlas.bitmap = atlas.canvas.transferToImageBitmap?.();
  }

  drawPackedMarble(ctx: CanvasRenderingContext2D, ball: Ball) {
    const atlas = this.marbleAtlas;
    if (!atlas || ball.id >= atlas.ready || atlas.balls[ball.id] !== ball) return false;
    const { cell, resolution } = atlas;
    const size = cell / resolution;
    ctx.drawImage(
      atlas.bitmap ?? atlas.canvas,
      (ball.id % MARBLE_ATLAS_COLUMNS) * cell,
      Math.floor(ball.id / MARBLE_ATLAS_COLUMNS) * cell,
      cell,
      cell,
      ball.x - size / 2,
      ball.y - size / 2,
      size,
      size
    );
    return true;
  }

  drawBall(
    ctx: CanvasRenderingContext2D,
    ball: Ball,
    scale: number,
    dpr: number,
    x = ball.x,
    y = ball.y,
    squash?: MarbleSquash,
    showLabel = true
  ) {
    // Older browsers can keep using the vector renderer.
    if (typeof OffscreenCanvas === 'undefined') return false;
    // Rasterize in small resolution buckets; continuous zoom reuses these bitmaps.
    const bitmapScale = Math.max(scale, this.warmScale);
    const resolution = Math.ceil(bitmapScale / 8) * 8;
    const key = `${getMarbleDesign()}/${getSceneTheme()}/${ball.color}`;
    let cached = this.balls.get(ball);
    const font = showLabel ? marbleLabelFont(scale) : 0,
      rasterFont = showLabel ? Math.ceil(marbleLabelFont(bitmapScale)) : 0;
    const labelKey = showLabel ? `${getSceneTheme()}/${ball.color}/${ball.name}` : '';
    let label = showLabel ? this.labels.get(ball) : undefined;
    // A sharper bitmap remains valid when the camera zooms out or canvas density falls.
    // Keep one bitmap per marble/label, and only replace it for more detail or new content.
    const needsBody = !cached || cached.key !== key || cached.density < resolution * dpr,
      needsLabel = showLabel && (!label || label.key !== labelKey || label.density < rasterFont * dpr);
    if ((needsBody || needsLabel) && performance.now() >= this.deadline) {
      // Draw the vector fallback now and build the remaining bitmaps on later frames.
      this.warming = true;
      return false;
    }
    if (!cached || needsBody) {
      const radius = resolution * 0.25,
        edge = Math.ceil(radius + 1);
      const canvas = new OffscreenCanvas(Math.ceil(edge * 2 * dpr), Math.ceil(edge * 2 * dpr));
      const spriteCtx = canvas.getContext('2d')!;
      spriteCtx.setTransform(dpr, 0, 0, dpr, edge * dpr, edge * dpr);
      drawMarble(spriteCtx, 0, 0, radius, ball.color);
      cached = {
        key,
        resolution,
        density: resolution * dpr,
        sprite: { canvas, width: canvas.width / dpr, height: canvas.height / dpr, left: edge, top: edge },
      };
      this.balls.set(ball, cached);
    }
    // Body rasterization can consume the entire budget; keep it and defer the label.
    if (needsLabel && performance.now() >= this.deadline) {
      this.warming = true;
      return false;
    }
    const marble = cached.sprite,
      marbleScale = cached.resolution;
    if (squash) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(squash.angle);
      ctx.scale(1 - squash.amount, 1 + squash.amount * 0.7);
      ctx.rotate(-squash.angle);
      ctx.drawImage(
        marble.canvas,
        -marble.left / marbleScale,
        -marble.top / marbleScale,
        marble.width / marbleScale,
        marble.height / marbleScale
      );
      ctx.restore();
    } else {
      ctx.drawImage(
        marble.canvas,
        x - marble.left / marbleScale,
        y - marble.top / marbleScale,
        marble.width / marbleScale,
        marble.height / marbleScale
      );
    }
    if (!showLabel) return true;
    // Labels keep the original 12–17 CSS pixel policy, independently of marble zoom.
    if (!label || needsLabel) {
      const canvas = new OffscreenCanvas(1, 1),
        spriteCtx = canvas.getContext('2d')!;
      spriteCtx.font = `${rasterFont}px sans-serif`;
      const left = Math.ceil(spriteCtx.measureText(ball.name).width / 2 + 4),
        top = rasterFont + 4;
      canvas.width = Math.ceil(left * 2 * dpr);
      canvas.height = Math.ceil((top + 8) * dpr);
      spriteCtx.setTransform(dpr, 0, 0, dpr, left * dpr, top * dpr);
      spriteCtx.fillStyle = getSceneTheme() === 'beige' ? '#44382d' : ball.color;
      spriteCtx.font = `${rasterFont}px sans-serif`;
      spriteCtx.textAlign = 'center';
      spriteCtx.strokeStyle = getSceneTheme() === 'beige' ? '#fff8eb' : '#050a10';
      spriteCtx.lineWidth = 3;
      spriteCtx.strokeText(ball.name, 0, 0);
      spriteCtx.fillText(ball.name, 0, 0);
      label = {
        key: labelKey,
        font: rasterFont,
        density: rasterFont * dpr,
        sprite: { canvas, width: canvas.width / dpr, height: canvas.height / dpr, left, top },
      };
      this.labels.set(ball, label);
    }
    const s = label.sprite,
      labelScale = font / label.font / scale;
    ctx.drawImage(
      s.canvas,
      x - s.left * labelScale,
      y + marbleLabelOffset(scale, font) - s.top * labelScale,
      s.width * labelScale,
      s.height * labelScale
    );
    return true;
  }

  drawMinimap(ctx: CanvasRenderingContext2D, stage: StageDef, entities: MapEntityState[], scale: number, dpr: number) {
    // Elevated geometry is drawn by the overlay, with the same mouth clipping as the main view.
    if (stage.exitBridge) entities = entities.filter((e) => e.shape.collisionLayer !== 2);
    if (typeof OffscreenCanvas === 'undefined' || scale <= 0) {
      drawMinimapArt(ctx, stage, scale);
      drawEntities(ctx, entities, scale, -1, false, undefined, false, stage.art?.style === 'reversal-ladder');
      return;
    }
    const texture =
      stage.art?.style === 'fracture-canyon' && typeof document !== 'undefined'
        ? (document.getElementById('canyon-rock-texture') as HTMLImageElement | null)
        : undefined;
    const textured = !!texture?.complete && !!texture.naturalWidth;
    let cached = this.minimap;
    if (
      !cached ||
      cached.stage !== stage ||
      cached.scale !== scale ||
      cached.dpr !== dpr ||
      cached.theme !== getSceneTheme() ||
      cached.textured !== textured
    ) {
      const fixed = new Set(
        (stage.entities ?? []).filter((e) => e.type === 'static' && (e.props.life ?? -1) <= 0).map((e) => e.shape)
      );
      const canvas = new OffscreenCanvas(
        Math.max(1, Math.ceil((stage.width ?? 26) * scale * dpr)),
        Math.max(1, Math.ceil(stage.goalY * scale * dpr))
      );
      const mapCtx = canvas.getContext('2d')!;
      mapCtx.scale(scale * dpr, scale * dpr);
      drawMinimapArt(mapCtx, stage, scale);
      drawEntities(
        mapCtx,
        entities.filter((e) => fixed.has(e.shape)),
        scale,
        -1,
        false,
        undefined,
        false,
        stage.art?.style === 'reversal-ladder'
      );
      cached = this.minimap = { stage, scale, dpr, theme: getSceneTheme(), textured, canvas, fixed };
    }
    ctx.drawImage(cached.canvas, 0, 0, cached.canvas.width / (scale * dpr), cached.canvas.height / (scale * dpr));
    // Rotors and breakable obstacles stay live, above the fixed map layer.
    drawEntities(
      ctx,
      entities.filter((e) => !cached.fixed.has(e.shape)),
      scale,
      -1,
      false,
      undefined,
      false,
      stage.art?.style === 'reversal-ladder'
    );
  }
}
