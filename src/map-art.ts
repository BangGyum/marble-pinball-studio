import { christmasScene, getSceneTheme, sceneColor, sceneGlow } from './scene-theme';
import { drawFunnelArt } from './funnel-art';
import { drawFountainArt, drawFountainStatus } from './fountain-art';
import { drawTwinFunnelArt } from './twin-funnel-art';
import { drawLadderArt, drawLadderDevices } from './ladder-art';
import { drawCascadeArt, drawCascadeDevices } from './cascade-art';
import { drawRoundhouseArt, drawRoundhouseTrains } from './roundhouse-art';
import { drawExpressArt, drawExpressDevices } from './express-art';
import type { StageDef } from './data/maps';
import { drawCrosswayArt, drawCrosswayDevices } from './crossway-art';
import { drawArcadeArt } from './arcade-art';
import { clipOrbitalBridgeWalls, drawOrbitalArt, drawOrbitalExitWalls, orbitalWallsNeedClip } from './orbital-art';
import { drawHourglassArt } from './hourglass-art';
import { drawCanyonArt, drawCanyonDevices } from './canyon-art';
import { drawEntities } from './draw';
import { drawSeesawCabinet, drawSeesaws, drawShortcutDeck } from './seesaw-art';
import { drawBankShotGuide } from './one-bounce-art';
import { drawCanalMarks, drawLockSignals } from './tidal-locks-art';
import { drawMineRail, drawMineRide } from './bubble-mine-art';
import { drawBounceStairsArt } from './bounce-stairs-art';
import { drawOrbitingGateArt, drawOrbitingGateMouth } from './orbiting-gate-art';
import type { MapEntityState } from './types/map-entity';
import type { ViewBounds } from './art-visibility';

export function usesGlassRails(stage: StageDef) {
  return !!stage.art && stage.art.style !== 'one-bounce' && stage.art.style !== 'dot-wave';
}

// Draw the elevated exit after the ground-level rings, including on both minimaps.
export function drawMapOverlay(
  ctx: CanvasRenderingContext2D,
  stage: StageDef,
  entities: MapEntityState[],
  scale: number,
  cacheBackground = true,
  view?: ViewBounds,
  elapsed = 0
) {
  if (stage.art?.style === 'fountain-finish') drawFountainStatus(ctx, stage, elapsed);
  if (stage.art?.style === 'tidal-locks') drawLockSignals(ctx, stage, scale, elapsed, view);
  if (stage.bubbleMine) drawMineRide(ctx, stage, elapsed, scale, cacheBackground, view);
  if (stage.art?.style === 'reversal-ladder') drawLadderDevices(ctx, stage, entities, view);
  if (stage.art?.style === 'seesaw-valley') drawSeesaws(ctx, stage, entities, elapsed, view);
  if (stage.art?.style === 'shortcut-cascade') drawCascadeDevices(ctx, stage, entities);
  if (stage.art?.style === 'roundhouse') drawRoundhouseTrains(ctx, entities, view);
  if (stage.art?.style === 'switchback-express') drawExpressDevices(ctx, entities, view);
  if (stage.art?.style === 'crossway') drawCrosswayDevices(ctx, entities, view);
  if (stage.art?.style === 'fracture-canyon') drawCanyonDevices(ctx, entities, scale, view);
  if (stage.art?.style === 'orbiting-gate') drawOrbitingGateMouth(ctx, entities, scale);
  if (!stage.exitBridge) return;
  ctx.save();
  if (stage.art?.style === 'orbital-lock') {
    drawOrbitalArt(ctx, stage, 2, cacheBackground, view !== undefined);
  } else if (stage.art?.style === 'infinite-funnel') {
    drawFunnelArt(ctx, stage, 2, cacheBackground);
  } else if (stage.art?.style === 'twin-funnel') {
    drawTwinFunnelArt(ctx, stage, 2, cacheBackground);
  } else if (stage.art?.style === 'seesaw-valley') {
    drawShortcutDeck(ctx, stage);
  } else {
    const points = stage.exitBridge.deck;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    points.slice(1).forEach((p) => {
      ctx.lineTo(...p);
    });
    ctx.closePath();
    ctx.fillStyle = sceneColor('#10232f');
    ctx.fill();
  }
  let elevated = entities.filter((e) => e.shape.collisionLayer === 2);
  if (stage.art?.style === 'orbital-lock') {
    elevated = drawOrbitalExitWalls(ctx, stage, elevated, scale, cacheBackground, view);
    if (orbitalWallsNeedClip(elevated, scale)) clipOrbitalBridgeWalls(ctx, stage);
  }
  drawEntities(ctx, elevated, scale, -1, scale > 3, view, usesGlassRails(stage));
  ctx.restore();
}

// Keep a faint silhouette for tracking a marble while it passes beneath the deck.
export function bridgeBallOpacity(stage: StageDef, ball: { x: number; y: number; onBridge?: boolean }) {
  const bridge = stage.exitBridge;
  if (!bridge || ball.onBridge) return 1;
  let opacity = deckOpacity(bridge, ball);
  for (const transfer of bridge.transfers ?? []) {
    if (ball.y < transfer.exit.y - transfer.exit.height / 2) opacity = Math.min(opacity, deckOpacity(transfer, ball));
  }
  return opacity;
}

