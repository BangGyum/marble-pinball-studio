import { SpringCooldowns } from './spring-cooldowns';
import { Box2dPhysics } from './physics-box2d';
import type { IPhysics } from './i-physics';
import type { StageDef } from './data/maps';
import { shuffled, type WinnerOrder } from './model';
import { WallGuard, WALL_GUARD_MAX_SPEED } from './wall-guard';
import { finishFraction, raceProgress, racingByProgress } from './finish';
import { dolphinBounce, dolphinContact, validateDolphins, type DolphinSettings } from './dolphin';
import { animalPoses, animalsEnabled } from './sea-animals';
import { mantaContact, mantaMouthContains } from './manta-hitbox';
import { MANTA_HOLD_SECONDS, MANTA_PENALTY_SECONDS } from './manta-penalty';

export type Ball = {
  id: number;
  name: string;
  color: string;
  x: number;
  y: number;
  angle: number;
  stuck: number;
  rank?: number;
  onBridge?: boolean;
  mantaCaughtAt?: number;
  // Position one physics step earlier, for drawing between steps.
  px?: number;
  py?: number;
  // Best depth (or proximity to a circular finish), when, and stillness nudges since then.
  best?: number;
  progressAt?: number;
  shakes?: number;
  // Continuous motion invalidates old nudges without resetting the race-wide depth timeout.
  movingFor?: number;
  motionAt?: number;
};

const STEP = 1 / 60;
const ANIMAL_IMPACT_GUARD_SECONDS = 5;
const QUEUE_TOP_LIMIT = -14.75; // Leave room for all 300 starting slots.
const TRACK_TOP_LIMIT = 0.25; // Keep the entire marble inside the visible board.
// Only this much improvement in depth or distance to the circular finish counts as progress.
const PROGRESS = 0.5;
// A still marble that this many nudges could not free is wedged in a pocket.
const TRAPPED_SHAKES = 8;
// Moving marbles can circle a mixing bowl for minutes and still get out (up to ~245s measured
// in the jar map). Give up on them only after this long without any progress in the race.
const STALL_LIMIT_SECONDS = 300;

// One simulation, shared by the standalone browser and the authoritative LAN server.
export class Race {
  readonly physics: IPhysics = new Box2dPhysics();
  readonly springCooldowns = new SpringCooldowns();
  private springPlayer = {};
  activateSpring(index: number, player: object = this.springPlayer) {
    if (this.state !== 'running' || !Number.isInteger(index)) return false;
    const shape = this.physics.getEntities()[index]?.shape;
    if (
      shape?.type !== 'box' ||
      !shape.spring ||
      this.springCooldowns.remaining(shape, player) > 0 ||
      !this.physics.activateSpring(index)
    )
      return false;
    this.springCooldowns.consume(shape, player);
    return true;
  }
  springStatuses(
    player: object = this.springPlayer,
    entities = this.physics.getEntities()
  ): [number, number, boolean][] {
    return entities.flatMap((e, i) =>
      e.shape.type === 'box' && e.shape.spring
        ? [
            [i, Math.ceil(this.springCooldowns.remaining(e.shape, player)), this.physics.isSpringBusy(i)] as [
              number,
              number,
              boolean,
            ],
          ]
        : []
    );
  }
  state: 'ready' | 'running' | 'paused' | 'finished' = 'ready';
  stage!: StageDef;
  balls: Ball[] = [];
  arrivals: Ball[] = [];
  winners: Ball[] = [];
  // 'stalled' when remaining marbles were ranked by proximity instead of arriving.
  finishReason?: 'arrived' | 'stalled';
  // Marbles returned to their previous position after being pushed through a wall.
  rescues = 0;
  protected winnerAt = 0;
  protected winnerOrder: WinnerOrder = 'asc';
  range: [number, number] = [1, 1];
  elapsed = 0;
  dolphins: DolphinSettings = { enabled: false, rows: [], interval: 5 };
  private dolphinContacts = new Set<string>();
  private animalGuardUntil = 0;
  private dolphinNextContacts = new Set<string>();
  private mantaCaughtWaves = new Map<number, string>();
  onFinish: (winners: Ball[]) => void = () => {};
  private walls?: WallGuard;
  private progressAt = 0;
  // Timed devices may hold every marble on purpose until their permanent release.
  private holdUntil = 0;
  // A wedged marble must also outlast every periodic device that could still free it.
  private trapSeconds = 60;

