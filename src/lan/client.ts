import './lan.css';
import { LanView } from './view';
import { Rankings } from '../rankings';
import { Editor } from '../editor';
import { Recorder } from '../recorder';
import { stages, visibleBuiltins, DEFAULT_MAP_INDEX, type StageDef } from '../data/maps';
import { parseNames, winningRange, type WinnerOrder } from '../model';
import { MapLibrary } from '../map-library';
import { MapGalleryList } from '../map-gallery';
import { el, toast, message, STALLED_MESSAGE } from '../ui';
import type { Command, Frame, Identity, Info, Scene, ServerMessage, Settings } from './protocol';
import { decodeScene, serializeCommand } from './protocol';
import { SeaAnimalSettingsPanel } from '../sea-animal-settings';
import '../dolphin.css';
import { validateDolphins } from '../dolphin';
import { initMarbleDesign } from '../marble-design';
import { createParticipantGuide } from './participant-guide';
import {
  browserRoomEntry,
  browserRoomMode,
  connectBrowserRoom,
  validRoomName,
  type BrowserRoomSocket,
} from './browser-room';

initMarbleDesign();
const showParticipantGuide = createParticipantGuide(el<HTMLDialogElement>('participant-guide'));
const view = new LanView(el<HTMLCanvasElement>('game'));
const rankings = new Rankings((id) => selectBall(view.focusedBallId === id ? null : id));
const rankingList = el('ranking-list'),
  gameView = el('game-view'),
  panel = el('control-panel'),
  panelReveal = gameView.querySelector<HTMLElement>('.panel-reveal')!,
  results = el('lan-results');
const names = el<HTMLTextAreaElement>('names'),
  mapSelect = el<HTMLButtonElement>('map-select'),
  mapDialog = el<HTMLDialogElement>('lan-map-dialog');
const order = el<HTMLSelectElement>('winner-mode'),
  picks = el<HTMLSelectElement>('winner-count'),
  record = el<HTMLInputElement>('record');
const isLocal = ['127.0.0.1', 'localhost'].includes(location.hostname);
const rankingToggle = el('ranking-toggle');
rankingToggle.addEventListener('click', () => {
  const expanded = rankingToggle.getAttribute('aria-expanded') !== 'true';
  rankingToggle.setAttribute('aria-expanded', String(expanded));
  rankingToggle.textContent = expanded ? '순위 접기' : '전체 순위';
});
let socket: WebSocket | BrowserRoomSocket | undefined, scene: Scene | undefined, frame: Frame | undefined;
let identity: Identity = { type: 'identity', role: 'viewer', name: '' };
let info: Info,
  online = false,
  retry = 0,
  sequence = 0,
  uiUpdate = 0;
let preferredPicks = 2,
  customStage: StageDef | undefined;
