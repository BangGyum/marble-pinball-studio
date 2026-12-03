const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    file
  );

const calls = [],
  bitmaps = [];
const context = () =>
  new Proxy(
    {},
    {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'measureText') return (text) => ({ width: text.length * parseFloat(target.font) });
        if (key === 'getTransform') return () => ({ a: 1, b: 0 });
        if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => ({ addColorStop() {} });
        return (...args) => calls.push([key, ...args]);
      },
    }
  );
global.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.ctx = context();
    this.ctx.canvas = this;
    bitmaps.push(this);
  }
  getContext() {
    return this.ctx;
  }
};
global.window = { addEventListener() {} };
global.devicePixelRatio = 1;
global.requestAnimationFrame = () => 1;
global.ResizeObserver = class {
  observe() {}
};
const ctx = context(),
  canvas = {
    getContext: () => ctx,
    addEventListener() {},
    getBoundingClientRect: () => ({ width: 1000, height: 600 }),
  };
const { BackgroundCache } = require('../src/background-cache.ts');
const { RenderCache } = require('../src/render-cache.ts');
const { drawMarbleLabel } = require('../src/marble-art.ts');
const { drawEntities } = require('../src/draw.ts');
const { drawRoundhouseArt } = require('../src/roundhouse-art.ts');
const { roundhouse: roundhouseStage } = require('../src/data/roundhouse.ts');
const { drawOrbitalArt } = require('../src/orbital-art.ts');
const { orbitalLock } = require('../src/data/orbital-lock.ts');
const { fractureCanyon } = require('../src/data/fracture-canyon.ts');
const { drawMapOverlay } = require('../src/map-art.ts');
const { setSceneTheme } = require('../src/scene-theme.ts');
const { setMarbleDesign } = require('../src/marble-design.ts');
const { visibleArt } = require('../src/art-visibility.ts');
const { Game } = require('../src/game.ts');
const { LanView } = require('../src/lan/view.ts');
const { drawPlacedSprings, preparePlacedSpringStroke } = require('../src/lan/spring-placement.ts');
const { drawWind } = require('../src/wind-render.ts');

{
  const { neonJackpot: stage } = require('../src/data/neon-jackpot.ts');
  const view = new LanView(canvas);
  const entities = stage.entities.map((e) => ({ ...e.position, angle: 0, shape: e.shape }));
  const fixed = stage.entities.map((e) => e.type === 'static');
  const scene = { raceId: 'jackpot-field', stage, settings: {}, balls: [], entities, fixed };
  view.setScene(scene);
  const bounds = { left: 14, right: 34, top: 23, bottom: 48 };
  const devices = view.drawCrowdedField(scene, bounds, 36, 1);
  const firstMoving = fixed.indexOf(false);
  assert.ok(firstMoving > 0);
  assert.equal(devices[0], view.entities[firstMoving], 'moving blades use the current live transform');
  calls.length = 0;
  assert.equal(view.drawCrowdedField(scene, { ...bounds, top: 24, bottom: 49 }, 36, 1), devices);
  assert.deepEqual(
    calls.map(([name]) => name),
    ['drawImage'],
    'small camera movements reuse the static rails'
  );
  assert.notEqual(view.drawCrowdedField(scene, bounds, 40, 1), devices, 'zoom refreshes the artwork');
  const previous = view.crowdedField;
  setSceneTheme('beige');
  view.drawCrowdedField(scene, bounds, 40, 1);
  assert.notEqual(view.crowdedField, previous, 'the field uses the new theme');
  setSceneTheme('dark');
  assert.equal(view.drawCrowdedField(scene, bounds, 40, 4), undefined, 'large viewports use live drawing');
  console.log('PASS crowded jackpot caches static rails and keeps moving blades, zoom and theme live');
}

for (const builtin of [roundhouseStage, orbitalLock]) {
  const view = new LanView(canvas);
  const stage = { ...builtin };
  const entities = stage.entities.map((e) => ({ ...e.position, angle: 0, shape: e.shape }));
  const fixed = stage.entities.map((e) => e.type === 'static');
  const scene = { raceId: stage.title, stage, settings: {}, balls: [], entities, fixed };
  view.setScene(scene);
  const bounds = { left: 10, right: 38, top: 0, bottom: 23 };
  const devices = view.drawCrowdedField(scene, bounds, 36, 1);
  const live = view.entities.filter((entry, i) => !fixed[i] && entry.shape.collisionLayer !== 2);
  assert.ok(live.length > 0);
  assert.deepEqual(
    devices.filter((entry) => live.includes(entry)),
    live
  );
  if (stage.exitBridge) assert.ok(devices.every((entry) => entry.shape.collisionLayer !== 2));
  calls.length = 0;
  assert.equal(view.drawCrowdedField(scene, { ...bounds, top: 1, bottom: 24 }, 36, 1), devices);
  assert.deepEqual(
    calls.map(([name]) => name),
    ['drawImage']
  );
  console.log(`PASS ${stage.title} reuses the ground layer and keeps moving devices and the elevated deck live`);
}

{
  const wind = {
    type: 'directional',
    x: 80,
    y: 60,
    width: 16,
    height: 10,
    velocityX: 10,
    velocityY: 0,
    fan: { x: 20, y: 8, radius: 1.35, front: true },
  };
  const strokes = (view) => {
    calls.length = 0;
    drawWind(ctx, [wind], 0, 40, view, false);
    return calls.slice();
  };
  const all = strokes();
  assert.ok(all.some(([method]) => method === 'stroke'));
  assert.deepEqual(
    strokes({ left: 27, right: 30, top: 4, bottom: 12 }),
    all,
    'keep streaks reaching into the viewport from an offset fan'
  );
  assert.equal(
    strokes({ left: 70, right: 90, top: 50, bottom: 70 }).length,
    0,
    'skip a distant fan even when its physics zone is visible'
  );
  console.log('PASS LAN wind artwork uses its visible source and keeps the blades and streaks');
}

{
  const layer = context();
  layer.canvas = { width: 0, height: 0, getContext: () => layer };
  const view = new LanView({ ...canvas, ownerDocument: { createElement: () => layer.canvas } });
  const stage = { width: 26, goalY: 100, entities: [] };
  view.setScene({
    raceId: 'large-minimap',
    revision: 1,
    stage,
    settings: {},
    entities: [],
    fixed: [],
    balls: Array.from({ length: 300 }, (_, id) => ({ id, name: String(id), color: '#fff' })),
  });
  view.state = 'running';
  let fieldPaints = 0;
  view.cache.drawMinimap = () => fieldPaints++;
  const paint = (time, y) => {
    view.lastDraw = time;
    view.renderMinimap([], time / 1000, { x: 12, y });
  };
  calls.length = 0;
  paint(1000, 10);
  paint(1017, 20);
  assert.equal(fieldPaints, 1, 'map devices and marbles share one minimap sample');
  const rectangles = calls.filter(([method]) => method === 'strokeRect');
  assert.equal(rectangles.length, 4);
  assert.equal(rectangles[2][2] - rectangles[0][2], 10, 'camera tracking updates between minimap samples');
  view.focusedBallId = 42;
  paint(1034, 20);
  assert.equal(fieldPaints, 2, 'changing focus refreshes the highlighted marker immediately');
  paint(1120, 20);
  assert.equal(fieldPaints, 3);
  view.recording = true;
  paint(1137, 20);
  assert.equal(fieldPaints, 4, 'recordings render the live minimap at the output cadence');
  console.log('PASS crowded LAN minimap reuses the field while camera, selection and recording stay live');
}

{
  const springs = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    ownerName: `참가자${i}`,
    x: 4 + i * 2,
    y: 12,
    direction: (i * Math.PI) / 4,
    activatedAt: 0,
  }));
  const paint = (elapsed) => {
    calls.length = 0;
    drawPlacedSprings(ctx, springs, '0', 42, elapsed, false, { left: 0, right: 30, top: 0, bottom: 20 }, 2);
    return calls.filter(([method]) => method === 'drawImage');
  };
  const start = bitmaps.length;
  assert.equal(paint(0).length, 8);
  assert.equal(bitmaps.length - start, 1, 'eight directions share the same bitmap');
  const returning = paint(0.31);
  assert.equal(returning.length, 3 * springs.length);
  const [face, coil, foot] = returning;
  assert.equal(face[9], face[5] / (face[4] / face[8]), 'the contact surface keeps its height');
  assert.equal(foot[9], foot[5] / (foot[4] / foot[8]), 'the mounting foot keeps its height');
  assert.equal(face[7] + face[9], coil[7]);
  assert.ok(Math.abs(coil[7] + coil[9] - foot[7]) < 1e-9, 'the winding meets both ends');
  for (let tick = 0; tick < 39; tick++) paint(tick / 60);
  const warm = bitmaps.length;
  for (let tick = 0; tick < 39; tick++) paint(tick / 60);
  assert.equal(bitmaps.length, warm, 'a second run allocates no new bitmaps');
  assert.equal(paint(0.65).length, 0, 'expired springs never draw a cached sprite');
  assert.equal(calls.length, 0, 'after all springs expire the renderer makes no canvas calls');
  preparePlacedSpringStroke(48);
  const preparedStroke = bitmaps.length;
  drawPlacedSprings(
    ctx,
    springs.map((spring) => ({ ...spring, activatedAt: undefined })),
    '0',
    48,
    0,
    false,
    { left: 0, right: 30, top: 0, bottom: 20 },
    1
  );
  assert.equal(bitmaps.length, preparedStroke, 'own and peer resting sprites are prepared at the race density');
  for (let tick = 0; tick < 39; tick++)
    drawPlacedSprings(ctx, springs, '0', 48, tick / 60, false, { left: 0, right: 30, top: 0, bottom: 20 }, 1);
  assert.equal(bitmaps.length, preparedStroke, 'the first stroke and return reuse the samples prepared in the lobby');
  const { drawPersonalSpring } = require('../src/personal-spring-art.ts');
  for (let i = 0; i < 16; i++) drawPersonalSpring(ctx, 0.9, 0.18, 0, 160, `rgb(${i},100,120)`, 2);
  const allocated = bitmaps.slice(start).filter((canvas) => canvas.width > 1);
  assert.ok(allocated.length <= 12);
  assert.ok(allocated.reduce((sum, canvas) => sum + canvas.width * canvas.height, 0) <= 3 * 1024 * 1024);
  console.log('PASS eight LAN springs share artwork through the exact return stroke and expiry');
}

