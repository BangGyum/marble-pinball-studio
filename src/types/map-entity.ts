import type { VectorLike } from './vector-like';

export type EntityShapeTypes = 'box' | 'circle' | 'polyline';

export interface EntityShapeBase {
  type: EntityShapeTypes;
  color?: string;
  bloomColor?: string;
  // Decorative collision-free geometry (for example a hinge cap).
  sensor?: boolean;
  // Physics-only back faces can be represented by scenery instead of a visible wall.
  hidden?: boolean;
  // Layer 2 is the elevated outlet; ordinary tracks remain on layer 1.
  collisionLayer?: 1 | 2;
}

export interface EntityBoxShape extends EntityShapeBase {
  type: 'box';
  boostSpeed?: number;
  spring?: {
    distance: number;
    direction: number;
    // Fixed base of a temporary participant spring; authored map devices omit this.
    personal?: VectorLike;
    cooldown?: { scope: 'shared' | 'personal'; seconds: number };
  };
  width: number;
  height: number;
  rotation: number;
}

export interface EntityCircleShape extends EntityShapeBase {
  type: 'circle';
  radius: number;
  launcher?: true | 'chute' | 'funnel';
  // Multiplier for the funnel launcher's seating and piston animation time.
  launcherCycleScale?: number;
}

export interface EntityPolylineShape extends EntityShapeBase {
  type: 'polyline';
  // Cable displacement from the boarding station to the unloading station.
  gondola?: VectorLike;
  solid?: boolean;
  trainCar?: 'engine' | 'tender' | 'coach';
  // Signed collision depth on the right-hand side of the directed wall.
  backing?: number;
  rotation: number;
  points: [number, number][];
}

export type EntityShape = EntityBoxShape | EntityCircleShape | EntityPolylineShape;

export type EntityPhysicalProps = {
  density: number;
  restitution: number;
  angularVelocity: number;
  oscillation?: { amplitude: number; period: number };
  sliding?: { amplitude: number; period: number; phase: number; direction?: number };
  timedGate?: { period: number; openFor: number; phase: number; angle: number; releaseAfter?: number };
  spinCycle?: { period: number; runFor: number; phase: number; idleSpeed: number; releaseAfter?: number };
  life?: number;
};

export interface MapEntity {
  position: VectorLike;
  type: 'static' | 'kinematic';
  shape: EntityShape;
  props: EntityPhysicalProps;
}

export interface MapEntityState {
  launcherPart?: boolean;
  x: number;
  y: number;
  angle: number;
  shape: EntityShape;
  life: number;
}
