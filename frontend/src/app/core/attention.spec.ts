import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AttentionCount, thingsToDo } from './attention';

const URL = '/api/attention/count';

describe('AttentionCount', () => {
  let http: HttpTestingController;
  let service: AttentionCount;
  const settle = () => TestBed.inject(ApplicationRef).whenStable();

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(AttentionCount);
  });

  it('asks for nothing until it is watched', () => {
    service.reload();
    TestBed.tick();
    http.expectNone(URL);
    expect(service.count()).toBeNull();
  });

  it('knows the number, and asks for it again', async () => {
    service.watch();
    TestBed.tick();
    http.expectOne(URL).flush({ count: 63 });
    await settle();
    expect(service.count()).toBe(63);

    service.reload();
    TestBed.tick();
    http.expectOne(URL).flush({ count: 0 });
    await settle();
    expect(service.count()).toBe(0);
  });

  it('knows no number when the request fails', async () => {
    service.watch();
    TestBed.tick();
    http.expectOne(URL).flush('', { status: 500, statusText: 'Server error' });
    await settle();
    expect(service.count()).toBeNull();
  });

  it('says the number in words', () => {
    expect(thingsToDo(1)).toBe('1 thing to do');
    expect(thingsToDo(63)).toBe('63 things to do');
  });
});
