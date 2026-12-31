import { routeOfFragment } from './old-address';

describe('routeOfFragment', () => {
  it('leads to a finding', () => {
    expect(routeOfFragment('13')).toBe('/findings/13');
    expect(routeOfFragment('F13')).toBe('/findings/13');
    expect(routeOfFragment('bugs-0013')).toBe('/findings/bugs-0013');
  });

  it('leads to the page that it names', () => {
    for (const page of ['findings', 'attention', 'leads', 'bundles', 'overlaps', 'relations']) {
      expect(routeOfFragment(page)).toBe(`/${page}`);
    }
  });

  it('leaves anything else alone', () => {
    for (const other of ['', '0', 'L-5', 'map', 'tab-leads', '13/../x', 'bugs-0013?x=1', 'F13a']) {
      expect(routeOfFragment(other)).toBeNull();
    }
  });
});
