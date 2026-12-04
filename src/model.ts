import { ART_STYLES, type StageDef } from './stage-def';
import type { MapEntity } from './types/map-entity';
import { MAX_WALL_GRID_ENTRIES, wallGridCost } from './wall-guard';

export type WinnerOrder = 'asc' | 'desc';
export type SavedMap = { id: string; stage: StageDef };
export const MAPS_KEY = 'marble-pinball.maps.v1';
export const MAPS_BACKUP_PREFIX = MAPS_KEY + '.recovery.';
export const MAX_MARBLES = 300;
export const MAX_MAP_FILE_BYTES = 1_000_000;
// Older exports include indentation; validate the normalized map separately after reading.
export const MAX_MAP_IMPORT_BYTES = 2_000_000;
export const MAX_MAP_FIXTURES = 10_000;
const mapFile = (stage: StageDef) => ({ format: 'marble-pinball-map', version: 1, stage });
export function exportMap(stage: StageDef) {
  const data = mapFile(validateStage(stage));
  const pretty = JSON.stringify(data, null, 2);
  return new TextEncoder().encode(pretty).byteLength <= MAX_MAP_FILE_BYTES ? pretty : JSON.stringify(data);
}
export function parseNames(text: string): string[] {
  const names: string[] = [];
  for (const entry of text
    .split(/[,，\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const match = /^(.*?)\*(\d+)$/.exec(entry);
    const name = (match ? match[1] : entry).trim();
    const count = match ? Number(match[2]) : 1;
    if (!name || name.length > 40) throw new Error('이름은 1~40자로 입력해 주세요.');
    if (!Number.isSafeInteger(count) || count < 1 || count > MAX_MARBLES || names.length + count > MAX_MARBLES)
      throw new Error(`구슬은 1~${MAX_MARBLES}개까지 넣을 수 있어요.`);
    names.push(...Array<string>(count).fill(name));
  }
  return names;
}
export function winningRange(order: WinnerOrder, count: number, picks: number): [number, number] {
  if (!count) throw new Error('참가자 이름을 먼저 입력해 주세요.');
  if (order !== 'asc' && order !== 'desc') throw new Error('당첨 방향을 선택해 주세요.');
  if (!Number.isInteger(picks) || picks < 1 || picks > count)
    throw new Error('뽑을 인원은 1~' + count + '명 사이로 선택해 주세요.');
  return order === 'asc' ? [1, picks] : [count - picks + 1, count];
}
export function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
export const cloneStage = (stage: StageDef): StageDef => JSON.parse(JSON.stringify(stage));
export function blankStage(): StageDef {
  const wall = (points: [number, number][]): MapEntity => ({
    position: { x: 0, y: 0 },
    type: 'static',
    shape: { type: 'polyline', rotation: 0, points },
    props: { density: 1, restitution: 0.15, angularVelocity: 0 },
  });
  return {
    title: '나만의 맵',
    goalY: 70,
    zoomY: 65,
    entities: [
      wall([
        [9.25, -30],
        [9.25, 7],
        [1, 15],
        [1, 70],
      ]),
      wall([
        [16.5, -30],
        [16.5, 7],
        [25, 15],
        [25, 70],
      ]),
    ],
  };
}
const finite = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
export function validateStage(value: unknown): StageDef {
  const s = value as StageDef;
  if (
    !s ||
    typeof s.title !== 'string' ||
    !s.title.trim() ||
    s.title.length > 60 ||
    !finite(s.goalY, 20, 300) ||
    (s.randomizeStart !== undefined && typeof s.randomizeStart !== 'boolean') ||
    (s.width !== undefined && !finite(s.width, 26, 200)) ||
    (s.spawnX !== undefined && !finite(s.spawnX, 4, (s.width ?? 26) - 4)) ||
    !Array.isArray(s.entities) ||
    s.entities.length > 2000
  )
    throw new Error('올바른 맵 파일이 아니에요. 맵 이름, 결승선, 장애물을 확인해 주세요.');
  if (
    s.bubbleMine !== undefined &&
    (!s.bubbleMine || !finite(s.bubbleMine.x, 2, (s.width ?? 26) - 19) || !finite(s.bubbleMine.y, 32, s.goalY - 6))
  )
    throw new Error('비눗방울과 광산 수레의 이동 경로가 맵 안에 있어야 해요.');
  if (s.goalArea !== undefined) {
    const goal = s.goalArea;
    if (
      !goal ||
      !finite(goal.radius, 0.5, 30) ||
      !finite(goal.x, goal.radius, (s.width ?? 26) - goal.radius) ||
      !finite(goal.y, goal.radius, s.goalY - goal.radius)
    )
      throw new Error('원형 결승 영역은 맵 안에 있어야 하며 반지름은 0.5~30이어야 해요.');
  }
  if (s.art?.style === 'orbiting-gate' && !s.goalArea)
    throw new Error('떠도는 입구 배경에는 원형 결승 영역이 필요해요.');
  if (
    s.art !== undefined &&
    (!s.art ||
      !(ART_STYLES as readonly string[]).includes(s.art.style) ||
      !Array.isArray(s.art.contours) ||
      (s.art.contours.length === 0 &&
        ['crossway', 'fracture-canyon', 'bounce-stairs', 'orbiting-gate', 'dot-wave'].includes(s.art.style)) ||
      s.art.contours.length > 20 ||
      s.art.contours.some(
        (points) =>
          !Array.isArray(points) ||
          points.length < 3 ||
          points.length > 1000 ||
          points.some(
            (p) => !Array.isArray(p) || p.length !== 2 || !finite(p[0], -1000, 1000) || !finite(p[1], -1000, 1000)
          )
      ))
  )
    throw new Error('맵 배경 장식 좌표가 올바르지 않아요.');
  if (
    s.art?.arrows !== undefined &&
    (!Array.isArray(s.art.arrows) ||
      s.art.arrows.length > 100 ||
      s.art.arrows.some(
        (a) =>
          !Array.isArray(a) ||
          a.length !== 3 ||
          !finite(a[0], -1000, 1000) ||
          !finite(a[1], -1000, 1000) ||
          !finite(a[2], -100, 100)
      ))
  )
    throw new Error('맵 방향 표시가 올바르지 않아요.');
  if (s.art?.style === 'twin-funnel' && !s.exitBridge) throw new Error('쌍둥이 와류 배경에는 입체 출구가 필요해요.');
  if (s.exitBridge !== undefined) {
    const transfers = s.exitBridge?.transfers;
    if (transfers !== undefined && (!Array.isArray(transfers) || transfers.length > 10))
      throw new Error('연결 통로는 최대 10개까지 사용할 수 있어요.');
    for (const bridge of [s.exitBridge, ...(transfers ?? [])]) {
      const entry = bridge?.entry;
      if (
        !entry ||
        !finite(entry.x, -1000, 1000) ||
        !finite(entry.y, -1000, 1000) ||
        !finite(entry.width, 0.5, 200) ||
        !finite(entry.height, 0.5, 300) ||
        !Array.isArray(bridge.deck) ||
        bridge.deck.length < 3 ||
        bridge.deck.length > 1000 ||
        bridge.deck.some(
          (p) => !Array.isArray(p) || p.length !== 2 || !finite(p[0], -1000, 1000) || !finite(p[1], -1000, 1000)
        )
      )
        throw new Error('입체 출구의 진입 영역과 바닥 좌표를 확인해 주세요.');
    }
    for (const transfer of transfers ?? []) {
      const exit = transfer.exit;
      if (
        !exit ||
        !finite(exit.x, -1000, 1000) ||
        !finite(exit.y, -1000, 1000) ||
        !finite(exit.width, 0.5, 200) ||
        !finite(exit.height, 0.5, 300)
      )
        throw new Error('연결 통로의 복귀 영역을 확인해 주세요.');
    }
  }
  if (
    s.vortex &&
    (!finite(s.vortex.x, -1000, 1000) ||
      !finite(s.vortex.y, -1000, 1000) ||
      !finite(s.vortex.radius, 1, 100) ||
      !finite(s.vortex.speed, -30, 30) ||
      (s.vortex.gust !== undefined && !finite(s.vortex.gust, 0, 1)))
  )
    throw new Error('회전 바람 설정이 올바르지 않아요.');
  if (s.waterZones !== undefined && (!Array.isArray(s.waterZones) || s.waterZones.length > 30))
    throw new Error('물 구역은 최대 30개까지 사용할 수 있어요.');
  for (const water of s.waterZones ?? []) {
    if (
      !water ||
      !finite(water.x, -1000, 1000) ||
      !finite(water.y, -1000, 1000) ||
      !finite(water.width, 0.5, 200) ||
      !finite(water.depth, 0.5, 300) ||
      !finite(water.current, -20, 20)
    )
      throw new Error('물 구역의 위치, 폭, 깊이, 유속을 확인해 주세요.');
  }
  if (s.windZones !== undefined && (!Array.isArray(s.windZones) || s.windZones.length > 30))
    throw new Error('바람 영역 설정이 올바르지 않아요.');
  for (const wind of s.windZones ?? []) {
    if (
      !wind ||
      !finite(wind.x, -1000, 1000) ||
      !finite(wind.y, -1000, 1000) ||
      (wind.phase !== undefined && !finite(wind.phase, -100, 100)) ||
      (wind.pulse !== undefined && !finite(wind.pulse, 0, 1)) ||
      (wind.dutyCycle !== undefined && !finite(wind.dutyCycle, 0.1, 1)) ||
      (wind.period !== undefined && !finite(wind.period, 1, 60)) ||
      (wind.startAfter !== undefined && !finite(wind.startAfter, 0, 300)) ||
      (wind.stopAfter !== undefined && (!finite(wind.stopAfter, 0, 300) || wind.stopAfter <= (wind.startAfter ?? 0))) ||
      (wind.fan !== undefined &&
        (!wind.fan ||
          !finite(wind.fan.x, -1000, 1000) ||
          !finite(wind.fan.y, -1000, 1000) ||
          !finite(wind.fan.radius, 0.3, 15) ||
          (wind.fan.front !== undefined && typeof wind.fan.front !== 'boolean')))
    )
      throw new Error('바람 영역 설정이 올바르지 않아요.');
    if (wind.type === 'directional') {
      if (
        !finite(wind.width, 0.5, 200) ||
        !finite(wind.height, 0.5, 300) ||
        !finite(wind.velocityX, -50, 50) ||
        !finite(wind.velocityY, -50, 50) ||
        (wind.strength !== undefined && !finite(wind.strength, 0.1, 20)) ||
        (wind.turbulence !== undefined && !finite(wind.turbulence, 0, 20))
      )
        throw new Error('직선 바람 설정이 올바르지 않아요.');
    } else if (wind.type === 'vortex') {
      if (
        !finite(wind.radius, 1, 100) ||
        !finite(wind.speed, -30, 30) ||
        (wind.innerRadius !== undefined &&
          (!finite(wind.innerRadius, 0, wind.radius) || wind.innerRadius >= wind.radius)) ||
        (wind.radial !== undefined && !finite(wind.radial, -30, 30)) ||
        (wind.gust !== undefined && !finite(wind.gust, 0, 1))
      )
        throw new Error('회전 바람 설정이 올바르지 않아요.');
    } else throw new Error('알 수 없는 바람 종류예요.');
  }
  let fixtures = 0;
  for (const e of s.entities) {
    if (
      !e ||
      !e.position ||
      !finite(e.position.x, -1000, 1000) ||
      !finite(e.position.y, -1000, 1000) ||
      !['static', 'kinematic'].includes(e.type) ||
      !e.props ||
      !finite(e.props.density, 0, 1000) ||
      !finite(e.props.restitution, 0, 2) ||
      !finite(e.props.angularVelocity, -50, 50) ||
      (e.props.life !== undefined && !finite(e.props.life, -1, 10000))
    )
      throw new Error('장애물 위치 또는 물리 설정이 올바르지 않아요.');
    const sh = e.shape;
    if (
      sh?.collisionLayer !== undefined &&
      ((sh.collisionLayer !== 1 && sh.collisionLayer !== 2) || (sh.collisionLayer === 2 && !s.exitBridge))
    )
      throw new Error('입체 출구가 있는 맵에서만 두 번째 충돌 층을 사용할 수 있어요.');
    if (
      sh &&
      'boostSpeed' in sh &&
      (sh.type !== 'box' ||
        !finite(sh.boostSpeed, 5, 60) ||
        e.type !== 'static' ||
        e.props.angularVelocity !== 0 ||
        e.props.oscillation ||
        e.props.timedGate ||
        e.props.spinCycle ||
        e.props.sliding ||
        (e.props.life !== undefined && e.props.life !== -1))
    )
      throw new Error('부스터는 고정된 네모 발판이며 속도는 5~60 사이여야 해요.');
    if (
      e.props.oscillation !== undefined &&
      (!e.props.oscillation ||
        e.type !== 'kinematic' ||
        !finite(e.props.oscillation.amplitude, 0.01, 1.5) ||
        !finite(e.props.oscillation.period, 1, 30))
    )
      throw new Error('왕복 장치의 각도 또는 주기가 올바르지 않아요.');
    if (
      sh &&
      'spring' in sh &&
      (sh.type !== 'box' ||
        !sh.spring ||
        e.type !== 'kinematic' ||
        sh.sensor ||
        sh.hidden ||
        sh.boostSpeed !== undefined ||
        e.props.angularVelocity !== 0 ||
        e.props.oscillation ||
        e.props.sliding ||
        e.props.timedGate ||
        e.props.spinCycle ||
        (e.props.life !== undefined && e.props.life !== -1) ||
        !finite(sh.spring.distance, 0.2, 5) ||
        (sh.spring.personal !== undefined &&
          (!sh.spring.personal ||
            !finite(sh.spring.personal.x, 0, s.width ?? 26) ||
            !finite(sh.spring.personal.y, 0, s.goalY))) ||
        !finite(sh.spring.direction, -Math.PI * 2, Math.PI * 2))
    )
      throw new Error('스프링은 이동 거리 0.2~5의 조작 가능한 네모 장치여야 해요.');
    if (
      sh?.type === 'box' &&
      sh.spring?.cooldown !== undefined &&
      (!sh.spring.cooldown ||
        !['shared', 'personal'].includes(sh.spring.cooldown.scope) ||
        !finite(sh.spring.cooldown.seconds, 1, 120))
    )
      throw new Error('스프링 쿨타임은 공통 또는 개인별이며 1~120초 사이여야 해요.');
    const gate = e.props.timedGate;
    const slide = e.props.sliding;
    if (
      slide !== undefined &&
      (!slide ||
        e.type !== 'kinematic' ||
        e.props.angularVelocity !== 0 ||
        e.props.oscillation ||
        gate ||
        e.props.spinCycle ||
        (e.props.life !== undefined && e.props.life !== -1) ||
        !finite(slide.amplitude, 0.1, 20) ||
        !finite(slide.period, 1, 30) ||
        !finite(slide.phase, -60, 60) ||
        (slide.direction !== undefined && !finite(slide.direction, -Math.PI * 2, Math.PI * 2)))
    )
      throw new Error('이동 발판의 거리와 주기를 확인해 주세요.');
    if (
      gate !== undefined &&
      (!gate ||
        e.type !== 'kinematic' ||
        e.props.oscillation ||
        e.props.angularVelocity !== 0 ||
        (e.props.life !== undefined && e.props.life !== -1) ||
        !finite(gate.period, 2, 30) ||
        !finite(gate.openFor, 0.5, gate.period - 0.5) ||
        (gate.releaseAfter !== undefined && !finite(gate.releaseAfter, 5, 180)) ||
        !finite(gate.phase, -60, 60) ||
        !finite(gate.angle, -Math.PI, Math.PI) ||
        Math.abs(gate.angle) < 0.1)
    )
      throw new Error('타이밍 게이트의 열림 각도와 주기를 확인해 주세요.');
    const spin = e.props.spinCycle;
    if (
      spin !== undefined &&
      (!spin ||
        e.type !== 'kinematic' ||
        e.props.oscillation ||
        gate ||
        !finite(spin.period, 2, 30) ||
        !finite(spin.runFor, 0.5, spin.period - 0.5) ||
        (spin.releaseAfter !== undefined && !finite(spin.releaseAfter, 5, 180)) ||
        !finite(spin.phase, -60, 60) ||
        !finite(spin.idleSpeed, -5, 5))
    )
      throw new Error('주기형 회전판의 회전 시간과 주기를 확인해 주세요.');
    if (
      !sh ||
      (sh.sensor !== undefined && typeof sh.sensor !== 'boolean') ||
      (sh.hidden !== undefined && typeof sh.hidden !== 'boolean') ||
      (sh.color !== undefined && !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(sh.color))
    )
      throw new Error('장애물 색상이 올바르지 않아요.');
    if (
      'launcher' in sh &&
      (sh.type !== 'circle' ||
        (sh.launcher !== true && sh.launcher !== 'chute' && sh.launcher !== 'funnel') ||
        !sh.sensor ||
        e.type !== 'kinematic' ||
        !e.props.oscillation ||
        e.props.angularVelocity !== 0 ||
        e.props.sliding ||
        e.props.timedGate ||
        e.props.spinCycle ||
        (e.props.life ?? -1) !== -1 ||
        !finite(sh.radius, 0.25, 1.8))
    ) {
      throw new Error('구슬 발사기에는 고정된 회전축과 장전 영역(반지름 0.25~1.8)이 필요해요.');
    }
    if (
      'launcherCycleScale' in sh &&
      (sh.type !== 'circle' || sh.launcher !== 'funnel' || !finite(sh.launcherCycleScale, 0.5, 1))
    ) {
      throw new Error('깔때기 발사기의 장전 시간 배율은 0.5~1이어야 해요.');
    }
    if (sh.type === 'circle') {
      if (!finite(sh.radius, 0.05, 30)) throw new Error('핀 크기가 올바르지 않아요.');
    } else if (sh.type === 'box') {
      if (!finite(sh.width, 0.05, 1000) || !finite(sh.height, 0.05, 1000) || !finite(sh.rotation, -100, 100))
        throw new Error('반사판 크기나 각도가 올바르지 않아요.');
    } else if (sh.type === 'polyline') {
      if (
        sh.gondola !== undefined &&
        (!sh.gondola ||
          !finite(sh.gondola.x, -100, 100) ||
          Math.abs(sh.gondola.x) < 2 ||
          !finite(sh.gondola.y, 0.5, 100) ||
          !sh.sensor ||
          sh.hidden ||
          sh.solid ||
          sh.rotation !== 0 ||
          e.type !== 'kinematic' ||
          e.props.angularVelocity !== 0 ||
          slide ||
          gate ||
          spin ||
          e.props.oscillation ||
          (e.props.life ?? -1) !== -1)
      )
        throw new Error('곤돌라의 정거장 간 거리와 이동 방향을 확인해 주세요.');
      if (
        !Array.isArray(sh.points) ||
        sh.points.length < 2 ||
        sh.points.length > 1000 ||
        !finite(sh.rotation, -100, 100) ||
        sh.points.some(
          (p) => !Array.isArray(p) || p.length !== 2 || !finite(p[0], -1000, 1000) || !finite(p[1], -1000, 1000)
        )
      )
        throw new Error('벽의 좌표가 올바르지 않아요.');
      if (sh.backing !== undefined && (!finite(sh.backing, -5, 5) || sh.solid || e.type !== 'static'))
        throw new Error('외벽 충돌 두께가 올바르지 않아요.');
      if (sh.solid !== undefined && typeof sh.solid !== 'boolean') throw new Error('벽 채움 설정이 올바르지 않아요.');
      if (
        sh.trainCar !== undefined &&
        (!sh.solid || !sh.hidden || !['engine', 'tender', 'coach'].includes(sh.trainCar))
      )
        throw new Error('열차 차량의 종류와 충돌 윤곽을 확인해 주세요.');
      if (sh.solid) {
        const points = sh.points.slice(0, -1),
          last = sh.points[sh.points.length - 1];
        if (points.length < 3 || points.length > 8 || last[0] !== points[0][0] || last[1] !== points[0][1])
          throw new Error('채운 벽은 꼭짓점 3~8개로 닫혀 있어야 해요.');
        let winding = 0;
        for (let i = 0; i < points.length; i++) {
          const a = points[i],
            b = points[(i + 1) % points.length];
          for (let j = 0; j < points.length; j++) {
            if (j === i || j === (i + 1) % points.length) continue;
            const c = points[j],
              cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
            if (Math.abs(cross) < 0.0001 || (winding && Math.sign(cross) !== winding))
              throw new Error('채운 벽은 오목하거나 겹치지 않는 볼록 다각형이어야 해요.');
            winding = Math.sign(cross);
          }
        }
      }
    } else throw new Error('지원하지 않는 장애물이에요.');
    fixtures += sh.type === 'polyline' && !sh.solid ? (sh.points.length - 1) * (sh.backing ? 2 : 1) : 1;
    if (fixtures > MAX_MAP_FIXTURES)
      throw new Error('맵의 충돌 형상이 너무 많아요. 벽의 점이나 장애물 수를 줄여 주세요.');
  }
  if (wallGridCost(s) > MAX_WALL_GRID_ENTRIES)
    throw new Error('벽 검사 범위가 너무 커요. 긴 벽이나 장애물 수를 줄여 주세요.');
  const normalized = { ...cloneStage(s), title: s.title.trim(), zoomY: s.goalY - 5 };
  if (new TextEncoder().encode(JSON.stringify(mapFile(normalized))).byteLength > MAX_MAP_FILE_BYTES)
    throw new Error('맵 데이터는 1MB 이하로 줄여 주세요.');
  return normalized;
}
export function readSavedMaps(storage: Pick<Storage, 'getItem'>, onInvalid?: (count: number) => void): SavedMap[] {
  const raw = storage.getItem(MAPS_KEY);
  if (!raw) return [];
  const items: unknown = JSON.parse(raw);
  if (!Array.isArray(items)) throw new Error('저장된 맵 목록을 읽을 수 없어요.');
  let invalid = 0;
  const maps = items.flatMap((item) => {
    try {
      if (!item || typeof item.id !== 'string') throw new Error('저장된 맵 정보가 올바르지 않아요.');
      return [{ id: item.id, stage: validateStage(item.stage) }];
    } catch {
      invalid++;
      return [];
    }
  });
  if (invalid) onInvalid?.(invalid);
  return maps;
}
export function saveMaps(storage: Pick<Storage, 'getItem' | 'setItem'>, maps: SavedMap[]) {
  const next = JSON.stringify(maps.map((m) => ({ id: m.id, stage: validateStage(m.stage) })));
  const raw = storage.getItem(MAPS_KEY);
  if (raw) {
    let damaged = false;
    try {
      readSavedMaps(storage, () => {
        damaged = true;
      });
    } catch {
      damaged = true;
    }
    if (damaged) {
      const base = MAPS_BACKUP_PREFIX + Date.now();
      let key = base;
      for (let i = 1; storage.getItem(key) != null; i++) key = base + '.' + i;
      // Preserve the original before replacement; failed backups must leave it untouched.
      storage.setItem(key, raw);
    }
  }
  storage.setItem(MAPS_KEY, next);
}
