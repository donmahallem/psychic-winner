import { HttpErrorResponse } from '@angular/common/http';
import {
  OnlySome,
  amountWords,
  crateIn,
  crateOrderFrom,
  crateOrderToAddress,
  cratesFor,
  cratesInOrder,
  fits,
  foldersOf,
  isMissing,
  kindsIn,
  narrowOutline,
  outlineOf,
  pathInCrate,
  placeOf,
  wayTo,
  wayToChanges,
} from './browse-model';
import { CRATES, FILES, OUTLINE } from './code-example';

describe('the address of the browser', () => {
  it('names one place: a symbol before a file, a file before a crate', () => {
    expect(placeOf()).toBe('crates');
    expect(placeOf('', '', 'scx-num')).toBe('crate');
    expect(placeOf(undefined, 'vector3d.rs', 'scx-num')).toBe('file');
    expect(placeOf('Point3', 'vector3d.rs', 'scx-num')).toBe('tree');
  });

  it('leads somewhere without what named and narrowed the place before', () => {
    const nothing = {
      at: null,
      file: null,
      crate: null,
      q: null,
      kind: null,
      sort: null,
      dir: null,
      alike: null,
      changed: null,
      show: null,
      change: null,
      page: null,
    };
    // The commits are not in it, so they stay
    expect(wayToChanges({ crate: 'scx-num' })).toEqual({
      ...nothing,
      crate: 'scx-num',
      show: 'changes',
    });
    expect(wayTo()).toEqual(nothing);
    expect(wayTo({ crate: 'scx-num' })).toEqual({ ...nothing, crate: 'scx-num' });
    expect(wayTo({ at: 'a::b' })).toEqual({ ...nothing, at: 'a::b' });
  });

  it('knows a 404 from another failure', () => {
    expect(isMissing(new HttpErrorResponse({ status: 404 }))).toBe(true);
    expect(isMissing(new HttpErrorResponse({ status: 500 }))).toBe(false);
    expect(isMissing(undefined)).toBe(false);
  });
});

describe('the crates', () => {
  const names = (sort?: string, dir?: string) =>
    cratesInOrder(CRATES, crateOrderFrom(sort, dir)).map(({ crate }) => crate);

  it('stand by name, or by a size with the largest first', () => {
    expect(names()).toEqual(CRATES.map(({ crate }) => crate));
    expect(names('lines').slice(0, 2)).toEqual(['scx-blend', 'scx-nurbs-surface']);
    expect(names('files', 'asc')[0]).toBe('scx-gears-scx');
    expect(names('toString')).toEqual(names());
  });

  it('stand by what changed in them, the most first', () => {
    const [first, second, ...rest] = CRATES;
    const changes = { added: 0, changed: 4, removed: 0 };
    const some = [first, { ...second, changes }, ...rest];
    const order = crateOrderFrom('changed', undefined);
    expect(cratesInOrder(some, order)[0].crate).toBe(second.crate);
  });

  it('leave the usual order out of the address', () => {
    expect(crateOrderToAddress(crateOrderFrom('name', 'asc'))).toEqual({ sort: null, dir: null });
    expect(crateOrderToAddress(crateOrderFrom('lines', 'desc'))).toEqual({
      sort: 'lines',
      dir: null,
    });
    expect(crateOrderToAddress(crateOrderFrom('lines', 'asc'))).toEqual({
      sort: 'lines',
      dir: 'asc',
    });
  });

  it('are found by part of a name, with the best fit first', () => {
    const found = (q: string, most = 5) => cratesFor(q, CRATES, most).map(({ crate }) => crate);
    expect(found('scx-base')).toEqual(['scx-base']);
    expect(found(' NURBS ')).toEqual(['scx-nurbs', 'scx-nurbs-surface']);
    expect(found('surface')).toEqual(['scx-nurbs-surface']);
    expect(found('scx')).toHaveLength(5);
    expect(found('scx', 2)).toHaveLength(2);
    expect(found('')).toEqual([]);
    expect(found('nurbs point')).toEqual([]);
  });

  it('are counted in words', () => {
    expect(amountWords(5, 5, 'crate')).toBe('5 crates');
    expect(amountWords(1, 1200, 'symbol')).toBe('1 of 1,200 symbols');
    expect(amountWords(1, 1, 'file')).toBe('1 file');
  });
});