{
  const layout = ['own', 'peer'].map((id, i) => ({ id, ownerName: id, x: 5 + i * 5, y: 8, direction: -Math.PI / 2 }));
  const positions = (springs, elapsed, pressed, confirmed = false) => {
    calls.length = 0;
    drawPlacedSprings(
      ctx,
      springs,
      'own',
      42,
      elapsed,
      false,
      { left: 0, right: 20, top: 0, bottom: 20 },
      1,
      undefined,
      pressed,
      confirmed
    );
    return calls.filter(([method]) => method === 'translate').map(([, , y]) => y);
  };
  const rest = positions(layout, 1, false);
  const press = positions(layout, 1, true);
  assert.ok(press[0] < rest[0] && press[0] > rest[0] - 0.3);
  assert.equal(press[1], rest[1], 'an unconfirmed press only moves the owner sprite');
  assert.deepEqual(positions(layout, 1, false), rest, 'a rejected press returns to rest');
  const confirmed = [{ ...layout[0], activatedAt: 1 }, layout[1]];
  assert.deepEqual(positions(confirmed, 1, true), press, 'acknowledgement does not rewind the initial movement');
  assert.deepEqual(
    positions(confirmed, 0.95, false, true),
    press,
    'a confirmed peer stroke shows the initial pose before the first physical snapshot'
  );
  assert.ok(positions(confirmed, 1 + 1 / 60, false)[0] < press[0], 'the authoritative first step takes over');
  console.log('PASS local spring press, rollback, and handoff to authoritative motion');
}

// Starting a goal-area map zooms out; a sharper ready bitmap is still valid.
{
  const originalPerformance = global.performance;
  let clock = 1000;
  global.performance = { now: () => clock };
  try {
    const cache = new RenderCache(),
      marble = { id: 0, name: '줌 검증', color: '#fff', x: 0, y: 0 };
    cache.beginFrame();
    assert.equal(cache.drawBall(ctx, marble, 40, 1.75), true);
    const allocated = bitmaps.length,
      body = bitmaps.at(-2),
      label = bitmaps.at(-1);
    clock += 3;
    for (const [scale, dpr] of [
      [6, 1.75],
      [2, 1],
      [40, 1.75],
    ]) {
      calls.length = 0;
      assert.equal(cache.drawBall(ctx, marble, scale, dpr), true, 'zoom-out must reuse the sharper ready sprites');
      const images = calls.filter(([method]) => method === 'drawImage');
      assert.equal(images[0][1], body);
      assert.equal(images[1][1], label);
      const inkTop = images[1][3] + 4 / scale; // Four pixels of padding above the name bitmap.
      assert.ok((inkTop - marble.y - 0.25) * scale >= 1.99, 'overview labels clear the marble by two pixels');
      drawMarbleLabel(ctx, marble.name, marble.color, marble.x, marble.y, scale);
      const baseline = calls.at(-1)[3];
      assert.ok(Math.abs((baseline - inkTop) * scale - 12) < 1e-8, 'fallback and cached names align');
      assert.equal(images[0][4], body.width / 1.75 / 40, 'the marble retains its world-space radius');
      assert.equal(bitmaps.length, allocated, 'zoom and lower canvas density do not allocate replacement sprites');
      assert.equal(cache.warming, false);
    }
    cache.beginFrame();
    assert.equal(cache.drawBall(ctx, marble, 80, 2), true, 'zoom-in creates a sharper sprite when needed');
    assert.equal(bitmaps.length, allocated + 2);
    clock += 3;
    assert.equal(cache.drawBall(ctx, marble, 6, 1), true);
    const shrunkLabel = calls.at(-1),
      font = parseFloat(shrunkLabel[1].ctx.font),
      factor = (shrunkLabel[4] / (shrunkLabel[1].width / 2)) * 6;
    assert.ok(Math.abs(font * factor - 12) < 1e-10, 'reusing a larger label retains its 12px CSS font size');
    assert.equal(cache.drawBall(ctx, { ...marble }, 6, 1), false, 'new marbles still respect the frame budget');
    marble.color = '#f00';
    assert.equal(cache.drawBall(ctx, marble, 6, 1), false, 'a different color cannot reuse the old appearance');

    const launch = new RenderCache();
    launch.beginFrame(67);
    assert.equal(launch.drawBall(ctx, marble, 36, 1), true);
    const preparedCount = bitmaps.length;
    launch.beginFrame();
    assert.equal(launch.drawBall(ctx, marble, 67, 1), true);
    assert.equal(bitmaps.length, preparedCount, 'the wider starting grid prepares both sprites for race zoom');
  } finally {
    global.performance = originalPerformance;
  }
  console.log('PASS ready-to-race zoom and adaptive density reuse sharp sprites with unchanged size and color');
}

{
  const cache = new RenderCache(),
    balls = Array.from({ length: 100 }, (_, id) => ({
      id,
      name: `구슬 ${id}`,
      color: `hsl(${id} 85% 72%)`,
      x: 0,
      y: 0,
    }));
  for (const ball of balls) cache.drawBall(ctx, ball, 16, 1.75);
  const warm = bitmaps.length;
  for (const dpr of [1.75, 1.5, 1.25, 1, 1.75]) {
    cache.beginFrame();
    for (const ball of balls) {
      assert.equal(cache.drawBall(ctx, ball, 6, dpr), true, '100-marble overview must keep using its ready bitmaps');
      assert.equal(cache.drawBall(ctx, ball, 2, dpr), true, 'zooming out again must not fall back to vector labels');
    }
  }
  assert.equal(bitmaps.length, warm, 'camera and adaptive-density changes allocate zero new sprites');
  console.log('PASS 100 marbles retain their sprites across overview, 35% zoom and all adaptive-density steps');
}

// A slow body upload must yield before starting the separate label upload.
{
  const originalPerformance = global.performance,
    originalCanvas = global.OffscreenCanvas;
  let clock = 1000;
  global.performance = { now: () => clock };
  global.OffscreenCanvas = class extends originalCanvas {
    constructor(w, h) {
      super(w, h);
      clock += 3;
    }
  };
  try {
    const cache = new RenderCache(),
      main = context(),
      marble = { id: 0, name: 'Slow upload', color: '#fff', x: 0, y: 0 };
    let mainPaints = 0;
    main.drawImage = () => mainPaints++;
    const allocated = bitmaps.length;
    cache.beginFrame();
    calls.length = 0;
    assert.equal(cache.drawBall(main, marble, 40, 1), false);
    assert.equal(bitmaps.length - allocated, 1, 'do not start a label after the body exhausts the 2ms budget');
    assert.equal(mainPaints, 0, 'fallback must not paint a marble twice');
    assert.equal(cache.warming, true);
    cache.beginFrame();
    assert.equal(cache.drawBall(main, marble, 40, 1), true, 'the retained body allows the label to finish next frame');
    assert.equal(bitmaps.length - allocated, 2);
  } finally {
    global.performance = originalPerformance;
    global.OffscreenCanvas = originalCanvas;
  }
  console.log('PASS slow body uploads yield before labels without duplicate drawing or lost cache progress');
}

// A minimap first painted before the canyon image arrives must not stay untextured.
{
  const originalDocument = global.document,
    texture = { complete: false, naturalWidth: 0 };
  global.document = { getElementById: () => texture };
  try {
    const cache = new RenderCache();
    cache.drawMinimap(ctx, fractureCanyon, [], 2, 1);
    const first = bitmaps.at(-1);
    texture.complete = true;
    texture.naturalWidth = 512;
    cache.drawMinimap(ctx, fractureCanyon, [], 2, 1);
    const loaded = bitmaps.at(-1);
    assert.notEqual(loaded, first, 'late canyon texture arrival invalidates the minimap bitmap');
    assert.ok(calls.some((call) => call[0] === 'drawImage' && call[1] === texture));
    cache.drawMinimap(ctx, fractureCanyon, [], 2, 1);
    assert.equal(bitmaps.at(-1), loaded, 'loaded textures stay cached on later frames');
  } finally {
    global.document = originalDocument;
  }
  console.log('PASS late canyon textures refresh the minimap once and retain warm-frame caching');
}

calls.length = 0;