  prepare(stage: StageDef, names: string[], dolphins?: DolphinSettings) {
    const effect = validateDolphins(dolphins, stage);
    this.springCooldowns.reset();
    this.state = 'ready';
    this.stage = stage;
    this.dolphins = effect;
    this.dolphinContacts = new Set();
    this.animalGuardUntil = 0;
    this.dolphinNextContacts = new Set();
    this.mantaCaughtWaves = new Map();
    this.arrivals = [];
    this.winners = [];
    this.winnerAt = 0;
    this.elapsed = 0;
    this.finishReason = undefined;
    this.rescues = 0;
    this.progressAt = 0;
    const props = (stage.entities ?? []).map((e) => e.props);
    this.holdUntil = Math.max(
      0,
      ...(stage.windZones ?? []).map((wind) => Math.max(wind.startAfter ?? 0, wind.stopAfter ?? 0)),
      ...props.map((p) => Math.max(p.timedGate?.releaseAfter ?? 0, p.spinCycle?.releaseAfter ?? 0))
    );
    this.trapSeconds =
      2 *
      Math.max(
        30,
        ...(stage.windZones ?? []).map((w) => w.period ?? 0),
        ...props.map((p) =>
          Math.max(
            p.timedGate?.period ?? 0,
            p.spinCycle?.period ?? 0,
            p.oscillation?.period ?? 0,
            p.sliding?.period ?? 0
          )
        )
      );
    this.walls = new WallGuard(stage);
    this.physics.clearMarbles();
    this.physics.clear();
    this.physics.createStage(stage);
    const ordered = shuffled(names);
    const spawnOffset = (stage.spawnX ?? 12.85) - 12.85;
    this.balls = ordered.map((name, id) => {
      const x = 10.1 + spawnOffset + (id % 10) * 0.61 + (stage.randomizeStart ? (Math.random() - 0.5) * 0.08 : 0),
        y = 5 - Math.floor(id / 10) * 0.62 + (stage.randomizeStart ? (Math.random() - 0.5) * 0.08 : 0);
      this.physics.createMarble(id, x, y);
      return { id, name, color: `hsl(${(id * 137.508) % 360} 85% 72%)`, x, y, angle: 0, stuck: 0 };
    });
  }

  startRace(range: [number, number], order: WinnerOrder = 'asc') {
    if (!this.balls.length) throw new Error('참가자 이름을 먼저 입력해 주세요.');
    this.range = range;
    this.winnerOrder = order;
    this.elapsed = 0;
    this.progressAt = 0;
    this.physics.start();
    this.state = 'running';
  }

  pause() {
    if (this.state === 'running') this.state = 'paused';
    else if (this.state === 'paused') this.state = 'running';
  }

  // Unfinished marbles, closest to the finish first.
  racing() {
    return racingByProgress(this.stage, this.balls);
  }

  // The marble deciding the last winning place triggers the finish slow motion.
  focusBall(racing = this.racing()): Ball | undefined {
    return racing[Math.min(racing.length - 1, Math.max(0, this.range[1] - this.arrivals.length - 1))];
  }

  finishSlowdown() {
    const remaining = this.balls.length - this.arrivals.length;
    if (!remaining || this.winners.length) return 1;
    // The deciding marble is near the finish exactly when enough unfinished marbles are near it.
    let needed = Math.min(remaining, Math.max(1, this.range[1] - this.arrivals.length));
    let allowedFar = remaining - needed;
    const goal = this.stage.goalArea;
    for (const ball of this.balls) {
      if (ball.rank) continue;
      const near = goal ? raceProgress(this.stage, ball) > -goal.radius - 2 : ball.y > this.stage.goalY - 4;
      if (near) {
        if (--needed === 0) return 0.45;
      } else if (--allowedFar < 0) return 1;
    }
    return 1;
  }

