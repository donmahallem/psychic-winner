import {
  OverlapFinding,
  OverlapGroup,
  choose,
  cratesOf,
  meet,
  overlapsRequest,
  spansOf,
  toFile,
} from './overlaps-model';

const finding = (
  id: number,
  lines: string,
  over: Partial<OverlapFinding> = {},
): OverlapFinding => ({
  id,
  legacy_id: null,
  title: `Finding ${id}`,
  status: 'open',
  pr_number: null,
  lines,
  ...over,
});

const group = (
  path: string,
  findings: OverlapFinding[],
  over: Partial<OverlapGroup> = {},
): OverlapGroup => ({
  file_path: path,
  crate_name: path.split('/')[1] ?? '',
  finding_count: findings.length,
  line_overlap: false,
  findings,
  ...over,
});

describe('lines of a finding', () => {
  it('are read from the words of the tracker', () => {
    expect(spansOf('whole file, L60-L93, L7')).toEqual([
      { text: 'whole file', from: null, to: null },
      { text: 'L60-L93', from: 60, to: 93 },
      { text: 'L7', from: 7, to: 7 },
    ]);
    expect(spansOf('')).toEqual([]);
  });

  it('meet when they have a line in common, and never as a whole file', () => {
    const [a, b, c, whole] = spansOf('L10-L20, L20-L30, L21-L30, whole file');
    expect(meet(a, b)).toBe(true);
    expect(meet(a, c)).toBe(false);
    expect(meet(a, whole)).toBe(false);
    expect(meet(whole, whole)).toBe(false);
  });
});

describe('a contested file', () => {
  const file = toFile(
    group(
      'crates/scx-boolean/src/faceface.rs',
      [
        finding(10, 'L101-L110', { status: 'partial', pr_number: 2339 }),
        finding(68, 'L105-L120, L191-L200'),
        finding(44, 'whole file'),
      ],
      { line_overlap: true },
    ),
  );

  it('shows the name of the file apart from its folder', () => {
    expect(file.folder).toBe('crates/scx-boolean/src/');
    expect(file.name).toBe('faceface.rs');
    expect(toFile(group('build.rs', [])).name).toBe('build.rs');
  });

  it('says which findings name the same lines, and with which of their places', () => {
    expect(file.findings.map((f) => f.meets)).toEqual([['F68'], ['F10'], []]);
    expect(file.findings[1].places.map((p) => p.meets)).toEqual([true, false]);
    expect(file.findings[0].pr).toBe(2339);
  });

  it('gives each place its spot between the first and the last line', () => {
    expect(file.range).toEqual({ from: 101, to: 200 });
    expect(file.findings[1].places.map((p) => [p.start, p.width])).toEqual([
      [4, 16],
      [90, 10],
    ]);
    expect(file.findings[2].places[0]).toMatchObject({ start: 0, width: 100 });
  });

  it('has no range when no finding names lines', () => {
    const plain = toFile(
      group('crates/a/src/b.rs', [finding(1, 'whole file'), finding(2, 'whole file')]),
    );
    expect(plain.range).toBeNull();
    expect(plain.meets).toBe(false);
  });
});

describe('the choice of files', () => {
  const files = [
    toFile(group('crates/scx-num/src/interval.rs', [], { line_overlap: true })),
    toFile(group('crates/scx-num/src/error.rs', [])),
    toFile(group('crates/scx-curve/src/area.rs', [])),
  ];
  const names = (choice: Parameters<typeof choose>[1]) => choose(files, choice).map((f) => f.name);

  it('goes by crate, by a part of the path and by lines that meet', () => {
    expect(names({})).toEqual(['interval.rs', 'error.rs', 'area.rs']);
    expect(names({ crate: 'scx-num' })).toEqual(['interval.rs', 'error.rs']);
    expect(names({ file: ' SRC/Er' })).toEqual(['error.rs']);
    expect(names({ meeting: true })).toEqual(['interval.rs']);
  });

  it('offers each crate once, and the one of the address', () => {
    expect(cratesOf(files)).toEqual(['scx-curve', 'scx-num']);
    expect(cratesOf(files, 'scx-ssi')).toEqual(['scx-curve', 'scx-num', 'scx-ssi']);
  });

  it('tells the tracker in so many words to take in finished findings', () => {
    expect(overlapsRequest(true).params).toEqual({ active_only: false });
    expect(overlapsRequest(false).params).toEqual({ active_only: true });
  });
});
