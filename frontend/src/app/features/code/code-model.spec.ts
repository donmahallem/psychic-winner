import { HttpErrorResponse } from '@angular/common/http';
import { CodeRelation, CodeTree, CodeTreeNode } from '../../core/models';
import { NO_FILE, SIMILAR_TREE, TREE, row, symbol } from './code-example';
import {
  Choices,
  MIDDLE,
  Twig,
  alikeWords,
  candidatesOf,
  changesWords,
  cutWords,
  emptyWords,
  firstLine,
  fullWords,
  grow,
  homeOf,
  kindWords,
  lineWords,
  loadedPart,
  isHard,
  longName,
  markKind,
  percent,
  placeWords,
  relationWords,
  relationsFrom,
  relationsToAddress,
  sameCommit,
  shortAlike,
  shownWords,
  scoreWords,
  similarMark,
  similarWords,
  stepsFrom,
  stepsToAddress,
  treeRequest,
  wayToMiddle,
  whatWords,
} from './code-model';

const twig = (tree: CodeTree, key: string): Twig => {
  const found = grow(tree).all.get(key);
  if (!found) throw new Error(`There is no ${key}`);
  return found;
};

const choices = (over: Partial<Choices> = {}): Choices => ({
  up: 2,
  down: 2,
  relations: ['calls', 'implements'],
  outside: true,
  similar: true,
  ...over,
});

describe('the address of the code page', () => {
  it('reads the steps of a side, 0 to 4 and usually 2', () => {
    expect([undefined, null, '', '0', '3', '9', '-1', 'x'].map(stepsFrom)).toEqual([
      2, 2, 2, 0, 3, 4, 0, 2,
    ]);
    expect([0, 2, 4].map(stepsToAddress)).toEqual([0, null, 4]);
  });

  it('reads and writes the kinds of relation, the usual ones left out', () => {
    expect(relationsFrom(undefined)).toEqual(['calls', 'implements']);
    expect(relationsFrom('uses,calls,other')).toEqual(['calls', 'uses']);
    expect(relationsFrom('none')).toEqual([]);
    expect(relationsToAddress(['implements', 'calls'])).toBeNull();
    expect(relationsToAddress(['uses'])).toBe('uses');
    expect(relationsToAddress([])).toBe('none');
  });

  it('asks for the tree, and without a relation for the symbol alone', () => {
    expect(treeRequest('a::b', choices({ down: 0 }))).toEqual({
      url: '/api/code/tree',
      params: { id: 'a::b', up: 2, down: 0, kinds: 'calls,implements' },
    });
    expect(treeRequest('a::b', choices({ relations: [] })).params).toEqual({
      id: 'a::b',
      up: 0,
      down: 0,
    });
  });

  it('leaves the symbols without a file to the tracker to leave out', () => {
    expect(treeRequest('a::b', choices({ outside: false })).params['external']).toBe(0);
  });

  it('asks for no similar symbols where they are hidden, and names the commits', () => {
    expect(treeRequest('a::b', choices({ similar: false })).params['similar']).toBe(0);
    const { params } = treeRequest('a::b', choices(), {
      commit: '73563c1eec',
      since: 'aaaa3c1eec',
    });
    expect([params['commit'], params['since']]).toEqual(['73563c1eec', 'aaaa3c1eec']);
  });
});

describe('the answers', () => {
  it('finds the candidates of a 409, and of nothing else', () => {
    const candidates = [symbol(1, 'close_end')];
    const error = (status: number, body: unknown) => new HttpErrorResponse({ status, error: body });
    const detail = { message: '1 symbol fits', candidates };
    expect(candidatesOf(error(409, { detail }))).toEqual(candidates);
    expect(candidatesOf(error(409, { detail: 'A load runs' }))).toBeNull();
    expect(candidatesOf(error(404, { detail }))).toBeNull();
    expect(candidatesOf(undefined)).toBeNull();
  });

  it('takes a short commit and a full one for the same', () => {
    expect(sameCommit('73563c1eec', '73563c1eec8ed6')).toBe(true);
    expect(sameCommit('aaaaaaaaaa', '73563c1eec8ed6')).toBe(false);
    expect(sameCommit('', '73563c1eec8ed6')).toBe(true);
  });

  it('says how far a load is', () => {
    const of = { files: 100, symbols: 300, edges: 600 };
    expect(loadedPart({ read: { files: 100, symbols: 299, edges: 0 }, of })).toBe(39);
    expect(loadedPart({ read: of, of })).toBe(100);
    const none = { files: 0, symbols: 0, edges: 0 };
    expect(loadedPart({ read: none, of: none })).toBe(0);
  });
});

