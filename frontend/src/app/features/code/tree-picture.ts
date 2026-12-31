import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { SYMBOL_PATH, symbolShape } from '../../core/look';
import {
  CHANGE_PATH,
  MIDDLE,
  TwoSides,
  count,
  fullWords,
  homeOf,
  markKind,
  moreWords,
  placeWords,
  shortAlike,
  spokenWords,
  wayToMiddle,
} from './code-model';
import { Arrow, Box, NODE, Placed, layOut, neighbour, underSimilar } from './layout';
import {
  Point,
  Size,
  beyondWords,
  pointAt,
  scaleOf,
  start,
  whole,
  withNode,
  zoomed,
} from './viewport';

/** How many letters of the two lines have room beside the mark. */
const NAME_ROOM = 20;
const PLACE_ROOM = 25;
const TEXT_START = -NODE.width / 2 + 30;
const TEXT_END = NODE.width / 2 - 8;
/** The two bars before the number of similar symbols, a short piece of the double line. */
const BARS = { path: 'M0 -1.75h8M0 1.75h8', width: 8 } as const;
const DIGIT = 7;
/** A press that moves less than this many pixels is a click. */
const STILL = 4;

/**
 * The two-sided tree, drawn on the plate, with what is similar to the middle below that. The wheel
 * goes closer and a drag moves the picture; the arrow keys walk from symbol to symbol. Nothing in
 * it moves by itself.
 */
@Component({
  selector: 'app-tree-picture',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule],
  templateUrl: './tree-picture.html',
  styleUrl: './tree-picture.scss',
  // One listener for all: there may be some hundred symbols
  host: {
    '[class.dragged]': 'dragging()',
    '(click)': 'click($event)',
    '(dblclick)': 'doubleClick($event)',
    '(keydown)': 'key($event)',
    '(pointerover)': 'pointed.set(keyOf($event))',
    '(pointerleave)': 'pointed.set(null)',
    '(focusin)': 'focusOn($event)',
    '(focusout)': 'focused.set(null)',
    '(pointerdown)': 'press($event)',
    '(pointermove)': 'drag($event)',
    '(pointerup)': 'release()',
    '(pointercancel)': 'release()',
    '(wheel)': 'wheel($event)',
  },
})
export class TreePicture {
  readonly tree = input.required<TwoSides>();
  /** The key of the symbol whose facts are shown. */
  readonly chosen = input.required<string>();
  readonly choose = output<string>();
  /** The key of a symbol to put in the middle. */
  readonly centre = output<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly drawing = viewChild.required<ElementRef<SVGSVGElement>>('drawing');

  protected readonly size = NODE;
  protected readonly textStart = TEXT_START;
  protected readonly textEnd = TEXT_END;
  protected readonly markPlace = `translate(${-NODE.width / 2 + 7} -15)`;

  /** Below the mark of the kind, beside the second line. */
  protected readonly changePlace = `translate(${-NODE.width / 2 + 11} 4)`;
  protected readonly bars = BARS.path;

  protected readonly picture = computed(() => layOut(this.tree()));
  /** The lines to similar symbols. They are double: a second line in the middle of the first. */
  protected readonly doubles = computed(() =>
    this.picture().bows.filter((bow) => bow.via === 'similar'),
  );
  protected readonly name = computed(() => {
    const { middle, similar } = this.tree();
    const below = similar.length ? ', and what is similar to it below' : '';
    return `${middle.symbol.name} with its callers on the left and callees on the right${below}`;
  });
  protected readonly marks = computed(() => {
    const middle = this.tree().middle.symbol;
    const { nodes } = this.picture();
    /** The places for what is left out of the parts around the middle. */
    const places = {
      up: { x: -NODE.width / 2, y: 33, anchor: 'start' },
      down: { x: NODE.width / 2, y: 33, anchor: 'end' },
      similar: { x: 0, y: underSimilar(nodes), anchor: 'middle' },
    };
    return nodes.map(({ twig, x, y, height }) => {
      // The middle has a part to its left, to its right and below, and says each where it is
      const inMiddle = twig.key === MIDDLE;
      const more = !inMiddle && twig.cuts.length ? `+${count(twig.cuts[0].more)}` : '';
      const beside = inMiddle
        ? twig.cuts.map((cut) => ({ side: cut.side, words: moreWords(cut), ...places[cut.side] }))
        : [];
      const alike = twig.pair ? shortAlike(twig.pair) : '';
      const marked = twig.marked ? count(twig.marked) : '';
      const name = shortened(twig.symbol.name, NAME_ROOM - (marked ? marked.length + 3 : 0));
      // The number at the end of the line is bold, and needs a gap before it
      const under = shortened(
        placeWords(twig.symbol, middle),
        PLACE_ROOM - (more ? more.length * 1.1 + 1 : 0),
      );
      // In the order in which the template draws them
      const rest = [alike, marked, ...beside.map((cut) => cut.words), more].filter(Boolean);
      return {
        key: twig.key,
        place: `translate(${x} ${y})`,
        height,
        level: (twig.link?.depth ?? (twig.pair ? 1 : 0)) + 1,
        home: homeOf(twig.symbol, middle),
        mark: SYMBOL_PATH[symbolShape(markKind(twig.symbol))],
        name,
        under,
        alike,
        marked,
        change: twig.symbol.change || null,
        changePath: twig.symbol.change === 'added' ? CHANGE_PATH.added : CHANGE_PATH.changed,
        barsPlace: `translate(${TEXT_END - marked.length * DIGIT - BARS.width - 3} -7.5)`,
        more,
        beside,
        spoken: spokenWords(twig, { name, under, rest }, middle),
        hint: fullWords(twig),
      };
    });
  });

