import type { Ball, Game } from './game';
import { el } from './ui';

type Race = Pick<Game, 'state' | 'balls' | 'arrivals' | 'racing'>;

export function getStandings(game: Race): Ball[] {
  if (game.state === 'ready') return [];
  return [...game.arrivals, ...game.racing()];
}

export class Rankings {
  private rows = new WeakMap<Ball, HTMLLIElement>();
  private occupants = new WeakMap<HTMLLIElement, Ball>();
  private slots: HTMLLIElement[] = [];
  private list = el<HTMLOListElement>('ranking-list');
  constructor(
    private select?: (id: number) => void,
    private showReady = !!select
  ) {}

  private rowFor(ball: Ball) {
    const row = this.rows.get(ball);
    return row?.parentElement === this.list && this.occupants.get(row) === ball ? row : undefined;
  }

  update(game: Race, selectedId: number | null = null) {
    const ready = game.state === 'ready' && this.showReady;
    const standings = ready ? game.balls : getStandings(game);
    // Large LAN lists change almost every rank at once. Keep their scrollable slots attached.
    const stableSlots = this.showReady && standings.length >= 128;
    const focused = document.activeElement as HTMLLIElement | null;
    const focusedBall = focused && this.occupants.get(focused);
    const items = standings.map((ball, i) => {
      let item = stableSlots ? this.slots[i] : this.rows.get(ball);
      if (!item) {
        item = document.createElement('li');
        const color = document.createElement('span');
        color.className = 'ranking-color';
        color.setAttribute('aria-hidden', 'true');
        const name = document.createElement('span');
        name.className = 'ranking-name';
        item.append(color, name);
        if (this.select) {
          item.tabIndex = 0;
          item.setAttribute('role', 'button');
          const row = item;
          const selectRow = () => this.select!(this.occupants.get(row)!.id);
          let pressed: Ball | undefined;
          item.addEventListener('pointerdown', () => {
            pressed = this.occupants.get(row);
          });
          item.addEventListener('click', (event) => {
            if (event.detail && pressed) {
              if (this.rowFor(pressed)) this.select!(pressed.id);
            } else selectRow();
            pressed = undefined;
          });
          item.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              if (!event.repeat) selectRow();
            }
          });
        }
      }
      const occupant = this.occupants.get(item);
      if (occupant !== ball) {
        if (occupant?.color !== ball.color) (item.children[0] as HTMLElement).style.backgroundColor = ball.color;
        if (occupant?.name !== ball.name) {
          const name = item.children[1] as HTMLElement;
          name.textContent = ball.name;
          name.title = ball.name;
        }
        this.occupants.set(item, ball);
        this.rows.set(ball, item);
      }
      const rank = ready ? 0 : (ball.rank ?? i + 1),
        finished = String(!!ball.rank);
      if (item.value !== rank || item.dataset.finished !== finished || occupant?.name !== ball.name) {
        if (item.value !== rank) item.value = rank;
        if (item.dataset.finished !== finished) item.dataset.finished = finished;
        item.setAttribute('aria-label', (ready ? '대기 · ' : rank + '등 ') + ball.name + (ball.rank ? ' · 도착' : ''));
      }
      if (this.select) {
        const selected = String(selectedId === ball.id);
        if (item.getAttribute('aria-pressed') !== selected) item.setAttribute('aria-pressed', selected);
        if (item.dataset.ready !== String(ready)) item.dataset.ready = String(ready);
      }
      return item;
    });
    this.slots = stableSlots ? items : [];
    if (this.list.children.length !== items.length || items.some((item) => item.parentElement !== this.list)) {
      this.list.replaceChildren(...items);
    } else if (!stableSlots) {
      // Move only displaced rows; don't detach the entire list at every overtake.
      let next = this.list.firstElementChild;
      for (const item of items) {
        if (item !== next) this.list.insertBefore(item, next);
        else next = next.nextElementSibling;
      }
    }
    const focusRow = focusedBall && this.rowFor(focusedBall);
    if (focusRow) {
      if (focusRow !== document.activeElement) focusRow.focus({ preventScroll: true });
    } else if (focusedBall && focused === document.activeElement) focused?.blur();
    if (this.list.hidden !== !items.length) this.list.hidden = !items.length;
  }
}
