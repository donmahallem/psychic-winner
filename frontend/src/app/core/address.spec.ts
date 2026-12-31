import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { injectAddress } from './address';

describe('injectAddress', () => {
  it('changes the address in place, or as a step for the back button', () => {
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const address = TestBed.runInInjectionContext(() => injectAddress());

    address({ q: 'sweep', page: null });
    expect(go).toHaveBeenLastCalledWith([], {
      queryParams: { q: 'sweep', page: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });

    address({ page: 2 }, 'step');
    expect(go).toHaveBeenLastCalledWith([], {
      queryParams: { page: 2 },
      queryParamsHandling: 'merge',
      replaceUrl: false,
    });
  });
});
