import { InjectionToken } from '@angular/core';
import { GraphEdge, GraphNode } from '../../core/models';

/** What is marked on the plate: the chosen node, what is one step from it, and a way. */
export interface Marks {
  chosen: string | null;
  near: ReadonlySet<string>;
  wayNodes: ReadonlySet<string>;
  wayEdges: ReadonlySet<string>;
}

/**
 * The drawing of the map. The page talks to it through these few calls only, so that the page
 * and the model can be tested without WebGL, and the library behind it can be changed.
 */
export interface Plate {
  show(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): void;
  mark(marks: Marks): void;
  /** Moves the view to a node. */
  goTo(id: string): void;
  /** Shows everything. */
  fit(): void;
  /** Flat (2) or in space (3). */
  dimensions(n: 2 | 3): void;
  resize(width: number, height: number): void;
  destroy(): void;
}

export interface PlateEvents {
  /** A node was clicked, or the empty plate (`null`). */
  pick(id: string | null): void;
}

export type MakePlate = (host: HTMLElement, events: PlateEvents) => Plate;

/** Loads the drawing code (three.js) when the map is first shown. */
export const PLATE = new InjectionToken<() => Promise<MakePlate>>('the plate', {
  providedIn: 'root',
  factory: () => () => import('./force-plate').then((m) => m.makeForcePlate),
});
