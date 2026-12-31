import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Ask, Question } from '../../../shared/ask';
import { PageWithText, leaveGuard } from './leave-guard';

let unsaved = false;

@Component({ selector: 'app-typed-page', template: '' })
class TypedPage implements PageWithText {
  hasUnsavedText(): boolean {
    return unsaved;
  }
}

@Component({ selector: 'app-other-page', template: '' })
class OtherPage {}

async function open(leaves: boolean) {
  const asked: string[] = [];
  const confirm = (question: Question): Promise<boolean> => {
    asked.push(question.title);
    return Promise.resolve(leaves);
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'finding/:id', component: TypedPage, canDeactivate: [leaveGuard] },
        { path: 'other', component: OtherPage },
      ]),
      { provide: Ask, useValue: { confirm } },
    ],
  });
  await RouterTestingHarness.create('/finding/1');
  return { asked, router: TestBed.inject(Router) };
}

describe('leaveGuard', () => {
  it('lets somebody go who typed nothing', async () => {
    unsaved = false;
    const { asked, router } = await open(false);
    await router.navigateByUrl('/other');
    expect(router.url).toBe('/other');
    expect(asked).toEqual([]);
  });

  it('asks when there is text, and stays when the answer is no', async () => {
    unsaved = true;
    const { asked, router } = await open(false);
    await router.navigateByUrl('/other');
    expect(router.url).toBe('/finding/1');
    expect(asked).toEqual(['Leave without saving?']);
  });

  it('goes when the answer is yes', async () => {
    unsaved = true;
    const { router } = await open(true);
    await router.navigateByUrl('/other');
    expect(router.url).toBe('/other');
  });

  it('asks on the way to another finding too, which has the same page', async () => {
    unsaved = true;
    const { asked, router } = await open(false);
    await router.navigateByUrl('/finding/2');
    expect(router.url).toBe('/finding/1');
    expect(asked).toHaveLength(1);
  });
});