// A settled preparation screen must not compete with the entry overlay for paints.
{
  const listen = window.addEventListener;
  let loaded;
  window.addEventListener = (type, handler, capture) => {
    if (type === 'load' && capture) loaded = handler;
  };
  const game = new Game(canvas);
  window.addEventListener = listen;
  game.state = 'ready';
  let paints = 0;
  game.render = () => paints++;
  for (let i = 0; i < 240; i++) game.frame(1000 + (i * 1000) / 60);
  assert.equal(paints, 1, 'ready screen paints once, then stays idle without changes');
  game.setZoom(0.8);
  game.frame(5100);
  assert.equal(paints, 2, 'zoom still repaints the preparation screen');
  game.renderCache.warming = true;
  game.frame(5120);
  assert.equal(paints, 3, 'unfinished sprites still warm at frame cadence');
  game.renderCache.warming = false;
  game.dolphins = { enabled: true };
  game.frame(5140);
  assert.equal(paints, 4, 'enabled animal preview remains animated');
  game.dolphins.enabled = false;
  loaded();
  game.frame(5160);
  assert.equal(paints, 5, 'late image loads refresh an otherwise idle screen');
  console.log('PASS idle preparation avoids periodic paints while zoom, warmup and animal preview remain live');
}

const canyonMini = new RenderCache(),
  canyonEntities = fractureCanyon.entities.map((e) => ({
    x: e.position.x,
    y: e.position.y,
    angle: 0,
    shape: e.shape,
    life: -1,
  }));
canyonMini.drawMinimap(ctx, fractureCanyon, canyonEntities, 2, 1);
const canyonPaints = () => calls.filter((call) => call[0] === 'fillText' && call[1] === 'CANYON').length;
assert.equal(canyonPaints(), 1, 'the canyon minimap paints the same rock scenery as the main view');
canyonMini.drawMinimap(ctx, fractureCanyon, canyonEntities, 2, 1);
assert.equal(canyonPaints(), 1, 'the static canyon minimap scenery is cached');

const backgrounds = new BackgroundCache(200, 100),
  stages = [{}, {}, {}];
let painted = 0;
const draw = (stage) =>
  backgrounds.draw(ctx, stage, 'test', { x: 0, y: 0, width: 10, height: 10, density: 1 }, () => painted++);
draw(stages[0]);
const first = bitmaps.at(-1);
draw(stages[1]);
const second = bitmaps.at(-1);
draw(stages[0]);
draw(stages[2]);
assert.equal(painted, 3, 'a recent map reuses its background');
assert.equal(first.width, 10, 'least recently used eviction preserves the active map');
assert.equal(second.width, 1, 'eviction releases the pixel backing store');
draw(stages[1]);
assert.equal(painted, 4, 'evicted maps regenerate safely');
const capped = new BackgroundCache();
capped.draw(ctx, {}, 'large', { x: 0, y: -30, width: 200, height: 335, density: 36 }, () => {});
assert.ok(
  bitmaps.at(-1).width * bitmaps.at(-1).height <= 16 * 1024 * 1024,
  'large custom backgrounds stay within the per-image budget'
);
const { drawExpressArt } = require('../src/express-art.ts');
const { switchbackExpress } = require('../src/data/switchback-express.ts');
const beforeExpress = bitmaps.length;
drawExpressArt(ctx, switchbackExpress);
const expressLayers = bitmaps.slice(beforeExpress);
assert.equal(expressLayers.length, 2, 'the track bed is masked once when baking the background');
for (const layer of expressLayers) assert.ok(layer.width * layer.height <= 6 * 1024 * 1024);
calls.length = 0;
drawExpressArt(ctx, switchbackExpress);
assert.equal(bitmaps.length, beforeExpress + 2, 'later frames reuse the background');
assert.deepEqual(
  calls.map(([method]) => method),
  ['drawImage']
);
console.log('PASS shared background pixel budget, LRU eviction and normal-map quality');

const orbitalContext = context();
orbitalContext.getTransform = () => ({ a: 80, b: 0 });
const largeOrbital = { ...orbitalLock, width: 200, goalY: 300 };
const orbitalStart = bitmaps.length;
for (let frame = 0; frame < 5; frame++) {
  drawOrbitalArt(orbitalContext, largeOrbital, 1);
  drawOrbitalArt(orbitalContext, largeOrbital, 2);
  drawOrbitalArt(ctx, largeOrbital, 2);
}
assert.equal(
  bitmaps.length - orbitalStart,
  3,
  'both main orbital layers and the minimap coexist without per-frame eviction'
);
drawOrbitalArt(orbitalContext, orbitalLock, 1);
assert.deepEqual(
  [bitmaps.at(-1).width, bitmaps.at(-1).height],
  [1632, 3024],
  'normal orbital backgrounds retain their original resolution'
);
console.log('PASS maximum-size orbital layer working set and original normal-map resolution');

const ball = { id: 0, name: '한글 이름', color: '#fff', x: 0, y: 0 },
  cache = new RenderCache();
const count = bitmaps.length;
for (let scale = 24; scale <= 48; scale += 0.25) cache.drawBall(ctx, ball, scale, 2);
assert.ok(bitmaps.length - count <= 5, '97 continuous zoom samples reuse marble and label buckets');
for (const scale of [24, 48, 60, 90]) {
  cache.drawBall(ctx, ball, scale, 2);
  const label = calls.at(-1),
    font = Math.min(17, Math.max(12, scale * 0.24));
  const rasterFont = parseFloat(label[1].ctx.font);
  const factor = (label[4] / (label[1].width / 2)) * scale;
  assert.ok(Math.abs(rasterFont * factor - font) < 1e-10, 'label CSS font size follows the original clamp exactly');
}
console.log('PASS continuous zoom cache reuse and unchanged 12–17px label sizing');

const zoomContext = context(),
  glowDraws = [];
for (const method of ['stroke', 'fill', 'fillRect', 'strokeRect', 'fillText']) {
  zoomContext[method] = () => glowDraws.push(zoomContext.shadowBlur);
}
const zoomEntities = [
  {
    type: 'polyline',
    points: [
      [0, 0],
      [4, 0],
    ],
    rotation: 0,
  },
  { type: 'circle', radius: 1 },
  { type: 'box', width: 2, height: 1, rotation: 0 },
  { type: 'box', width: 2, height: 1, rotation: 0, spring: { direction: 0, distance: 1 } },
  { type: 'box', width: 2, height: 1, rotation: 0, boostSpeed: 20 },
].map((shape) => ({ x: 0, y: 0, angle: 0, life: -1, shape }));
drawEntities(zoomContext, zoomEntities, 14, -1, true, undefined, true);
assert.ok(
  glowDraws.length > 0 && glowDraws.every((blur) => blur === 0),
  'zoomed-out walls and devices avoid live shadow blur'
);
const wideDrawCount = glowDraws.length;
glowDraws.length = 0;
drawEntities(zoomContext, zoomEntities, 40, -1, true, undefined, true);
assert.equal(glowDraws.length, wideDrawCount, 'zooming out retains the wall and device geometry');
assert.ok(
  glowDraws.some((blur) => blur > 0),
  'close views retain the original glow'
);
console.log('PASS distant-view glow reduction with unchanged geometry and close-view glow');

glowDraws.length = 0;
drawEntities(zoomContext, [zoomEntities[0]], 55, -1, 'rail-outline');
assert.deepEqual(glowDraws, [0, 0], 'mine rails draw their halo and core without a live blur');
glowDraws.length = 0;
drawEntities(zoomContext, [zoomEntities[0]], 14, -1, 'rail-outline');
assert.deepEqual(glowDraws, [0], 'distant mine rails only draw the core');

const orbitalEntities = orbitalLock.entities.map((e) => ({
  x: e.position.x,
  y: e.position.y,
  angle: 0,
  life: -1,
  shape: e.shape,
}));
const orbitalGeometry = JSON.stringify(orbitalLock);
const railStrokes = [];
const railContext = () => {
  const c = context(),
    saved = [],
    pendingStrokes = [];
  let path = [],
    outsideCore = false;
  c.save = () => saved.push(outsideCore);
  c.restore = () => {
    outsideCore = saved.pop();
  };
  c.beginPath = () => {
    path = [];
  };
  for (const method of ['moveTo', 'lineTo', 'arc', 'rect']) c[method] = (...args) => path.push([method, ...args]);
  const coreMask = (rule) =>
    rule === 'evenodd' && path.some((p) => p[0] === 'arc' && p[1] === 32 && p[2] === 40 && p[3] === 8);
  c.clip = (rule) => {
    if (coreMask(rule)) outsideCore = true;
  };
  c.fill = (rule) => {
    if (c.globalCompositeOperation !== 'destination-in' || !coreMask(rule)) return;
    for (const index of pendingStrokes) railStrokes[index] = true;
    pendingStrokes.length = 0;
  };
  c.stroke = () => {
    const tip = path.find((p) => p[0] === 'moveTo' && (p[1] === 30 || p[1] === 34) && p[2] === 46.7);
    // Deck shadows may enter the core; the two wall strokes must not.
    if (tip && !path.some((p) => p[0] === 'lineTo' && p[1] === 64 - tip[1] && p[2] === 46.7)) {
      pendingStrokes.push(railStrokes.length);
      railStrokes.push(outsideCore);
    }
  };
  return c;
};
for (const scale of [40, 2]) {
  for (const cached of [false, true]) {
    const start = railStrokes.length,
      originalCanvas = global.OffscreenCanvas;
    try {
      global.OffscreenCanvas = cached
        ? class {
            constructor(width, height) {
              this.width = width;
              this.height = height;
            }
            getContext() {
              return railContext();
            }
          }
        : undefined;
      const railCtx = railContext(),
        stage = { ...orbitalLock };
      new RenderCache().drawMinimap(railCtx, stage, orbitalEntities, scale, 1);
      drawMapOverlay(railCtx, stage, orbitalEntities, scale, cached);
      assert.ok(railStrokes.length > start, 'exit walls remain visible outside the core');
      assert.ok(
        railStrokes.slice(start).every(Boolean),
        'main view and minimap never draw exit wall tips inside the pass-through core'
      );
    } finally {
      global.OffscreenCanvas = originalCanvas;
    }
  }
}
assert.equal(
  JSON.stringify(orbitalLock),
  orbitalGeometry,
  'clipping scenery preserves the collision geometry and bridge entry'
);
console.log('PASS orbital exit wall clipping in cached and fallback views with unchanged physics geometry');

