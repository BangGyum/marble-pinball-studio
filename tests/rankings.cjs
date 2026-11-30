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
const { getStandings, Rankings } = require('../src/rankings.ts');

// Small DOM stand-in: verify real renderer output and safe names without browser automation.
class Element {
  children = [];
  style = {};
  dataset = {};
  attributes = {};
  replacements = 0;
  moves = 0;
  attributeWrites = 0;
  parentElement = null;
  events = {};
  addEventListener(type, handler) {
    this.events[type] = handler;
  }
  getAttribute(key) {
    return this.attributes[key] ?? null;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get nextElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  append(...children) {
    children.forEach((child) => {
      child.parentElement = this;
    });
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children.forEach((child) => {
      child.parentElement = null;
    });
    children.forEach((child) => {
      child.parentElement = this;
    });
    this.children = children;
    this.replacements++;
  }
  insertBefore(item, next) {
    if (item.parentElement && document.activeElement === item) document.activeElement = null;
    if (item.parentElement) item.parentElement.children.splice(item.parentElement.children.indexOf(item), 1);
    const index = next ? this.children.indexOf(next) : this.children.length;
    assert.ok(index >= 0);
    this.children.splice(index, 0, item);
    item.parentElement = this;
    this.moves++;
  }
  focus(options) {
    this.focusOptions = options;
    document.activeElement = this;
  }
  blur() {
    if (document.activeElement === this) document.activeElement = null;
  }
  setAttribute(key, value) {
    this.attributeWrites++;
    this.attributes[key] = value;
  }
}
const nodes = new Map();
global.document = {
  createElement: () => new Element(),
  getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  },
};
const ball = (id, y, name = '같은 이름') => ({
  id,
  y,
  x: 10,
  name,
  color: 'hsl(' + id * 67 + ' 85% 72%)',
  angle: 0,
  stuck: 0,
});
const race = {
  state: 'ready',
  balls: [ball(0, 12, '<img src=x onerror=alert(1)>'), ball(1, 28), ball(2, 28), ball(3, 20)],
  arrivals: [],
  racing: require('../src/race.ts').Race.prototype.racing,
  stage: { goalY: 100 },
};
const panel = new Rankings();
panel.update(race);
assert.deepEqual(getStandings(race), []);
const list = nodes.get('ranking-list');
assert.equal(list.hidden, true);
race.state = 'running';
assert.deepEqual(
  getStandings(race).map((b) => b.id),
  [1, 2, 3, 0]
);
assert.deepEqual(
  race.balls.map((b) => b.id),
  [0, 1, 2, 3],
  'sorting must not mutate physics order'
);
panel.update(race);
assert.equal(nodes.size, 1, 'standings use one list');
assert.equal(list.children.length, 4, 'identical names remain separate marbles');
assert.ok(
  list.children.every((item) => item.children.length === 2),
  'rows contain only the marble color and name'
);
assert.equal(list.children[0].children[0].style.backgroundColor, race.balls[1].color);
assert.equal(list.children[3].children[1].textContent, race.balls[0].name, 'names are plain text');
assert.equal(list.children[3].children[1].children.length, 0);
assert.ok(list.children.every((item) => item.dataset.finished === 'false'));
const leader = list.children[0],
  overtaker = list.children[3];
const initialReplacements = list.replacements;
race.balls[0].y = 33;
panel.update(race);
assert.equal(list.children[0], overtaker, 'overtakes reorder existing colored rows');
assert.equal(overtaker.value, 1);
assert.equal(list.replacements, initialReplacements, 'an overtake must not detach the whole list');
assert.equal(list.moves, 1, 'a single overtake moves only the displaced row');
const replacements = list.replacements;
const unchangedWrites = list.children.map((item) => item.attributeWrites);
const unchangedMoves = list.moves;
race.state = 'paused';
panel.update(race);
assert.equal(list.replacements, replacements, 'unchanged standings preserve the scrollable list');
assert.equal(list.moves, unchangedMoves, 'unchanged order performs no DOM moves');
assert.deepEqual(
  list.children.map((item) => item.attributeWrites),
  unchangedWrites,
  'unchanged ranks/status perform no attribute writes'
);

race.balls[1].rank = 1;
race.arrivals.push(race.balls[1]);
race.balls[1].y = 100;
panel.update(race);
assert.deepEqual(
  getStandings(race).map((b) => b.id),
  [1, 0, 2, 3]
);
assert.equal(list.children[0], leader, 'the finished marble stays in the same list');
assert.equal(leader.dataset.finished, 'true', 'finished status enables bold styling');
assert.equal(leader.attributes['aria-label'], '1등 같은 이름 · 도착');
assert.ok(list.children.slice(1).every((item) => item.dataset.finished === 'false'));
race.balls[3].y = 150;
panel.update(race);
assert.deepEqual(
  getStandings(race).map((b) => b.id),
  [1, 3, 0, 2],
  'active marbles cannot overtake a fixed arrival'
);
assert.deepEqual(
  list.children.map((item) => item.value),
  [1, 2, 3, 4]
);
for (const id of [2, 0, 3]) {
  race.balls[id].rank = race.arrivals.length + 1;
  race.arrivals.push(race.balls[id]);
}
race.state = 'finished';
panel.update(race);
assert.equal(list.hidden, false);
assert.deepEqual(
  getStandings(race).map((b) => b.id),
  [1, 2, 0, 3],
  'final order follows arrivals, not positions'
);
assert.ok(list.children.every((item) => item.dataset.finished === 'true'));
panel.update(race);
assert.equal(list.children.length, 4, 'results remain available after the race');