describe('the two-sided tree', () => {
  it('hangs every symbol on the one that reached it', () => {
    const tree = grow(TREE);
    expect([...tree.all.keys()]).toEqual([MIDDLE, 'up:2', 'up:3', 'up:4', 'down:5', 'down:6']);
    expect(tree.up[0].children.map((child) => child.symbol.name)).toEqual(['blend', 'close']);
    expect(shownWords(tree, choices())).toBe('3 callers, 2 callees');
    expect(shownWords(grow({ ...TREE, down: [TREE.down[0]] }), choices({ outside: false }))).toBe(
      '3 callers, 1 callee, outside symbols hidden',
    );
  });

  it('has what is similar to the middle as a third part, which nothing follows', () => {
    const tree = grow(SIMILAR_TREE);
    expect(tree.similar.map((one) => one.key)).toEqual(['similar:7', 'similar:8']);
    expect([...wayToMiddle(tree.similar[1])]).toEqual(['similar:8', MIDDLE]);
    expect(tree.middle.cuts).toEqual([{ side: 'similar', more: 1, why: 'limit' }]);
    expect(shownWords(tree, choices())).toBe('3 callers, 2 callees, 2 similar symbols');
    // The mark says it only where they do not stand in the tree
    expect([MIDDLE, 'up:2', 'up:3', 'similar:8'].map((key) => tree.all.get(key)?.marked)).toEqual([
      0, 2, 0, 0,
    ]);
    const without = grow({ ...SIMILAR_TREE, similar: undefined, cut: TREE.cut });
    expect(without.similar).toEqual([]);
    expect(without.middle.marked).toBe(3);
    expect(shownWords(without, choices({ similar: false }))).toBe(
      '3 callers, 2 callees, similar symbols hidden',
    );
  });

  it('lets a symbol stand on both sides, and takes rows in any order', () => {
    const tree = grow({ ...TREE, up: [...TREE.up].reverse(), down: [row(2, 'fill', 1)] });
    expect(tree.all.get('up:2')?.children.length).toBe(2);
    expect(tree.all.get('down:2')?.children.length).toBe(0);
  });

  it('knows the way to the middle', () => {
    expect([...wayToMiddle(twig(TREE, 'up:3'))]).toEqual(['up:3', 'up:2', MIDDLE]);
    expect(wayToMiddle(undefined).size).toBe(0);
  });
});