for (const scale of [2, 14, 40]) {
  const stage = { ...orbitalLock },
    main = context();
  let liveMasks = 0;
  main.clip = (rule) => {
    if (rule === 'evenodd') liveMasks++;
  };
  const first = bitmaps.length;
  drawMapOverlay(main, stage, orbitalEntities, scale);
  const warmed = bitmaps.length;
  for (let frame = 0; frame < 120; frame++) drawMapOverlay(main, stage, orbitalEntities, scale);
  assert.equal(liveMasks, 0, 'the original exit mask is cached instead of rasterized on the game canvas each frame');
  assert.equal(bitmaps.length, warmed, 'main and minimap exit textures stay warm without new bitmaps');
  assert.ok(
    bitmaps.slice(first).reduce((pixels, bitmap) => pixels + bitmap.width * bitmap.height, 0) < 3 * 1024 * 1024,
    'exit textures cover the outlet instead of allocating the entire map'
  );
  const movedGate = orbitalEntities.map((e) =>
    e.shape.collisionLayer === 2 && e.shape.type === 'polyline' && e.shape.solid ? { ...e, x: 32, y: 40 } : e
  );
  drawMapOverlay(main, stage, movedGate, scale);
  assert.equal(liveMasks, 1, 'an edited moving gate entering the core still receives the original mask');
}
console.log('PASS warm orbital exit masks, bounded outlet textures and clipping for edited moving gates');

{
  const stage = { ...orbitalLock },
    main = context();
  let pixelsPerUnit = 16;
  main.getTransform = () => ({ a: pixelsPerUnit, b: 0 });
  const entry = { left: 18, top: -18, right: 46, bottom: 15 };
  const beforeDraw = bitmaps.length;
  drawOrbitalArt(main, stage);
  drawMapOverlay(main, stage, orbitalEntities, 8, true, entry);
  assert.equal(bitmaps.length, beforeDraw + 2, 'the offscreen exit rails are not baked during the start view');
  pixelsPerUnit = 34;
  drawOrbitalArt(main, stage);
  drawMapOverlay(main, stage, orbitalEntities, 45, true, entry);
  assert.equal(bitmaps.length, beforeDraw + 2, 'starting with a new view scale reuses the scenery textures');
  const exit = { left: 18, top: 48, right: 48, bottom: 94 };
  drawMapOverlay(main, stage, orbitalEntities, 45, true, exit);
  assert.equal(bitmaps.length, beforeDraw + 3, 'the exit wall texture is baked when it can appear onscreen');
  drawMapOverlay(main, stage, orbitalEntities, 45, true, exit);
  assert.equal(bitmaps.length, beforeDraw + 3, 'the visible exit wall texture stays cached');
}

for (const theme of ['dark', 'beige']) {
  setSceneTheme(theme);
  for (const dpr of [1, 1.75, 2])
    for (const initialScale of [1.8, 14, 31.8, 515 / 13, 100]) {
      const stage = { ...orbitalLock };
      const sample = (scale) => {
        const main = context(),
          mini = context();
        main.getTransform = () => ({ a: scale * dpr, b: 0 });
        mini.getTransform = () => ({ a: 2 * dpr, b: 0 });
        drawOrbitalArt(main, stage);
        drawMapOverlay(main, stage, orbitalEntities, scale);
        drawMapOverlay(mini, stage, orbitalEntities, 2);
      };
      sample(initialScale);
      const first = bitmaps.length;
      for (let frame = 1; frame <= 120; frame++) sample(initialScale * (1 + frame / 600));
      assert.ok(bitmaps.length - first <= 8, 'continuous zoom must reuse outlet textures across nearby scales');
      const warmed = bitmaps.length;
      for (let frame = 120; frame >= 0; frame--) sample(initialScale * (1 + frame / 600));
      assert.equal(bitmaps.length, warmed, 'reverse zoom must reuse the warmed main-view and minimap textures');
    }
}
setSceneTheme('dark');
const glowStage = { ...orbitalLock };
for (const scale of [31.999, 32]) {
  const main = context();
  main.getTransform = () => ({ a: scale * 1.75, b: 0 });
  drawMapOverlay(main, glowStage, orbitalEntities, scale);
  assert.equal(bitmaps.at(-1).ctx.shadowBlur, scale < 32 ? 0 : 7, 'cached walls retain the 32px glow threshold');
}
console.log('PASS continuous and reverse orbital zoom across glow thresholds, themes, DPI and minimap scales');

drawOrbitalArt(ctx, { ...orbitalLock, goalY: 20 }, 2);
assert.ok(
  Number.isFinite(bitmaps.at(-1).width) && Number.isFinite(bitmaps.at(-1).height) && bitmaps.at(-1).height > 0,
  'shortened editor maps retain valid outlet texture dimensions'
);

const roundhouse = { title: 'Test', width: 48, goalY: 100 };
calls.length = 0;
drawRoundhouseArt(ctx, roundhouse);
assert.ok(!calls.some((call) => call[0] === 'drawImage'), 'roundhouse scenery retains its original vector drawing');
assert.equal(
  calls.filter((call) => call[0] === 'fillText').length,
  8,
  'roundhouse lettering remains sharp at the current zoom'
);
{
  const OriginalPath = global.Path2D;
  global.Path2D = class {
    moveTo() {}
    lineTo() {}
    closePath() {}
  };
  try {
    const paths = (bounds) => {
      calls.length = 0;
      drawRoundhouseArt(ctx, roundhouse, bounds);
      return calls.flatMap(([op, path]) => (op === 'fill' && path instanceof global.Path2D ? [path] : []));
    };
    const everything = paths();
    assert.equal(everything.length, 4, 'the two colors of each yard share two vector fills');
    assert.deepEqual(paths(), everything, 'warm frames reuse the vector geometry');
    assert.deepEqual(paths({ left: 0, right: 48, top: 8, bottom: 28 }), everything.slice(0, 2));
    assert.deepEqual(paths({ left: 0, right: 48, top: -22, bottom: 7 }), [], 'offscreen yards are skipped');
    assert.ok(calls.some(([op, text]) => op === 'fillText' && text === '회전 차고지'));
  } finally {
    if (OriginalPath) global.Path2D = OriginalPath;
    else delete global.Path2D;
  }
}
const entity = { x: 100, y: 100, angle: 0, life: -1, shape: { type: 'circle', radius: 1, color: '#fff' } };
const view = { left: 0, top: 0, right: 10, bottom: 10 },
  artStage = { art: { style: 'crossway' } };
calls.length = 0;
drawMapOverlay(ctx, artStage, [entity], 30, true, view);
assert.ok(!calls.some((call) => call[0] === 'arc'), 'main-view offscreen devices are culled');
drawMapOverlay(ctx, artStage, [entity], 2);
assert.ok(
  calls.some((call) => call[0] === 'arc'),
  'minimap still draws every device'
);
assert.equal(visibleArt({ ...entity, x: 12, y: 5 }, view), true, 'decorative rims near the viewport remain visible');
assert.equal(
  visibleArt(
    {
      ...entity,
      x: 50,
      y: 5,
      angle: Math.PI,
      shape: {
        type: 'polyline',
        points: [
          [-45, 0],
          [45, 0],
        ],
      },
    },
    view
  ),
  true,
  'a rotated long device crossing the viewport is retained'
);
console.log('PASS vector roundhouse art, overlay culling and full minimaps');

{
  const { lastGondola } = require('../src/data/last-gondola.ts');
  const { shape } = lastGondola.entities.find((e) => e.shape.points?.length > 8);
  const rail = { x: 0, y: 0, angle: 0, life: -1, shape };
  const original = global.Path2D;
  let segments = 0;
  global.Path2D = class {
    moveTo() {}
    lineTo() {
      segments++;
    }
  };
  try {
    for (const scale of [10, 40]) {
      calls.length = 0;
      drawEntities(ctx, [rail], scale);
      assert.ok(calls.some(([op, arg]) => op === 'stroke' && arg instanceof global.Path2D));
    }
    assert.equal(segments, shape.points.length - 1, 'both zoom levels share the full rail path');
    calls.length = 0;
    drawEntities(ctx, [rail], 40, -1, true, { left: 80, right: 100, top: 0, bottom: 20 });
    assert.equal(calls.length, 0, 'invisible rails submit no canvas work');
    drawEntities(ctx, [rail], 40, -1, true, { left: 0, right: 3, top: 8, bottom: 11 });
    const visible = calls.filter(([op]) => op === 'lineTo').length;
    assert.ok(visible > 0 && visible < segments, 'partially visible rails still clip distant segments');
  } finally {
    if (original) global.Path2D = original;
    else delete global.Path2D;
  }
}

