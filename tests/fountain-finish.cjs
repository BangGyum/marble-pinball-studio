const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, file) =>
  m._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    file
  );
global.fetch = undefined;
const { fountainFinish: stage, fountainBoundary } = require('../src/data/fountain-finish.ts');
const { Race } = require('../src/race.ts');
const { validateStage, saveMaps, readSavedMaps } = require('../src/model.ts');
const { windPower, windTravel } = require('../src/wind-power.ts');
const { encodeScene, decodeScene } = require('../src/lan/protocol.ts');

function inside(x, y) {
  let value = false;
  for (let i = 0, j = fountainBoundary.length - 1; i < fountainBoundary.length; j = i++) {
    const a = fountainBoundary[i],
      b = fountainBoundary[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) value = !value;
  }
  return value;
}

(async () => {
  assert.deepEqual(validateStage(stage), stage);
  let raw;
  const storage = { setItem: (_, value) => (raw = value), getItem: () => raw };
  saveMaps(storage, [{ id: 'fountain', stage }]);
  assert.deepEqual(readSavedMaps(storage)[0].stage, stage, 'wind window survives map export/import');
  const wind = stage.windZones[0];
  for (const invalid of [
    { startAfter: -1 },
    { startAfter: NaN },
    { stopAfter: Infinity },
    { stopAfter: 4 },
    { stopAfter: 0 },
  ])
    assert.throws(() => validateStage({ ...stage, windZones: [{ ...wind, ...invalid }] }));
  for (const time of [0, 3.9, 22, 30, 300]) assert.equal(windPower(wind, time), 0);
  for (const time of [5.95, 11.95, 17.95]) assert.ok(windPower(wind, time) > 0.999);
  let bursts = 0,
    on = false;
  for (let tick = 0; tick < 60 * 40; tick++) {
    const next = windPower(wind, tick / 60) > 0;
    if (next && !on) bursts++;
    on = next;
  }
  assert.equal(bursts, 3, 'exactly three active intervals, never a fourth');
  assert.equal(windTravel(wind, 3), 0);
  assert.equal(windTravel(wind, 22), windTravel(wind, 300), 'fan animation stops with physics');
  for (const t of [3, 5, 8.5, 12, 21, 23])
    assert.ok(Math.abs((windTravel(wind, t + 0.00001) - windTravel(wind, t)) / 0.00001 - windPower(wind, t)) < 0.0001);
  const legacy = { ...wind, startAfter: undefined, stopAfter: undefined };
  assert.ok(windPower(legacy, 25.95) > 0.999, 'legacy wind keeps repeating');

  const race = new Race();
  await race.physics.init();
  const random = Math.random;
  try {
    race.prepare(stage, ['timing']);
    const scene = {
      type: 'scene',
      raceId: 'fountain',
      revision: 0,
      stage,
      settings: { names: 'timing', mapId: 27, order: 'asc', picks: 1 },
      entities: race.physics.getEntities(),
      fixed: stage.entities.map(() => true),
      balls: [],
    };
    const received = decodeScene(JSON.parse(JSON.stringify(encodeScene(scene))));
    assert.deepEqual(received.stage.windZones, stage.windZones, 'LAN viewers receive the complete wind schedule');
    for (const [time, rising] of [
      [5.95, true],
      [22, false],
    ]) {
      race.prepare(stage, ['timing']);
      assert.equal(race.physics.windTime, 0, 'restarting resets the three-pulse schedule');
      race.physics.placeMarble(0, 12, 44);
      race.physics.setMarbleVelocity(0, 0, 0);
      race.physics.windTime = time;
      race.physics.step(1 / 60);
      assert.equal(race.physics.getMarbleVelocity(0).vy < 0, rising, 'physical thrust follows the finite schedule');
    }
    for (const count of process.argv[2] ? [Number(process.argv[2])] : [1, 10, 30, 100, 300]) {
      for (const initial of process.argv[3] ? [Number(process.argv[3])] : [123456, 271828, 314159]) {
        let seed = initial;
        Math.random = () => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        race.prepare(
          stage,
          Array.from({ length: count }, (_, i) => String(i))
        );
        race.startRace([1, count]);
        const entry = new Map(),
          depths = new Map(),
          lifted = new Set();
        let escaped = 0,
          first = 0;
        while (race.state === 'running' && race.elapsed < 60) {
          race.advance();
          for (const b of race.balls) {
            if (b.rank) continue;
            if (!inside(b.x, b.y)) escaped++;
            if (!entry.has(b.id) && b.y >= 34) entry.set(b.id, race.elapsed);
            if (b.y > 34) {
              const depth = Math.max(depths.get(b.id) ?? 0, b.y);
              depths.set(b.id, depth);
              if (depth - b.y > 3) lifted.add(b.id);
            }
          }
          if (!first && race.arrivals.length) first = race.elapsed;
        }
        const order = [...entry.keys()].sort((a, b) => entry.get(a) - entry.get(b));
        let reversals = 0;
        for (let i = 0; i < order.length; i++)
          for (let j = i + 1; j < order.length; j++)
            if (race.balls[order[i]].rank > race.balls[order[j]].rank) reversals++;
        const result = {
          count,
          seed: initial,
          first: +first.toFixed(2),
          finish: +race.elapsed.toFixed(2),
          arrived: race.arrivals.length,
          reason: race.finishReason,
          escaped,
          rescues: race.rescues,
          lifted: lifted.size,
          reversals,
          remaining: race.balls
            .filter((b) => !b.rank)
            .slice(0, 5)
            .map((b) => [b.id, +b.x.toFixed(2), +b.y.toFixed(2)]),
        };
        console.log(JSON.stringify(result));
        assert.equal(escaped, 0, 'every active marble stays within the closed outer walls');
        assert.equal(race.finishReason, 'arrived', 'all marbles finish without timeout ranking');
        assert.equal(race.arrivals.length, count);
        assert.ok(race.elapsed < 40, 'even dense fields drain promptly');
        assert.equal(race.rescues, 0, 'no stuck-marble rescue');
        if (count >= 10) {
          assert.ok(lifted.size > 0, 'the fountain actually launches marbles upward');
          assert.ok(reversals > 0, 'the final chamber changes the entry order');
        }
      }
    }
    for (const [x, y, vx, vy] of [
      [4.4, 45, 0, 0],
      [43.6, 45, 0, 0],
      [20.7, 45.25, 0, 0],
      [27.3, 45.25, 0, 0],
      [24, 50, 0, 0],
      [24, -19.5, 0, 0],
      [24, -18, 0, -45],
      [15, 38, -40, -35],
      [33, 38, 40, -35],
    ]) {
      race.prepare(stage, ['last marble']);
      race.startRace([1, 1]);
      race.elapsed = race.physics.windTime = 22;
      race.physics.placeMarble(0, x, y);
      race.physics.setMarbleVelocity(0, vx, vy);
      while (race.state === 'running' && race.elapsed < 45) {
        race.advance();
        const ball = race.balls[0];
        assert.ok(inside(ball.x, ball.y), `release/fast impact stays inside at ${ball.x},${ball.y}`);
      }
      assert.equal(race.finishReason, 'arrived', `last marble drains from ${x},${y} after wind stops`);
      assert.equal(race.rescues, 0);
    }
    console.log('PASS nine stopped-wind release and high-speed containment cases');
  } finally {
    Math.random = random;
    race.physics.dispose();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
