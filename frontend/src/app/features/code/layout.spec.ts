import { SIMILAR_TREE, TREE, row } from './code-example';
import { MIDDLE, grow } from './code-model';
import { Arrow, COLUMN, NODE, ROW, layOut, neighbour } from './layout';

const places = (tree = TREE) =>
  new Map(layOut(grow(tree)).nodes.map(({ twig, x, y }) => [twig.key, [x, y]]));

describe('layOut', () => {
  it('puts callers on the left and callees on the right, a column for each step', () => {
    const at = places();
    expect(at.get(MIDDLE)).toEqual([0, 0]);
    expect(at.get('up:2')).toEqual([-COLUMN, 0]);
    expect(at.get('up:3')).toEqual([-2 * COLUMN, -ROW / 2]);
    expect(at.get('up:4')).toEqual([-2 * COLUMN, ROW / 2]);
    expect(at.get('down:5')).toEqual([COLUMN, -ROW / 2]);
    expect(at.get('down:6')).toEqual([COLUMN, ROW / 2]);
  });

  it('puts a symbol at the middle of what follows it, and the ends a row apart', () => {
    const up = [
      row(2, 'a', 1),
      row(3, 'b', 1),
      row(4, 'a1', 2, { depth: 2 }),
      row(5, 'a2', 2, { depth: 2 }),
      row(6, 'a3', 2, { depth: 2 }),
      row(7, 'b1', 3, { depth: 2 }),
    ];
    const at = places({ ...TREE, up, down: [] });
    const height = (key: string) => at.get(key)?.[1] ?? Number.NaN;
    expect(height('up:2')).toBe((height('up:4') + height('up:6')) / 2);
    expect(height('up:3')).toBe(height('up:7'));
    expect(height('up:2') + height('up:3')).toBe(0);
    const ends = ['up:4', 'up:5', 'up:6', 'up:7'].map(height);
    expect(ends.slice(1).map((y, i) => y - ends[i])).toEqual([ROW, ROW, ROW]);
  });

  it('lets no two symbols of a column touch', () => {
    const down = Array.from({ length: 30 }, (_, i) =>
      i < 6 ? row(i + 10, `f${i}`, 1) : row(i + 10, `f${i}`, 10 + (i % 5), { depth: 2 }),
    );
    const { nodes } = layOut(grow({ ...TREE, down }));
    for (const x of new Set(nodes.map((node) => node.x))) {
      const heights = nodes
        .filter((node) => node.x === x)
        .map((node) => node.y)
        .sort((a, b) => a - b);
      const gaps = heights.slice(1).map((y, i) => y - heights[i]);
      expect(Math.min(...gaps, ROW)).toBeGreaterThan(NODE.height);
    }
  });

  it('draws a line from each symbol to the one before it, and covers all of them', () => {
    const { bows, box } = layOut(grow(TREE));
    expect(bows.map((bow) => bow.key)).toEqual(['up:2', 'up:3', 'up:4', 'down:5', 'down:6']);
    const [half, inner] = [NODE.width / 2, COLUMN - NODE.width / 2];
    expect(bows[0].path).toBe(`M${-half} 0C${-COLUMN / 2} 0 ${-COLUMN / 2} 0 ${-inner} 0`);
    expect(box.x).toBeLessThan(-2 * COLUMN - half);
    expect(box.x + box.width).toBeGreaterThan(COLUMN + half);
  });

  it('lets the lines to many symbols share a trunk, up to where each turns off', () => {
    const many = (n: number) =>
      layOut(
        grow({ ...TREE, up: [], down: Array.from({ length: n }, (_, i) => row(i + 10, 'f', 1)) }),
      ).bows.map((bow) => bow.path);
    expect(many(11).every((path) => path.includes('C'))).toBe(true);

    const paths = many(25);
    const [half, inner] = [NODE.width / 2, COLUMN - NODE.width / 2];
    const start = `M${half} 0H${COLUMN / 2 - 8}Q${COLUMN / 2} 0 ${COLUMN / 2} -8V`;
    expect(paths.slice(0, 12).every((path) => path.startsWith(start))).toBe(true);
    // The one at the height of the middle goes straight
    expect(paths[12]).toBe(`M${half} 0H${inner}`);
    expect(paths[24].endsWith(`${COLUMN / 2 + 8} ${12 * ROW}H${inner}`)).toBe(true);
  });

  it('puts what is similar below the middle, clear of both sides however high they are', () => {
    const some = SIMILAR_TREE.similar ?? [];
    const similar = Array.from({ length: 25 }, (_, i) => ({ ...some[0], n: i + 100 }));
    const down = Array.from({ length: 60 }, (_, i) => row(i + 10, 'f', 1));
    const { nodes, bows, box } = layOut(grow({ ...SIMILAR_TREE, down, similar }));
    const group = nodes.filter((node) => node.twig.side === 'similar');
    expect(group.length).toBe(25);
    expect(group.every((node) => node.x === 0 && node.y > NODE.height)).toBe(true);
    const gaps = group.slice(1).map((node, i) => node.y - group[i].y - group[i].height);
    expect(Math.min(...gaps)).toBeGreaterThan(0);
    const last = group[24];
    expect(box.y + box.height).toBeGreaterThan(last.y + last.height - NODE.height / 2);
    expect(bows.slice(-25).every((line) => line.via === 'similar')).toBe(true);
  });

  it('draws a symbol alone', () => {
    const { nodes, bows, box } = layOut(grow({ ...TREE, up: [], down: [] }));
    expect([nodes.length, bows.length]).toEqual([1, 0]);
    expect(box.width).toBeGreaterThan(NODE.width);
  });
});

describe('neighbour', () => {
  const picture = layOut(grow(TREE));
  const go = (from: string, arrow: Arrow) => neighbour(picture, from, arrow)?.twig.key ?? null;

  it('goes outwards and back to the middle', () => {
    expect(go(MIDDLE, 'ArrowLeft')).toBe('up:2');
    expect(go('up:2', 'ArrowLeft')).toBe('up:3');
    expect(go('up:3', 'ArrowLeft')).toBeNull();
    expect(go('up:3', 'ArrowRight')).toBe('up:2');
    expect(go('up:2', 'ArrowRight')).toBe(MIDDLE);
    expect(go(MIDDLE, 'ArrowRight')).toBe('down:5');
    expect(go('down:5', 'ArrowLeft')).toBe(MIDDLE);
  });

  it('goes up and down in a column, and stops at its ends', () => {
    expect(go('up:3', 'ArrowDown')).toBe('up:4');
    expect(go('up:4', 'ArrowDown')).toBeNull();
    expect(go('down:6', 'ArrowUp')).toBe('down:5');
    expect(go('gone', 'ArrowUp')).toBeNull();
  });

  it('goes down from the middle to what is similar, and sideways back', () => {
    const similar = layOut(grow(SIMILAR_TREE));
    const walk = (from: string, arrow: Arrow) => neighbour(similar, from, arrow)?.twig.key ?? null;
    expect(walk(MIDDLE, 'ArrowDown')).toBe('similar:7');
    expect(walk('similar:7', 'ArrowDown')).toBe('similar:8');
    expect(walk('similar:8', 'ArrowLeft')).toBe(MIDDLE);
    expect(walk('similar:8', 'ArrowRight')).toBe(MIDDLE);
    expect(walk('similar:7', 'ArrowUp')).toBe(MIDDLE);
    expect(walk(MIDDLE, 'ArrowRight')).toBe('down:5');
  });
});