const library = new MapLibrary(visibleBuiltins);
let inputTimer: ReturnType<typeof setTimeout> | undefined, boostTimer: ReturnType<typeof setInterval> | undefined;
const namesKey = 'marble-pinball.participant-names';
const participantKey = 'marble-pinball.lan-name';
const dolphinPanel = new SeaAnimalSettingsPanel(
  el('dolphin-settings'),
  (settings, commit) => {
    view.setDolphins(settings);
    if (commit) void prepareUI();
  },
  (show) => view.setDolphinPreview(show),
  (kind) => view.showDolphinLayout(true, kind)
);
view.onDolphinChange = (settings, commit) => {
  dolphinPanel.moved(settings);
  if (commit) void prepareUI();
};
try {
  library.load(localStorage, (count) =>
    toast(`${count}개 맵을 읽지 못했어요. 정상 맵은 불러왔고 기존 데이터는 보존됩니다.`)
  );
} catch {
  toast('저장된 맵을 읽지 못했어요.');
}
const allMaps = () => library.list(customStage);
const mapGallery = new MapGalleryList(mapDialog, (id) => {
  if (mapSelect.disabled) return;
  mapDialog.close();
  if (id === mapSelect.value) return;
  refreshMaps(id);
  void prepare().catch((error) => {
    if (scene && mapSelect.value === id) {
      refreshSceneMap(scene);
      dolphinPanel.setStage(scene.stage, scene.settings.dolphins ?? validateDolphins(undefined, scene.stage));
    }
    showPreparationError(error);
  });
});
function refreshMaps(selected = mapSelect.value) {
  const maps = allMaps();
  const map = maps.find((entry) => entry.id === selected) ?? maps[0];
  mapSelect.value = map.id;
  el('current-map-title').textContent =
    (map.id.startsWith('builtin-') ? '' : map.id === 'preview' ? '미리보기 · ' : '내 맵 · ') + map.stage.title;
  if (mapDialog.open) mapGallery.refresh(maps, map.id);
}
function refreshSceneMap(active: Scene) {
  customStage = active.settings.stage;
  const match = customStage && allMaps().find((map) => JSON.stringify(map.stage) === JSON.stringify(customStage));
  refreshMaps(customStage ? (match?.id ?? 'preview') : 'builtin-' + active.settings.mapId);
}
function updatePicks(count: number, preferred = preferredPicks) {
  picks.replaceChildren(...Array.from({ length: count }, (_, i) => new Option(i + 1 + '명', String(i + 1))));
  if (!count) picks.add(new Option('0명', '0'));
  picks.value = String(Math.min(count, preferred));
}
function collapse(collapsed: boolean, immediate = false) {
  if (collapsed && panel.contains(document.activeElement)) el('game').focus({ preventScroll: true });
  if (gameView.classList.contains('controls-collapsed') !== collapsed) {
    gameView.classList.toggle('instant-panel-collapse', immediate);
    gameView.classList.toggle('controls-collapsed', collapsed);
    view.viewportChanged();
  }
  panel.inert = collapsed;
  el('panel-toggle').setAttribute('aria-expanded', String(!collapsed));
  el('panel-toggle-label').textContent = collapsed ? '게임 설정' : '설정 접기';
}
function selectBall(id: number | null) {
  view.focusedBallId = id;
  if (id !== null) view.follow();
  updateStandings();
}
function setText(element: HTMLElement, text: string) {
  if (element.textContent !== text) element.textContent = text;
}
function updateStandings() {
  rankings.update(view, view.focusedBallId);
  rankingList.classList.toggle('large-roster', view.balls.length >= 128);
  const selected = view.balls.find((b) => b.id === view.focusedBallId);
  setText(
    el('focus-status'),
    selected ? selected.name + ' 추적 중 · 같은 구슬을 다시 누르거나 Esc로 해제' : '자동 관전 중'
  );
}
const resultLayout = new ResizeObserver(() => {
  const list = rankingList.getBoundingClientRect();
  view.celebrationRightInset = list.width
    ? Math.max(18, view.canvas.getBoundingClientRect().right - list.left + 20)
    : 18;
  results.style.setProperty('--results-inset', view.celebrationRightInset + 'px');
});
resultLayout.observe(rankingList);
resultLayout.observe(view.canvas);
function updateControls() {
  const hosting = identity.role === 'host',
    playing = frame?.state === 'running' || frame?.state === 'paused';
  document.body.dataset.role = identity.role;
  view.canControl = hosting;
  view.springConnected = online && !!frame;
  if (!online && view.springPlacement.active) view.cancelSpringPlacement();
  updatePersonalSpring();
  dolphinPanel.setLocked(!hosting || !online || !frame || !!playing);
  document.querySelectorAll<HTMLElement>('[data-host]').forEach((item) => {
    item.hidden = !hosting;
  });
  for (const id of [
    'names',
    'map-select',
    'winner-mode',
    'winner-count',
    'shuffle',
    'record',
    'edit-current',
    'editor-open',
  ])
    (el(id) as HTMLInputElement).disabled = !hosting || !online || !!playing;
  if (mapSelect.disabled && mapDialog.open) mapDialog.close();
  record.disabled ||= !Recorder.supported(view.canvas);
  el<HTMLButtonElement>('start').disabled = !hosting || !online || !!playing || !scene?.balls.length;
  el<HTMLButtonElement>('pause').disabled = !hosting || !online || !playing;
  el<HTMLButtonElement>('reset').disabled = !hosting || !online;
  el<HTMLSelectElement>('speed').disabled = !hosting || !online;
  el('pause').textContent = frame?.state === 'paused' ? '계속하기' : '일시정지';
}
function updatePersonalSpring() {
  const state = frame?.personalSpring?.state,
    placing = view.springPlacement.active,
    enabled = online && !!frame && frame.state !== 'finished' && !view.springPending;
  const place = el<HTMLButtonElement>('spring-place'),
    back = el<HTMLButtonElement>('spring-back'),
    cancel = el<HTMLButtonElement>('spring-cancel'),
    use = el<HTMLButtonElement>('spring-use');
  const mapUse = el<HTMLButtonElement>('map-spring-use');
  mapUse.hidden = view.springControls.selected < 0;
  mapUse.disabled = !online || !view.springControls.canActivateSelected;
  setText(use, mapUse.hidden ? '내 스프링 발동 · SPACE' : '내 스프링 발동');
  place.hidden = state !== 'available' || placing;
  place.disabled = !enabled;
  back.hidden = !placing || !view.springPlacement.origin;
  cancel.hidden = !placing;
  use.hidden = state !== 'placed';
  back.disabled = cancel.disabled = !enabled;
  use.disabled = !enabled || frame?.state !== 'running';
  setText(
    el('personal-spring-status'),
    !online || !frame
      ? '서버 연결 후 배치할 수 있어요.'
      : view.springPending
        ? '서버에서 확인 중이에요…'
        : frame.state === 'finished'
          ? '경기가 끝났어요. 다음 경기에서 다시 1개를 받아요.'
          : placing
            ? view.springPlacement.origin
              ? '② 밀어낼 방향을 눌러 확정 · 드래그로 이동 · Esc 취소'
              : '① 드래그·미니맵으로 이동, 두 손가락·휠·±로 확대 후 위치를 눌러 주세요.'
            : state === 'placed'
              ? frame.state === 'running'
                ? mapUse.hidden
                  ? '내 스프링 준비 완료 · 버튼 또는 SPACE로 한 번 발동'
                  : 'SPACE로 선택한 맵 스프링 발동'
                : '배치 완료 · 경기가 진행 중일 때 한 번 발동할 수 있어요.'
              : state === 'used'
                ? '이번 경기 사용 완료 · 다음 경기에서 다시 1개를 받아요.'
                : '스프링 선택 → 위치 선택 → 방향 선택 · 시작 전이나 경기 중 배치'
  );
}
view.onPlacementChange = updatePersonalSpring;
function connection(connected: boolean, status: string) {
  online = connected;
  if (!connected) view.springPending = undefined;
  el('connection').textContent = status;
  el('connection').dataset.offline = String(!connected);
  updateControls();
}
function updateWinners(scene: Scene, frame: Frame) {
  const winners = scene.settings.order === 'desc' ? [...frame.winners].reverse() : frame.winners;
  const winnerList = el('winner-list');
  results.hidden = !winners.length || view.recording;
  winners.forEach((id, i) => {
    let row = winnerList.children.item(i);
    if (!row) {
      row = winnerList.appendChild(document.createElement('li'));
      row.append(document.createElement('small'), document.createElement('span'));
    }
    const rank = frame.balls[id][4];
    const rankLabel = rank ? rank + '등' : '당첨';
    if (row.children[0].textContent !== rankLabel) row.children[0].textContent = rankLabel;
    if (row.children[1].textContent !== scene.balls[id].name) row.children[1].textContent = scene.balls[id].name;
  });
  while (winnerList.children.length > winners.length) winnerList.lastElementChild!.remove();
}
let lastStandingsUpdate = -Infinity;
let standingsIdle: number | undefined;
function updateRaceUI(stateChanged: boolean, startingCrowd = false) {
  if (!scene || !frame) return;
  updateWinners(scene, frame);
  if (stateChanged) updateControls();
  else updatePersonalSpring();
  const now = performance.now();
  const standingsInterval =
    view.reduceCrowdDetail && frame.balls.length >= 128
      ? rankingList.matches(':hover, :focus-within')
        ? 1000
        : 2000
      : 500;
  if (stateChanged && standingsIdle !== undefined) {
    cancelIdleCallback(standingsIdle);
    standingsIdle = undefined;
  }
  // Keep the ready list through launch, then refresh at the usual running cadence.
  if (startingCrowd) lastStandingsUpdate = now;
  else if (
    stateChanged ||
    frame.state !== 'running' ||
    frame.balls.length < 64 ||
    now - lastStandingsUpdate >= standingsInterval
  ) {
    if (
      !stateChanged &&
      frame.state === 'running' &&
      frame.balls.length >= 128 &&
      typeof requestIdleCallback === 'function'
    ) {
      standingsIdle ??= requestIdleCallback(
        () => {
          standingsIdle = undefined;
          if (frame?.state !== 'running') return;
          updateStandings();
          lastStandingsUpdate = performance.now();
        },
        { timeout: 150 }
      );
    } else {
      updateStandings();
      lastStandingsUpdate = now;
    }
  }
  setText(el('count'), scene.balls.length + '개의 구슬');
  setText(el('map-caption'), scene.stage.title);
  setText(
    el('status'),
    frame.state === 'ready'
      ? scene.balls.length
        ? '시작할 준비가 됐어요'
        : '이름을 입력해 주세요'
      : frame.state === 'paused'
        ? '잠시 멈췄어요'
        : frame.state === 'finished'
          ? frame.stalled
            ? STALLED_MESSAGE
            : '모든 구슬이 도착했어요'
          : (view.recording ? '● 녹화 중 · ' : '') + '경주 중 · ' + Math.floor(frame.elapsed) + '초'
  );
  setText(el('connection'), online ? '실시간 · ' + frame.connected + '개 화면 연결' : '재접속 중');
  el<HTMLSelectElement>('speed').value = String(frame.speed ?? 1);
  if (
    view.canControl &&
    frame.state === 'ready' &&
    frame.balls.length >= 256 &&
    scene.stage.art?.style === 'jackpot' &&
    !scene.settings.stage &&
    gameView.clientHeight === window.innerHeight
  ) {
    const height = view.canvas.getBoundingClientRect().height + panelReveal.getBoundingClientRect().height;
    view.prepareCrowdedLaunch(height);
  }
}
const pending = new Map<
  string,
  { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
>();
const requestPrefix = Math.random().toString(36).slice(2);
type InputCommand = Command extends infer C ? (C extends Command ? Omit<C, 'requestId' | 'raceId'> : never) : never;
function command(input: InputCommand) {
  return new Promise<void>((resolve, reject) => {
    if (!online || !scene || socket?.readyState !== WebSocket.OPEN)
      return reject(new Error('서버에 다시 연결될 때까지 기다려 주세요.'));
    const requestId = requestPrefix + '_' + ++sequence;
    const data = serializeCommand({ ...input, requestId, raceId: scene.raceId });
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error('응답을 확인하지 못했어요. 현재 경기 상태를 확인해 주세요.'));
    }, 5000);
    pending.set(requestId, { resolve, reject, timer });
    socket.send(data);
  });
}
const run = (input: InputCommand) => command(input).catch((error) => toast(message(error)));
async function personalCommand(input: Extract<InputCommand, { type: 'place-spring' | 'use-spring' }>) {
  if (view.springPending) return;
  const pending = { state: input.type === 'place-spring' ? ('placed' as const) : ('used' as const) };
  view.springPending = pending;
  const result = command(input);
  if (input.type === 'use-spring') view.drawPressedSpring();
  updatePersonalSpring();
  try {
    await result;
  } catch (error) {
    if (view.springPending === pending) {
      view.springPending = undefined;
      if (input.type === 'place-spring') view.showPlacementError(message(error));
      else toast(message(error));
      updatePersonalSpring();
    }
  }
}
view.onPlaceSpring = (placement) => void personalCommand({ type: 'place-spring', ...placement });
view.onUseSpring = () => void personalCommand({ type: 'use-spring' });
el('spring-place').addEventListener('click', () => view.beginSpringPlacement());
el('spring-back').addEventListener('click', () => view.beginSpringPlacement());
el('spring-cancel').addEventListener('click', () => view.cancelSpringPlacement());
el('map-spring-use').addEventListener('click', () => view.springControls.activateSelected());
el('spring-use').addEventListener('click', () => view.onUseSpring());
function inputSettings(): Settings {
  const count = parseNames(names.value).length,
    map = allMaps().find((m) => m.id === mapSelect.value);
  if (!map) throw new Error('맵을 선택해 주세요.');
  updatePicks(count);
  if (count) winningRange(order.value as WinnerOrder, count, Number(picks.value));
  const builtin = map.id.startsWith('builtin-') ? Number(map.id.slice(8)) : 0;
  dolphinPanel.setStage(map.stage);
  return {
    names: names.value,
    mapId: builtin,
    order: order.value as WinnerOrder,
    picks: Number(picks.value),
    dolphins: dolphinPanel.value,
    ...(map.id.startsWith('builtin-') && map.stage === stages[builtin] ? {} : { stage: map.stage }),
  };
}
let prepareQueue = Promise.resolve(),
  pendingPreparations = 0;
