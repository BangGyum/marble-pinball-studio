import type { StageDef } from './stage-def';
import { sceneColor } from './scene-theme';
import { windPower } from './wind-power';

export function drawFountainArt(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, stage: StageDef) {
  ctx.save();
  ctx.beginPath();
  for (const contour of stage.art!.contours) {
    ctx.moveTo(...contour[0]);
    for (const point of contour.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
  }
  const glass = ctx.createLinearGradient(0, 0, stage.width ?? 48, stage.goalY);
  glass.addColorStop(0, sceneColor('#102b36'));
  glass.addColorStop(0.6, sceneColor('#0b202a'));
  glass.addColorStop(1, sceneColor('#123a3d'));
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = sceneColor('#72edee');
  ctx.font = '600 1.1px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText(stage.title, 24, 34);
  ctx.fillStyle = sceneColor('#ffd279');
  ctx.fillRect(20, stage.goalY - 0.12, 8, 0.24);
  ctx.font = '700 0.9px system-ui';
  ctx.fillText('FINISH', 24, stage.goalY + 1.6);
  ctx.restore();
}

export function drawFountainStatus(ctx: CanvasRenderingContext2D, stage: StageDef, elapsed: number) {
  const wind = stage.windZones?.[0];
  if (!wind?.period || wind.stopAfter === undefined) return;
  const start = wind.startAfter ?? 0,
    count = Math.round((wind.stopAfter - start) / wind.period),
    cycle = Math.min(count, Math.max(0, Math.floor((elapsed - start) / wind.period) + 1)),
    ended = elapsed >= wind.stopAfter;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.font = '500 0.65px system-ui';
  ctx.fillStyle = sceneColor('#a1d6d4');
  ctx.fillText(ended ? '분수 종료 · 아래로 내려가요' : cycle ? `분수 ${cycle} / ${count}` : '분수 준비', 24, 35.6);
  for (let i = 0; i < count; i++) {
    ctx.beginPath();
    ctx.arc(24 + (i - (count - 1) / 2) * 1.2, 37, 0.2, 0, Math.PI * 2);
    ctx.fillStyle = sceneColor(
      ended || i < cycle - 1 ? '#36535c' : i === cycle - 1 && windPower(wind, elapsed) > 0 ? '#72edee' : '#8aa7ac'
    );
    ctx.fill();
  }
  ctx.restore();
}