for (const type of [Game, LanView]) {
  const renderer = new type(canvas);
  renderer.state = 'ready';
  let draws = 0;
  renderer[type === Game ? 'render' : 'draw'] = () => draws++;
  for (let now = 0; now < 1000; now += 1000 / 60) renderer.frame(now);
  assert.ok(draws <= 10, type.name + ' limits static screens to 10fps');
  const before = draws;
  renderer.setZoom(1.2);
  renderer.frame(1001);
  assert.equal(draws, before + 1, 'zoom input immediately repaints');
  renderer.cameraMoving = true;
  renderer.frame(1002);
  assert.equal(draws, before + 2, 'camera convergence keeps full cadence');
  renderer.cameraMoving = false;
  renderer.recording = true;
  renderer.frame(1003);
  assert.equal(draws, before + 3, 'recording preserves full cadence');
  renderer.recording = false;
  renderer.winnerAt = 1000;
  if (type === Game) renderer.winners = [ball];
  renderer.frame(1004);
  assert.equal(draws, before + 4, 'celebration preserves full cadence');
}
const game = new Game(canvas);
game.stage = { title: 'Test', goalY: 100, entities: [] };
let entityReads = 0;
game.physics.getEntities = () => {
  entityReads++;
  return [];
};
game.render();
assert.equal(entityReads, 1, 'spring status calculation reuses the rendered entity snapshot');
console.log('PASS idle cadence, immediate input, camera, recording, celebration and single entity read');

{
  const previousDpr = global.devicePixelRatio;
  global.devicePixelRatio = 2;
  try {
    for (const Type of [Game, LanView]) {
      const renderer = new Type({ ...canvas });
      if (renderer instanceof Game) {
        renderer.stage = game.stage;
        renderer.physics.getEntities = () => [];
      }
      const paint = () => {
        if (renderer instanceof Game) renderer.render();
        else renderer.draw(16);
        return renderer.canvas.width / renderer.width;
      };
      renderer.state = 'running';
      renderer.balls = Array.from({ length: 99 }, (_, id) => ({ id, name: String(id), color: '#fff', x: 10, y: 5 }));
      assert.equal(paint(), 2, 'smaller races keep device density');
      renderer.balls.push({ ...renderer.balls[0], id: 99 });
      assert.equal(paint(), 1.25, '100-marble races cap the backing bitmap on the first frame');
      renderer.recording = true;
      assert.equal(paint(), 2, 'recording keeps its original bitmap density');
    }
  } finally {
    global.devicePixelRatio = previousDpr;
  }
  console.log('PASS solo and LAN high-DPI crowd rendering and recording');
}

{
  const launcherGame = new Game(canvas);
  launcherGame.stage = { title: 'Launcher draw', goalY: 40, entities: [] };
  launcherGame.state = 'running';
  launcherGame.stepped = true;
  launcherGame.accumulator = 1 / 120;
  launcherGame.camera = { x: 12, y: 10 };
  launcherGame.balls = [
    { id: 0, x: 10, y: 10, px: 10, py: 10 },
    { id: 1, x: 10, y: 10.5, px: 10.5, py: 10 },
    { id: 2, x: 14, y: 10, px: 13, py: 10 },
  ].map((ball) => ({ ...ball, name: String(ball.id), color: '#fff' }));
  const draw = new Map(),
    squash = { angle: 0, amount: 0.1 };
  let snapLauncher;
  launcherGame.physics.getEntities = (_blend, snap) => {
    snapLauncher = snap;
    return [];
  };
  launcherGame.physics.getLauncherGuideIds = () => [0];
  launcherGame.marbleElasticity.effect = () => squash;
  launcherGame.renderCache.drawBall = (_ctx, ball, _scale, _ratio, x, y, deformation) => {
    draw.set(ball.id, { x, y, deformation });
    return true;
  };

  launcherGame.updateLauncherDrawing();
  launcherGame.render();
  assert.equal(snapLauncher, true);
  assert.deepEqual(draw.get(0), { x: 10, y: 10, deformation: undefined });
  assert.deepEqual(draw.get(1), { x: 10, y: 10.5, deformation: undefined });
  assert.deepEqual(draw.get(2), { x: 13.5, y: 10, deformation: squash });
  assert.equal(launcherGame.balls[1].px, 10.5, 'drawing must leave the physics samples intact');

  launcherGame.balls[1].px = 10;
  launcherGame.balls[1].py = 10.6;
  launcherGame.updateLauncherDrawing();
  launcherGame.render();
  assert.equal(snapLauncher, false);
  assert.deepEqual(draw.get(1), { x: 10, y: 10.55, deformation: undefined });
}
console.log(
  'PASS launcher rendering avoids an overlapping blend, preserves round silhouettes and blends unrelated marbles'
);

const scene = {
  raceId: 'r',
  revision: 1,
  stage: { title: 'Test', goalY: 100, entities: [] },
  entities: [{ ...entity, x: 10, y: 20 }],
  fixed: [false],
  balls: [{ id: 0, name: 'A', color: '#fff' }],
  settings: { order: 'asc', picks: 1 },
};
const frame = {
  raceId: 'r',
  revision: 1,
  seq: 1,
  elapsed: 0,
  state: 'ready',
  balls: [[0, 10, 5, 0, 0]],
  angles: [0],
  positions: [[0, 12, 20]],
  winners: [],
};
const lan = new LanView(canvas);
lan.setScene(scene);
lan.push(frame);
lan.draw(0);
const entities = lan.entities,
  item = entities[0],
  positions = lan.positions.get(frame);
lan.draw(16);
assert.equal(lan.entities, entities);
assert.equal(lan.entities[0], item);
assert.equal(lan.positions.get(frame), positions, 'position lookup is cached once per network frame');
lan.push({ ...frame, seq: 2, positions: undefined });
lan.draw(32);
assert.equal(item.x, 10, 'omitted translations return reusable entities to their scene origin');
assert.equal(scene.entities[0].x, 10, 'render interpolation never mutates the network scene');
console.log('PASS LAN entity reuse, per-frame lookup caching and translation reset');

{
  const browser = { requestAnimationFrame, performance, setTimeout, clearTimeout, document: global.document };
  let now = 1000,
    animate,
    nextTimer = 0;
  const timers = new Map(),
    draws = [];
  global.performance = { now: () => now };
  global.document = { hidden: false };
  global.requestAnimationFrame = (callback) => (animate = callback);
  global.setTimeout = (callback, delay) => {
    timers.set(++nextTimer, { callback, at: now + delay });
    return nextTimer;
  };
  global.clearTimeout = (timer) => timers.delete(timer);
  try {
    const view = new LanView(canvas);
    view.setScene(scene);
    view.draw = (time) => draws.push(time);
    let seq = frame.seq;
    const positions = (state = 'running') => view.push({ ...frame, seq: ++seq, state, time: now, elapsed: now / 1000 });
    const advance = (end) => {
      for (const [id, { callback, at }] of timers) {
        if (at > end) break;
        timers.delete(id);
        now = at;
        callback();
      }
      now = end;
    };

    positions();
    animate(now);
    advance(1033);
    positions();
    animate(now);
    advance(1064);
    assert.deepEqual(draws, [1000, 1033], 'a regular animation callback prevents a second render');
    positions();
    advance(1100);
    positions();
    advance(1200);
    assert.deepEqual(draws.map(Math.round), [1000, 1033, 1097, 1130, 1164, 1197], 'keep drawing between packets');

    animate(now);
    advance(1240);
    assert.equal(draws.at(-1), 1200, 'native callback takes over immediately');
    positions();
    advance(1440);
    assert.ok(draws.at(-1) < 1400 && timers.size === 0, 'stop drawing stale positions');
    positions();
    global.document.hidden = true;
    advance(1450);
    assert.ok(draws.at(-1) < 1400 && timers.size === 0, 'background tabs do not continue fallback rendering');
    global.document.hidden = false;
    positions();
    positions('paused');
    assert.equal(timers.size, 0, 'pause cancels fallback rendering');
  } finally {
    Object.assign(global, browser);
  }
  console.log('PASS LAN animation callback loss keeps rendering fresh buffered positions at 30 Hz');
}

{
  const view = new LanView(canvas);
  view.setScene(scene);
  view.cache.beginFrame();
  assert.equal(view.cache.drawBall(ctx, view.balls[0], 40, 1), true);
  const prepared = bitmaps.length;
  view.setScene({ ...scene, raceId: 'other-map', stage: { ...scene.stage, title: 'Other map' } });
  view.cache.beginFrame();
  assert.equal(view.cache.drawBall(ctx, view.balls[0], 40, 1), true);
  assert.equal(bitmaps.length, prepared, 'changing maps reuses both unchanged marble bitmaps');
  view.setScene({ ...scene, raceId: 'renamed', balls: [{ ...scene.balls[0], name: 'B' }] });
  view.cache.beginFrame();
  assert.equal(view.cache.drawBall(ctx, view.balls[0], 40, 1), true);
  assert.equal(bitmaps.length, prepared + 1, 'a renamed marble only rebuilds its label');
  console.log('PASS LAN marble sprites survive map changes and refresh changed names');
}