  advance() {
    this.physics.step(
      STEP,
      animalsEnabled(this.dolphins) ? (dt, offset) => this.stepDolphins(dt, this.elapsed + offset) : undefined
    );
    this.elapsed += STEP;
    const crossing: { ball: Ball; fraction: number }[] = [];
    let trapped = true;
    for (const ball of this.balls) {
      if (ball.rank) continue;
      let p = this.physics.getMarblePosition(ball.id);
      const onBridge = this.stage.exitBridge ? this.physics.isMarbleOnBridge(ball.id) : undefined;
      // Changing layers mid-step legitimately passes walls of the other layer.
      if (
        this.walls &&
        !(this.stage.bubbleMine && this.physics.isBubblePassenger(ball.id)) &&
        onBridge === ball.onBridge &&
        this.walls.crosses(ball.x, ball.y, p.x, p.y, onBridge ? 2 : 1) &&
        this.physics.getMarbleSpeed(ball.id) < WALL_GUARD_MAX_SPEED
      ) {
        this.physics.placeMarble(ball.id, ball.x, ball.y);
        p = { x: ball.x, y: ball.y, angle: ball.angle };
        this.rescues++;
      }
      // Starting rows can feed in from above. Once inside, the top edge is closed.
      const topLimit = ball.y >= TRACK_TOP_LIMIT ? TRACK_TOP_LIMIT : QUEUE_TOP_LIMIT;
      if (p.y < topLimit) {
        const { vx, vy } = this.physics.getMarbleVelocity(ball.id);
        this.physics.placeMarble(ball.id, p.x, topLimit);
        this.physics.setMarbleVelocity(ball.id, vx, Math.max(vy, -vy * 0.15));
        p.y = topLimit;
      }
      const fraction = finishFraction(this.stage, ball, p);
      const still = Math.hypot(p.x - ball.x, p.y - ball.y) < 0.0002;
      ball.stuck = still ? ball.stuck + STEP : 0;
      if (!still) ball.movingFor = (ball.movingFor ?? 0) + STEP;
      else if (ball.stuck >= 1) ball.movingFor = 0;
      // Ignore a brief nudge, but give a marble that resumes moving a fresh trapping window.
      if (!still && (ball.movingFor ?? 0) >= 4) {
        ball.shakes = 0;
        ball.motionAt = this.elapsed;
      }
      if (ball.stuck > 4) {
        this.physics.shakeMarble(ball.id);
        ball.stuck = 0;
        ball.shakes = (ball.shakes ?? 0) + 1;
      }
      const progress = raceProgress(this.stage, p);
      if (ball.best === undefined || progress > ball.best + PROGRESS) {
        ball.best = progress;
        ball.progressAt = this.progressAt = this.elapsed;
        ball.shakes = 0;
      }
      // A bounce after a nudge is short; rolling on for 2s means the marble got free. Checking for
      // stillness right now instead would need every wedged marble between bounces at once.
      trapped &&=
        (ball.movingFor ?? 0) < 2 &&
        (ball.shakes ?? 0) >= TRAPPED_SHAKES &&
        this.elapsed - Math.max(ball.progressAt ?? 0, ball.motionAt ?? 0, this.holdUntil) > this.trapSeconds;
      ball.px = ball.x;
      ball.py = ball.y;
      ball.x = p.x;
      ball.y = p.y;
      ball.angle = p.angle;
      if (onBridge !== undefined) ball.onBridge = onBridge;
      if (fraction !== undefined) crossing.push({ ball, fraction });
    }
    crossing.sort((a, b) => a.fraction - b.fraction || a.ball.id - b.ball.id);
    for (const { ball } of crossing) this.arrive(ball);
    if (crossing.length) this.progressAt = this.elapsed;
    if (
      this.arrivals.length < this.balls.length &&
      (trapped || this.elapsed - Math.max(this.progressAt, this.holdUntil) > STALL_LIMIT_SECONDS)
    ) {
      // The rest can no longer finish: rank them by depth instead of running forever.
      for (const ball of this.racing()) this.arrive(ball);
      this.finishReason = 'stalled';
    }
    if (!this.winners.length) {
      const trailingWinnersKnown = this.range[1] === this.balls.length && this.arrivals.length >= this.range[0] - 1;
      if (trailingWinnersKnown || this.arrivals.length >= this.range[1]) {
        this.winners = trailingWinnersKnown
          ? [...this.arrivals.slice(this.range[0] - 1), ...this.balls.filter((ball) => !ball.rank)]
          : this.arrivals.slice(this.range[0] - 1, this.range[1]);
        this.winnerAt = performance.now();
      }
    }
    // Membership is fixed at announcement; actual ranks settle as the remaining balls arrive.
    this.winners.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
    if (this.arrivals.length === this.balls.length) {
      this.finishReason ??= 'arrived';
      this.state = 'finished';
      this.onFinish(this.winners);
    }
  }

