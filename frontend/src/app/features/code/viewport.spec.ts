import { beyondWords, pointAt, scaleOf, start, whole, withNode, zoomed } from './viewport';

const PAGE = { width: 1000, height: 600 };
const middleOf = (view: { x: number; y: number; width: number; height: number }) => [
  view.x + view.width / 2,
  view.y + view.height / 2,
];

describe('the view of the picture', () => {
  it('shows all of a small tree, not larger than life', () => {
    const box = { x: -115, y: -40, width: 230, height: 80 };
    const view = start(box, PAGE);
    expect(scaleOf(view, PAGE)).toBeCloseTo(1.1);
    expect(middleOf(view)).toEqual([0, 0]);
  });

  it('starts around the middle where all of a tree would be too small to read', () => {
    const box = { x: -550, y: -4000, width: 1100, height: 9000 };
    const view = start(box, PAGE);
    expect(scaleOf(view, PAGE)).toBeCloseTo(1000 / 1100);
    expect(middleOf(view)[1]).toBeCloseTo(0);
    expect(scaleOf(whole(box, PAGE), PAGE)).toBeCloseTo(600 / 9000);
    expect(beyondWords(view, box)).toBe('above, below');
  });

  it('never starts with names under 11 pixels, and says where the rest is', () => {
    const box = { x: -1100, y: -200, width: 2000, height: 400 };
    const view = start(box, PAGE);
    expect(13 * scaleOf(view, PAGE)).toBeGreaterThanOrEqual(11);
    expect(middleOf(view)[0]).toBeCloseTo(0);
    expect(beyondWords(view, box)).toBe('to the left, to the right');
    expect(beyondWords(whole(box, PAGE), box)).toBe('');
  });

  it('takes the drawing itself as long as the page has no size', () => {
    const box = { x: 0, y: 0, width: 10, height: 10 };
    expect(start(box, { width: 0, height: 0 })).toBe(box);
  });

  it('keeps the point under the pointer when it goes closer, and has limits', () => {
    const box = { x: -500, y: -300, width: 1000, height: 600 };
    const pointer = { x: 800, y: 100 };
    const at = pointAt(box, PAGE, pointer);
    expect(at).toEqual({ x: 300, y: -200 });
    const closer = zoomed(box, at, 2, box);
    expect(closer.width).toBe(500);
    expect(pointAt(closer, PAGE, pointer)).toEqual(at);
    expect(zoomed(box, at, 1e6, box).width).toBe(160);
    expect(zoomed(box, at, 1e-6, box).width).toBe(2000);
  });

  it('moves only as far as needed to have a symbol in it', () => {
    const view = { x: 0, y: 0, width: 1000, height: 600 };
    expect(withNode(view, { x: 500, y: 300 })).toEqual(view);
    const moved = withNode(view, { x: 1200, y: 300 });
    expect(moved.x).toBeGreaterThan(200);
    expect([moved.y, moved.width]).toEqual([0, 1000]);
    // A similar symbol has a line more, which must be seen too
    const usual = withNode(view, { x: 500, y: 700, height: 38 });
    expect(withNode(view, { x: 500, y: 700, height: 52 }).y).toBe(usual.y + 14);
  });
});
