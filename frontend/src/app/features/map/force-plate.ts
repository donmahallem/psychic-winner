import ForceGraph3D, { ConfigOptions, ForceGraph3DInstance } from '3d-force-graph';
import {
  CanvasTexture,
  Group,
  LinearFilter,
  MOUSE,
  PerspectiveCamera,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  TOUCH,
} from 'three';
import {
  EDGE_PHRASE,
  Line,
  SHAPE,
  Shape,
  isHollow,
  lineOf,
  sizeOf,
  stateOf,
} from '../../core/look';
import { EdgeKind, GraphEdge, GraphNode } from '../../core/models';
import { LETTERING_FAR, heightOnScreen, letteringOpacity } from './lettering';
import { edgeKey } from './map-model';
import { Marks, Plate, PlateEvents } from './plate';

/** A node as the force layout holds it: it writes the position into the same object. */
interface Dot {
  id: string;
  data: GraphNode;
  x?: number;
  y?: number;
  z?: number;
}

interface Wire {
  source: string | Dot;
  target: string | Dot;
  kind: EdgeKind;
  key: string;
}

/** The library types its nodes and links loosely; here they are a `Dot` and a `Wire`. */
const Graph3D = ForceGraph3D as unknown as new (
  host: HTMLElement,
  options?: ConfigOptions,
) => ForceGraph3DInstance<Dot, Wire>;

/** What of the controls is used here; they are three's OrbitControls. */
interface Controls {
  enableRotate: boolean;
  mouseButtons: { LEFT: MOUSE };
  touches: { ONE: TOUCH };
}

interface LinkForce {
  distance(of: (wire: Wire) => number): LinkForce;
  strength(of: (wire: Wire) => number): LinkForce;
}

/** How hard an edge pulls its ends together. An edge that says little pulls little. */
const PULL: Record<Line, number> = {
  'between-findings': 0.3,
  'to-file': 0.55,
  'to-pr': 0.6,
  clash: 0.08,
  'to-crate': 0.04,
  'from-lead': 0.5,
};

interface ChargeForce {
  strength(value: number): ChargeForce;
  distanceMax(value: number): ChargeForce;
}

interface Mark {
  group: Group;
  glyph: Sprite;
  label: Sprite;
  /** A file is named only where the walk is: its name is long and there are many. */
  quiet: boolean;
  look: string;
}

interface Point {
  x: number;
  y: number;
  z: number;
}

/** A force of the layout: it nudges the nodes a little on every step. */
interface Force {
  (alpha: number): void;
  initialize(dots: Dot[]): void;
}

/** A crate with the place its nodes are drawn towards, and its name lettered there. */
interface Region {
  home: Point;
  name: Sprite;
  size: number;
}