race.state = 'ready';
race.balls = [ball(0, 5, '새 참가자')];
race.arrivals = [];
panel.update(race);
assert.equal(list.children.length, 0, 'reset clears old results');
assert.equal(list.hidden, true);
race.state = 'running';
panel.update(race);
assert.equal(list.children[0].children[1].textContent, '새 참가자', 'a reused id must not keep an old name');
assert.equal(list.children[0].dataset.finished, 'false', 'reset clears finished styling');
race.balls = Array.from({ length: 300 }, (_, id) => ball(id, id, '참가자 ' + id));
panel.update(race);
assert.equal(list.children.length, 300, 'all participants remain in the scrollable list');
assert.equal(list.children[299].value, 300);
for (let round = 0; round < 12; round++) {
  race.balls.forEach((b, i) => {
    b.y = (i * 137 + round * 31) % 307;
  });
  panel.update(race);
  assert.deepEqual(
    list.children.map((item) => item.children[1].textContent),
    getStandings(race).map((b) => b.name)
  );
  assert.deepEqual(
    list.children.map((item) => item.value),
    Array.from({ length: 300 }, (_, i) => i + 1)
  );
}
console.log('PASS unified rankings, fixed arrivals, finished styling, colors, safe names, reset and 300 marbles');

let selected = null;
const spectator = new Rankings((id) => {
  selected = selected === id ? null : id;
});
race.state = 'ready';
race.balls = [ball(0, 5, 'A'), ball(1, 5, 'B')];
race.arrivals = [];
spectator.update(race);
assert.equal(list.hidden, false);
assert.equal(list.children.length, 2);
assert.equal(list.children[0].dataset.ready, 'true');
assert.equal(list.children[0].attributes['aria-label'], '대기 · A');
list.children[0].events.click({ detail: 0 });
spectator.update(race, selected);
assert.equal(list.children[0].attributes['aria-pressed'], 'true');
list.children[0].events.keydown({ key: 'Enter', preventDefault() {} });
spectator.update(race, selected);
assert.equal(selected, null);
race.state = 'running';
const focusedRow = list.children[1];
focusedRow.focus();
race.balls[1].y = 10;
spectator.update(race, 0);
assert.equal(list.children[0].children[1].textContent, 'B', 'LAN retains original live-order standings');
assert.equal(document.activeElement, focusedRow, 'an overtake keeps keyboard focus on the moved marble');
assert.equal(focusedRow.focusOptions.preventScroll, true, 'restoring focus does not jump the standings scroll');
assert.equal(
  list.children[1].attributes['aria-pressed'],
  'true',
  'selection follows marble identity through overtakes'
);
console.log('PASS LAN pre-start roster, keyboard/click selection and original live-order UI');

race.stage = { goalArea: { x: 10, y: 10, radius: 1 } };
race.balls = [ball(0, 29), ball(1, 12)];
spectator.update(race, 0);
assert.equal(
  list.children.at(-1).attributes['aria-pressed'],
  'true',
  'the row order agrees with circular-goal tracking'
);
assert.equal(list.children.length, 2, 'changing maps with the same number of marbles removes the old rows immediately');

race.stage = { goalY: 100 };
race.state = 'ready';
race.balls = Array.from({ length: 300 }, (_, id) => ball(id, id, '참가자 ' + id));
selected = 0;
spectator.update(race, selected);
const slots = list.children.slice();
slots[0].focus();
slots[0].events.pointerdown();
const slotMoves = list.moves,
  slotReplacements = list.replacements;
race.state = 'running';
spectator.update(race, selected);
assert.equal(list.moves, slotMoves);
assert.equal(list.replacements, slotReplacements);
assert.ok(list.children.every((item, i) => item === slots[i]));
assert.equal(document.activeElement, slots[299], 'keyboard focus follows the participant while slots stay attached');
assert.equal(slots[299].getAttribute('aria-pressed'), 'true');
assert.equal(slots[0].getAttribute('aria-label'), '1등 참가자 299');
slots[0].events.click({ detail: 1 });
assert.equal(selected, null, 'an overtake between pressing and releasing still selects the original marble');
slots[0].events.click({ detail: 0 });
assert.equal(selected, 299);
slots[299].events.keydown({ key: 'Enter', preventDefault() {} });
assert.equal(selected, 0, 'reused rows act on the marble now displayed');
race.balls = race.balls.map((b) => ball(b.id, b.y, '새 구슬 ' + b.id));
spectator.update(race);
assert.equal(document.activeElement, null, 'changing the race releases the previous participant focus');
assert.equal(slots[0].children[1].title, '새 구슬 299');
console.log('PASS 300-player LAN rankings keep slots attached, follow keyboard focus and select the current marble');