const crowd = new LanView(canvas);
const crowdBalls = Array.from({ length: 300 }, (_, id) => ({
  id,
  name: '구슬 ' + id,
  color: `hsl(${(id * 137.508) % 360} 85% 72%)`,
}));
{
  const cache = new RenderCache();
  const balls = crowdBalls.map((ball) => ({ ...ball, x: 10, y: 5 }));
  const paint = () => {
    cache.prepareMarbleAtlas(balls, 40, 1);
    calls.length = 0;
    for (const ball of balls) assert.equal(cache.drawPackedMarble(ctx, ball), true);
    assert.equal(calls.length, 300);
    assert.equal(new Set(calls.map(([, image]) => image)).size, 1, 'all 300 marbles use a single texture');
    assert.equal(new Set(calls.map(([, , x, y]) => `${x}/${y}`)).size, 300, 'each color has a dedicated tile');
    return calls[0][1];
  };
  const ceramic = paint();
  assert.equal(paint(), ceramic, 'warm paints reuse the texture');
  setMarbleDesign('racing-band');
  assert.notEqual(paint(), ceramic, 'a changed design refreshes the whole texture');
  setMarbleDesign('ceramic');
  console.log('PASS cached marble sheet keeps all 300 colors and refreshes on a design change');
}
const crowdScene = { ...scene, entities: [], fixed: [], balls: crowdBalls };
crowd.setScene(crowdScene);
crowd.push({
  ...frame,
  state: 'running',
  balls: crowdBalls.map(({ id }) => [id, 10 + (id % 10) * 0.6, 5, 0, 0]),
  angles: [],
  positions: [],
});
crowd.focusedBallId = 17;
const crowdLabels = [],
  crowdPaints = [];
crowd.cache.prepareMarbleAtlas = () => {};
crowd.cache.drawBall = (_ctx, ball, _scale, _dpr, _x, _y, _squash, showLabel) => {
  crowdPaints.push(ball.color);
  if (showLabel) crowdLabels.push(ball.id);
  return true;
};
crowd.draw(1);
assert.equal(crowdLabels.length, 300, 'a fast spectator gets all labels');
crowd.canControl = true;
crowdLabels.length = 0;
crowd.draw(1);
assert.deepEqual(crowdLabels, [17], 'the host keeps the followed label on a 300-marble launch');
crowd.recording = true;
crowdLabels.length = 0;
crowd.draw(1);
assert.equal(crowdLabels.length, 300, 'recording preserves labels at full field size');
crowd.recording = false;
crowd.canControl = false;
for (let now = 1; now <= 1201; now += 30) crowd.frame(now);
crowdLabels.length = 0;
crowdPaints.length = 0;
calls.length = 0;
crowd.draw(1217);
assert.deepEqual(crowdLabels, [17], 'an overloaded spectator still draws the tracked marble label');
assert.equal(
  calls.filter(([method, , , radius]) => method === 'arc' && radius === 0.25).length,
  0,
  'the main board never replaces the marbles with plain circles'
);
assert.deepEqual(
  crowdPaints,
  crowdBalls.map((ball) => ball.color),
  'each marble keeps its own color and cached artwork'
);
const drawTimes = [];
const drawCrowdFrame = crowd.draw;
crowd.reduceCrowdDetail = false;
crowd.draw = (now) => drawTimes.push(now);
crowd.drawPressedSpring();
assert.equal(drawTimes.length, 1, 'a crowded spectator paints the local press inside the input task');
crowd.frame(drawTimes[0] + 1);
assert.equal(drawTimes.length, 1, 'a nearly simultaneous animation callback does not paint twice');
crowd.frame(drawTimes[0] + 17);
assert.equal(drawTimes.length, 2, 'normal frame rendering resumes');
crowd.draw = drawCrowdFrame;
crowd.setScene({ ...crowdScene, raceId: 'next-race' });
assert.equal(crowd.reduceCrowdDetail, false, 'each new race can use the full visual detail again');
console.log('PASS overloaded LAN spectator keeps every marble visible and preserves the focus label');

{
  const { neonJackpot: stage } = require('../src/data/neon-jackpot.ts');
  let height = 600;
  const hostCanvas = { ...canvas, getBoundingClientRect: () => ({ width: 1000, height }) };
  const view = new LanView(hostCanvas);
  view.canControl = true;
  view.setScene({ ...crowdScene, stage });
  const ready = {
    ...frame,
    state: 'ready',
    balls: crowdBalls.map(({ id }) => [id, 24, 5, 0, 0]),
    angles: [],
    positions: [],
  };
  view.push(ready);
  view.prepareCrowdedLaunch(800);
  calls.length = 0;
  view.draw(80);
  assert.deepEqual(
    [hostCanvas.width, hostCanvas.height],
    [700, 560],
    'prepare the race bitmap before the panel closes'
  );
  assert.deepEqual(calls[0], ['setTransform', 0.7, 0, 0, 560 / 600, 0, 0]);
  height = 800;
  view.viewportChanged();
  view.push({ ...ready, seq: ready.seq + 1, state: 'running', elapsed: 1 / 60 });
  calls.length = 0;
  view.draw(100);
  assert.deepEqual([hostCanvas.width, hostCanvas.height], [700, 560], 'the first racing frame reuses the bitmap');
  assert.deepEqual(calls[0], ['setTransform', 0.7, 0, 0, 0.7, 0, 0]);
  view.recording = true;
  view.draw(116);
  assert.deepEqual([hostCanvas.width, hostCanvas.height], [1000, 800], 'recording keeps normal resolution');
  console.log('PASS LAN jackpot host keeps its canvas bitmap through the ready-to-race resize');
}

{
  const previousDpr = global.devicePixelRatio;
  global.devicePixelRatio = 3;
  try {
    const mobileCanvas = { ...canvas, getBoundingClientRect: () => ({ width: 412, height: 600 }) };
    const view = new LanView(mobileCanvas);
    view.viewportChanged();
    view.setScene(crowdScene);
    const ready = {
      ...frame,
      state: 'ready',
      balls: crowdBalls.map(({ id }) => [id, 12, 4, 0, 0]),
      angles: [],
      positions: [],
    };
    view.push(ready);
    view.draw(80);
    assert.deepEqual([mobileCanvas.width, mobileCanvas.height], [515, 750]);
    view.push({ ...ready, seq: ready.seq + 1, state: 'running', elapsed: 1 / 60 });
    view.draw(100);
    assert.deepEqual([mobileCanvas.width, mobileCanvas.height], [515, 750], 'starting leaves the canvas bitmap intact');
    view.reduceCrowdDetail = true;
    view.renderResolution.cap = 1;
    view.drawPressedSpring();
    assert.deepEqual(
      [mobileCanvas.width, mobileCanvas.height],
      [515, 750],
      'overload and firing keep the same density'
    );
  } finally {
    global.devicePixelRatio = previousDpr;
  }
  console.log('PASS narrow high-DPI LAN canvas stays stable across launch, overload and Space');
}

{
  const { neonJackpot: stage } = require('../src/data/neon-jackpot.ts');
  const view = new LanView(canvas);
  view.setScene({ ...crowdScene, stage });
  view.manual = { x: 24, y: 5 };
  view.focusedBallId = 17;
  const markerBatches = [];
  const renderMinimap = view.renderMinimap.bind(view);
  view.renderMinimap = (...args) => {
    markerBatches.push(args[3]);
    renderMinimap(...args);
  };
  const labels = [],
    paints = [];
  view.cache.prepareMarbleAtlas = () => {};
  view.cache.drawBall = (_ctx, ball, _scale, _dpr, _x, _y, _squash, showLabel) => {
    paints.push(ball.color);
    if (showLabel) labels.push(ball.id);
    return true;
  };
  const pack = {
    ...frame,
    state: 'running',
    time: 0,
    balls: crowdBalls.map(({ id }) => [id, 24, 5, 0, 0]),
    angles: [],
    positions: [],
  };
  view.push({ ...pack, state: 'ready', seq: 0 });
  view.draw(80);
  const readyField = view.crowdedField;
  assert.ok(readyField, 'viewers prepare the race-scale jackpot layer while waiting');
  labels.length = 0;
  paints.length = 0;
  view.push(pack);
  calls.length = 0;
  view.draw(100);
  assert.equal(view.crowdedField, readyField, 'launch reuses the prepared layer at the current camera');
  assert.equal(markerBatches.at(-1), true, 'the normal racing path batches dense minimap markers');
  assert.deepEqual(labels, [17], 'the jackpot launch reduces labels before overload is detected');
  assert.deepEqual(
    paints,
    crowdBalls.map((ball) => ball.color),
    'launch draws the chosen design for every marble'
  );
  view.recording = true;
  labels.length = 0;
  view.draw(116);
  assert.equal(markerBatches.at(-1), false, 'recordings keep the original minimap colors');
  assert.equal(labels.length, 300, 'recordings keep full detail during launch');
  view.recording = false;
  view.push({ ...pack, elapsed: 6, time: 6000, seq: 2 });
  labels.length = 0;
  view.draw(132);
  assert.deepEqual(labels, [17], 'crossing six seconds must not restore detail while 300 marbles are active');
  view.playback.reset();
  view.push({
    ...pack,
    elapsed: 7,
    time: 7000,
    seq: 3,
    balls: pack.balls.map(([id, x, y, angle]) => [id, x, y, angle, id < 127 ? 0 : id - 126]),
  });
  labels.length = 0;
  view.draw(148);
  assert.equal(labels.length, 127, 'the spectator resumes full detail as the field thins');
  console.log('PASS jackpot keeps crowded rendering until the active field thins');
}