/** The crate a node belongs to, if it has one of its own. */
function crateOf(node: GraphNode): string {
  switch (node.type) {
    case 'finding':
      return node.crates[0] ?? '';
    case 'file':
      return node.crate;
    case 'crate':
      return node.name;
    default:
      return '';
  }
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

const NO_MARKS: Marks = { chosen: null, near: new Set(), wayNodes: new Set(), wayEdges: new Set() };
const TEXTURE = 96;
/** The share of the texture that the shape fills, so that its rim is not cut off. */
const FILL = 0.78;
const LABEL_HEIGHT = 6;
/** A crate is lettered on the plate from this many nodes on. */
const REGION_FROM = 4;

function mix(a: string, b: string, share: number): string {
  const part = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
  return (
    '#' +
    [1, 3, 5]
      .map((at) =>
        Math.round(part(a, at) * (1 - share) + part(b, at) * share)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function trace(ctx: CanvasRenderingContext2D, shape: Shape): void {
  const c = TEXTURE / 2;
  const r = (TEXTURE * FILL) / 2;
  ctx.beginPath();
  switch (shape) {
    case 'square':
      ctx.rect(c - r * 0.82, c - r * 0.82, r * 1.64, r * 1.64);
      break;
    case 'diamond':
      ctx.moveTo(c, c - r);
      ctx.lineTo(c + r, c);
      ctx.lineTo(c, c + r);
      ctx.lineTo(c - r, c);
      ctx.closePath();
      break;
    case 'triangle':
      ctx.moveTo(c, c - r);
      ctx.lineTo(c + r, c + r * 0.82);
      ctx.lineTo(c - r, c + r * 0.82);
      ctx.closePath();
      break;
    default:
      ctx.arc(c, c, shape === 'ring' ? r * 0.8 : r, 0, Math.PI * 2);
  }
}

/** The map, drawn with three.js through 3d-force-graph. */
class ForcePlate implements Plate {
  private readonly graph: ForceGraph3DInstance<Dot, Wire>;
  private readonly dots = new Map<string, Dot>();
  private readonly wires = new Map<string, Wire>();
  private readonly marks = new Map<string, Mark>();
  private readonly glyphs = new Map<string, { plain: SpriteMaterial; faint: SpriteMaterial }>();
  private readonly regions = new Map<string, Region>();
  private readonly ring: Sprite;
  private readonly colour: Record<string, string>;
  private readonly lineColour: Record<Line, string>;
  private readonly calm: boolean;
  private marked: Marks = NO_MARKS;
  private alive = true;
  private flat = false;
  private fitted = false;

  constructor(
    private readonly host: HTMLElement,
    events: PlateEvents,
  ) {
    const css = getComputedStyle(host);
    const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    this.colour = {
      plate: read('--plate', '#1a2f78'),
      deep: read('--plate-deep', '#12225c'),
      scribe: read('--scribe', '#e8eeff'),
      dim: read('--scribe-dim', '#8c9bd6'),
      brass: read('--brass', '#f0bf5c'),
      open: read('--mark-open', '#e8eeff'),
      review: read('--mark-review', '#6fd3f2'),
      partial: read('--mark-partial', '#f29b5c'),
      blocked: read('--mark-blocked', '#ff6b57'),
      done: read('--mark-done', '#5fd39a'),
      off: read('--mark-off', '#7f8bb5'),
    };
    this.colour['plain'] = this.colour['dim'];
    this.lineColour = {
      'between-findings': this.colour['scribe'],
      'to-file': mix(this.colour['dim'], this.colour['plate'], 0.25),
      'to-pr': this.colour['review'],
      clash: this.colour['partial'],
      'to-crate': mix(this.colour['dim'], this.colour['plate'], 0.55),
      'from-lead': this.colour['off'],
    };
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.ring = this.makeRing();

    this.graph = new Graph3D(host, {
      controlType: 'orbit',
      rendererConfig: { antialias: true, alpha: false, powerPreference: 'high-performance' },
    })
      .backgroundColor(this.colour['plate'])
      .showNavInfo(false)
      .nodeId('id')
      .nodeRelSize(1)
      .nodeVal((dot) => (sizeOf(dot.data) / 2) ** 3)
      .nodeThreeObject((dot) => this.markOf(dot).group)
      .nodeLabel((dot) => this.tip(dot.data))
      .linkColor((wire) => this.wireColour(wire))
      .linkWidth((wire) => (this.isLit(wire) ? 0.7 : 0))
      .linkOpacity(0.62)
      .linkDirectionalArrowLength((wire) => (EDGE_PHRASE[wire.kind]?.arrow ? 3.2 : 0))
      .linkDirectionalArrowRelPos(1)
      .linkDirectionalArrowColor((wire) => this.wireColour(wire))
      .warmupTicks(this.calm ? 160 : 40)
      .cooldownTime(this.calm ? 0 : 9000)
      .onNodeClick((dot) => events.pick(dot.id))
      .onBackgroundClick(() => events.pick(null))
      .onEngineTick(() => this.letterRegions())
      .onEngineStop(() => this.settled());

    (this.graph.d3Force('link') as unknown as LinkForce)
      .distance((wire) => (lineOf(wire.kind) === 'between-findings' ? 50 : 32))
      .strength((wire) => PULL[lineOf(wire.kind)]);
    (this.graph.d3Force('charge') as unknown as ChargeForce).strength(-90).distanceMax(380);
    this.graph.d3Force('home', this.towardsHome() as never);
  }

  show(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): void {
    const keep = new Set(nodes.map((n) => n.id));
    for (const id of [...this.dots.keys()]) {
      if (!keep.has(id)) {
        this.dots.delete(id);
        this.marks.delete(id);
      }
    }
    const wires: Wire[] = [];
    const seen = new Set<string>();
    for (const edge of edges) {
      const key = edgeKey(edge);
      seen.add(key);
      let wire = this.wires.get(key);
      if (!wire) {
        wire = { source: edge.source, target: edge.target, kind: edge.kind, key };
        this.wires.set(key, wire);
      }
      wires.push(wire);
    }
    for (const key of [...this.wires.keys()]) if (!seen.has(key)) this.wires.delete(key);

    const dots: Dot[] = [];
    const fresh: Dot[] = [];
    for (const node of nodes) {
      let dot = this.dots.get(node.id);
      if (dot) {
        dot.data = node;
        this.refresh(dot);
      } else {
        dot = { id: node.id, data: node };
        this.dots.set(node.id, dot);
        fresh.push(dot);
      }
      dots.push(dot);
    }
    // A map that is mostly new is brought into view once it has settled
    if (fresh.length * 2 >= dots.length) this.fitted = false;
    this.placeBeside(fresh, wires);
    this.layOutRegions(dots);
    this.graph.graphData({ nodes: dots, links: wires });
    this.paint();
  }

  mark(marks: Marks): void {
    this.marked = marks;
    this.paint();
    // The lines are asked again for their colour and width
    this.graph
      .linkColor(this.graph.linkColor())
      .linkWidth(this.graph.linkWidth())
      .linkDirectionalArrowColor(this.graph.linkDirectionalArrowColor());
  }

  goTo(id: string): void {
    const dot = this.dots.get(id);
    if (dot?.x == null || dot.y == null) return;
    const ms = this.calm ? 0 : 700;
    const z = dot.z ?? 0;
    if (this.flat) {
      const height = Math.min(Math.abs(this.graph.cameraPosition().z) || 320, 320);
      this.graph.cameraPosition(
        { x: dot.x, y: dot.y, z: height },
        { x: dot.x, y: dot.y, z: 0 },
        ms,
      );
      return;
    }
    const far = Math.hypot(dot.x, dot.y, z) || 1;
    const out = 1 + 170 / far;
    this.graph.cameraPosition(
      { x: dot.x * out, y: dot.y * out, z: z * out },
      { x: dot.x, y: dot.y, z },
      ms,
    );
  }

  fit(): void {
    // The marks may have been moved since the last picture was drawn
    this.graph.scene().updateMatrixWorld(true);
    this.graph.zoomToFit(this.calm ? 0 : 500, 24);
  }

  dimensions(n: 2 | 3): void {
    if (this.flat === (n === 2)) return;
    this.flat = n === 2;
    const controls = this.graph.controls() as Controls;
    controls.enableRotate = !this.flat;
    controls.mouseButtons.LEFT = this.flat ? MOUSE.PAN : MOUSE.ROTATE;
    controls.touches.ONE = this.flat ? TOUCH.PAN : TOUCH.ROTATE;
    this.graph.numDimensions(n);
    this.layOutRegions([...this.dots.values()]);
    this.graph.d3ReheatSimulation();
    if (this.flat) {
      const at = this.graph.cameraPosition();
      const height = Math.hypot(at.x, at.y, at.z) || 600;
      this.graph.cameraPosition(
        { x: 0, y: 0, z: height },
        { x: 0, y: 0, z: 0 },
        this.calm ? 0 : 500,
      );
    }
    this.fitted = false;
  }

  resize(width: number, height: number): void {
    if (width > 0 && height > 0) this.graph.width(width).height(height);
  }

  destroy(): void {
    this.alive = false;
    this.graph.pauseAnimation();
    const renderer = this.graph.renderer();
    this.graph._destructor();
    for (const pair of this.glyphs.values()) {
      pair.plain.map?.dispose();
      pair.plain.dispose();
      pair.faint.dispose();
    }
    for (const mark of this.marks.values()) {
      mark.label.material.map?.dispose();
      mark.label.material.dispose();
    }
    this.ring.material.map?.dispose();
    this.ring.material.dispose();
    for (const region of this.regions.values()) {
      region.name.material.map?.dispose();
      region.name.material.dispose();
    }
    renderer.dispose();
    renderer.forceContextLoss();
    this.host.replaceChildren();
  }

  /** The layout has come to rest: the view goes to the chosen node, or takes in everything. */
  private settled(): void {
    // Without motion the layout may come to rest before a single step was drawn
    this.letterRegions();
    if (this.fitted || !this.dots.size) return;
    this.fitted = true;
    if (this.marked.chosen && this.dots.has(this.marked.chosen)) {
      this.goTo(this.marked.chosen);
      return;
    }
    // The marks take their places with the next picture; only then is there something to fit
    requestAnimationFrame(() => requestAnimationFrame(() => this.alive && this.fit()));
  }

  /** New nodes start beside the node they hang on, and do not fly in from the middle. */
  private placeBeside(fresh: Dot[], wires: Wire[]): void {
    if (!fresh.length || fresh.length === this.dots.size) return;
    const isFresh = new Set(fresh.map((d) => d.id));
    const idOf = (end: string | Dot) => (typeof end === 'string' ? end : end.id);
    for (const wire of wires) {
      const a = idOf(wire.source);
      const b = idOf(wire.target);
      const [from, to] = isFresh.has(a) ? [b, a] : [a, b];
      const anchor = this.dots.get(from);
      const dot = this.dots.get(to);
      if (!dot || !anchor || !isFresh.has(to) || isFresh.has(from) || anchor.x == null) continue;
      if (dot.x != null) continue;
      const spread = () => (Math.random() - 0.5) * 24;
      dot.x = anchor.x + spread();
      dot.y = (anchor.y ?? 0) + spread();
      dot.z = this.flat ? 0 : (anchor.z ?? 0) + spread();
    }
  }

  private isLit(wire: Wire): boolean {
    const { chosen, wayEdges } = this.marked;
    if (wayEdges.has(wire.key)) return true;
    if (!chosen) return false;
    const idOf = (end: string | Dot) => (typeof end === 'string' ? end : end.id);
    return idOf(wire.source) === chosen || idOf(wire.target) === chosen;
  }

  private wireColour(wire: Wire): string {
    if (this.isLit(wire)) return this.colour['brass'];
    const colour = this.lineColour[lineOf(wire.kind)];
    const something = this.marked.chosen || this.marked.wayNodes.size;
    return something ? mix(colour, this.colour['plate'], 0.62) : colour;
  }

  /** Sets every mark bright or faint, and names what is near the chosen node. */
  private paint(): void {
    this.ring.removeFromParent();
    for (const [id, mark] of this.marks) this.dress(id, mark);
  }

  /** One mark as the choice wants it: bright where the walk is, faint elsewhere. */
  private dress(id: string, mark: Mark): void {
    const { chosen, near, wayNodes } = this.marked;
    const something = !!chosen || wayNodes.size > 0;
    const lit = !something || id === chosen || near.has(id) || wayNodes.has(id);
    const pair = this.glyphOf(mark.look);
    mark.glyph.material = lit ? pair.plain : pair.faint;
    mark.label.visible = mark.quiet ? something && lit : true;
    mark.label.material.opacity = lit ? 1 : 0.18;
    if (id === chosen) {
      const size = mark.glyph.scale.x * 1.7;
      this.ring.scale.set(size, size, 1);
      mark.group.add(this.ring);
    }
  }

  /**
   * Gives every crate a place of its own, the largest in the middle and the others around it.
   * The nodes of a crate are drawn towards it, so that the map has regions and not one knot.
   */
  private layOutRegions(dots: readonly Dot[]): void {
    const count = new Map<string, number>();
    for (const dot of dots) {
      const crate = crateOf(dot.data);
      if (crate) count.set(crate, (count.get(crate) ?? 0) + 1);
    }
    const names = [...count.keys()].sort(
      (a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0) || a.localeCompare(b),
    );
    const total = Math.max(
      names.reduce((sum, name) => sum + (count.get(name) ?? 0), 0),
      1,
    );
    const scene = this.graph.scene();
    for (const [name, region] of this.regions) {
      if (!count.has(name)) {
        region.name.removeFromParent();
        this.regions.delete(name);
      }
    }
    // Each crate gets room by the number of its nodes: on a spiral when flat, on a ball in space
    let before = 0;
    names.forEach((name, i) => {
      const own = count.get(name) ?? 0;
      const middle = before + own / 2;
      before += own;
      let home: Point;
      if (this.flat) {
        const r = 42 * Math.sqrt(middle);
        home = { x: r * Math.cos(i * GOLDEN), y: r * Math.sin(i * GOLDEN), z: 0 };
      } else {
        const ball = 30 * Math.sqrt(total);
        const y = 1 - (2 * middle) / total;
        const r = Math.sqrt(Math.max(1 - y * y, 0));
        home = {
          x: ball * r * Math.cos(i * GOLDEN),
          y: ball * y,
          z: ball * r * Math.sin(i * GOLDEN),
        };
      }
      let region = this.regions.get(name);
      if (!region) {
        const lettering = this.makeText(name, 10, this.colour['dim'], 600);
        lettering.material.opacity = LETTERING_FAR;
        lettering.renderOrder = -1;
        // Strong from afar, a watermark close up: decided for every picture that is drawn
        lettering.onBeforeRender = (renderer, _scene, camera) => {
          const shown = heightOnScreen(
            lettering.scale.y,
            camera.position.distanceTo(lettering.position),
            camera instanceof PerspectiveCamera ? camera.fov : 40,
            renderer.domElement.clientHeight,
          );
          lettering.material.opacity = letteringOpacity(shown);
        };
        region = { home, name: lettering, size: 0 };
        this.regions.set(name, region);
        scene.add(lettering);
      }
      region.home = home;
      region.size = own;
      region.name.visible = own >= REGION_FROM;
      // A crate with many nodes is lettered larger
      const height = 14 + 4 * Math.sqrt(own);
      region.name.scale.set((height * region.name.scale.x) / region.name.scale.y, height, 1);
    });
  }

  /** The force that draws each node towards the place of its crate. */
  private towardsHome(): Force {
    let dots: Dot[] = [];
    const force = (alpha: number): void => {
      for (const dot of dots) {
        const home = this.regions.get(crateOf(dot.data))?.home;
        if (!home || dot.x == null) continue;
        const pull = 0.4 * alpha;
        const moving = dot as Dot & { vx?: number; vy?: number; vz?: number };
        moving.vx = (moving.vx ?? 0) + (home.x - dot.x) * pull;
        moving.vy = (moving.vy ?? 0) + (home.y - (dot.y ?? 0)) * pull;
        if (!this.flat) moving.vz = (moving.vz ?? 0) + (home.z - (dot.z ?? 0)) * pull;
      }
    };
    force.initialize = (given: Dot[]): void => {
      dots = given;
    };
    return force;
  }

  /** The name of a crate stands above the middle of its nodes, wherever they have settled. */
  private letterRegions(): void {
    const sum = new Map<string, { x: number; y: number; z: number; top: number; n: number }>();
    for (const dot of this.dots.values()) {
      const crate = crateOf(dot.data);
      if (!crate || dot.x == null) continue;
      const at = sum.get(crate) ?? { x: 0, y: 0, z: 0, top: -Infinity, n: 0 };
      at.x += dot.x;
      at.y += dot.y ?? 0;
      at.z += dot.z ?? 0;
      at.top = Math.max(at.top, dot.y ?? 0);
      at.n += 1;
      sum.set(crate, at);
    }
    for (const [name, region] of this.regions) {
      const at = sum.get(name);
      if (at)
        region.name.position.set(at.x / at.n, at.top + 12 + region.name.scale.y / 2, at.z / at.n);
    }
  }

  private lookOf(node: GraphNode): string {
    return `${SHAPE[node.type]}|${stateOf(node)}|${isHollow(node) ? 'hollow' : 'full'}`;
  }

  private markOf(dot: Dot): Mark {
    const had = this.marks.get(dot.id);
    if (had) return had;
    const node = dot.data;
    const look = this.lookOf(node);
    const size = sizeOf(node) / FILL;
    const glyph = new Sprite(this.glyphOf(look).plain);
    glyph.scale.set(size, size, 1);
    const label = this.makeLabel(node, sizeOf(node));
    label.renderOrder = 1;
    const group = new Group();
    // Marks are drawn after the lines, so that a line ends at the rim of a mark and not in it
    group.renderOrder = 2;
    group.add(glyph, label);
    const mark: Mark = { group, glyph, label, quiet: node.type === 'file', look };
    this.marks.set(dot.id, mark);
    this.dress(dot.id, mark);
    return mark;
  }

  /** A node that is on the plate got a new state: its mark takes the new colour. */
  private refresh(dot: Dot): void {
    const mark = this.marks.get(dot.id);
    const look = this.lookOf(dot.data);
    if (!mark || mark.look === look) return;
    mark.look = look;
    this.dress(dot.id, mark);
  }

  private glyphOf(look: string): { plain: SpriteMaterial; faint: SpriteMaterial } {
    const had = this.glyphs.get(look);
    if (had) return had;
    const [shape, state, fill] = look.split('|') as [Shape, string, string];
    const colour = this.colour[state] ?? this.colour['dim'];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TEXTURE;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      trace(ctx, shape);
      ctx.lineJoin = 'round';
      if (shape === 'ring' || fill === 'hollow') {
        ctx.lineWidth = shape === 'ring' ? 11 : 8;
        ctx.strokeStyle = colour;
        ctx.stroke();
      } else {
        ctx.fillStyle = colour;
        ctx.fill();
        // A rim in the colour of the dye keeps marks apart where they lie on each other
        ctx.lineWidth = 4;
        ctx.strokeStyle = this.colour['deep'];
        ctx.stroke();
      }
    }
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    const pair = {
      plain: new SpriteMaterial({ map, transparent: true, depthWrite: false }),
      faint: new SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0.2 }),
    };
    this.glyphs.set(look, pair);
    return pair;
  }

  private makeLabel(node: GraphNode, size: number): Sprite {
    const label = this.makeText(node.label, LABEL_HEIGHT, this.colour['scribe'], 600);
    // Hung under the mark, whichever way the plate is turned
    label.center.set(0.5, 1 + (size / 2 + 0.8) / LABEL_HEIGHT);
    return label;
  }

  /** Lettering on the plate: a line of text that always faces the viewer. */
  private makeText(text: string, height: number, colour: string, weight: number): Sprite {
    const canvas = document.createElement('canvas');
    const family = getComputedStyle(this.host).getPropertyValue('--font-ui') || 'sans-serif';
    const font = `${weight} 44px ${family}`;
    const measure = canvas.getContext('2d');
    if (measure) measure.font = font;
    const width = Math.ceil((measure?.measureText(text).width ?? text.length * 24) + 20);
    canvas.width = width;
    canvas.height = 60;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = font;
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 8;
      ctx.strokeStyle = this.colour['plate'];
      ctx.strokeText(text, 10, 32);
      ctx.fillStyle = colour;
      ctx.fillText(text, 10, 32);
    }
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    map.minFilter = LinearFilter;
    const sprite = new Sprite(new SpriteMaterial({ map, transparent: true, depthWrite: false }));
    sprite.scale.set((height * width) / 60, height, 1);
    sprite.raycast = () => undefined;
    return sprite;
  }

  private makeRing(): Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TEXTURE;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.beginPath();
      ctx.arc(TEXTURE / 2, TEXTURE / 2, TEXTURE / 2 - 6, 0, Math.PI * 2);
      ctx.lineWidth = 5;
      ctx.strokeStyle = this.colour['brass'];
      ctx.stroke();
    }
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    const ring = new Sprite(new SpriteMaterial({ map, transparent: true, depthWrite: false }));
    ring.raycast = () => undefined;
    return ring;
  }

  /** What stands beside the pointer over a node. Text only: titles come from GitHub too. */
  private tip(node: GraphNode): HTMLElement {
    const box = document.createElement('div');
    box.className = 'plate-tip';
    const head = document.createElement('strong');
    head.textContent = node.type === 'file' ? node.label : node.id;
    const title = document.createElement('span');
    title.textContent = node.title;
    box.append(head, title);
    return box;
  }
}

export function makeForcePlate(host: HTMLElement, events: PlateEvents): Plate {
  return new ForcePlate(host, events);
}