async function prepare(force = false, shuffle = false) {
  clearTimeout(inputTimer);
  inputTimer = undefined;
  const settings = inputSettings();
  pendingPreparations++;
  const request = prepareQueue
    .catch(() => {})
    .then(async () => {
      if (force || JSON.stringify(settings) !== JSON.stringify(scene?.settings))
        await command({ type: 'configure', settings, ...(shuffle ? { shuffle: true as const } : {}) });
    });
  prepareQueue = request;
  try {
    // Start also waits for edits queued while an earlier preparation was in flight.
    let latest = request;
    for (;;) {
      await latest;
      if (latest === prepareQueue) break;
      latest = prepareQueue;
    }
  } finally {
    pendingPreparations--;
  }
}
function showPreparationError(error: unknown) {
  const description = message(error);
  el('count').textContent = description;
  toast(description);
}
const prepareUI = (force = false, shuffle = false) => prepare(force, shuffle).catch(showPreparationError);
function setAddress() {
  const address = info.addresses[Number(el<HTMLSelectElement>('address').value)];
  if (address) {
    el<HTMLAnchorElement>('join-url').href = address.url;
    el('join-url').textContent = address.url;
  }
}
function requestSession(name?: string) {
  return fetch(isLocal ? '/api/host-session' : '/api/session', {
    method: 'POST',
    ...(name ? { headers: { 'X-Participant-Name': encodeURIComponent(name) } } : {}),
  });
}
function askParticipantName<T>(submitName: (name: string) => Promise<T>): Promise<T> {
  const dialog = el<HTMLDialogElement>('participant-join'),
    form = el<HTMLFormElement>('participant-form'),
    input = el<HTMLInputElement>('participant-name'),
    error = el('participant-error'),
    submit = form.querySelector('button')!;
  dialog.oncancel = (event) => event.preventDefault();
  return new Promise((resolve) => {
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      error.hidden = true;
      try {
        const name = input.value.trim();
        if (!name) throw new Error('입장할 이름을 입력해 주세요.');
        const joined = await submitName(name);
        dialog.close();
        form.onsubmit = null;
        resolve(joined);
      } catch (failure) {
        error.textContent = message(failure);
        error.hidden = false;
      } finally {
        submit.disabled = false;
      }
    };
    dialog.showModal();
  });
}
function savedParticipantName() {
  try {
    return localStorage.getItem(participantKey);
  } catch {
    return null;
  }
}
function rememberParticipantName(name: string) {
  try {
    localStorage.setItem(participantKey, name);
  } catch {}
}
async function joinSession(): Promise<Identity> {
  let response = await requestSession();
  if (!isLocal && (response.ok || response.status === 428)) await showParticipantGuide();
  if (response.status === 428 && !isLocal) {
    const saved = savedParticipantName();
    if (saved) response = await requestSession(saved);
    if (response.status === 428 || response.status === 400) {
      response = await askParticipantName(async (name) => {
        const joined = await requestSession(name);
        if (!joined.ok) throw new Error((await joined.json()).error);
        return joined;
      });
    }
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  if (!isLocal) rememberParticipantName(data.name);
  return data;
}
let roomName: string | undefined;
async function browserParticipantName() {
  if (roomName) return roomName;
  await showParticipantGuide();
  const saved = savedParticipantName();
  roomName =
    saved && validRoomName(saved)
      ? saved
      : await askParticipantName(async (name) => {
          if (!validRoomName(name)) throw new Error('일반 문자로 이름을 입력해 주세요. 최대 24자까지 쓸 수 있어요.');
          rememberParticipantName(name);
          return name;
        });
  return roomName;
}
async function connect() {
  connection(false, retry ? '재접속 중' : '서버에 연결 중');
  try {
    if (browserRoomMode) {
      el('room-exit').hidden = false;
      const entry = await browserRoomEntry();
      const name = entry.hostKey ? '방장' : await browserParticipantName();
      ({ identity, info, socket } = await connectBrowserRoom(entry, name));
      if (entry.hostKey) {
        el('share-label').textContent = '방 초대';
        el('address-label').hidden = el('address').hidden = true;
        el('share-help').textContent =
          '같은 Wi-Fi에서 참가 링크를 열거나 아래 방 코드를 입력하세요. 방장 창을 열어 두세요.';
        el('share-code').textContent = entry.code;
        el('share-code').hidden = false;
        const copy = el<HTMLButtonElement>('share-copy');
        copy.hidden = false;
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(info.addresses[0].url);
            toast('참가 링크를 복사했어요.');
          } catch {
            toast('아래 참가 링크를 복사해 주세요.');
          }
        };
      }
    } else {
      identity = await joinSession();
      info = await (await fetch('/api/info')).json();
      socket = new WebSocket((location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/live');
    }
    info.maps.forEach((map) => {
      stages[map.id].title = map.title;
    });
    refreshMaps();
    el<HTMLSelectElement>('address').replaceChildren(...info.addresses.map((a, i) => new Option(a.name, String(i))));
    setAddress();
    socket.onopen = () => {
      retry = 0;
      connection(true, '실시간 연결됨');
    };
    socket.onmessage = (event: { data: string }) => {
      const incoming = JSON.parse(event.data) as ServerMessage;
      if (incoming.type === 'scene') {
        const first = !scene,
          different = scene?.raceId !== incoming.raceId,
          rulesChanged =
            scene?.settings.order !== incoming.settings.order || scene?.settings.picks !== incoming.settings.picks,
          keepInputs = identity.role === 'host' && (pendingPreparations > 0 || inputTimer !== undefined);
        scene = decodeScene(incoming, scene);
        view.setScene(scene);
        if (!keepInputs)
          dolphinPanel.setStage(scene.stage, scene.settings.dolphins ?? validateDolphins(undefined, scene.stage));
        if (different) {
          frame = undefined;
          selectBall(null);
          collapse(false);
          if (!keepInputs) {
            names.value = scene.settings.names;
            order.value = scene.settings.order;
            preferredPicks = scene.settings.picks || 2;
            updatePicks(scene.balls.length);
            refreshSceneMap(scene);
          }
          if (first && identity.role === 'host' && !scene.balls.length && !keepInputs) {
            try {
              names.value = localStorage.getItem(namesKey) ?? '하나, 둘, 셋, 넷';
            } catch {}
            void prepareUI();
          }
        } else if (rulesChanged && !keepInputs) {
          order.value = scene.settings.order;
          preferredPicks = scene.settings.picks || 2;
          updatePicks(scene.balls.length);
        }
      } else if (incoming.type === 'spring-layout') {
        view.setSpringLayout(incoming);
      } else if (incoming.type === 'frame') {
        if (
          incoming.raceId !== scene?.raceId ||
          incoming.revision !== scene.revision ||
          (frame && incoming.seq <= frame.seq)
        )
          return;
        const stateChanged = frame?.state !== incoming.state;
        const startingCrowd = frame?.state === 'ready' && incoming.state === 'running' && incoming.balls.length >= 128;
        const springState = incoming.personalSpring?.state;
        const springChanged = frame?.personalSpring?.state !== springState;
        if (springState === view.springPending?.state || springState === 'used' || incoming.state === 'finished')
          view.springPending = undefined;
        frame = incoming;
        view.push(incoming);
        if (stateChanged) {
          if (incoming.state === 'running')
            collapse(true, startingCrowd && scene.stage.art?.style === 'jackpot' && !scene.settings.stage);
          if (incoming.state !== 'running') view.onBoost(false);
        }
        if (performance.now() - uiUpdate > 200 || stateChanged) {
          updateRaceUI(stateChanged, startingCrowd);
          uiUpdate = performance.now();
        } else if (springChanged) updatePersonalSpring();
      } else if (incoming.type === 'identity') {
        identity = incoming;
        updateControls();
      } else if (incoming.type === 'result') {
        const wait = pending.get(incoming.requestId);
        if (wait) {
          clearTimeout(wait.timer);
          pending.delete(incoming.requestId);
          incoming.ok ? wait.resolve() : wait.reject(new Error(incoming.error));
        }
      }
    };
    socket.onclose = () => {
      const roomEnded = browserRoomMode && identity.role === 'host';
      connection(
        false,
        roomEnded ? '방 연결이 끊겼어요. 멀티플레이에서 다시 열어 주세요.' : '연결이 끊겼어요 · 재접속 중'
      );
      view.onBoost(false);
      for (const wait of pending.values()) {
        clearTimeout(wait.timer);
        wait.reject(new Error('연결이 끊겼어요. 다시 연결된 후 시도해 주세요.'));
      }
      pending.clear();
      frame = undefined;
      if (!roomEnded) setTimeout(connect, Math.min(5000, 500 * 2 ** retry++));
    };
    socket.onerror = () => socket?.close();
  } catch (error) {
    connection(false, message(error));
    setTimeout(connect, Math.min(5000, 1000 * 2 ** retry++));
  }
}
names.addEventListener('input', () => {
  try {
    localStorage.setItem(namesKey, names.value);
  } catch {}
  clearTimeout(inputTimer);
  inputTimer = setTimeout(() => void prepareUI(), 200);
});
mapSelect.addEventListener('click', () => {
  mapGallery.refresh(allMaps(), mapSelect.value, true);
  mapDialog.showModal();
  view.setVisible(false);
  mapGallery.focus(mapSelect.value);
  mapDialog.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
});
mapDialog.addEventListener('close', () => {
  if (!mapDialog.open) view.setVisible(!el<HTMLDialogElement>('editor-dialog').open);
});
order.addEventListener('change', () => void prepareUI());
picks.addEventListener('change', () => {
  preferredPicks = Number(picks.value) || 2;
  void prepareUI();
});
el('shuffle').addEventListener('click', () => void prepareUI(true, true));
el('reset').addEventListener('click', () => {
  void command({ type: 'reset' })
    .then(() => prepare())
    .catch((error) => toast(message(error)));
});
el('start').addEventListener('click', () => {
  void (async () => {
    if (frame?.state === 'finished') await prepare(true);
    else await prepare();
    if (record.checked) view.startRecording();
    try {
      await command({ type: 'start' });
    } catch (error) {
      view.stopRecording();
      throw error;
    }
  })().catch((error) => toast(message(error)));
});
el('pause').addEventListener('click', () => void run({ type: 'pause' }));
el('speed').addEventListener(
  'change',
  () => void run({ type: 'speed', value: Number(el<HTMLSelectElement>('speed').value) })
);
view.onSpring = (index) => {
  if (online && scene) void run({ type: 'spring', index, revision: scene.revision });
};
view.onBoost = (active) => {
  if (!active) {
    if (boostTimer) {
      clearInterval(boostTimer);
      boostTimer = undefined;
      if (online) void run({ type: 'boost', active: false });
    }
  } else if (!boostTimer && online && view.canControl) {
    void run({ type: 'boost', active: true });
    boostTimer = setInterval(() => void run({ type: 'boost', active: true }), 500);
  }
};
el('panel-toggle').addEventListener('click', () => collapse(!panel.inert));
view.onZoomChange = (zoom) => {
  el('zoom-reset').textContent = Math.round(zoom * 100) + '%';
  el<HTMLButtonElement>('zoom-out').disabled = zoom <= 0.35;
  el<HTMLButtonElement>('zoom-in').disabled = zoom >= 3;
};
el('zoom-out').addEventListener('click', () => view.setZoom(view.zoom / 1.2));
el('zoom-in').addEventListener('click', () => view.setZoom(view.zoom * 1.2));
el('zoom-reset').addEventListener('click', () => view.setZoom(1));
el('follow').addEventListener('click', () => {
  view.follow(true);
  selectBall(null);
});
document.addEventListener('click', (event) => {
  if (
    event.detail > 0 &&
    event.target instanceof Element &&
    event.target.closest('#ranking-list li[role="button"], #ranking-toggle, .zoom-controls button, #follow, #pause')
  )
    view.canvas.focus({ preventScroll: true });
});
document.addEventListener('pointerdown', (event) => {
  if (
    view.focusedBallId !== null &&
    !mapDialog.open &&
    event.target instanceof Element &&
    !event.target.closest('#ranking-list, #ranking-toggle, .zoom-controls, .map-setting')
  )
    selectBall(null);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !mapDialog.open) {
    view.follow();
    selectBall(null);
  }
});
el('address').addEventListener('change', setAddress);

const editor = new Editor({
  list: () => library.list(),
  onOpenChange(open) {
    view.setVisible(!open);
  },
  save(stage, id) {
    const nextId = library.save(localStorage, stage, id);
    customStage = undefined;
    refreshMaps(nextId);
    void prepareUI(true);
    return nextId;
  },
  remove(id) {
    const selected = mapSelect.value;
    library.remove(localStorage, id);
    refreshMaps(selected === id ? 'builtin-' + DEFAULT_MAP_INDEX : selected);
    void prepareUI();
  },
  play(stage) {
    customStage = stage;
    refreshMaps('preview');
    void prepareUI(true);
  },
});
el('editor-open').addEventListener('click', () => {
  if (view.canControl) {
    view.stopRecording();
    editor.open();
  }
});
el('edit-current').addEventListener('click', () => {
  if (view.canControl && scene) {
    view.stopRecording();
    editor.open(scene.stage, mapSelect.value === 'preview' ? null : mapSelect.value);
  }
});
view.onZoomChange(1);
void connect();