describe('the files of a crate', () => {
  it('stand in their folders, each folder before those in it', () => {
    const folders = foldersOf([...FILES].reverse(), 'scx-num');
    expect(folders.map((folder) => folder.path)).toEqual(['src/', 'src/cert/', 'src/fmath/']);
    expect(folders[1].files.map((one) => one.name)).toEqual(['fork.rs', 'debts.rs']);
    expect(folders[1].lines).toBe(1350);
    expect(folders[2].files[0].way).toEqual(wayTo({ file: 'crates/scx-num/src/fmath/trig.rs' }));
  });

  it('are narrowed by words of the path within the crate', () => {
    const names = (q: string) =>
      foldersOf(FILES, 'scx-num', q).flatMap((folder) => folder.files.map((one) => one.name));
    expect(names('cert')).toEqual(['cert.rs', 'debts.rs', 'fork.rs']);
    expect(names('CERT fork')).toEqual(['fork.rs']);
    // The crate is in every path, so it narrows nothing and is not looked at
    expect(names('scx-num')).toEqual([]);
  });

  it('are named from the folder of the crate on', () => {
    expect(pathInCrate('crates/scx-num/src/a.rs', 'scx-num')).toBe('src/a.rs');
    expect(pathInCrate('xtask/src/main.rs', 'xtask')).toBe('src/main.rs');
    expect(pathInCrate('vector3d.rs', '')).toBe('vector3d.rs');
    expect(crateIn('crates/scx-num/src/a.rs')).toBe('scx-num');
    expect(crateIn('sweep/ends.rs')).toBe('');
  });
});

describe('the outline of a file', () => {
  const outline = outlineOf(OUTLINE.symbols);
  const shown = (q: string, kind = '') =>
    narrowOutline(outline, q, kind).map((group) => [
      group.owner,
      ...group.rows.map((row) => row.symbol.name),
    ]);

  it('sets symbols beside each other with one owner together, in the order of the file', () => {
    expect(shown('')).toEqual([
      ['', 'ErrorKind'],
      ['ErrorKind', 'Refused', 'Defect', 'name'],
      ['<ErrorKind as Display>', 'fmt'],
      ['', 'chain', 'Chain'],
    ]);
    const [first] = outline[0].rows;
    expect([first.kind, first.lines, first.usedBy]).toEqual([
      'Enum',
      'lines 11 to 26',
      'used by 544',
    ]);
    expect(outline[3].rows[1].lines).toBe('line 82');
  });

  it('keeps two impls of one type apart', () => {
    const [kind, , , name, fmt] = OUTLINE.symbols;
    const owners = outlineOf([name, kind, { ...fmt, owner: 'ErrorKind' }]).map((g) => g.owner);
    expect(owners).toEqual(['ErrorKind', '', 'ErrorKind']);
  });

  it('is narrowed by name, by owner and by kind', () => {
    expect(shown('chain')).toEqual([['', 'chain', 'Chain']]);
    expect(shown('display')).toEqual([['<ErrorKind as Display>', 'fmt']]);
    expect(shown('', 'variant')).toEqual([['ErrorKind', 'Refused', 'Defect']]);
    expect(shown('ref', 'variant')).toEqual([['ErrorKind', 'Refused']]);
    expect(shown('ref', 'fn')).toEqual([]);
  });

  it('is narrowed to similar and to changed symbols', () => {
    const symbols = OUTLINE.symbols.map((one, i) => ({
      ...one,
      similar: i === 3 || i === 5 ? 2 : 0,
      similar_score: i === 3 || i === 5 ? 0.91 : undefined,
      change: i === 5 ? ('added' as const) : ('' as const),
    }));
    const groups = outlineOf(symbols);
    const names = (only: OnlySome) =>
      narrowOutline(groups, '', '', only).flatMap((g) => g.rows.map((row) => row.symbol.name));
    expect(names({ alike: true })).toEqual(['name', 'chain']);
    expect(names({ alike: true, changed: true })).toEqual(['chain']);
    const [, , , last] = groups;
    expect([last.rows[0].similar, last.rows[0].change]).toEqual(['2 similar, up to 91%', 'new']);
  });

  it('says which kinds there are', () => {
    expect(kindsIn(OUTLINE.symbols).map((one) => one.words)).toEqual([
      '3 functions',
      '1 struct',
      '1 enum',
      '2 enum variants',
    ]);
  });

  it('finds words anywhere in a text', () => {
    expect(fits('Vec3::cross', 'vec cro')).toBe(true);
    expect(fits('Vec3::cross', 'vec dot')).toBe(false);
    expect(fits('Vec3', '')).toBe(true);
  });
});
