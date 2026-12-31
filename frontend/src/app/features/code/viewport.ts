import { Box, EDGE, NODE } from './layout';

/** The size of the picture on the page, in pixels. */
export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Nothing is made larger than this to fill the room: a symbol alone would look like a poster. */
const LARGEST_FIT = 1.1;
/** Below this the names, 13 pixels at life size, would be smaller than 11. */
const READABLE = 0.85;
const CLOSEST = 160;

/** The part of the drawing that shows all of it. Before the page has a size it is the box. */
export function whole(box: Box, size: Size): Box {
  if (!size.width || !size.height) return box;
  const scale = Math.min(size.width / box.width, size.height / box.height, LARGEST_FIT);
  return centred({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, size, scale);
}

/**
 * The part to start with: all of it as long as the names can be read, and otherwise what is
 * around the middle. A tree of some hundred symbols is far higher than any window.
 */
export function start(box: Box, size: Size): Box {
  const all = whole(box, size);
  if (!size.width || !size.height || size.width / all.width >= READABLE) return all;
  const scale = Math.max(Math.min(size.width / box.width, LARGEST_FIT), READABLE);
  const fits = size.width / box.width >= READABLE;
  return centred({ x: fits ? box.x + box.width / 2 : 0, y: 0 }, size, scale);
}

function centred(middle: Point, size: Size, scale: number): Box {
  const width = size.width / scale;
  const height = size.height / scale;
  return { x: middle.x - width / 2, y: middle.y - height / 2, width, height };
}

/** Pixels for one unit of the drawing. The browser fits the part into the page and centres it. */
export function scaleOf(view: Box, size: Size): number {
  return Math.min(size.width / view.width, size.height / view.height) || 1;
}

/** The point of the drawing that lies under a point of the page, counted from its corner. */
export function pointAt(view: Box, size: Size, at: Point): Point {
  const scale = scaleOf(view, size);
  return {
    x: view.x + view.width / 2 + (at.x - size.width / 2) / scale,
    y: view.y + view.height / 2 + (at.y - size.height / 2) / scale,
  };
}

/** Goes closer (`factor` over 1) or further away; the point `at` stays where it is. */
export function zoomed(view: Box, at: Point, factor: number, box: Box): Box {
  const furthest = 2 * Math.max(box.width, (box.height * view.width) / view.height, CLOSEST);
  const width = Math.min(Math.max(view.width / factor, CLOSEST), furthest);
  const by = width / view.width;
  return {
    x: at.x + (view.x - at.x) * by,
    y: at.y + (view.y - at.y) * by,
    width,
    height: view.height * by,
  };
}

/** Where symbols lie outside the part that is seen, wholly or with an end: "to the left, below". */
export function beyondWords(view: Box, box: Box): string {
  // The room around the symbols may be cut off
  const beyond = [
    { there: view.x > box.x + EDGE, words: 'to the left' },
    { there: view.x + view.width < box.x + box.width - EDGE, words: 'to the right' },
    { there: view.y > box.y + EDGE, words: 'above' },
    { there: view.y + view.height < box.y + box.height - EDGE, words: 'below' },
  ];
  return beyond
    .filter((side) => side.there)
    .map((side) => side.words)
    .join(', ');
}

/** Moves the part as little as needed to have a symbol in it. Some reach further down than others. */
export function withNode(view: Box, node: Point & { height?: number }): Box {
  const height = node.height ?? NODE.height;
  const middle = node.y + (height - NODE.height) / 2;
  return {
    ...view,
    x: within(view.x, view.width, node.x, NODE.width / 2 + 8),
    y: within(view.y, view.height, middle, height / 2 + 8),
  };
}

function within(from: number, length: number, at: number, room: number): number {
  if (length < 2 * room) return at - length / 2;
  return Math.min(Math.max(from, at + room - length), at - room);
}
