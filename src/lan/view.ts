import { acceptsSpringSpace, SpringControls } from '../spring-controls';
import { drawEntities } from '../draw';
import { drawGoalArea, raceProgress, racingByProgress } from '../finish';
import { bridgeBallOpacity, drawMapArt, drawMapOverlay, usesGlassRails } from '../map-art';
import { drawWind } from '../wind-render';
import type { ViewBounds } from '../art-visibility';
import { drawWater } from '../water-render';
import { getSceneTheme, sceneColor } from '../scene-theme';
import { drawCelebration } from '../celebration';
import { drawFunnelEntryCue } from '../funnel-art';
import { RenderCache } from '../render-cache';
import { CROWDED_PIXEL_RATIO, CROWDED_RACE_SIZE, RenderResolution } from '../render-resolution';
import { drawMarble, drawMarbleLabel } from '../marble-art';
import { MarbleElasticity } from '../marble-elasticity';
import { drawMantaPenalty } from '../manta-penalty';
import { Recorder } from '../recorder';
import { toast } from '../ui';
import { SnapshotPlayback } from './playback';
import { updateLauncherDrawing, type LauncherDrawing } from '../launcher-drawing';
import type { Scene, Frame, SpringLayout } from './protocol';
import type { Ball } from '../race';
import type { StageDef } from '../data/maps';
import type { MapEntityState } from '../types/map-entity';
import { DOLPHIN_DURATION, validateDolphins, type DolphinSettings } from '../dolphin';
import { SeaAnimalRenderer as DolphinRenderer } from '../sea-animal-render';
import type { AnimalKind } from '../sea-animals';
import { DolphinDrag } from '../dolphin-drag';
import { PersonalSpringPlacement, drawPlacedSprings, preparePlacedSpringStroke } from './spring-placement';
import { isSpringOverlapMessage, springHasExpired, type PlacedSpring, type SpringPlacement } from '../personal-spring';

const FRAME_RECOVERY_DELAY = 64;
const FRAME_RECOVERY_INTERVAL = 1000 / 30;
const FRAME_RECOVERY_MAX_POSITION_AGE = 160;

