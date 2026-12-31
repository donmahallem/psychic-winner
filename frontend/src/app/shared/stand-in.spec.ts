import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StandIn } from './stand-in';

@Component({
  selector: 'app-stand-in-host',
  imports: [StandIn],
  template: `<button type="button" appStandIn>More</button>`,
})
class Host {
  readonly standIn = viewChild.required(StandIn);
}

describe('StandIn', () => {
  async function control() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const standIn = fixture.componentInstance.standIn();
    const send = (target: EventTarget, event: Event) => target.dispatchEvent(event);
    const soon = () => new Promise((done) => setTimeout(done));
    return { fixture, standIn, button: standIn.control, send, soon };
  }

  it('is taken over at once when nothing is going on', async () => {
    const { standIn } = await control();
    const takeOver = vi.fn();
    standIn.whenFree(takeOver);
    expect(takeOver).toHaveBeenCalledOnce();
  });

  it('waits until the space bar is let go, so that the press counts', async () => {
    const { standIn, button, send, soon } = await control();
    const pressed: boolean[] = [];
    send(button, new KeyboardEvent('keydown', { key: ' ' }));
    standIn.whenFree(() => pressed.push(standIn.pressed));
    await soon();
    expect(pressed).toEqual([]);

    // As the browser does it: the click follows the key
    send(button, new KeyboardEvent('keyup', { key: ' ' }));
    button.click();
    await soon();
    expect(pressed).toEqual([true]);
  });

  it('waits for the pointer, also when it is let go somewhere else', async () => {
    const { standIn, button, send, soon } = await control();
    const pressed: boolean[] = [];
    send(button, new Event('pointerdown'));
    standIn.whenFree(() => pressed.push(standIn.pressed));
    send(document, new Event('pointerup'));
    await soon();
    expect(pressed).toEqual([false]);
  });

  it('waits for an accent that is put together from two keys', async () => {
    const { standIn, button, send, soon } = await control();
    const takeOver = vi.fn();
    send(button, new Event('compositionstart'));
    standIn.whenFree(takeOver);
    await soon();
    expect(takeOver).not.toHaveBeenCalled();
    send(button, new Event('compositionend'));
    await soon();
    expect(takeOver).toHaveBeenCalledOnce();
  });

  it('does not wait for a key that is let go elsewhere, nor after it is gone', async () => {
    const { fixture, standIn, button, send, soon } = await control();
    const takeOver = vi.fn();
    send(button, new KeyboardEvent('keydown', { key: ' ' }));
    standIn.whenFree(takeOver);
    send(button, new Event('blur'));
    await soon();
    expect(takeOver).toHaveBeenCalledOnce();

    send(button, new KeyboardEvent('keydown', { key: ' ' }));
    standIn.whenFree(takeOver);
    fixture.destroy();
    send(button, new KeyboardEvent('keyup', { key: ' ' }));
    await soon();
    expect(takeOver).toHaveBeenCalledOnce();
  });
});
