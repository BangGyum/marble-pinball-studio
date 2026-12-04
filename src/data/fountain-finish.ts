import type { StageDef } from '../stage-def';
import type { MapEntity } from '../types/map-entity';
import { curve, wall } from './wind-map-shapes';

type Point = [number, number];
const left: Point[] = [
  [20, -20],
  [20, 7],
  ...curve([20, 7], [20, 12], [4, 14], [4, 27]).slice(1),
  [4, 45],
  ...curve([4, 45], [4, 50], [14, 61], [20, 69]).slice(1),
  [20, 77],
];
const right: Point[] = left.map(([x, y]) => [48 - x, y]);
export const fountainBoundary = [...left, ...right.slice().reverse()];
const ramp = (a: Point, b: Point, color = '#ba9cff'): MapEntity => ({
  position: { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 },
  type: 'static',
  shape: {
    type: 'box',
    width: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2,
    height: 0.17,
    rotation: Math.atan2(b[1] - a[1], b[0] - a[0]),
    color,
  },
  props: { density: 1, restitution: 0.12, angularVelocity: 0 },
});

export const fountainFinish: StageDef = {
  title: '분수대 피니시',
  width: 48,
  spawnX: 24,
  goalY: 74,
  zoomY: 69,
  randomizeStart: true,
  art: { style: 'fountain-finish', contours: [fountainBoundary] },
  entities: [
    wall(left, -0.8),
    wall(right, 0.8),
    wall(
      [
        [20, -20],
        [28, -20],
      ],
      0.8
    ),
    wall(
      [
        [20, 77],
        [28, 77],
      ],
      -0.8
    ),
    ramp([19, 14], [31, 18]),
    ramp([34, 26], [17, 30]),
    // The catch wings have no floor: the six-unit central gap stays open.
    ramp([16, 43], [21, 46], '#7ee7c3'),
    ramp([32, 43], [27, 46], '#7ee7c3'),
  ],
  windZones: [0, 1].map((side) => ({
    type: 'directional',
    x: side ? 36 : 12,
    y: 44,
    width: 10,
    height: 17,
    velocityX: side ? -8 : 8,
    velocityY: -26,
    strength: 5,
    turbulence: 1.2,
    period: 6,
    dutyCycle: 0.65,
    pulse: 1,
    phase: 0,
    startAfter: 4,
    stopAfter: 22,
    fan: { x: side ? 36 : 12, y: 51, radius: 1.1 },
  })),
};