  private arrive(ball: Ball) {
    ball.mantaCaughtAt = undefined;
    ball.rank = this.arrivals.length + 1;
    this.arrivals.push(ball);
    this.physics.removeMarble(ball.id);
  }
  private stepDolphins(dt: number, elapsed: number) {
    const touching = this.dolphinNextContacts;
    touching.clear();
    const poses = animalPoses(this.dolphins, this.stage, elapsed, dt);
    if (!poses.length) {
      this.dolphinContacts.clear();
      if (!this.balls.some((ball) => !ball.rank && ball.mantaCaughtAt !== undefined))
        return elapsed < this.animalGuardUntil;
    }
    for (const ball of this.balls) {
      if (ball.rank) continue;
      if (this.stage.bubbleMine && this.physics.isBubblePassenger(ball.id)) continue;
      const pos = this.physics.getMarblePosition(ball.id);
      const age = ball.mantaCaughtAt === undefined ? Infinity : elapsed - ball.mantaCaughtAt;
      if (age < MANTA_PENALTY_SECONDS) {
        const velocity = this.physics.getMarbleVelocity(ball.id),
          damping = age < MANTA_HOLD_SECONDS ? 0 : Math.exp(-1.5 * dt);
        // Leave the dynamic body and its collisions active; never carry or teleport it.
        this.physics.setMarbleVelocity(ball.id, velocity.vx * damping, velocity.vy * damping);
      } else {
        ball.mantaCaughtAt = undefined;
      }
      for (const { kind, p, motion, wave, index, halfWidth, halfHeight } of poses) {
        if (Math.abs(pos.x - p.x) > halfWidth || Math.abs(pos.y - p.y) > halfHeight || pos.y > p.waterY + 0.25)
          continue;
        if (kind === 'manta' && age < MANTA_HOLD_SECONDS) continue;
        const key = `${kind === 'manta' ? 'manta:' : ''}${wave}:${index}:${ball.id}`;
        if (
          kind === 'manta' &&
          age >= MANTA_PENALTY_SECONDS &&
          this.mantaCaughtWaves.get(ball.id) !== key &&
          mantaMouthContains(pos, p)
        ) {
          ball.mantaCaughtAt = elapsed;
          this.mantaCaughtWaves.set(ball.id, key);
          this.physics.setMarbleVelocity(ball.id, 0, 0);
          break;
        }
        // Only real outline contacts need WASM velocities and restitution tracking.
        const surface = kind === 'manta' ? mantaContact(pos, p) : dolphinContact(pos, p);
        if (!surface) continue;
        const alreadyHit = this.dolphinContacts.has(key);
        const contact = dolphinBounce(
          { ...pos, ...this.physics.getMarbleVelocity(ball.id) },
          p,
          motion,
          !alreadyHit,
          surface
        );
        if (!contact) continue;
        // Restitution happens once; inward motion is constrained throughout contact.
        if (contact.hit || alreadyHit) touching.add(key);
        if (contact.hit) {
          this.physics.setMarbleVelocity(ball.id, contact.vx, contact.vy);
          // Momentum can carry the marble into a wall after the wave leaves.
          this.animalGuardUntil = elapsed + ANIMAL_IMPACT_GUARD_SECONDS;
        }
      }
    }
    this.dolphinNextContacts = this.dolphinContacts;
    this.dolphinContacts = touching;
    return true;
  }
}