{
  const view = new LanView(canvas);
  const stage = { width: 48, goalY: 80, entities: [] };
  view.setScene({ ...crowdScene, stage });
  view.state = 'running';
  for (const ball of view.balls) {
    ball.x = 5 + (ball.id % 10);
    ball.y = 10 + ball.id / 10;
  }
  view.focusedBallId = 17;
  view.cache.drawMinimap = () => {};
  const paint = (batchMarkers) => {
    calls.length = 0;
    view.drawMinimapField(ctx, stage, [], 3.5, 2.5, 1, batchMarkers);
    return {
      fills: calls.filter(([name]) => name === 'fill').length,
      markers: calls.filter(([name]) => name === 'arc'),
    };
  };
  const original = paint(false);
  const grouped = paint(true);
  assert.equal(original.fills, 300);
  assert.ok(grouped.fills <= 37, '36 shared colors and one selected marker');
  assert.equal(grouped.markers.length, 300, 'batching keeps every visible marble');
  assert.deepEqual(
    grouped.markers.at(-1),
    original.markers[17],
    'the selected marker stays full size and draws on top'
  );
  assert.equal(ctx.fillStyle, '#fff3a8');
  console.log('PASS dense LAN minimap keeps 300 markers and uses at most 37 fills');
}

const originalPath2D = global.Path2D;
global.Path2D = class {
  circles = [];
  moveTo() {}
  arc(x, y, radius) {
    this.circles.push([x, y, radius]);
  }
};
try {
  const pin = { x: 10, y: 12, angle: 0, life: -1, shape: { type: 'circle', radius: 0.18 } };
  crowd.setScene({ ...crowdScene, entities: [{ ...pin, y: 11 }, pin, { ...pin, x: 14 }], fixed: [false, true, true] });
  const pins = crowd.fixedPinPaths();
  assert.deepEqual(
    pins.remaining.map(({ y }) => y),
    [11],
    'a moving pin stays on the live path'
  );
  assert.deepEqual(pins.paths.get('#59eada').circles, [
    [10, 12, 0.18],
    [14, 12, 0.18],
  ]);
  assert.equal(crowd.fixedPinPaths(), pins, 'fixed pin paths are reused until the scene changes');
} finally {
  if (originalPath2D) global.Path2D = originalPath2D;
  else delete global.Path2D;
}

const motion = { matches: false };
global.matchMedia = () => motion;
try {
  const motionGame = new Game(canvas);
  motionGame.stage = { title: 'Test', goalY: 100, entities: [] };
  motionGame.physics.getEntities = () => [];
  motionGame.winners = [ball];
  motionGame.winnerAt = performance.now() - 400;
  calls.length = 0;
  motionGame.render();
  assert.ok(
    calls.some((call) => call[0] === 'fillRect' && call[1] === -2),
    'game starts with confetti enabled'
  );
  motion.matches = true;
  calls.length = 0;
  motionGame.render();
  assert.ok(!calls.some((call) => call[0] === 'fillRect' && call[1] === -2), 'game reads live reduced-motion setting');

  motion.matches = false;
  const motionLan = new LanView(canvas);
  motionLan.setScene({ ...scene, entities: [], fixed: [] });
  motionLan.push({ ...frame, state: 'finished', balls: [[0, 10, 5, 0, 1]], positions: [], angles: [], winners: [0] });
  motionLan.draw(1000);
  calls.length = 0;
  motionLan.draw(1400);
  assert.ok(
    calls.some((call) => call[0] === 'fillRect' && call[1] === -2),
    'LAN starts with confetti enabled'
  );
  motion.matches = true;
  calls.length = 0;
  motionLan.draw(1416);
  assert.ok(!calls.some((call) => call[0] === 'fillRect' && call[1] === -2), 'LAN reads live reduced-motion setting');
} finally {
  delete global.matchMedia;
}
console.log('PASS game and LAN celebration follow live reduced-motion changes');

const { infiniteFunnel } = require('../src/data/infinite-funnel.ts');
const { drawFunnelArt, drawFunnelEntryCue } = require('../src/funnel-art.ts');
calls.length = 0;
drawFunnelEntryCue(ctx, infiniteFunnel, 0.225, 40);
assert.equal(
  calls.filter((call) => call[0] === 'arc' && call[1] === 32 && call[2] === 44).length,
  1,
  'the first bridge entry gets one small ring around the drain'
);
calls.length = 0;
drawFunnelEntryCue(ctx, infiniteFunnel, 0.45, 40);
assert.equal(calls.length, 0, 'the drain ring ends after 450ms');

const cueScene = { ...scene, raceId: 'funnel-cue', stage: { ...infiniteFunnel }, entities: [], fixed: [] };
const cueView = new LanView(canvas);
cueView.setScene(cueScene);
cueView.push({ ...frame, raceId: 'funnel-cue', bridgeIds: [] });
cueView.draw(1000);
assert.equal(cueView.drainCueDone, false, 'the drain stays quiet before the first bridge entry');
cueView.push({ ...frame, raceId: 'funnel-cue', seq: 2, bridgeIds: [0] });
cueView.draw(1400);
assert.equal(cueView.drainCueAt, 1400, 'LAN plays the cue on the first bridge entry');
cueView.draw(1550);
assert.equal(cueView.drainCueAt, 1400, 'later frames cannot restart the cue');
cueView.setScene({ ...cueScene, raceId: 'next-race' });
assert.equal(cueView.drainCueDone, false, 'a new race can show its own first entry');
console.log('PASS one-shot funnel drain cue, finite lifetime and LAN race reset');

const funnelStart = bitmaps.length;
for (const scale of [40, 2]) {
  const target = context();
  target.getTransform = () => ({ a: scale, b: 0 });
  for (const layer of [1, 2]) {
    drawFunnelArt(target, infiniteFunnel, layer);
    if (layer === 2) {
      const [, , x, y, width, height] = calls.at(-1),
        inlet = infiniteFunnel.exitBridge.entry;
      assert.ok(
        x <= inlet.x - inlet.width / 2 &&
          x + width >= inlet.x + inlet.width / 2 &&
          y <= inlet.y - inlet.height / 2 &&
          y + height >= infiniteFunnel.goalY,
        'the outlet bitmap includes the central inlet and the entire connected chute at both zoom levels'
      );
    }
  }
}
assert.equal(bitmaps.length - funnelStart, 4, 'spiral and outlet have separate main-view and minimap textures');
calls.length = 0;
for (let frame = 0; frame < 100; frame++)
  for (const scale of [40, 2]) {
    const target = context();
    target.getTransform = () => ({ a: scale, b: 0 });
    for (const layer of [1, 2]) drawFunnelArt(target, infiniteFunnel, layer);
  }
assert.equal(bitmaps.length - funnelStart, 4, 'zoomed-out funnel does not allocate scenery every frame');
assert.ok(!calls.some((call) => call[0] === 'lineTo'), 'the long spiral is not rebuilt in warm frames');
assert.ok(
  bitmaps.slice(funnelStart).reduce((sum, image) => sum + image.width * image.height, 0) < 6 * 1024 * 1024,
  'both funnel layers and their minimaps stay below a 6MP combined footprint'
);
console.log('PASS funnel cached geometry, distant-view reuse and bounded texture footprint');

const groundOnlyFunnel = {
  ...infiniteFunnel,
  exitBridge: undefined,
  entities: infiniteFunnel.entities.filter((e) => e.shape.collisionLayer !== 2),
};
drawFunnelArt(context(), groundOnlyFunnel, 1);
let upperArc,
  solidUpperArc = 0;
const drainContext = context();
drainContext.beginPath = () => {
  upperArc = undefined;
};
drainContext.arc = (...args) => {
  upperArc = args;
};
drainContext.stroke = () => {
  if (upperArc?.[2] === 2.6 && drainContext.lineWidth >= 0.2) solidUpperArc++;
};
drawFunnelArt(drainContext, infiniteFunnel, 2, false);
assert.equal(solidUpperArc, 0, 'ground marbles never cross a solid-looking upper drain rail');
console.log('PASS saved ground-only funnel art and no false wall across the drain entrance');

const { twinFunnel } = require('../src/data/twin-funnel.ts');
const { drawTwinFunnelArt } = require('../src/twin-funnel-art.ts');
const twinStart = bitmaps.length;
for (const scale of [40, 2]) {
  const target = context();
  target.getTransform = () => ({ a: scale, b: 0 });
  for (const layer of [1, 2]) drawTwinFunnelArt(target, twinFunnel, layer);
}
assert.equal(bitmaps.length - twinStart, 4);
calls.length = 0;
for (let frame = 0; frame < 100; frame++)
  for (const scale of [40, 2]) {
    const target = context();
    target.getTransform = () => ({ a: scale, b: 0 });
    for (const layer of [1, 2]) drawTwinFunnelArt(target, twinFunnel, layer);
  }