  protected readonly pointed = signal<string | null>(null);
  protected readonly focused = signal<string | null>(null);
  /** The way from the symbol under the pointer, or with the focus, to the middle. */
  protected readonly lit = computed(() =>
    wayToMiddle(this.tree().all.get(this.pointed() ?? this.focused() ?? '')),
  );
  protected readonly litBows = computed(() =>
    this.picture().bows.filter((bow) => this.lit().has(bow.key)),
  );
  protected readonly litDoubles = computed(() =>
    this.doubles().filter((bow) => this.lit().has(bow.key)),
  );
  /** The one symbol that the Tab key stops at; the arrow keys go on from there. */
  protected readonly stop = linkedSignal<TwoSides, string>({
    source: this.tree,
    computation: (tree, before) => (before && tree.all.has(before.value) ? before.value : MIDDLE),
  });

  /** The part of the drawing that is seen. The browser fits it into the page. */
  private readonly view = linkedSignal<Box>(() => this.picture().box);
  protected readonly viewBox = computed(() => {
    const { x, y, width, height } = this.view();
    return `${x} ${y} ${width} ${height}`;
  });
  /** Where there is more than what is seen, or nothing. */
  protected readonly beyond = computed(() => beyondWords(this.view(), this.picture().box));

  private pressed: { at: Point; pointer: number } | null = null;
  protected readonly dragging = signal(false);
  /** The click that ends a drag is none. */
  private skipClick = false;

  constructor() {
    // Every new picture starts so that it can be read. What fits depends on the page, so this
    // waits until the page is laid out.
    afterRenderEffect({
      read: () => {
        const { box } = this.picture();
        untracked(() => this.view.set(start(box, this.room())));
      },
    });
  }

  protected fit(): void {
    this.view.set(whole(this.picture().box, this.room()));
  }

  /** Closer or further away, around a point of the page or the middle of what is seen. */
  protected zoom(factor: number, at?: Point): void {
    const view = this.view();
    const point = at
      ? pointAt(view, this.room(), at)
      : { x: view.x + view.width / 2, y: view.y + view.height / 2 };
    this.view.set(zoomed(view, point, factor, this.picture().box));
  }

  protected wheel(event: WheelEvent): void {
    event.preventDefault();
    // Some browsers count lines, not pixels
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
    const factor = Math.exp(-Math.min(Math.max(pixels, -200), 200) / 500);
    const { left, top } = this.drawing().nativeElement.getBoundingClientRect();
    this.zoom(factor, { x: event.clientX - left, y: event.clientY - top });
  }

  protected click(event: Event): void {
    if (this.skipClick) {
      this.skipClick = false;
      return;
    }
    const key = this.keyOf(event);
    if (key) this.choose.emit(key);
  }

  protected doubleClick(event: Event): void {
    const key = this.keyOf(event);
    if (key) this.putInMiddle(key);
  }

  protected key(event: KeyboardEvent): void {
    const key = this.keyOf(event);
    if (!key || event.ctrlKey || event.altKey || event.metaKey) return;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        const next = neighbour(this.picture(), key, event.key as Arrow);
        if (next) this.walkTo(next);
        break;
      }
      case 'Home':
        this.walkTo(this.picture().nodes[0]);
        break;
      case 'Enter':
      case ' ':
        this.choose.emit(key);
        break;
      case '+':
      case '=':
        this.zoom(1.25);
        break;
      case '-':
        this.zoom(0.8);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  protected focusOn(event: Event): void {
    const key = this.keyOf(event);
    this.focused.set(key);
    if (key) this.stop.set(key);
  }

  protected press(event: PointerEvent): void {
    this.skipClick = false;
    if (event.button !== 0 || (event.target as Element).closest('.view')) return;
    this.pressed = { at: { x: event.clientX, y: event.clientY }, pointer: event.pointerId };
  }

  protected drag(event: PointerEvent): void {
    const from = this.pressed;
    if (!from || from.pointer !== event.pointerId) return;
    const [x, y] = [event.clientX - from.at.x, event.clientY - from.at.y];
    if (!this.dragging()) {
      if (Math.hypot(x, y) < STILL) return;
      // Only now: a captured pointer would take the click away from the symbol
      this.host.setPointerCapture(event.pointerId);
      this.dragging.set(true);
      this.skipClick = true;
    }
    const scale = scaleOf(this.view(), this.room());
    this.view.update((view) => ({ ...view, x: view.x - x / scale, y: view.y - y / scale }));
    from.at = { x: event.clientX, y: event.clientY };
  }

  protected release(): void {
    this.pressed = null;
    this.dragging.set(false);
  }

  /** The key of the symbol that an event is about. */
  protected keyOf(event: Event): string | null {
    const target = event.target as Element | null;
    return target?.closest('[data-key]')?.getAttribute('data-key') ?? null;
  }

  private walkTo(node: Placed): void {
    this.view.update((view) => withNode(view, node));
    this.focusKey(node.twig.key);
  }

  /** The focus goes to the middle first: what was pressed is somewhere else afterwards, or gone. */
  private putInMiddle(key: string): void {
    this.focusKey(MIDDLE);
    this.centre.emit(key);
  }

  private focusKey(key: string): void {
    const node = this.host.querySelector<SVGGElement>(`[data-key="${key}"]`);
    node?.focus({ preventScroll: true });
  }

  private room(): Size {
    const { width, height } = this.drawing().nativeElement.getBoundingClientRect();
    return { width, height };
  }
}

function shortened(text: string, room: number): string {
  return text.length > room ? `${text.slice(0, Math.floor(room) - 1)}…` : text;
}
