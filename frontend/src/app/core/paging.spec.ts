import { HttpHeaders } from '@angular/common/http';
import { pageFrom, pageToAddress, query, slice, totalOf } from './paging';

describe('paging', () => {
  it('reads the page from the address, counted from 1', () => {
    expect(pageFrom(undefined, undefined)).toEqual({ index: 0, size: 50 });
    expect(pageFrom('3', '25')).toEqual({ index: 2, size: 25 });
    expect(pageFrom('x', '7')).toEqual({ index: 0, size: 50 });
    expect(pageFrom('-2', '100')).toEqual({ index: 0, size: 100 });
  });

  it('writes the page back, leaving out what is usual', () => {
    expect(pageToAddress({ index: 0, size: 50 })).toEqual({ page: null, size: null });
    expect(pageToAddress({ index: 2, size: 25 })).toEqual({ page: 3, size: 25 });
  });

  it('asks the tracker for the rows of a page', () => {
    expect(slice({ index: 2, size: 25 })).toEqual({ offset: 50, limit: 25 });
  });

  it('takes the number of all rows from the header', () => {
    expect(totalOf(new HttpHeaders({ 'X-Total-Count': '11002' }), 50)).toBe(11002);
    expect(totalOf(new HttpHeaders(), 50)).toBe(50);
    expect(totalOf(undefined, 7)).toBe(7);
  });

  it('leaves empty parameters out of a query', () => {
    expect(
      query({ q: 'sweep', tag: '', status: ['open', 'partial'], crate: null, file: undefined }),
    ).toEqual({ q: 'sweep', status: 'open,partial' });
    expect(query({ status: [], active_only: true, offset: 0 })).toEqual({
      active_only: true,
      offset: 0,
    });
  });

  it('sends a switch that is off, unless it is given as null', () => {
    const off = false;
    expect(query({ active_only: off, linked: off || null })).toEqual({ active_only: false });
  });
});
