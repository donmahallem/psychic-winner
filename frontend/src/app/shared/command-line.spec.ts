import { Clipboard } from '@angular/cdk/clipboard';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Notify } from '../core/errors';
import { provideIcons } from '../core/icons';
import { CommandLine } from './command-line';

describe('CommandLine', () => {
  async function line(copies: boolean, what?: string) {
    const copy = vi.fn(() => copies);
    const notify = { done: vi.fn(), failed: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
        { provide: Clipboard, useValue: { copy } },
        { provide: Notify, useValue: notify },
      ],
    });
    const fixture = TestBed.createComponent(CommandLine);
    fixture.componentRef.setInput('command', 'python cli.py sync');
    if (what) fixture.componentRef.setInput('what', what);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    return { host, copy, notify, button: host.querySelector('button') };
  }

  it('shows the command and copies it', async () => {
    const { host, copy, notify, button } = await line(true);
    expect(host.querySelector('code')?.textContent).toBe('python cli.py sync');
    expect(button?.getAttribute('aria-label')).toBe('Copy the command python cli.py sync');
    button?.click();
    expect(copy).toHaveBeenCalledWith('python cli.py sync');
    expect(notify.done).toHaveBeenCalledWith('Copied the command');
    expect(notify.failed).not.toHaveBeenCalled();
  });

  it('says what is copied where it is no command', async () => {
    const { notify, button } = await line(true, 'id');
    expect(button?.getAttribute('aria-label')).toBe('Copy the id python cli.py sync');
    button?.click();
    expect(notify.done).toHaveBeenCalledWith('Copied the id');
  });

  it('says so when the browser does not let it copy', async () => {
    const { notify, button } = await line(false);
    button?.click();
    expect(notify.done).not.toHaveBeenCalled();
    expect(notify.failed).toHaveBeenCalledOnce();
  });
});
