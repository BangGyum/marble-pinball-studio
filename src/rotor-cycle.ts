import type { EntityPhysicalProps } from './types/map-entity';

export function rotorPower(cycle: NonNullable<EntityPhysicalProps['spinCycle']>, time: number) {
  const phase = (((time + cycle.phase) % cycle.period) + cycle.period) % cycle.period;
  const ramp = Math.min(0.5, cycle.runFor / 3);
  const release = cycle.releaseAfter === undefined ? 1 : Math.max(0, Math.min(1, cycle.releaseAfter + 1 - time));
  return Math.max(0, Math.min(release, phase / ramp, (cycle.runFor - phase) / ramp));
}