describe('the words for a symbol', () => {
  const [offset, push] = TREE.down;
  const eq = symbol(8, 'eq', {
    ...NO_FILE,
    origin: 'generated',
    owner: '<Rim as PartialEq<Self>>',
  });
  const serde = symbol(9, 'to_string', { ...NO_FILE, origin: 'crate', crate: 'serde_json' });

  it('names what a method stands in, and the crate where it is another one', () => {
    const middle = TREE.root;
    expect(placeWords(middle, middle)).toBe('scx-blend');
    expect(placeWords(offset, middle)).toBe('Curve in scx-curve');
    expect(placeWords(push, middle)).toBe('Vec<T, A> in alloc');
    expect(placeWords(eq, middle)).toBe('Rim as PartialEq<Self>');
    expect(longName(offset)).toBe('Curve::offset');
    expect(longName(middle)).toBe('floor_profile');
  });

  it('says where a symbol lives, seen from the middle', () => {
    expect(homeOf(TREE.root, TREE.root)).toBe('same');
    expect(homeOf(offset, TREE.root)).toBe('scx');
    expect(homeOf(push, TREE.root)).toBe('outside');
    // A symbol from outside stays that, even next to one of its own crate
    expect(homeOf(push, push)).toBe('outside');
    expect(homeOf(serde, TREE.root)).toBe('outside');
    // What a derive wrote is scx's own
    expect(homeOf(eq, TREE.root)).toBe('same');
    expect(homeOf(eq, offset)).toBe('scx');
  });

  it('says who wrote it, and the kind only where it is known', () => {
    expect(kindWords(offset)).toBe('Function in scx-curve');
    expect(kindWords(push)).toBe('Standard library, in alloc');
    expect(kindWords(serde)).toBe('Outside crate serde_json');
    expect(kindWords(eq)).toBe('Written by a derive or a macro in scx-blend');
    expect([offset, push, serde, eq].map(markKind)).toEqual(['fn', 'other', 'other', 'other']);
  });

  /** A symbol on each side of the middle, with this relation. */
  const by = (via: CodeTreeNode['via']): CodeTree => ({
    ...TREE,
    root: symbol(1, 'eval', { owner: 'CurveFn' }),
    up: [row(2, 'a', 1, { via, path: 'src/up.rs' })],
    down: [row(3, 'b', 1, { via, path: 'src/down.rs' })],
  });

  it('says the relation from the side of the symbol', () => {
    expect(relationWords(twig(TREE, 'up:2'))).toBe('calls floor_profile 2 times');
    expect(relationWords(twig(TREE, 'down:5'))).toBe('called by floor_profile');
    expect(relationWords(twig(by('uses'), 'up:2'))).toBe('uses CurveFn::eval');
    expect(relationWords(twig(by('implements'), 'up:2'))).toBe('implements CurveFn::eval');
    expect(relationWords(twig(by('implements'), 'down:3'))).toBe('implemented by CurveFn::eval');
    expect(relationWords(twig(by('implemented_by'), 'down:3'))).toBe(
      'implements CurveFn::eval, so a call of that may end here',
    );
    expect(relationWords(twig(by('implementation_of'), 'up:2'))).toBe(
      "the trait's method that CurveFn::eval implements, so a call of this may end there",
    );
    expect(relationWords(twig(TREE, MIDDLE))).toBe('');
  });

  it('says the line of the relation, in the file of the one that refers', () => {
    expect(lineWords(twig(TREE, 'up:2'))).toBe('first in line 21 of rim.rs');
    expect(lineWords(twig(by('calls'), 'up:2'))).toBe('line 21 of up.rs');
    expect(lineWords(twig(by('calls'), 'down:3'))).toBe('line 31 of rim.rs');
    expect(lineWords(twig(by('implemented_by'), 'down:3'))).toBe('line 31 of down.rs');
    expect(lineWords(twig(by('implementation_of'), 'up:2'))).toBe('line 21 of rim.rs');
    expect(lineWords(twig(TREE, MIDDLE))).toBe('');
  });

  it('says how much is left out behind a symbol, and why', () => {
    expect(cutWords(twig(TREE, 'up:3'))).toBe(
      '14 more callers: further away than the steps chosen.',
    );
    expect(cutWords(twig(TREE, 'down:5'))).toBe(
      '1,400 more callees: too many to follow, so the branch ends here.',
    );
    expect(cutWords(twig(TREE, 'up:4'))).toBe('');
    const why = (reason: CodeTreeNode['why']) =>
      cutWords(twig({ ...TREE, up: [row(2, 'fill', 1, { more: 1, why: reason })] }, 'up:2'));
    expect(why('limit')).toBe('1 more caller: only those used most are shown.');
    expect(why('external')).toContain('without a file in scx');
    expect(why('size')).toContain('no room');
  });

  it('says it of the middle too, for both of its sides', () => {
    const hub: CodeTree = {
      ...TREE,
      cut: { up: { more: 10855, why: 'limit' }, down: { more: 6, why: 'depth' } },
    };
    expect(cutWords(twig(hub, MIDDLE))).toBe(
      '10,855 more callers: only those used most are shown. 6 more callees: further away than the steps chosen.',
    );
    expect(cutWords(twig(TREE, MIDDLE))).toBe('');
  });

  it('puts all of it into one text', () => {
    expect(fullWords(twig(TREE, 'up:3'))).toBe(
      'blend, Function in scx-blend, calls fill. 14 more callers: further away than the steps chosen.',
    );
    expect(fullWords(twig(TREE, 'down:6'))).toBe(
      'push of Vec<T, A>, Standard library, in alloc, called by floor_profile.',
    );
    expect(fullWords(twig(TREE, MIDDLE))).toBe(
      'floor_profile, Function in scx-blend, in the middle.',
    );
    expect(whatWords(eq)).toBe(
      'of Rim as PartialEq<Self>, Written by a derive or a macro in scx-blend',
    );
  });

  it('says how alike two symbols are, and by what', () => {
    const [copy, alike] = SIMILAR_TREE.similar ?? [];
    expect(alikeWords(copy)).toEqual([
      '93% alike in what they do',
      "75% of the smaller one's lines are equal",
      '95% of the text is equal',
      'compared over 14 lines',
    ]);
    expect(shortAlike(alike)).toBe('83% alike, 4% equal text');
    expect([0.998, 1, 0.885].map(percent)).toEqual(['99%', '100%', '89%']);
    expect(relationWords(twig(SIMILAR_TREE, 'similar:8'))).toBe('similar to floor_profile');
    expect(cutWords(twig(SIMILAR_TREE, MIDDLE))).toBe(
      '1 more similar symbol: only the most alike are shown.',
    );
  });

  it('says beside a symbol how many are similar to it, and how alike the nearest is', () => {
    const mark = (similar: number, similar_score?: number) =>
      similarMark({ ...TREE.root, similar, similar_score });
    expect([mark(0), mark(1, 0.886), mark(2, 0.886), mark(2, 1), mark(1, 0.999)]).toEqual([
      '',
      '1 similar, 89%',
      '2 similar, up to 89%',
      '2 similar, up to 100%',
      '1 similar, 99%',
    ]);
    // An answer without the score still says how many
    expect(mark(2)).toBe('2 similar');
  });

  it('says the scores of a function, and when it is hard to follow', () => {
    const of = (cognitive: number, mi: number, ploc = 1290) => ({
      ...TREE.root,
      metrics: { cognitive, cyclomatic: 12, ploc, mi },
    });
    expect(scoreWords(of(34, -12.3))).toEqual([
      'cognitive 34, cyclomatic 12',
      '1,290 lines of code, maintainability index -12.3',
    ]);
    expect(scoreWords(of(0, 120, 1))[1]).toBe('1 line of code, maintainability index 120');
    expect(scoreWords(TREE.root)).toEqual([]);
    expect([of(24, 1), of(25, 1), TREE.root].map(isHard)).toEqual([false, true, false]);
  });

  it('says how one gets to see what is similar to a symbol', () => {
    const say = (key: string, shown = true) => similarWords(twig(SIMILAR_TREE, key), shown);
    expect(say(MIDDLE)).toBe('3 symbols, the nearest 93% alike');
    expect(say(MIDDLE, false)).toBe(
      '3 symbols, the nearest 93% alike. Switch similar symbols on to see them',
    );
    expect(say('up:2')).toBe('2 symbols, the nearest 89% alike. Put it in the middle to see them.');
    expect(say('up:3')).toBe('');
    expect(say('similar:7')).toBe('');
    expect(say('similar:8')).toBe(
      '2 symbols besides floor_profile. Put it in the middle to see them.',
    );
  });

  it('says what is new or changed', () => {
    const [fill] = TREE.up;
    const changed: CodeTree = { ...TREE, up: [{ ...fill, change: 'changed' }] };
    expect(fullWords(twig(changed, 'up:2'))).toBe(
      'fill, Function in scx-blend, calls floor_profile 2 times, changed.',
    );
    expect(changesWords({ added: 1200, changed: 0, removed: 3 })).toBe('1,200 new, 3 removed');
    expect(changesWords(undefined)).toBe('');
  });

  it('says why a side is empty', () => {
    const bare = grow({
      ...TREE,
      root: symbol(1, 'lone', { in: 0, out: 3 }),
      up: [],
      down: [],
    });
    const calls: readonly CodeRelation[] = ['calls'];
    expect(emptyWords(bare, 'up', choices())).toBe('Nothing in scx refers to lone.');
    expect(emptyWords(bare, 'up', choices({ relations: calls }))).toBe(
      'Nothing in scx calls or uses lone. What implements what is switched off.',
    );
    expect(emptyWords(bare, 'down', choices())).toBe(
      'lone calls or uses 3 symbols, none of them by the kinds of relation chosen. Choose more of them.',
    );
    expect(emptyWords(bare, 'down', choices({ outside: false }))).toContain(
      'or switch outside symbols on',
    );
    expect(emptyWords(bare, 'down', choices({ relations: [] }))).toContain('Choose a kind');
    expect(emptyWords(bare, 'down', choices({ down: 0 }))).toContain('switched off');
    expect(emptyWords(grow(TREE), 'up', choices())).toBe('');
    const outside = grow({ ...TREE, root: push, down: [] });
    expect(emptyWords(outside, 'down', choices())).toContain('has no file in scx');
  });

  it('takes the first line of a doc comment that says something', () => {
    expect(firstLine('\n Follows the rim.\n More of it.')).toBe('Follows the rim.');
    expect(firstLine('')).toBe('');
  });
});