export class LanView {
  private focusedId: number | null = null;
  get focusedBallId() {
    return this.focusedId;
  }
  set focusedBallId(value: number | null) {
    this.focusedId = value;
    this.minimapFieldAt = -Infinity;
    this.renderDirty = true;
  }
  canControl = false;
  onSpring: (index: number) => void = () => {};
  onPlaceSpring: (placement: SpringPlacement) => void = () => {};
  onUseSpring: () => void = () => {};
  onPlacementChange: () => void = () => {};
  readonly springPlacement = new PersonalSpringPlacement();
  personalSpring?: Frame['personalSpring'];
  private placedSprings: PlacedSpring[] = [];
  private layoutSequence = -1;
  private springElapsed = 0;
  private displayedElapsed = 0;
  private launcherInterval?: { before: Frame; after: Frame; drawing: LauncherDrawing };
  springConnected = false;
  private springView = { x: 0, y: 0, scale: 1 };
  private placementDrag?: {
    id: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    scale: number;
    minimap: boolean;
    moved: boolean;
  };
  readonly springControls: SpringControls;
  springPending?: { state: 'placed' | 'used' };
  private placementTouches = new Map<number, { x: number; y: number }>();
  zoom = 1;
  celebrationRightInset = 18;
  onZoomChange: (zoom: number) => void = () => {};
  onBoost: (active: boolean) => void = () => {};
  recording = false;
  state: Frame['state'] = 'ready';
  balls: Ball[] = [];
  private scene?: Scene;
  private jackpotLaunchHeight?: number;
  private crowdedField?: {
    canvas: OffscreenCanvas;
    bounds: ViewBounds;
    scale: number;
    density: number;
    theme: ReturnType<typeof getSceneTheme>;
    remaining: MapEntityState[];
  };
  private minimapStage?: StageDef;
  private playback = new SnapshotPlayback();
  private firstSpringStroke?: number;
  private lastDraw = 0;
  private lastFrameDraw = -Infinity;
  private lastPressDraw = -Infinity;
  private lastAnimationFrame = performance.now();
  private lastPositionUpdate = -Infinity;
  private frameRecovery?: ReturnType<typeof setTimeout>;
  private visible = true;
  private renderDirty = true;
  private cameraMoving = false;
  private playbackMoving = false;
  private entities: MapEntityState[] = [];
  private positions = new WeakMap<Frame, Map<number, [number, number]>>();
  private bridgeIds = new WeakMap<Frame, Set<number>>();
  private cache = new RenderCache();
  private renderResolution = new RenderResolution();
  reduceCrowdDetail = false;
  private crowdColors?: Map<string, Ball[]>;
  private fixedPins?: { remaining: MapEntityState[]; paths: Map<string, Path2D> };
  private resolutionAt = 0;
  private marbleElasticity = new MarbleElasticity();
  private elasticFrameSeq = -1;
  private ctx: CanvasRenderingContext2D;
  private camera = { x: 12.85, y: 4 };
  private manual: { x: number; y: number } | null = null;
  private minimap = { x: 16, y: 26, w: 115, h: 400, scale: 4 };
  private minimapLayer?: CanvasRenderingContext2D;
  private minimapFieldAt = -Infinity;
  private width = 1000;
  private height = 600;
  private viewportDirty = false;
  private winnerAt = 0;
  private reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
  private drainCueAt = 0;
  private drainCueDone = false;
  private recorder = new Recorder(() => {
    this.recording = false;
    this.renderDirty = true;
    toast('녹화가 예기치 않게 종료됐어요.');
  });
  private recordStop?: ReturnType<typeof setTimeout>;
  private dolphinRenderer = new DolphinRenderer();
  private dolphinDrag: DolphinDrag;
  private dolphinDraft?: DolphinSettings;
  private dolphinOverview = false;
  private dolphinPreview = true;
  private dolphinPreviewElapsed = DOLPHIN_DURATION / 2;
  private dolphinPreviewLast = 0;
  private readyCamera = { x: 12.85, y: 4 };
  private noDolphins: DolphinSettings = { enabled: false, rows: [], interval: 5 };
  get dolphins() {
    return this.dolphinDraft ?? this.scene?.settings.dolphins ?? this.noDolphins;
  }
  onDolphinChange: (settings: DolphinSettings, commit: boolean) => void = () => {};
  constructor(readonly canvas: HTMLCanvasElement) {
    this.dolphinDrag = new DolphinDrag(
      canvas,
      () => this.canControl && this.state === 'ready' && this.dolphinPreview && !this.springPlacement.active,
      () => (this.dolphinRenderer.kind === 'manta' ? this.dolphins.manta! : this.dolphins),
      () => this.scene?.stage,
      (index, y, commit) => {
        const manta = this.dolphinRenderer.kind === 'manta';
        const options = manta ? this.dolphins.manta! : this.dolphins;
        const rows = [...options.rows];
        rows[index] = y;
        this.setDolphins(manta ? { ...this.dolphins, manta: { ...options, rows } } : { ...this.dolphins, rows });
        this.onDolphinChange(this.dolphins, commit);
      }
    );
    this.springControls = new SpringControls(
      canvas,
      (index) => this.onSpring(index),
      () => this.springConnected && this.state === 'running'
    );
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })!;
    window.addEventListener('pinball-marble-design-change', () => {
      this.renderDirty = true;
    });
    window.addEventListener(
      'load',
      () => {
        this.renderDirty = true;
      },
      true
    );
    new ResizeObserver(() => this.updateViewport()).observe(canvas);
    const followMinimap = (event: PointerEvent) => {
      this.renderDirty = true;
      const r = canvas.getBoundingClientRect(),
        x = event.clientX - r.left,
        y = event.clientY - r.top,
        m = this.minimap;
      this.manual =
        x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h
          ? { x: (x - m.x) / m.scale, y: (y - m.y) / m.scale }
          : null;
    };
    const release = () => this.onBoost(false);
    canvas.addEventListener('pointerdown', (event) => {
      if (this.springPlacement.active) {
        if (this.springPending || !this.springConnected) return;
        if (event.pointerType === 'touch') {
          if (event.isPrimary === false && !this.placementTouches.size) return;
          this.placementTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
          if (this.placementTouches.size > 1) {
            event.preventDefault();
            canvas.setPointerCapture(event.pointerId);
            this.placementDrag = undefined;
            return;
          }
        }
        if (event.isPrimary === false || (event.button !== 0 && event.pointerType !== 'touch')) return;
        event.preventDefault();
        canvas.focus({ preventScroll: true });
        const center = this.manual ?? this.camera;
        this.placementDrag = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          x: center.x,
          y: center.y,
          scale: this.viewScale(),
          minimap: !!this.springMinimapPoint(event),
          moved: false,
        };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      const previousSelection = this.springControls.selected;
      const selected = this.springControls.select(event);
      if (previousSelection !== this.springControls.selected) this.onPlacementChange();
      if (selected) {
        release();
        this.renderDirty = true;
        return;
      }
      followMinimap(event);
      if (this.canControl && event.pointerType === 'mouse' && event.button === 0 && this.state === 'running') {
        this.onBoost(true);
        canvas.setPointerCapture(event.pointerId);
      }
    });
    canvas.addEventListener('pointermove', (event) => {
      if (this.springPlacement.active) {
        if (this.springPending) return;
        const touch = this.placementTouches.get(event.pointerId);
        if (touch && this.placementTouches.size > 1) {
          if (this.placementTouches.size === 2) {
            const other = [...this.placementTouches.values()].find((point) => point !== touch)!;
            const before = Math.hypot(touch.x - other.x, touch.y - other.y);
            const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
            if (before > 0 && after > 0) {
              const scale = this.viewScale(),
                center = this.manual ?? this.camera;
              const rect = canvas.getBoundingClientRect();
              const midX = (other.x + touch.x) / 2 - rect.left - this.width * 0.56;
              const midY = (other.y + touch.y) / 2 - rect.top - this.height * 0.43;
              this.setZoom((this.zoom * after) / before);
              const nextScale = this.viewScale();
              this.manual = {
                x: center.x + midX / scale - (midX + (event.clientX - touch.x) / 2) / nextScale,
                y: center.y + midY / scale - (midY + (event.clientY - touch.y) / 2) / nextScale,
              };
            }
          }
          touch.x = event.clientX;
          touch.y = event.clientY;
          return;
        }
        if (touch) {
          touch.x = event.clientX;
          touch.y = event.clientY;
          if (!this.placementDrag) return;
        }
        if (event.isPrimary === false) return;
        const drag = this.placementDrag,
          point = this.springMinimapPoint(event);
        if (drag && drag.id === event.pointerId) {
          drag.moved ||= Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6;
          if (drag.moved) {
            this.manual = drag.minimap
              ? (point ?? this.manual)
              : {
                  x: drag.x - (event.clientX - drag.startX) / drag.scale,
                  y: drag.y - (event.clientY - drag.startY) / drag.scale,
                };
          }
        } else if (point) this.manual = point;
        this.springPlacement.move(this.springPoint(event));
        this.renderDirty = true;
        return;
      }
      if (event.pointerType === 'mouse' && !(event.buttons & 1)) release();
      if (event.pointerType !== 'touch') followMinimap(event);
    });
    canvas.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'touch' && !this.springPlacement.active) this.follow();
    });
    canvas.addEventListener('pointerup', (event) => {
      release();
      this.placementTouches.delete(event.pointerId);
      if (this.springPending || event.isPrimary === false) return;
      const drag = this.placementDrag;
      if (!drag || drag.id !== event.pointerId) return;
      this.placementDrag = undefined;
      if (
        !this.springPlacement.active ||
        !this.springConnected ||
        drag.moved ||
        Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6 ||
        (event.button !== 0 && event.pointerType !== 'touch')
      )
        return;
      try {
        const placement = this.springPlacement.choose(this.springPoint(event), this.placedSprings, this.springElapsed);
        if (placement) {
          this.onPlaceSpring(placement);
        } else this.onPlacementChange();
      } catch (error) {
        this.showPlacementError(error instanceof Error ? error.message : String(error));
      }
      this.renderDirty = true;
    });
    canvas.addEventListener('lostpointercapture', (event) => {
      this.placementTouches.delete(event.pointerId);
      if (this.placementDrag?.id === event.pointerId) this.placementDrag = undefined;
      release();
    });
    canvas.addEventListener('pointercancel', (event) => {
      this.placementTouches.delete(event.pointerId);
      this.placementDrag = undefined;
      release();
      if (!this.springPlacement.active) this.follow();
    });
    window.addEventListener('blur', () => {
      this.placementTouches.clear();
      this.placementDrag = undefined;
      release();
    });
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && this.visible && this.springPlacement.active) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (!this.springPending) this.cancelSpringPlacement();
          return;
        }
        if (!acceptsSpringSpace(event, this.state === 'running')) return;
        if (!this.springPlacement.active && this.springControls.selected >= 0) return;
        if (this.springPlacement.active || this.personalSpring?.state === 'placed') {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (!event.repeat && !this.springPlacement.active && this.springConnected && this.state === 'running')
            this.onUseSpring();
        }
      },
      { capture: true }
    );
    canvas.addEventListener(
      'wheel',
      (event) => {
        if (event.ctrlKey) return;
        event.preventDefault();
        const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1);
        this.setZoom(this.zoom * Math.exp(-Math.max(-150, Math.min(150, delta)) * 0.002));
        if (this.springPlacement.active) {
          const rect = canvas.getBoundingClientRect(),
            center = this.manual ?? this.camera,
            scale = this.viewScale();
          this.springPlacement.move(
            this.springMinimapPoint(event) ?? {
              x: center.x + (event.clientX - rect.left - this.width * 0.56) / scale,
              y: center.y + (event.clientY - rect.top - this.height * 0.43) / scale,
            }
          );
        }
      },
      { passive: false }
    );
    const render = (now: number) => {
      this.lastAnimationFrame = now;
      this.frame(now);
      requestAnimationFrame(render);
    };
    requestAnimationFrame(render);
  }
  get arrivals() {
    return this.balls.filter((ball) => ball.rank).sort((a, b) => a.rank! - b.rank!);
  }
  racing() {
    return this.scene ? racingByProgress(this.scene.stage, this.balls) : [];
  }
  showPlacementError(reason: string) {
    if (this.springPlacement.active && isSpringOverlapMessage(reason)) {
      this.beginSpringPlacement();
      toast(reason + ' 다른 위치를 눌러 주세요.');
    } else toast(reason);
  }
  beginSpringPlacement() {
    if (!this.scene || !this.springConnected || this.personalSpring?.state !== 'available' || this.state === 'finished')
      return;
    if (this.springPending) return;
    this.placementTouches.clear();
    this.springPlacement.begin(this.scene.stage);
    this.springControls.selected = -1;
    this.dolphinOverview = false;
    this.onBoost(false);
    this.placementDrag = undefined;
    this.manual = { ...(this.manual ?? this.camera) };
    this.updateSpringView(this.manual, this.viewScale());
    this.renderDirty = true;
    this.onPlacementChange();
  }
  cancelSpringPlacement(closeOverview = false) {
    this.placementTouches.clear();
    this.springPlacement.cancel();
    this.placementDrag = undefined;
    if (this.state === 'ready') this.camera = { ...this.readyCamera };
    this.follow(closeOverview);
    this.onPlacementChange();
  }
  private springMinimapPoint(event: Pick<MouseEvent, 'clientX' | 'clientY'>) {
    const rect = this.canvas.getBoundingClientRect(),
      x = event.clientX - rect.left,
      y = event.clientY - rect.top,
      m = this.minimap;
    return x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h
      ? { x: (x - m.x) / m.scale, y: (y - m.y) / m.scale }
      : undefined;
  }
  private springPoint(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect(),
      t = this.springView;
    return (
      this.springMinimapPoint(event) ?? {
        x: (event.clientX - rect.left - t.x) / t.scale,
        y: (event.clientY - rect.top - t.y) / t.scale,
      }
    );
  }
  private updateSpringView(center: { x: number; y: number }, scale: number) {
    this.springView = {
      x: this.width * 0.56 - center.x * scale,
      y: this.height * 0.43 - center.y * scale,
      scale,
    };
  }
  setDolphins(settings: DolphinSettings) {
    if (this.state !== 'ready' || !this.scene || !this.canControl) return;
    this.dolphinDraft = validateDolphins(settings, this.scene.stage);
    if (!(this.dolphinRenderer.kind === 'manta' ? settings.manta?.enabled : settings.enabled) && this.dolphinOverview) {
      this.dolphinOverview = false;
      this.camera = { ...this.readyCamera };
      this.manual = null;
    }
    if (!(this.dolphinRenderer.kind === 'manta' ? settings.manta?.enabled : settings.enabled))
      this.dolphinRenderer.kind = settings.enabled ? 'dolphin' : settings.manta?.enabled ? 'manta' : 'dolphin';
    this.renderDirty = true;
  }
  setDolphinPreview(show: boolean) {
    this.dolphinPreview = show;
    this.dolphinPreviewLast = 0;
    this.renderDirty = true;
  }
  showDolphinLayout(resetZoom = true, kind?: AnimalKind) {
    if (kind) this.dolphinRenderer.kind = kind;
    if (
      this.state !== 'ready' ||
      !this.scene ||
      !(this.dolphinRenderer.kind === 'manta' ? this.dolphins.manta?.enabled : this.dolphins.enabled)
    )
      return;
    this.dolphinOverview = true;
    this.manual = null;
    if (resetZoom) {
      this.zoom = 1;
      this.onZoomChange(1);
    }
    this.camera = {
      x: (this.scene.stage.width ?? 26) / 2,
      y: this.scene.stage.goalY / 2 - (this.height * 0.07) / this.viewScale(),
    };
    this.renderDirty = true;
  }
  follow(closeOverview = false) {
    if (closeOverview && this.state === 'ready' && this.dolphinOverview) {
      this.dolphinOverview = false;
      this.camera = { ...this.readyCamera };
    }
    this.manual = null;
    this.renderDirty = true;
  }
  setZoom(value: number) {
    if (!Number.isFinite(value)) return;
    this.placementDrag = undefined;
    this.zoom = Math.max(0.35, Math.min(3, value));
    this.renderDirty = true;
    this.onZoomChange(this.zoom);
  }
  startRecording() {
    this.recorder.start(this.canvas);
    this.recording = true;
  }
  stopRecording() {
    clearTimeout(this.recordStop);
    this.recorder.stop();
    this.recording = false;
  }
  setVisible(visible: boolean) {
    this.visible = visible;
    this.dolphinPreviewLast = 0;
    if (visible) {
      this.renderDirty = true;
      this.lastDraw = 0;
    } else this.stopFrameRecovery();
  }
  viewportChanged() {
    this.viewportDirty = this.renderDirty = true;
  }
  private updateViewport() {
    const size = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, size.width);
    this.height = Math.max(1, size.height);
    this.viewportDirty = false;
    this.renderDirty = true;
  }
  setScene(scene: Scene) {
    const keepPlayback =
      this.scene?.raceId === scene.raceId &&
      JSON.stringify(this.scene.settings) === JSON.stringify(scene.settings) &&
      JSON.stringify(this.scene.entities) === JSON.stringify(scene.entities);
    this.dolphinDraft = undefined;
    this.dolphinRenderer.kind = scene.settings.dolphins?.manta?.enabled ? 'manta' : 'dolphin';
    if (
      !(this.dolphinRenderer.kind === 'manta'
        ? scene.settings.dolphins?.manta?.enabled
        : scene.settings.dolphins?.enabled)
    )
      this.dolphinOverview = false;
    if (!keepPlayback && (this.scene?.raceId !== scene.raceId || this.scene.revision !== scene.revision)) {
      this.marbleElasticity.reset();
      this.elasticFrameSeq = -1;
    }
    if (this.scene?.raceId !== scene.raceId) {
      this.jackpotLaunchHeight = undefined;
      this.reduceCrowdDetail = false;
      this.lastPressDraw = -Infinity;
      this.crowdColors = undefined;
      this.springPending = undefined;
      this.placementTouches.clear();
      this.springPlacement?.cancel();
      this.placementDrag = undefined;
      this.personalSpring = undefined;
      this.firstSpringStroke = undefined;
      this.placedSprings = [];
      this.layoutSequence = -1;
      this.springElapsed = 0;
      this.displayedElapsed = 0;
      if (this.scene && JSON.stringify(this.scene.stage) !== JSON.stringify(scene.stage)) this.setZoom(1);
      this.focusedBallId = null;
      this.lastDraw = 0;
      this.dolphinPreviewElapsed = DOLPHIN_DURATION / 2;
      this.dolphinPreviewLast = 0;
      this.drainCueAt = 0;
      this.drainCueDone = false;
      this.stopRecording();
      this.winnerAt = 0;
      this.manual = null;
      const count = scene.balls.length,
        rows = Math.ceil(count / 10),
        offset = (scene.stage.spawnX ?? 12.85) - 12.85;
      this.camera = {
        x: offset + (count < 10 ? 10.1 + (Math.max(1, count) - 1) * 0.305 : 12.85),
        y: 5 - (rows - 1) * 0.31,
      };
      this.readyCamera = { ...this.camera };
      this.balls = scene.balls.map((b) => {
        const ball = { ...b, x: 0, y: 0, angle: 0, stuck: 0 };
        const previous = this.balls[b.id];
        if (previous) this.cache.reuseMarbleSprites(previous, ball);
        return ball;
      });
    }
    if (keepPlayback) this.springControls.rebindSelection(scene.entities);
    else this.springControls.reset();
    this.scene = scene;
    this.crowdedField = undefined;
    if (!keepPlayback) {
      this.stopFrameRecovery();
      this.playback.reset();
    }
    if (this.dolphinOverview && this.state === 'ready') this.showDolphinLayout(false);
    this.renderDirty = true;
    this.entities = scene.entities.map((entity) => ({ ...entity }));
    this.fixedPins = undefined;
    this.positions = new WeakMap();
    this.bridgeIds = new WeakMap();
    this.minimapFieldAt = -Infinity;
    this.minimapStage = {
      ...scene.stage,
      entities: scene.entities
        .filter((_, i) => scene.fixed[i])
        .map((e) => ({
          position: { x: e.x, y: e.y },
          type: 'static',
          shape: e.shape,
          props: { density: 1, restitution: 0, angularVelocity: 0 },
        })),
    };
  }
  setSpringLayout({ raceId, springs, seq }: SpringLayout) {
    if (raceId !== this.scene?.raceId) return;
    if (seq !== undefined) {
      if (seq <= this.layoutSequence) return;
      this.layoutSequence = seq;
    }
    const waiting = new Set(
      this.placedSprings.filter((spring) => spring.activatedAt === undefined).map((spring) => spring.id)
    );
    let peerStroke = false;
    for (const spring of springs) {
      // Bring every viewer to the first confirmed physics step of a newly fired spring.
      if (spring.activatedAt !== undefined && waiting.has(spring.id)) {
        this.firstSpringStroke = Math.max(this.firstSpringStroke ?? 0, spring.activatedAt + 1 / 60);
        peerStroke ||= spring.id !== this.personalSpring?.id;
      }
    }
    // Another player's layout can arrive before the buffered canvas finishes a return stroke.
    const ids = new Set(springs.map((spring) => spring.id));
    const returning = this.placedSprings.filter(
      (spring) =>
        spring.activatedAt !== undefined && !ids.has(spring.id) && !springHasExpired(spring, this.displayedElapsed)
    );
    this.placedSprings = springs.concat(returning);
    this.renderDirty = true;
    if (peerStroke && this.visible && this.state === 'running' && !globalThis.document?.hidden) {
      const now = performance.now();
      // A busy animation callback must not hold an already confirmed visual response.
      if (now - this.lastPressDraw >= 4) this.paintSpringStroke(now, true);
    }
  }
  push(frame: Frame) {
    if (frame.raceId !== this.scene?.raceId || frame.revision !== this.scene.revision) return;
    const advancing = this.state === 'running' && frame.state === 'running' && frame.elapsed > this.springElapsed;
    if (frame.state === 'finished' && this.state !== 'finished' && this.recording)
      this.recordStop = setTimeout(() => this.stopRecording(), 1800);
    if (frame.state !== this.state) this.renderDirty = true;
    if (frame.state !== 'running') {
      this.stopFrameRecovery();
      this.marbleElasticity.reset();
      this.elasticFrameSeq = -1;
    }
    this.springControls.setStatuses(frame.springs ?? []);
    this.personalSpring = frame.personalSpring;
    this.springElapsed = frame.elapsed;
    if (this.springPlacement?.active && (frame.personalSpring?.state !== 'available' || frame.state === 'finished'))
      this.cancelSpringPlacement(frame.personalSpring?.state === 'placed');
    if (frame.state === 'running' && this.state === 'ready' && this.dolphinOverview) {
      this.camera = { ...this.readyCamera };
      this.manual = null;
      this.dolphinOverview = false;
    }
    this.state = frame.state;
    const now = performance.now();
    this.playback.push(frame, now);
    if (frame.springLayout) this.setSpringLayout(frame.springLayout);
    if (advancing && this.visible && globalThis.document && !document.hidden) {
      this.lastPositionUpdate = now;
      const wait = this.lastAnimationFrame + FRAME_RECOVERY_DELAY - now;
      if (!this.canControl && wait <= 0 && now - this.lastFrameDraw >= FRAME_RECOVERY_DELAY) {
        // A fresh packet can arrive before an overdue animation callback or watchdog runs.
        clearTimeout(this.frameRecovery);
        this.recoverFrame();
      } else this.frameRecovery ??= setTimeout(this.recoverFrame, Math.max(0, wait));
    }
  }
  private stopFrameRecovery() {
    clearTimeout(this.frameRecovery);
    this.frameRecovery = undefined;
    this.lastPositionUpdate = -Infinity;
  }
  private recoverFrame = () => {
    this.frameRecovery = undefined;
    const now = performance.now();
    if (
      !this.visible ||
      document.hidden ||
      this.state !== 'running' ||
      now - this.lastPositionUpdate > FRAME_RECOVERY_MAX_POSITION_AGE ||
      now - this.lastAnimationFrame < FRAME_RECOVERY_DELAY - 1
    )
      return;
    // Keep sampling the buffered positions while the browser's animation callbacks are missing.
    if (now - this.lastFrameDraw >= FRAME_RECOVERY_INTERVAL - 1) {
      this.lastFrameDraw = now;
      this.renderDirty = false;
      this.draw(now);
    }
    this.frameRecovery = setTimeout(this.recoverFrame, FRAME_RECOVERY_INTERVAL);
  };
  private raceScale(height = this.height) {
    return Math.min(this.width / 20, height / 13, 70) * this.zoom;
  }
  private canvasDensity(crowded: boolean, lowerResolution: boolean) {
    if (this.width <= 600 && this.balls.length >= CROWDED_RACE_SIZE && !this.recording) {
      // A canvas resize also changes the apparent sharpness of the entire board.
      const cap = this.canControl && this.balls.length >= 256 ? 0.7 : CROWDED_PIXEL_RATIO;
      return Math.min(devicePixelRatio, cap);
    }
    const density = this.renderResolution.ratio(devicePixelRatio, crowded);
    return lowerResolution ? Math.min(density, 0.7) : density;
  }
  private viewBounds({ x, y }: { x: number; y: number }, scale: number, height = this.height): ViewBounds {
    return {
      left: x - (this.width * 0.56) / scale,
      right: x + (this.width * 0.44) / scale,
      top: y - (height * 0.43) / scale,
      bottom: y + (height * 0.57) / scale,
    };
  }
  private viewScale() {
    if (this.springPlacement?.active) return this.raceScale();
    if (this.state === 'ready' && this.dolphinOverview && this.scene)
      return (
        Math.min(
          Math.max(1, this.width - (this.scene.stage.goalArea && this.width < 600 ? 24 : 180)) /
            ((this.scene.stage.width ?? 26) + 4),
          Math.max(1, this.height - 45) / (this.scene.stage.goalY + 4)
        ) * this.zoom
      );
    if (this.state === 'ready')
      return (
        Math.min(this.width / 13, this.height / Math.max(10, Math.ceil(this.balls.length / 10) * 0.7 + 4), 100) *
        this.zoom
      );
    return this.raceScale();
  }
  drawPressedSpring() {
    if (!this.visible || this.canControl || this.balls.length < 128 || this.state !== 'running') return;
    // The first local pose should not depend on whether the spectator needed to reduce detail.
    this.paintSpringStroke(performance.now());
  }
  private paintSpringStroke(now: number, keepPlayback = false) {
    this.lastFrameDraw = this.lastPressDraw = now;
    this.draw(now, keepPlayback);
  }
  private frame(now: number) {
    const interval = this.resolutionAt ? now - this.resolutionAt : 0;
    this.resolutionAt = now;
    if (!this.visible) {
      this.dolphinPreviewLast = 0;
      return;
    }
    const previewing =
      this.state === 'ready' &&
      this.dolphinPreview &&
      (this.dolphins?.enabled || this.dolphins?.manta?.enabled) &&
      !this.reducedMotion?.matches &&
      (typeof document === 'undefined' || !document.hidden);
    if (previewing) {
      const gap = now - this.dolphinPreviewLast;
      if (this.dolphinPreviewLast && gap < 250) this.dolphinPreviewElapsed += Math.max(0, Math.min(0.1, gap / 1000));
      this.dolphinPreviewLast = now;
    } else this.dolphinPreviewLast = 0;
    if (
      this.renderResolution.sample(
        !this.canControl && this.balls.length >= 128 ? Math.min(interval, 100) : interval,
        !this.recording &&
          (this.state === 'running' || !!previewing) &&
          (typeof document === 'undefined' || !document.hidden),
        devicePixelRatio,
        this.state === 'ready' &&
          !previewing &&
          !this.recording &&
          !this.renderDirty &&
          !this.cameraMoving &&
          !this.playbackMoving &&
          !this.cache?.warming &&
          (typeof document === 'undefined' || !document.hidden)
      )
    )
      this.renderDirty = true;
    if (!this.canControl && this.state === 'running' && this.renderResolution.overloaded) this.reduceCrowdDetail = true;
    if (
      this.state !== 'running' &&
      !previewing &&
      !this.recording &&
      !this.renderDirty &&
      !this.cameraMoving &&
      !this.playbackMoving &&
      !this.cache?.warming &&
      (!this.winnerAt || now - this.winnerAt >= 1400) &&
      (!this.drainCueAt || now - this.drainCueAt >= 450) &&
      now - this.lastFrameDraw < 100
    )
      return;
    if (now < this.lastFrameDraw || now - this.lastPressDraw < 4) return;
    this.lastFrameDraw = now;
    this.renderDirty = false;
    this.draw(now);
  }
  private framePositions(frame: Frame) {
    let positions = this.positions.get(frame);
    if (!positions) {
      positions = new Map(frame.positions?.map(([i, x, y]) => [i, [x, y] as [number, number]]));
      this.positions.set(frame, positions);
    }
    return positions;
  }
  private launcherDrawing(before: Frame, after: Frame) {
    if (!before.launcherGuides?.length && !after.launcherGuides?.length) {
      this.launcherInterval = undefined;
      return;
    }
    if (this.launcherInterval?.before === before && this.launcherInterval.after === after)
      return this.launcherInterval.drawing;
    const drawing = this.launcherInterval?.drawing ?? { snap: new Set<number>(), round: new Set<number>() };
    const guides = [...new Set([...(before.launcherGuides ?? []), ...(after.launcherGuides ?? [])])];
    const elevated = new Set(after.bridgeIds);
    const positions = after.balls.map(([id, x, y, , rank], i) => ({
      id,
      x,
      y,
      rank,
      onBridge: elevated.has(id),
      px: before.balls[i][1],
      py: before.balls[i][2],
    }));
    // The server rounds positions to three decimal places.
    updateLauncherDrawing(drawing, guides, positions, 0.4985);
    this.launcherInterval = { before, after, drawing };
    return drawing;
  }
  private draw(now: number, keepPlayback = false) {
    const current = keepPlayback ? this.playback.current() : undefined;
    if (keepPlayback && !current) return;
    if (this.viewportDirty) this.updateViewport();
    const { width: w, height: h, scene } = this;
    const ctx = this.ctx;
    const dt = this.lastDraw ? Math.max(0, Math.min(0.1, (now - this.lastDraw) / 1000)) : 1 / 60;
    this.lastDraw = now;
    const crowded = this.state === 'running' && this.balls.length >= CROWDED_RACE_SIZE && !this.recording;
    // The host runs Box2D and draws the field on the same thread. Reserve the frame budget at launch.
    const hostCrowd = crowded && this.canControl && this.balls.length >= 256;
    const backingHeight =
      this.state === 'ready' && this.canControl && !this.recording ? Math.max(h, this.jackpotLaunchHeight ?? h) : h;
    const dpr = this.canvasDensity(
      crowded,
      backingHeight > h ||
        ((this.reduceCrowdDetail || hostCrowd) && this.state === 'running' && this.balls.length >= 128)
    );
    if (this.canvas.width !== Math.round(w * dpr)) this.canvas.width = Math.round(w * dpr);
    if (this.canvas.height !== Math.round(backingHeight * dpr)) this.canvas.height = Math.round(backingHeight * dpr);
    ctx.setTransform(dpr, 0, 0, (dpr * backingHeight) / h, 0, 0);
    ctx.fillStyle = '#070a0e';
    ctx.fillRect(0, 0, w, h);
    const sample = current ?? this.playback.sample(now, this.firstSpringStroke);
    if (!scene || !sample) return;
    const { before, after, t, elapsed } = sample,
      shown = t >= 1 ? after : before;
    if (this.firstSpringStroke !== undefined && elapsed >= this.firstSpringStroke) this.firstSpringStroke = undefined;
    this.displayedElapsed = elapsed;
    this.playbackMoving = t < 1 || shown.state !== this.state;
    const mix = (a: number, b: number) => a + (b - a) * t;
    let bridgeIds = this.bridgeIds.get(shown);
    if (!bridgeIds) {
      bridgeIds = new Set(shown.bridgeIds ?? []);
      this.bridgeIds.set(shown, bridgeIds);
    }
    if (
      !this.drainCueDone &&
      scene.stage.art?.style === 'infinite-funnel' &&
      scene.stage.exitBridge &&
      bridgeIds.size
    ) {
      this.drainCueDone = true;
      if (!this.reducedMotion?.matches) this.drainCueAt = now;
    }
    const launcherDrawing = this.launcherDrawing(before, after);
    let lastRacing: Ball | undefined;
    let lastProgress = Infinity;
    let activeCount = 0;
    after.balls.forEach((_, i) => {
      const a = before.balls[i],
        b = after.balls[i],
        ball = this.balls[i];
      const snap = launcherDrawing?.snap.has(b[0]);
      ball.x = snap ? b[1] : mix(a[1], b[1]);
      ball.y = snap ? b[2] : mix(a[2], b[2]);
      ball.angle = snap ? b[3] : mix(a[3], b[3]);
      ball.rank = (t >= 1 ? b[4] : a[4]) || undefined;
      if (!ball.rank) {
        activeCount++;
        const progress = raceProgress(scene.stage, ball);
        if (!lastRacing || progress < lastProgress || (progress === lastProgress && ball.id > lastRacing.id)) {
          lastRacing = ball;
          lastProgress = progress;
        }
      }
      ball.onBridge = snap ? (after.bridgeIds?.includes(b[0]) ?? false) : bridgeIds.has(a[0]);
      ball.mantaCaughtAt = undefined;
    });
    for (const [id, caughtAt] of shown.mantaCaptures ?? []) {
      const ball = this.balls[id];
      if (ball) ball.mantaCaughtAt = caughtAt;
    }
    const { balls } = this;
    const selected = balls.find((b) => b.id === this.focusedBallId);
    const target = selected ?? lastRacing ?? balls.find((ball) => ball.rank === balls.length);
    // Keep crowded rendering while the field is dense instead of switching all viewers at six seconds.
    const jackpot = scene.stage.art?.style === 'jackpot' && !scene.settings.stage;
    const cacheField =
      !scene.settings.stage &&
      !scene.stage.waterZones &&
      ['jackpot', 'roundhouse', 'orbital-lock'].includes(scene.stage.art?.style ?? '') &&
      typeof OffscreenCanvas !== 'undefined';
    const crowdedJackpot = crowded && jackpot && balls.length >= 256;
    const reduceDetail =
      (hostCrowd || this.reduceCrowdDetail || crowdedJackpot) && this.state === 'running' && activeCount >= 128;
    if (this.state === 'running' && before.seq !== this.elasticFrameSeq) {
      this.elasticFrameSeq = before.seq;
      if (before.state === 'running') {
        if (reduceDetail && target) {
          const [id, x, y, , rank] = before.balls[target.id];
          if (!rank) this.marbleElasticity.sample(id, x, y, before.elapsed, now);
        } else
          for (const [id, x, y, , rank] of before.balls)
            if (!rank) this.marbleElasticity.sample(id, x, y, before.elapsed, now);
      }
    }
    this.cameraMoving = false;
    const scale = this.viewScale();
    if (this.springPlacement?.active) {
      const center = this.state === 'ready' ? this.readyCamera : (target ?? this.camera);
      this.camera = this.manual ?? { x: center.x, y: center.y };
    } else if (scene.stage.goalArea && this.state === 'ready' && this.dolphinOverview && !this.manual && !selected) {
      this.camera = { x: (scene.stage.width ?? 26) / 2, y: scene.stage.goalY / 2 - (h * 0.07) / scale };
    } else if (target && !this.manual && (this.state !== 'ready' || selected)) {
      this.camera.x += (target.x - this.camera.x) * (1 - 0.94 ** (dt * 60));
      this.camera.y += (target.y - this.camera.y) * (1 - 0.87 ** (dt * 60));
      this.cameraMoving ||= Math.abs(target.x - this.camera.x) + Math.abs(target.y - this.camera.y) > 0.01;
    }
    const cam = this.manual ?? this.camera;
    this.updateSpringView(cam, scale);
    const view = this.viewBounds(cam, scale);
    if (cacheField && !this.canControl) this.prepareCrowdedLaunch();
    const beforePositions = this.framePositions(before),
      afterPositions = this.framePositions(after),
      entities = this.entities;
    entities.forEach((entity, i) => {
      if (scene.fixed[i]) return;
      const a = beforePositions.get(i),
        b = afterPositions.get(i),
        origin = scene.entities[i];
      const snap = entity.launcherPart && launcherDrawing?.snap.size;
      entity.x = snap ? (b?.[0] ?? origin.x) : mix(a?.[0] ?? origin.x, b?.[0] ?? origin.x);
      entity.y = snap ? (b?.[1] ?? origin.y) : mix(a?.[1] ?? origin.y, b?.[1] ?? origin.y);
      entity.angle = snap ? after.angles[i] : mix(before.angles[i], after.angles[i]);
    });
    ctx.save();
    ctx.translate(w * 0.56 - cam.x * scale, h * 0.43 - cam.y * scale);
    ctx.scale(scale, scale);
    const cachedDevices = crowded && cacheField ? this.drawCrowdedField(scene, view, scale, dpr) : undefined;
    if (!cachedDevices) drawMapArt(ctx, scene.stage, scale, true, view);
    if (scene.stage.waterZones)
      drawWater(ctx, scene.stage.waterZones, scale, this.reducedMotion?.matches ? 0 : elapsed, view, balls);
    const plainPins = reduceDetail && !usesGlassRails(scene.stage) && !scene.stage.exitBridge && this.fixedPinPaths();
    drawEntities(
      ctx,
      plainPins
        ? plainPins.remaining
        : (cachedDevices ?? (scene.stage.exitBridge ? entities.filter((e) => e.shape.collisionLayer !== 2) : entities)),
      scale,
      -1,
      crowded || reduceDetail ? false : scene.stage.bubbleMine ? 'rail-outline' : true,
      view,
      usesGlassRails(scene.stage),
      scene.stage.art?.style === 'reversal-ladder'
    );
    if (plainPins) {
      ctx.save();
      ctx.shadowBlur = 0;
      for (const [color, path] of plainPins.paths) {
        ctx.fillStyle = sceneColor(color);
        ctx.fill(path);
      }
      ctx.restore();
    }
    if (scene.stage.vortex) {
      const wind = scene.stage.vortex;
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#64f4e050';
      ctx.lineWidth = 1.5 / scale;
      const phase = (wind.speed / wind.radius) * (elapsed + ((wind.gust ?? 0) * (1 - Math.cos(elapsed * 1.7))) / 1.7);
      for (let i = 0; i < 3; i++) {
        const a = phase + (i * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.arc(wind.x, wind.y, wind.radius * 0.7, a, a + 0.5);
        ctx.stroke();
      }
    }
    drawWind(ctx, scene.stage.windZones ?? [], elapsed, scale, view, !crowded);
    const showOwnPress =
      this.springConnected &&
      this.state === 'running' &&
      (this.springPending?.state === 'used' ||
        (this.firstSpringStroke !== undefined && this.personalSpring?.state === 'used'));
    const showConfirmedPress = this.state === 'running' && this.firstSpringStroke !== undefined;
    if (scene.stage.exitBridge) {
      drawPlacedSprings(
        ctx,
        this.placedSprings,
        this.personalSpring?.id,
        scale,
        elapsed,
        shown.state === 'finished',
        view,
        dpr,
        {
          stage: scene.stage,
          layer: 1,
        },
        showOwnPress,
        showConfirmedPress
      );
      this.springPlacement?.draw(ctx, scale, this.placedSprings, this.springElapsed, 1);
    }
    drawMapOverlay(ctx, scene.stage, entities, scale, true, view, elapsed);
    if (scene.stage.art?.style === 'reversal-ladder')
      drawEntities(
        ctx,
        entities.filter(
          (entity) =>
            entity.shape.type === 'box' &&
            entity.shape.spring &&
            !scene.stage.entities?.some((definition) => definition.shape === entity.shape)
        ),
        scale
      );
    drawPlacedSprings(
      ctx,
      this.placedSprings,
      this.personalSpring?.id,
      scale,
      elapsed,
      shown.state === 'finished',
      view,
      dpr,
      scene.stage.exitBridge ? { stage: scene.stage, layer: 2 } : undefined,
      showOwnPress,
      showConfirmedPress
    );
    this.springPlacement?.draw(
      ctx,
      scale,
      this.placedSprings,
      this.springElapsed,
      scene.stage.exitBridge ? 2 : undefined
    );
    if (this.state === 'ready') {
      if (this.dolphinPreview) {
        this.dolphinRenderer.guides(ctx, scene.stage, this.dolphins, scale);
        this.dolphinRenderer.draw(
          ctx,
          scene.stage,
          this.dolphins,
          this.dolphinRenderer.previewTime(
            this.dolphins,
            this.dolphinPreviewElapsed,
            this.reducedMotion?.matches ?? false
          ),
          view,
          true
        );
      }
    } else this.dolphinRenderer.draw(ctx, scene.stage, this.dolphins, elapsed, view);
    if (
      !drawGoalArea(ctx, scene.stage, scale, view) &&
      scene.stage.goalY >= view.top - 1 / scale &&
      scene.stage.goalY <= view.bottom + 0.4 + 16 / scale
    ) {
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#65efda';
      ctx.lineWidth = 2 / scale;
      ctx.setLineDash([0.35, 0.3]);
      ctx.beginPath();
      ctx.moveTo(0, scene.stage.goalY);
      ctx.lineTo(scene.stage.width ?? 26, scene.stage.goalY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = 12 / scale + 'px sans-serif';
      ctx.fillStyle = '#65efda';
      ctx.fillText(scene.stage.art?.style === 'switchback-express' ? '200 OK' : 'FINISH', 1, scene.stage.goalY - 0.4);
    }
    const warmCrowd =
      !this.recording &&
      this.balls.length >= CROWDED_RACE_SIZE &&
      (this.state === 'ready' || activeCount >= CROWDED_RACE_SIZE);
    // Ready zoom is wider than race zoom for a full starting grid. Warm the sharper sprites while players wait.
    const warmScale = warmCrowd && this.state === 'ready' ? this.raceScale(backingHeight) : 0;
    this.cache.beginFrame(warmScale);
    const useAtlas = !this.recording && (reduceDetail || (this.state === 'ready' && balls.length >= 128));
    if (useAtlas) this.cache.prepareMarbleAtlas(balls, Math.max(scale, warmScale), dpr);
    const showLabels = !reduceDetail && (w > 600 || activeCount < 40);
    for (const ball of balls) {
      if (ball.rank && ball !== selected) continue;
      const skipElasticity = reduceDetail && ball !== target && ball.mantaCaughtAt === undefined;
      const showLabel = showLabels || (reduceDetail && ball === target);
      const labelMargin = showLabel ? Math.max(1, (ball.name.length * 17) / scale) : 1;
      if (
        ball.x < view.left - labelMargin ||
        ball.x > view.right + labelMargin ||
        ball.y < view.top - 1 ||
        ball.y > view.bottom + 1
      )
        continue;
      if (ball === selected) {
        ctx.strokeStyle = '#fff3a8';
        ctx.lineWidth = 2 / scale;
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, 0.52, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = bridgeBallOpacity(scene.stage, ball);
      if (useAtlas && !showLabel && ball.mantaCaughtAt === undefined && this.cache.drawPackedMarble(ctx, ball)) {
        ctx.globalAlpha = 1;
        continue;
      }
      const squash =
        skipElasticity || launcherDrawing?.round.has(ball.id)
          ? undefined
          : (drawMantaPenalty(
              ctx,
              ball.x,
              ball.y,
              ball.mantaCaughtAt,
              elapsed,
              scale,
              this.reducedMotion?.matches ?? false
            ) ?? this.marbleElasticity.effect(ball.id, now, this.reducedMotion?.matches ?? false));
      if (!this.cache.drawBall(ctx, ball, scale, dpr, ball.x, ball.y, squash, showLabel)) {
        drawMarble(ctx, ball.x, ball.y, 0.25, ball.color, squash);
        if (showLabel && (!warmCrowd || !this.cache.warming || ball === target || ball.mantaCaughtAt !== undefined))
          drawMarbleLabel(ctx, ball.name, ball.color, ball.x, ball.y, scale);
      }
      ctx.globalAlpha = 1;
    }
    if (!showLabels && !reduceDetail && target)
      drawMarbleLabel(ctx, target.name, target.color, target.x, target.y, scale);
    if (this.drainCueAt && !this.reducedMotion?.matches)
      drawFunnelEntryCue(ctx, scene.stage, (now - this.drainCueAt) / 1000, scale);
    ctx.restore();
    this.renderMinimap(entities, elapsed, cam, crowdedJackpot && reduceDetail && !this.dolphins.manta?.enabled);
    this.dolphinDrag.setView(
      {
        x: w * 0.56 - cam.x * scale,
        y: h * 0.43 - cam.y * scale,
        scale,
        width: (scene.stage.width ?? 26) * scale,
        height: scene.stage.goalY * scale,
      },
      { x: this.minimap.x, y: this.minimap.y, scale: this.minimap.scale, width: this.minimap.w, height: this.minimap.h }
    );
    this.springControls.draw(ctx, entities, w * 0.56 - cam.x * scale, h * 0.43 - cam.y * scale, scale, h, scene.stage);
    ctx.textAlign = 'right';
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#728393';
    ctx.fillText(balls.length - activeCount + ' / ' + balls.length + ' 도착', w - 24, h - 20);
    if (this.recording) {
      ctx.fillStyle = '#ff777d';
      ctx.beginPath();
      ctx.arc(w - 85, 60, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText('REC', w - 40, 64);
    }
    if (this.state === 'ready' && !balls.length) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#8496a5';
      ctx.font = '16px sans-serif';
      ctx.fillText('이름을 입력하면 구슬이 나타납니다', w * 0.55, h * 0.45);
    }
    if (shown.winners.length) {
      if (!this.winnerAt) this.winnerAt = now;
      drawCelebration(
        ctx,
        shown.winners.map((id) => balls[id]),
        scene.settings.order,
        (now - this.winnerAt) / 1000,
        w,
        h,
        this.reducedMotion?.matches ?? false,
        this.celebrationRightInset,
        this.recording
      );
    }
  }
  prepareCrowdedLaunch(height?: number) {
    if (
      !this.scene ||
      this.state !== 'ready' ||
      this.balls.length < 256 ||
      this.recording ||
      this.springPlacement.active ||
      this.dolphinOverview ||
      typeof OffscreenCanvas === 'undefined'
    )
      return;
    if (this.canControl && height !== undefined && height !== this.jackpotLaunchHeight) {
      // The ready canvas is shorter in CSS. Use the racing backing size before the start frame.
      this.jackpotLaunchHeight = height;
      this.renderDirty = true;
    }
    height ??= this.height;
    // Prepare the fixed course and spring textures at the running scale and density.
    const scale = this.raceScale(height);
    const density = this.canvasDensity(true, this.canControl);
    this.prepareCrowdedField(this.scene, this.viewBounds(this.manual ?? this.camera, scale, height), scale, density);
    if (this.placedSprings.length) preparePlacedSpringStroke(scale * density);
  }
  private prepareCrowdedField(scene: Scene, view: ViewBounds, scale: number, density: number) {
    // Cache the fixed prefix so the live devices and the elevated deck keep their original layering.
    const pixels = scale * density;
    const padX = (view.right - view.left) / 8,
      padY = (view.bottom - view.top) / 8;
    const width = Math.ceil((view.right - view.left + 2 * padX) * pixels);
    const height = Math.ceil((view.bottom - view.top + 2 * padY) * pixels);
    if (width * height > 4 * 1024 * 1024) return;
    let field = this.crowdedField;
    const theme = getSceneTheme();
    if (
      !field ||
      field.scale !== scale ||
      field.density !== density ||
      field.theme !== theme ||
      view.left < field.bounds.left ||
      view.right > field.bounds.right ||
      view.top < field.bounds.top ||
      view.bottom > field.bounds.bottom
    ) {
      const canvas = field?.canvas ?? new OffscreenCanvas(width, height);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const layer = canvas.getContext('2d')!;
      layer.setTransform(1, 0, 0, 1, 0, 0);
      layer.clearRect(0, 0, width, height);
      const left = view.left - padX,
        top = view.top - padY;
      const bounds = { left, top, right: left + width / pixels, bottom: top + height / pixels };
      layer.setTransform(pixels, 0, 0, pixels, -left * pixels, -top * pixels);
      let count = 0;
      while (scene.fixed[count]) count++;
      drawMapArt(layer, scene.stage, scale, true, bounds);
      const ground = (entity: MapEntityState) => !scene.stage.exitBridge || entity.shape.collisionLayer !== 2;
      drawEntities(layer, this.entities.slice(0, count).filter(ground), scale, -1, false, bounds, true);
      const remaining = this.entities.slice(count).filter(ground);
      field = this.crowdedField = { canvas, bounds, scale, density, theme, remaining };
    }
    return field;
  }
  private drawCrowdedField(scene: Scene, view: ViewBounds, scale: number, density: number) {
    const field = this.prepareCrowdedField(scene, view, scale, density);
    if (!field) return;
    const pixels = scale * density;
    this.ctx.drawImage(
      field.canvas,
      field.bounds.left,
      field.bounds.top,
      field.canvas.width / pixels,
      field.canvas.height / pixels
    );
    return field.remaining;
  }
  private fixedPinPaths() {
    const scene = this.scene;
    if (!this.fixedPins && scene && typeof Path2D !== 'undefined') {
      const remaining = this.entities.slice();
      const paths = new Map<string, Path2D>();
      let firstPin = remaining.length;
      while (firstPin > 0) {
        const { shape } = remaining[firstPin - 1];
        if (!shape.hidden && (!scene.fixed[firstPin - 1] || shape.type !== 'circle' || shape.launcher)) break;
        firstPin--;
      }
      // A trailing run can be drawn together without moving pins in front of other devices.
      for (const { x, y, shape } of remaining.splice(firstPin)) {
        if (shape.hidden || shape.type !== 'circle') continue;
        const color = shape.color ?? '#59eada';
        let path = paths.get(color);
        if (!path) {
          path = new Path2D();
          paths.set(color, path);
        }
        path.moveTo(x + shape.radius, y);
        path.arc(x, y, shape.radius, 0, Math.PI * 2);
      }
      this.fixedPins = { remaining, paths };
    }
    return this.fixedPins;
  }
  private drawMinimapMarkers(
    view: ViewBounds,
    target: Ball | undefined,
    ctx: CanvasRenderingContext2D,
    radius: number
  ) {
    if (!this.crowdColors) {
      this.crowdColors = new Map();
      for (const ball of this.balls) {
        const hue = /^hsl\(([\d.]+) 85% 72%\)$/.exec(ball.color)?.[1];
        // Nearby hues share a draw call on the minimap.
        const color = hue === undefined ? ball.color : `hsl(${(Math.round(Number(hue) / 10) * 10) % 360} 85% 72%)`;
        const group = this.crowdColors.get(color);
        if (group) group.push(ball);
        else this.crowdColors.set(color, [ball]);
      }
    }
    for (const [color, group] of this.crowdColors) {
      ctx.beginPath();
      let visible = false;
      for (const ball of group) {
        if (
          ball.rank ||
          ball === target ||
          ball.mantaCaughtAt !== undefined ||
          ball.x < view.left - radius ||
          ball.x > view.right + radius ||
          ball.y < view.top - radius ||
          ball.y > view.bottom + radius
        )
          continue;
        ctx.moveTo(ball.x + radius, ball.y);
        ctx.arc(ball.x, ball.y, radius, 0, Math.PI * 2);
        visible = true;
      }
      if (visible) {
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
  }
  private renderMinimap(
    entities: MapEntityState[],
    elapsed: number,
    cam: { x: number; y: number },
    batchMarkers = false
  ) {
    const { ctx, scene } = this;
    if (!scene) return;
    const mapWidth = scene.stage.width ?? 26;
    const scale = Math.min((this.width < 600 ? 75 : 125) / mapWidth, (this.height - 65) / scene.stage.goalY);
    const m = { x: 16, y: 26, w: mapWidth * scale, h: scene.stage.goalY * scale, scale };
    this.minimap = m;
    ctx.save();
    ctx.beginPath();
    ctx.rect(m.x, m.y, m.w, m.h);
    ctx.clip();
    ctx.translate(m.x, m.y);
    ctx.scale(scale, scale);
    const density = Math.min(devicePixelRatio, 2);
    if (this.balls.length >= 64 && this.state === 'running' && !this.recording && this.canvas.ownerDocument) {
      const width = Math.max(1, Math.ceil(m.w * density));
      const height = Math.max(1, Math.ceil(m.h * density));
      this.minimapLayer ??= this.canvas.ownerDocument.createElement('canvas').getContext('2d')!;
      const layer = this.minimapLayer;
      if (layer.canvas.width !== width || layer.canvas.height !== height) {
        layer.canvas.width = width;
        layer.canvas.height = height;
        this.minimapFieldAt = -Infinity;
      }
      const interval = this.reduceCrowdDetail && this.balls.length >= 128 ? 125 : 1000 / 15;
      if (this.lastDraw - this.minimapFieldAt >= interval) {
        layer.setTransform(scale * density, 0, 0, scale * density, 0, 0);
        this.drawMinimapField(layer, scene.stage, entities, elapsed, scale, density, batchMarkers);
        this.minimapFieldAt = this.lastDraw;
      }
      ctx.drawImage(layer.canvas, 0, 0, width / (scale * density), height / (scale * density));
    } else this.drawMinimapField(ctx, scene.stage, entities, elapsed, scale, density, batchMarkers);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#65efda70';
    ctx.lineWidth = 1 / scale;
    const viewScale = this.viewScale();
    ctx.strokeRect(
      cam.x - (this.width * 0.56) / viewScale,
      cam.y - (this.height * 0.43) / viewScale,
      this.width / viewScale,
      this.height / viewScale
    );
    ctx.restore();
    ctx.strokeStyle = '#3f7167';
    ctx.lineWidth = 1;
    ctx.strokeRect(m.x, m.y, m.w, m.h);
    ctx.fillStyle = '#7f9a98';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('MAP OVERVIEW', m.x, 15);
  }
  private drawMinimapField(
    ctx: CanvasRenderingContext2D,
    stage: StageDef,
    entities: MapEntityState[],
    elapsed: number,
    scale: number,
    density: number,
    batchMarkers: boolean
  ) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#142027';
    ctx.fillRect(0, 0, stage.width ?? 26, stage.goalY);
    this.cache.drawMinimap(ctx, this.minimapStage!, entities, scale, density);
    drawWind(ctx, stage.windZones ?? [], elapsed, scale);
    drawMapOverlay(ctx, stage, entities, scale, true, undefined, elapsed);
    if (this.state === 'ready' && this.dolphinPreview)
      this.dolphinRenderer.guides(ctx, stage, this.dolphins, scale, true);
    if (batchMarkers) {
      const target = this.balls.find((ball) => ball.id === this.focusedBallId);
      this.drawMinimapMarkers(
        { left: 0, right: stage.width ?? 26, top: 0, bottom: stage.goalY },
        target,
        ctx,
        Math.max(0.23, 1.4 / scale)
      );
    }
    for (const ball of this.balls) {
      if (ball.rank) continue;
      const selected = ball.id === this.focusedBallId;
      if (batchMarkers && !selected) continue;
      ctx.globalAlpha = bridgeBallOpacity(stage, ball);
      ctx.fillStyle = selected ? '#fff3a8' : ball.color;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, Math.max(0.23, (selected ? 2.5 : 1.4) / scale), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