assert.equal(bitmaps.length - twinStart, 4, 'distant twin funnels reuse all four textures');
assert.ok(!calls.some((call) => call[0] === 'lineTo'), 'neither spiral is rebuilt in warm frames');
assert.ok(bitmaps.slice(twinStart).reduce((sum, image) => sum + image.width * image.height, 0) < 9 * 1024 * 1024);
const { bridgeBallOpacity } = require('../src/map-art.ts');
assert.ok(
  bridgeBallOpacity(twinFunnel, { x: 40, y: 54 }) < 0.3,
  'ground marbles under the transfer remain faintly visible'
);
assert.equal(bridgeBallOpacity(twinFunnel, { x: 40, y: 54, onBridge: true }), 1);
console.log('PASS twin funnel cache reuse, bounded textures and transfer occlusion');

assert.equal(
  bridgeBallOpacity(twinFunnel, { x: 54, y: 67 }),
  1,
  'a marble returned to the lower floor is fully visible beyond the transfer end'
);
assert.ok(
  bridgeBallOpacity(twinFunnel, { x: 54, y: 66.5 }) < 0.3,
  'the part of the elevated deck before the return still occludes ground marbles'
);
calls.length = 0;
drawTwinFunnelArt(context(), twinFunnel, 2, false);
const returnCutout = calls.find((call) => call[0] === 'rect' && Math.abs(call[2] - 66.6) < 1e-9);
assert.ok(
  returnCutout &&
    returnCutout[1] < 51.4 &&
    returnCutout[1] + returnCutout[3] > 56.6 &&
    returnCutout[2] + returnCutout[4] > 69,
  'both protruding rail ends and the deck are clipped at the lower-floor return'
);
assert.ok(calls.some((call) => call[0] === 'clip' && call[1] === 'evenodd'));
console.log('PASS transfer return hides the protruding deck and rails without fading released marbles');

const originalOffscreen = global.OffscreenCanvas;
for (const stage of [infiniteFunnel, twinFunnel]) {
  const geometry = JSON.stringify(stage);
  const entities = stage.entities.map((e) => ({
    x: e.position.x,
    y: e.position.y,
    angle: 0,
    life: -1,
    shape: e.shape,
  }));
  const groundRails = stage.entities
    .filter((e) => e.shape.type === 'polyline' && e.shape.collisionLayer !== 2)
    .map((e) => e.shape.points);
  for (const theme of ['dark', 'beige'])
    for (const width of [75, 125])
      for (const cached of [false, true]) {
        const strokes = [];
        const minimapContext = () => {
          const target = context();
          let path = [];
          target.beginPath = () => {
            path = [];
          };
          target.moveTo = (...point) => {
            path.push(point);
          };
          target.lineTo = (...point) => {
            path.push(point);
          };
          target.stroke = () => strokes.push(path.slice());
          return target;
        };
        try {
          setSceneTheme(theme);
          global.OffscreenCanvas = cached
            ? class extends originalOffscreen {
                constructor(w, h) {
                  super(w, h);
                  this.ctx = minimapContext();
                }
              }
            : undefined;
          const target = minimapContext(),
            cache = new RenderCache(),
            scale = width / stage.width,
            dpr = width === 75 ? 1 : 2;
          const before = bitmaps.length;
          cache.drawMinimap(target, stage, entities, scale, dpr);
          for (const points of groundRails)
            assert.ok(
              strokes.some((path) => JSON.stringify(path) === JSON.stringify(points)),
              `${stage.title}: every hidden spiral rail is visible in the ${theme} ${width}px ${cached ? 'cached' : 'fallback'} minimap`
            );
          if (cached) {
            assert.equal(bitmaps.length, before + 1, 'ground art goes directly into the existing minimap bitmap');
            assert.deepEqual(
              [bitmaps.at(-1).width, bitmaps.at(-1).height],
              [width * dpr, Math.ceil(stage.goalY * scale * dpr)],
              'desktop/mobile DPR raster sizes stay bounded'
            );
            const paints = strokes.length;
            for (let frame = 0; frame < 100; frame++) cache.drawMinimap(target, stage, entities, scale, dpr);
            assert.equal(strokes.length, paints, 'warm minimaps do not rebuild the spiral paths');
            assert.equal(bitmaps.length, before + 1, 'warm minimaps allocate no additional textures');
          }
        } finally {
          global.OffscreenCanvas = originalOffscreen;
          setSceneTheme('dark');
        }
      }
  for (const Type of [Game, LanView]) {
    const renderer = new Type(canvas);
    if (Type === Game) renderer.stage = stage;
    else
      renderer.setScene({
        raceId: 'minimap',
        revision: 1,
        stage,
        entities,
        fixed: entities.map(() => true),
        balls: [],
        settings: { order: 'asc', picks: 1 },
      });
    calls.length = 0;
    if (Type === Game) renderer.renderMinimap(entities);
    else renderer.renderMinimap(entities, 0, { x: 32, y: 44 });
    const spiralPoint = groundRails[0][30];
    assert.ok(
      calls.some((call) => call[0] === 'lineTo' && call[1] === spiralPoint[0] && call[2] === spiralPoint[1]),
      `${Type.name} draws the spiral through its actual minimap entry point`
    );
  }
  assert.equal(JSON.stringify(stage), geometry, 'minimap art never changes collision geometry');
}
console.log(
  'PASS both funnel minimaps show every rail in desktop/mobile themes, cache warm frames and Game/LAN entry points'
);

// Simulate costly browser bitmap allocation on the first 100-marble paint.
{
  const originalPerformance = global.performance,
    originalCanvas = global.OffscreenCanvas;
  let clock = 1000;
  global.performance = { now: () => clock };
  global.OffscreenCanvas = class extends originalCanvas {
    constructor(w, h) {
      super(w, h);
      clock += 0.6;
    }
  };
  try {
    const balls = Array.from({ length: 100 }, (_, id) => ({
      id,
      name: String(id),
      color: '#fff',
      x: 12,
      y: 4,
      angle: 0,
      stuck: 0,
    }));
    for (const type of [Game, LanView]) {
      const renderer = new type(canvas),
        stage = { title: 'Cold entry', goalY: 100, entities: [] };
      if (type === Game) {
        renderer.stage = stage;
        renderer.physics.getEntities = () => [];
        renderer.balls = balls;
        renderer.advance = () => assert.fail('warming a ready screen never advances physics');
      } else {
        renderer.setScene({ ...scene, stage, entities: [], fixed: [], balls });
        renderer.push({ ...frame, positions: [], balls: balls.map((b) => [b.id, b.x, b.y, 0, 0]), angles: [] });
      }
      const method = type === Game ? 'render' : 'draw',
        cache = type === Game ? renderer.renderCache : renderer.cache;
      const draw = renderer[method].bind(renderer);
      let renders = 0;
      renderer[method] = () => {
        renders++;
        draw(clock);
      };
      const before = bitmaps.length;
      calls.length = 0;
      renderer[method]();
      assert.ok(
        bitmaps.length - before <= 9,
        type.name + ': the first paint must not allocate all 200 marble/label bitmaps at once'
      );
      if (type === LanView)
        assert.ok(
          calls.filter(([method]) => method === 'strokeText').length <= bitmaps.length - before + 1,
          'a cold crowded view does not draw a vector label for every unprepared marble'
        );
      assert.equal(cache.warming, true);
      for (let i = 0; i < 100 && cache.warming; i++) {
        clock += 1000 / 60;
        renderer.frame(clock);
      }
      assert.equal(cache.warming, false, 'all visible sprites eventually finish warming');
      assert.ok(renders > 15, 'pending cache work keeps the ready screen at full cadence');
      const warm = bitmaps.length;
      for (let i = 0; i < 20; i++) {
        clock += 1000 / 60;
        renderer.frame(clock);
      }
      assert.equal(bitmaps.length, warm, 'warm frames reuse the finished bitmaps');
      assert.equal(renderer.state, 'ready');
    }
    const cache = new RenderCache(),
      ball = { ...balls[0] };
    cache.beginFrame();
    assert.equal(cache.drawBall(ctx, ball, 40, 1), true);
    clock += 3;
    assert.equal(cache.drawBall(ctx, ball, 40, 1), true, 'finished bitmaps remain usable after the budget expires');
    ball.name = 'Changed label';
    const before = calls.length,
      allocated = bitmaps.length;
    assert.equal(cache.drawBall(ctx, ball, 40, 1), false);
    assert.equal(bitmaps.length, allocated, 'label invalidation also respects the budget');
    assert.equal(calls.length, before, 'fallback is selected before painting a partial marble');
    cache.beginFrame();
    assert.equal(cache.drawBall(ctx, ball, 40, 1), true);
    global.OffscreenCanvas = undefined;
    cache.beginFrame();
    assert.equal(cache.drawBall(ctx, ball, 40, 1), false);
    assert.equal(cache.warming, false, 'vector-only browsers never schedule bitmap warmup');
  } finally {
    global.performance = originalPerformance;
    global.OffscreenCanvas = originalCanvas;
  }
  console.log(
    'PASS bounded cold-entry bitmap work, full warmup cadence, unchanged ready physics and stable warm caches'
  );
}
