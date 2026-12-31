import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';
import { provideIcons } from './core/icons';

const COUNT = '/api/attention/count';

@Component({ selector: 'app-some-page', template: 'A page' })
class SomePage {}

describe('App', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [App],
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideRouter([
          { path: 'findings', component: SomePage },
          { path: 'leads', component: SomePage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
      ],
    });
  });

  function start() {
    const fixture = TestBed.createComponent(App);
    TestBed.tick();
    const http = TestBed.inject(HttpTestingController);
    const page = fixture.nativeElement as HTMLElement;
    const tabs = () => [...page.querySelectorAll('nav a')].map((a) => a.textContent?.trim());
    const attention = () =>
      [...page.querySelectorAll('nav a')].find((a) => a.textContent?.includes('Attention'));
    /** The search and the menu, in this order, are loaded after the first picture. */
    const load = async () => {
      for (const block of await fixture.getDeferBlocks()) {
        await block.render(DeferBlockState.Complete);
      }
      await fixture.whenStable();
    };
    return { fixture, http, page, tabs, attention, load };
  }

  it('names the pages and offers the search and the menu', async () => {
    const { http, page, tabs, load } = start();
    http.expectOne(COUNT).flush({ count: 0 });
    // What stands in for them has the same names
    expect(page.querySelector('.jump input')?.getAttribute('aria-label')).toBe('Find on the map');
    expect(page.querySelector('.menu button')?.getAttribute('aria-label')).toBe(
      'More of the tracker',
    );

    await load();
    expect(tabs()).toEqual([
      'Map',
      'Code',
      'Findings',
      'Leads',
      'Attention',
      'Pull requests',
      'Overlaps',
      'Bundles',
      'Relations',
    ]);
    expect(page.querySelectorAll('.jump input').length).toBe(1);
    expect(page.querySelector('app-jump mat-label')?.textContent).toBe('Find on the map');
    expect(page.querySelector('app-tool-menu button')?.getAttribute('aria-label')).toBe(
      'More of the tracker',
    );
  });

  /** The page with the search still to be loaded, and the field that stands in for it. */
  function early(text: string) {
    const shell = start();
    shell.http.expectOne(COUNT).flush({ count: 0 });
    const field = shell.page.querySelector('.stand-in input') as HTMLInputElement;
    field.focus();
    field.value = text;
    const real = () => shell.page.querySelector('app-jump input') as HTMLInputElement;
    return { ...shell, field, real };
  }

  it('moves from the stand-in to the real search without a moment between them', async () => {
    const { page, load, field, real } = early('F52');
    // What a key would find that is pressed right when the focus leaves the stand-in
    const moves: unknown[] = [];
    field.addEventListener('blur', (event) =>
      moves.push([field.isConnected, event.relatedTarget === real(), real().value]),
    );

    await load();
    expect(moves).toEqual([[true, true, 'F52']]);
    expect(document.activeElement).toBe(real());
    expect(real().value).toBe('F52');
    expect(page.querySelector('.stand-in')).toBeNull();
  });

  it('keeps what is selected and where the caret is', async () => {
    const { load, field, real } = early('sweep');
    field.setSelectionRange(1, 3);
    await load();
    expect([real().selectionStart, real().selectionEnd]).toEqual([1, 3]);
  });

  it('takes the text but not the focus when the reader has gone on', async () => {
    const { load, field, real } = early('F52');
    field.blur();
    await load();
    expect(real().value).toBe('F52');
    expect(document.activeElement).not.toBe(real());
  });

  it('opens the menu for a space bar that goes down before it is loaded and up after', async () => {
    const { http, page, load } = start();
    http.expectOne(COUNT).flush({ count: 0 });
    const button = page.querySelector('.menu button') as HTMLButtonElement;
    button.focus();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));

    await load();
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(button);

    // As the browser does it: the click follows the key
    button.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
    button.click();
    await new Promise((done) => setTimeout(done));
    expect(button.isConnected).toBe(false);
    expect(document.querySelector('[mat-menu-item]')).not.toBeNull();
  });

  it('says beside the tab how much needs attention', async () => {
    const { fixture, http, attention } = start();
    http.expectOne(COUNT).flush({ count: 63 });
    await fixture.whenStable();
    expect(attention()?.querySelector('.number')?.textContent).toBe('63');
    expect(attention()?.querySelector('.aside-note')?.textContent).toBe(', 63 things to do');
  });

  it('shows no number when the tracker does not answer', async () => {
    const { fixture, http, attention } = start();
    http.expectOne(COUNT).flush('', { status: 500, statusText: 'Server error' });
    await fixture.whenStable();
    expect(attention()?.textContent?.trim()).toBe('Attention');
  });

  it('counts again on another page, but not when only the filters change', async () => {
    const { fixture, http, attention } = start();
    http.expectOne(COUNT).flush({ count: 1 });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/findings');
    await router.navigateByUrl('/findings?q=sweep');
    TestBed.tick();
    http.expectNone(COUNT);

    await router.navigateByUrl('/leads');
    TestBed.tick();
    http.expectOne(COUNT).flush({ count: 2 });
    await fixture.whenStable();
    expect(attention()?.querySelector('.number')?.textContent).toBe('2');
  });

  it('takes over an old address, but only at the start of the app', () => {
    const location = TestBed.inject(Location);
    location.replaceState('/#13');
    start();
    expect(location.path(true)).toBe('/findings/13');

    location.replaceState('/map#13');
    TestBed.createComponent(App);
    expect(location.path(true)).toBe('/map#13');
    location.replaceState('/');
  });
});
