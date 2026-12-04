const assert = require('node:assert/strict');
const fs = require('node:fs'),
  ts = require('typescript');
require.extensions['.ts'] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    file
  );
global.fetch = undefined;
const { Box2dPhysics } = require('../src/physics-box2d.ts');
const { validateStage } = require('../src/model.ts');

const props = { density: 1, restitution: 1, angularVelocity: 0 };
const fragile = () => ({
  position: { x: 0, y: 0 },
  type: 'static',
  shape: { type: 'circle', radius: 0.2 },
  props: { ...props, life: 1 },
});
const wall = {
  position: { x: 50, y: 0 },
  type: 'static',
  shape: {
    type: 'polyline',
    rotation: 0,
    backing: 0.3,
    points: [
      [0, -2],
      [0, 2],
    ],
  },
  props,
};
const stage = (entities) => validateStage({ title: 'Physics regression', goalY: 30, entities });

(async () => {
  const physics = new Box2dPhysics();
  await physics.init();
  try {
    const { roundhouse } = require('../src/data/roundhouse.ts');
    const { orbitalLock } = require('../src/data/orbital-lock.ts');
    const { zigzagRapids } = require('../src/data/zigzag-rapids.ts');
    for (const map of [roundhouse, orbitalLock, zigzagRapids]) {
      physics.createStage(map);
      for (let id = 0; id < 300; id++) physics.createMarble(id, 12 + (id % 10) * 0.61, -5 - Math.floor(id / 10) * 0.62);
      physics.start();
      physics.step(1 / 60);
      assert.equal(physics.marbleMap[0].IsBullet(), false, `${map.title}: slow dense marbles avoid pairwise CCD`);
      physics.placeMarble(0, 24, -25);
      physics.setMarbleVelocity(0, 80, 0);
      const worldStep = physics.world.Step;
      let fastSweep;
      physics.world.Step = (...args) => {
        fastSweep ??= physics.marbleMap[0].IsBullet();
        return worldStep.apply(physics.world, args);
      };
      try {
        physics.step(1 / 60);
        assert.equal(fastSweep, true, `${map.title}: fast marbles retain CCD before collision resolution`);
      } finally {
        physics.world.Step = worldStep;
      }
      physics.placeMarble(0, 24, -25);
      for (let id = 63; id < 300; id++) physics.removeMarble(id);
      physics.step(1 / 60);
      assert.equal(
        physics.marbleMap[0].IsBullet(),
        false,
        `${map.title}: thinning the field preserves its collision mode`
      );
      for (let frame = 0; frame < 121; frame++) physics.step(1 / 60);
      assert.equal(
        physics.marbleMap[0].IsBullet(),
        false,
        `${map.title}: the dense inlet retains its optimized mode as the race advances`
      );
      if (map === roundhouse) {
        physics.placeMarble(0, 24, 51);
        physics.step(1 / 60);
        assert.equal(physics.marbleMap[0].IsBullet(), true, 'the lower train yard retains continuous pair contacts');
      }
      physics.clearMarbles();
      physics.clear();

      physics.createStage(map);
      physics.createMarble(0, 12, -5);
      physics.start();
      physics.step(1 / 60);
      assert.equal(physics.marbleMap[0].IsBullet(), true, `${map.title}: the small-field solver retains CCD`);
      physics.clearMarbles();
      physics.clear();

      physics.createStage({ ...map, entities: map.entities.filter((entity) => entity.type === 'static') });
      physics.createMarble(0, 12, -5);
      physics.start();
      physics.step(1 / 60);
      assert.equal(physics.marbleMap[0].IsBullet(), true, `${map.title}: an edited static small map retains CCD`);
      physics.clearMarbles();
      physics.clear();
    }
    console.log('PASS roundhouse, orbital and rapids dense slow/fast CCD and small-field collision protection');

    const { neonJackpot } = require('../src/data/neon-jackpot.ts');
    const originalRandom = Math.random;
    const crowdedLaunch = async (map, warmed) => {
      const spawn = Array.from({ length: 300 }, (_, id) => ({
        id,
        x: 10.1 + (map.spawnX - 12.85) + (id % 10) * 0.61,
        y: 5 - Math.floor(id / 10) * 0.62,
      }));
      const physics = new Box2dPhysics();
      await physics.init();
      let seed = 42;
      Math.random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 2 ** 32;
      };
      try {
        physics.createStage(map);
        for (const { id, x, y } of spawn) physics.createMarble(id, x, y);
        if (warmed) {
          const before = seed;
          const warmup = physics.createStartWarmup(map, spawn);
          try {
            for (let i = 0; i < 18; i++) warmup.step(1 / 60);
          } finally {
            warmup.dispose();
          }
          assert.equal(seed, before, 'the warmup does not consume the live random sequence');
          assert.deepEqual(
            spawn.map(({ id }) => physics.getMarblePosition(id)).map(({ x, y }) => [x, y]),
            spawn.map(({ x, y }) => [Math.fround(x), Math.fround(y)]),
            'warmup leaves every original body at the ready position'
          );
        }
        physics.start();
        const { personalSpringEntity } = require('../src/personal-spring.ts');
        const spring = personalSpringEntity(map, { x: map.spawnX, y: 8.5, direction: -Math.PI / 2 });
        for (let i = 0; i < 180; i++) {
          if (i === 48) {
            physics.createEntities([spring]);
            assert.equal(
              physics.activateSpring(physics.getEntities().findIndex((e) => e.shape === spring.shape)),
              true
            );
          }
          if (i === 87) physics.removeSpring(spring.shape);
          physics.step(1 / 60);
        }
        return spawn.map(({ id }) => ({ ...physics.getMarblePosition(id) }));
      } finally {
        Math.random = originalRandom;
        physics.dispose();
      }
    };
    for (const map of [neonJackpot, orbitalLock])
      assert.deepEqual(await crowdedLaunch(map, true), await crowdedLaunch(map, false), map.title);
    console.log('PASS isolated 300-marble warmup preserves ready bodies, random sequence and launch physics');

    for (const [substeps, speed] of [
      [4, 80],
      [16, 20],
      [16, 40],
      [16, 60],
    ]) {
      physics.clearMarbles();
      physics.clear();
      physics.createStage(stage(substeps === 16 ? [fragile(), wall] : [fragile()]));
      physics.createMarble(0, -0.6, 0);
      physics.start();
      physics.vector.Set(speed, 0);
      physics.marbleMap[0].SetLinearVelocity(physics.vector);
      physics.step(1 / 60);
      assert.ok(physics.marbleMap[0].GetLinearVelocity().x < 0, 'the marble physically bounced');
      assert.equal(
        physics.getEntities().some((e) => e.life > 0),
        false,
        `a transient collision destroys the obstacle with ${substeps} substeps at speed ${speed}`
      );
      physics.step(1 / 60);
      assert.equal(physics.world.GetBodyCount(), substeps === 16 ? 2 : 1, 'the removed body is destroyed once');
    }
    physics.clearMarbles();
    physics.clear();
    physics.createStage(stage([{ ...fragile(), props: { ...props, life: 2 } }]));
    physics.createMarble(0, -0.3, 0);
    physics.start();
    physics.step(1 / 60);
    assert.equal(physics.getEntities()[0].life, 1, 'one sustained contact consumes one life');
    physics.step(1 / 60);
    assert.equal(physics.getEntities()[0].life, 1, 'substeps do not consume extra life');
    physics.vector.Set(-3, 0);
    physics.marbleMap[0].SetTransform(physics.vector, 0);
    physics.step(1 / 60);
    physics.vector.Set(-0.3, 0);
    physics.marbleMap[0].SetTransform(physics.vector, 0);
    physics.marbleMap[0].SetAwake(true);
    physics.step(1 / 60);
    assert.equal(physics.getEntities().length, 0, 'a second distinct contact destroys a two-life obstacle');
    physics.clearMarbles();
    physics.clear();
    physics.createStage(
      stage([
        {
          position: { x: 0, y: 0 },
          type: 'kinematic',
          shape: { type: 'box', width: 0.2, height: 0.2, rotation: 0 },
          props: { ...props, life: 1, angularVelocity: 1, spinCycle: { period: 2, runFor: 1, phase: 0, idleSpeed: 0 } },
        },
      ])
    );
    physics.createMarble(0, -0.3, 0);
    physics.start();
    physics.step(1 / 60);
    assert.equal(physics.getEntities().length, 0, 'an initially touching moving obstacle also breaks');
    physics.step(1 / 60);
    assert.equal(physics.world.GetBodyCount(), 1, 'removed moving obstacles are not updated after native destruction');
    console.log('PASS transient breakable collisions in 4 and 16 substeps');

    // Reusing an engine must release JS wrappers as well as native bodies after a reset.
    const B = physics.Box2D;
    const cacheSize = (name) => Object.keys(B.getCache(B[name])).length;
    const cacheClasses = ['b2Body', 'b2Fixture', 'b2Filter', 'b2ContactEdge', 'b2Contact'];
    const reset = () => {
      physics.clearMarbles();
      physics.clear();
      for (const name of cacheClasses) assert.equal(cacheSize(name), 0, `${name} wrappers are released on reset`);
      assert.equal(cacheSize('b2Vec2'), 1, 'only the engine-owned reusable vector remains');
    };
    reset();
    const boost = {
      position: { x: 2, y: 5 },
      type: 'static',
      shape: { type: 'box', width: 2, height: 1, rotation: 0, boostSpeed: 20 },
      props: { ...props, life: -1 },
    };
    const reusable = stage([boost, wall]);
    for (let run = 0; run < 12; run++) {
      physics.createStage(reusable);
      for (let id = 0; id < 4; id++) physics.createMarble(id, 1 + id * 0.6, 5);
      physics.start();
      for (let i = 0; i < 12; i++) physics.step(1 / 60);
      physics.removeMarble(0);
      // Clearing one side must retain live marble wrappers and their object identities.
      const live = physics.marbleMap[1];
      physics.clear();
      assert.strictEqual(B.wrapPointer(B.getPointer(live), B.b2Body), live);
      assert.ok(Number.isFinite(physics.getMarblePosition(1).x));
      reset();
    }
    console.log('PASS wrapper cleanup over repeated maps and live body identity preservation');

    physics.createStage(stage([wall]));
    const fixed = physics.entities[0].body;
    const originalPosition = fixed.GetPosition,
      originalAngle = fixed.GetAngle;
    let fixedReads = 0;
    fixed.GetPosition = () => {
      fixedReads++;
      return originalPosition.call(fixed);
    };
    fixed.GetAngle = () => {
      fixedReads++;
      return originalAngle.call(fixed);
    };
    physics.step(1 / 60);
    assert.deepEqual(physics.getEntities(0.5)[0], { x: 50, y: 0, angle: 0, shape: wall.shape, life: -1 });
    assert.equal(fixedReads, 0, 'fixed obstacles need no WASM pose reads for stepping or drawing');
    fixed.GetPosition = originalPosition;
    fixed.GetAngle = originalAngle;
    reset();

    const windModule = require('../src/wind-power.ts'),
      originalPower = windModule.windPower;
    let powerCalls = 0;
    windModule.windPower = (...args) => {
      powerCalls++;
      return originalPower(...args);
    };
    try {
      physics.createStage({
        ...stage([]),
        windZones: [
          { type: 'directional', x: 0, y: 5, width: 10, height: 10, velocityX: 3, velocityY: -2 },
          { type: 'vortex', x: 0, y: 5, radius: 10, speed: 2 },
        ],
      });
      for (let id = 0; id < 10; id++) physics.createMarble(id, id * 0.6, 5);
      physics.start();
      for (let i = 0; i < 3; i++) physics.step(1 / 60);
      assert.equal(powerCalls, 6, 'wind timing is evaluated once per zone per step, independent of marble count');
    } finally {
      windModule.windPower = originalPower;
      reset();
    }
    physics.dispose();
    physics.dispose();
    assert.equal(cacheSize('b2Vec2'), 0, 'disposing frees the owned vector');
    assert.equal(cacheSize('b2World'), 0, 'disposing frees the owned world');
    console.log('PASS static pose reads, shared wind timing and idempotent engine disposal');
  } finally {
    physics.dispose();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
