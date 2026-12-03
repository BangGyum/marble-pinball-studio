import type { StageDef } from './maps';
import type { MapEntity } from '../types/map-entity';
import { arc, wall } from './wind-map-shapes';
import { trainFixtures } from './roundhouse-train';

export const yards = [
  { x: 24, y: 28, spin: -0.8, color: '#65efcf' },
  { x: 24, y: 72, spin: 0.9, color: '#ffc268' },
];
const lowerOutletAngle = 60;
const entities: MapEntity[] = [];
const edge = (points: [number, number][], depth = 0.6) => {
  const e = wall(points, depth);
  e.shape.color = '#e6bc76';
  entities.push(e);
};
for (const yard of yards) {
  const outletAngle = yard.y === 28 ? 83 : lowerOutletAngle;
  edge(arc(24, yard.y, 18, -77, outletAngle));
  edge(arc(24, yard.y, 18, 180 - outletAngle, 257));
  entities.push({
    position: { x: 24, y: yard.y },
    type: 'static',
    shape: { type: 'circle', radius: 10.8, hidden: true },
    props: { density: 1, restitution: 0.15, angularVelocity: 0 },
  });
  for (const shape of trainFixtures(yard.spin)) {
    entities.push({
      position: { x: 24, y: yard.y },
      type: 'kinematic',
      shape: { ...shape, color: yard.color },
      props: { density: 1, restitution: 0.12, angularVelocity: yard.spin },
    });
  }
  if (yard.y === 28)
    entities.push({
      position: { x: 21.8, y: yard.y + 19 },
      type: 'kinematic',
      shape: {
        type: 'polyline',
        solid: true,
        points: [
          [0, -0.18],
          [4.4, -0.18],
          [4.4, 0.18],
          [0, 0.18],
          [0, -0.18],
        ],
        rotation: 0,
        color: yard.color,
      },
      props: {
        density: 1,
        restitution: 0.05,
        angularVelocity: 0,
        timedGate: { period: 8.4, openFor: 2.5, phase: 0, angle: 1.4, releaseAfter: 55 },
      },
    });
}
const topX = 18 * Math.cos((77 * Math.PI) / 180),
  topY = 18 * Math.sin((77 * Math.PI) / 180);
const bottomX = 18 * Math.cos((83 * Math.PI) / 180),
  bottomY = 18 * Math.sin((83 * Math.PI) / 180);
const lowerOutletX = 18 * Math.cos((lowerOutletAngle * Math.PI) / 180),
  lowerOutletY = 72 + 18 * Math.sin((lowerOutletAngle * Math.PI) / 180);
// Sloped rails let marbles leave the train's sweep before the finish chute narrows.
const lowerOutletRails = [-1, 1].map((side): [number, number][] => [
  [24 + side * lowerOutletX, lowerOutletY],
  [24 + side * bottomX, 92],
  [24 + side * bottomX, 104],
]);
for (const [i, sign] of [-1, 1].entries()) {
  edge(
    [
      [24 + sign * 4, -30],
      [24 + sign * 4, 8],
      [24 + sign * topX, 28 - topY],
    ],
    sign * 0.6
  );
  edge(
    [
      [24 + sign * bottomX, 28 + bottomY],
      [24 + sign * bottomX, 49],
      [24 + sign * topX, 72 - topY],
    ],
    sign * 0.6
  );
  edge(lowerOutletRails[i], sign * 0.6);
}
export const roundhouse: StageDef = {
  title: '회전 차고지',
  width: 48,
  spawnX: 24,
  goalY: 100,
  zoomY: 95,
  randomizeStart: true,
  art: { style: 'roundhouse', contours: [[...lowerOutletRails[0], ...lowerOutletRails[1].slice().reverse()]] },
  entities,
  windZones: yards.map((yard) => ({
    type: 'vortex',
    x: 24,
    y: yard.y,
    radius: 18.1,
    innerRadius: 10.8,
    speed: -Math.sign(yard.spin) * 11,
    radial: 6,
    gust: 0.08,
    pulse: 1,
    dutyCycle: 0.65,
    period: 8.4,
    phase: yard.y === 28 ? 0 : 3.1,
  })),
};
