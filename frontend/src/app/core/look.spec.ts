import {
  edgePhrase,
  isHollow,
  pullState,
  pullThreads,
  pullUrl,
  pullWords,
  sizeOf,
  stateOf,
  stateWords,
  symbolShape,
  symbolWords,
} from './look';
import { FindingNode, PrNode, SymbolKind } from './models';

const finding = (over: Partial<FindingNode> = {}): FindingNode => ({
  id: 'F1',
  type: 'finding',
  label: 'F1',
  title: 'Ends are swapped',
  number: 1,
  status: 'open',
  severity: 'medium',
  tags: [],
  crates: [],
  heat: 40,
  blocked: false,
  active: true,
  claimed_by: '',
  legacy_id: '',
  degree: 3,
  ...over,
});

const pr = (over: Partial<PrNode> = {}): PrNode => ({
  id: 'PR7',
  type: 'pr',
  label: '#7',
  title: 'Fix the ends',
  number: 7,
  state: 'OPEN',
  ci: 'pass',
  landed: false,
  open: true,
  author: 'someone',
  unresolved: 0,
  url: '',
  degree: 1,
  ...over,
});

describe('look', () => {
  it('gives a finding the colour of its status', () => {
    expect(stateOf(finding())).toBe('open');
    expect(stateOf(finding({ status: 'in_review' }))).toBe('review');
    expect(stateOf(finding({ status: 'wontfix' }))).toBe('off');
    expect(stateWords(finding({ status: 'partial' }))).toBe('partly done');
  });

  it('draws a finding hollow while it waits for something', () => {
    expect(isHollow(finding({ blocked: true }))).toBe(true);
    expect(isHollow(finding({ blocked: true, status: 'blocked' }))).toBe(false);
    expect(isHollow(pr())).toBe(false);
  });

  it('reads the state of a pull request from main, its state and its CI', () => {
    expect(stateOf(pr())).toBe('review');
    expect(stateOf(pr({ ci: 'fail' }))).toBe('blocked');
    expect(stateOf(pr({ landed: true, open: false, state: 'CLOSED' }))).toBe('done');
    expect(stateOf(pr({ open: false, state: 'CLOSED' }))).toBe('off');
    expect(stateWords(pr({ ci: 'fail' }))).toBe('open, CI fail');
    expect(stateWords(pr({ landed: true, open: false }))).toBe('on main');
    expect(stateWords(pr({ state: null, open: false }))).toBe('not synced');
    expect(stateOf(pr({ state: null, open: false }))).toBe('plain');
  });

  it('says a pull request the same way whichever answer it comes from', () => {
    // As /api/pulls gives it: without `landed`
    expect(pullWords({ state: 'OPEN', ci: 'pending', landed_commit: '' })).toBe('open, CI pending');
    expect(pullWords({ state: 'DRAFT', ci: 'pass', landed_commit: '' })).toBe('draft');
    expect(pullWords({ state: 'CLOSED', ci: 'fail', landed_commit: '' })).toBe('closed');
    expect(pullWords({ state: 'CLOSED', landed_commit: 'ea04dffbf4' })).toBe('on main');
    expect(pullState({ state: 'MERGED', landed_commit: '' })).toBe('done');
    expect(pullWords({ state: '', ci: '', landed_commit: '' })).toBe('not synced');
    // As a finding names it: with `landed`
    expect(pullWords({ state: 'CLOSED', ci: 'pass', landed: true })).toBe('on main');
    expect(pullState({ state: 'CLOSED', ci: 'pass', landed: false })).toBe('off');
    expect(pullUrl(2407)).toBe('https://github.com/tangency-labs/scx/pull/2407');
  });

  it('names review threads only where somebody still has to answer', () => {
    expect(pullThreads({ state: 'OPEN', unresolved: 1 })).toBe('1 open review thread');
    expect(pullThreads({ state: 'DRAFT', unresolved: 2 })).toBe('2 open review threads');
    expect(pullThreads({ state: 'OPEN', unresolved: 0 })).toBe('');
    expect(pullThreads({ state: 'CLOSED', unresolved: 2 })).toBe('');
    expect(pullThreads({ state: 'OPEN', landed: true, unresolved: 2 })).toBe('');
  });

  it('makes a hot finding larger, within limits', () => {
    expect(sizeOf(finding({ heat: 0 }))).toBe(10);
    expect(sizeOf(finding({ heat: 100 }))).toBe(22);
    expect(sizeOf(finding({ heat: 900 }))).toBe(22);
  });

  it('says an edge from either end', () => {
    expect(edgePhrase('depends_on', 'out')).toBe('Depends on');
    expect(edgePhrase('depends_on', 'in')).toBe('Is needed by');
  });

  it('gives the types of the code one shape, and a kind it does not know a plain one', () => {
    expect((['struct', 'enum', 'type'] as const).map(symbolShape)).toEqual(Array(3).fill('square'));
    expect(symbolShape('fn')).toBe('disc');
    expect(symbolShape('field' as SymbolKind)).toBe('bar');
    expect(symbolWords('variant')).toBe('Enum variant');
    expect(symbolWords('field' as SymbolKind)).toBe('Symbol');
  });
});