function deckOpacity(deck: NonNullable<StageDef['exitBridge']>, ball: { x: number; y: number }) {
  if (ball.y <= deck.entry.y + deck.entry.height / 2 + 1) return 1;
  let inside = false,
    distance = Infinity;
  const points = deck.deck;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j],
      b = points[i],
      dx = b[0] - a[0],
      dy = b[1] - a[1];
    if (a[1] > ball.y !== b[1] > ball.y && ball.x < (dx * (ball.y - a[1])) / dy + a[0]) inside = !inside;
    const t = Math.max(0, Math.min(1, ((ball.x - a[0]) * dx + (ball.y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    distance = Math.min(distance, Math.hypot(ball.x - a[0] - t * dx, ball.y - a[1] - t * dy));
  }
  return inside ? 1 - 0.78 * Math.min(1, distance / 0.5) : 1;
}

// Pure scenery: these surfaces, beams and lamps never enter the physics world.
let tartan: CanvasPattern | null = null;
function tartanPaint(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) {
  if (!tartan) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 96;
    const ink = tile.getContext('2d')!;
    for (const [offset, width, color] of [
      [8, 9, '#101b1642'],
      [20, 2, '#b8706538'],
      [48, 1, '#d7c48a40'],
    ] as const) {
      ink.fillStyle = color;
      ink.fillRect(offset, 0, width, 96);
      ink.fillRect(0, offset, 96, width);
    }
    tartan = ctx.createPattern(tile, 'repeat')!;
    tartan.setTransform({ a: 1 / 12, d: 1 / 12 });
  }
  return tartan;
}

export function drawMapArt(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  stage: StageDef,
  scale: number,
  cacheBackground = true,
  view?: ViewBounds
) {
  drawScenery(ctx, stage, scale, cacheBackground, view);
  if (!christmasScene || stage.art?.style === 'dot-wave') return;
  ctx.save();
  ctx.fillStyle = tartanPaint(ctx);
  ctx.globalAlpha *= getSceneTheme() === 'beige' ? 0.24 : 0.42;
  ctx.fillRect(0, -2, stage.width ?? 26, stage.goalY + 4);
  ctx.restore();
}

function drawScenery(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  stage: StageDef,
  scale: number,
  cacheBackground: boolean,
  view?: ViewBounds
) {
  if (stage.bubbleMine) drawMineRail(ctx, stage.bubbleMine);
  if (!stage.art) return;
  if (stage.art.style === 'fountain-finish') {
    drawFountainArt(ctx, stage);
    return;
  }
  if (stage.art.style === 'dot-wave') {
    const contour = stage.art.contours[0];
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(...contour[0]);
    for (let i = 1; i < contour.length; i++) ctx.lineTo(...contour[i]);
    ctx.closePath();
    ctx.fillStyle = sceneColor('#10232f');
    ctx.fill();
    if (christmasScene) {
      ctx.fillStyle = tartanPaint(ctx);
      ctx.globalAlpha *= getSceneTheme() === 'beige' ? 0.32 : 0.65;
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  if (stage.art.style === 'tidal-locks') {
    drawCanalMarks(ctx, stage, scale);
    return;
  }
  if (stage.art.style === 'one-bounce') {
    drawBankShotGuide(ctx, stage, scale);
    return;
  }
  if (stage.art.style === 'orbiting-gate') {
    drawOrbitingGateArt(ctx, stage, cacheBackground);
    return;
  }
  if (stage.art.style === 'twin-funnel') {
    drawTwinFunnelArt(ctx, stage, 1, cacheBackground);
    return;
  }
  if (stage.art.style === 'infinite-funnel') {
    drawFunnelArt(ctx, stage, 1, cacheBackground);
    return;
  }
  if (stage.art.style === 'shortcut-cascade') {
    drawCascadeArt(ctx, stage, cacheBackground);
    return;
  }
  if (stage.art.style === 'reversal-ladder') {
    drawLadderArt(ctx, stage, cacheBackground);
    return;
  }
  if (stage.art.style === 'roundhouse') {
    drawRoundhouseArt(ctx, stage, view);
    return;
  }
  if (stage.art.style === 'seesaw-valley') {
    drawSeesawCabinet(ctx, stage, cacheBackground);
    return;
  }
  if (stage.art.style === 'bounce-stairs') {
    drawBounceStairsArt(ctx, stage);
    return;
  }
  if (stage.art.style === 'switchback-express') {
    drawExpressArt(ctx, stage, cacheBackground);
    return;
  }
  if (stage.art.style === 'crossway') {
    drawCrosswayArt(ctx, stage, cacheBackground);
    return;
  }
  if (stage.art.style === 'fracture-canyon') {
    drawCanyonArt(ctx, stage, cacheBackground);
    return;
  }
  if (stage.art.style === 'hourglass') {
    drawHourglassArt(ctx, stage, cacheBackground);
    return;
  }
  if (stage.art.style === 'orbital-lock') {
    drawOrbitalArt(ctx, stage, 1, cacheBackground);
    return;
  }
  if (stage.art.style === 'pinball-cascade' || stage.art.style === 'clocktower') {
    drawArcadeArt(ctx, stage);
    return;
  }
  ctx.save();
  const height = stage.goalY,
    width = stage.width ?? 48;
  if (stage.art.style === 'jackpot') {
    ctx.beginPath();
    for (const points of stage.art.contours) {
      ctx.moveTo(...points[0]);
      for (const point of points.slice(1)) ctx.lineTo(...point);
      ctx.closePath();
    }
    const glow = ctx.createRadialGradient(24, 37, 2, 24, 37, 25);
    glow.addColorStop(0, sceneColor('#28102a'));
    glow.addColorStop(0.65, sceneColor('#111425'));
    glow.addColorStop(1, sceneColor('#0a2026'));
    ctx.fillStyle = glow;
    ctx.fill('evenodd');
    ctx.strokeStyle = sceneColor('#ef64d82b');
    ctx.lineWidth = 0.08;
    for (const r of [2, 12.8, 14.9]) {
      ctx.beginPath();
      ctx.arc(24, 37, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.font = '600 0.85px system-ui';
    ctx.textAlign = 'center';
    for (const [label, x, y, color] of [
      ['돌풍 발사', 24, 12, '#72eadf'],
      ['초고속 믹서', 24, 29, '#f5a0e5'],
      ['역풍', 14, 57, '#72eadf'],
      ['BOOST', 36, 58, '#ffcf67'],
      ['막판 역전', 24, 72, '#ffcf67'],
    ] as const) {
      ctx.fillStyle = sceneColor(color);
      ctx.fillText(label, x, y);
    }
    ctx.fillStyle = sceneColor('#c2fff1');
    ctx.font = '700 1px system-ui';
    ctx.fillText('FINISH', 24, 82);
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 10; col++) {
        ctx.fillStyle = sceneColor((row + col) % 2 ? '#101820' : '#dbfff6');
        ctx.fillRect(21.5 + col * 0.5, 79 + row * 0.5, 0.5, 0.5);
      }
    ctx.restore();
    return;
  }
  for (const x of [6, width - 6]) {
    const metal = ctx.createLinearGradient(x - 0.5, 0, x + 0.5, 0);
    metal.addColorStop(0, sceneColor('#0a101a'));
    metal.addColorStop(0.5, sceneColor('#253747'));
    metal.addColorStop(1, sceneColor('#080c13'));
    ctx.fillStyle = metal;
    ctx.fillRect(x - 0.4, 15, 0.8, height - 20);
    for (let y = 23; y < height - 7; y += 19) {
      ctx.strokeStyle = sceneColor('#243646');
      ctx.lineWidth = 0.18;
      ctx.beginPath();
      ctx.moveTo(x, y + 10);
      ctx.bezierCurveTo(x, y + 4, width / 2, y + 2, width / 2, y + 8);
      ctx.stroke();
      ctx.fillStyle = sceneColor('#534330');
      ctx.fillRect(x - 0.6, y - 0.25, 1.2, 0.5);
      ctx.shadowColor = sceneColor('#ffcd79');
      ctx.shadowBlur = sceneGlow(Math.min(12, scale * 0.5));
      ctx.fillStyle = sceneColor('#e7ad58');
      ctx.fillRect(x - 0.07, y - 2.2, 0.14, 1.8);
      ctx.shadowBlur = 0;
    }
  }
  ctx.beginPath();
  for (const points of stage.art.contours) {
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
  }
  const glass = ctx.createLinearGradient(0, 0, width, height);
  glass.addColorStop(0, sceneColor('#163143'));
  glass.addColorStop(0.3, sceneColor('#0c1927'));
  glass.addColorStop(0.6, sceneColor('#172e3b'));
  glass.addColorStop(1, sceneColor('#102636'));
  ctx.fillStyle = glass;
  ctx.fill('evenodd');
  ctx.clip('evenodd');
  // Narrow reflections give the glass depth without hiding the marbles or collision edges.
  ctx.strokeStyle = sceneColor('#b4eaff0a');
  ctx.lineWidth = 0.06;
  for (let y = 10; y < height; y += 2.7) {
    ctx.beginPath();
    ctx.moveTo(0, y + 9);
    ctx.lineTo(width, y - 9);
    ctx.stroke();
  }
  ctx.strokeStyle = sceneColor('#b8f2ff90');
  ctx.lineWidth = 0.055 + 0.4 / scale;
  for (const [x, y, angle] of stage.art.arrows ?? []) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    for (const offset of [-0.3, 0.3]) {
      ctx.moveTo(offset - 0.25, -0.25);
      ctx.lineTo(offset + 0.1, 0);
      ctx.lineTo(offset - 0.25, 0.25);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}
