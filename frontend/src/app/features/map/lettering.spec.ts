import { LETTERING_FAR, LETTERING_NEAR, heightOnScreen, letteringOpacity } from './lettering';

describe('the names of crates on the map', () => {
  it('are drawn strongly while they are small on the screen', () => {
    expect(letteringOpacity(12)).toBe(LETTERING_FAR);
    expect(letteringOpacity(34)).toBe(LETTERING_FAR);
  });

  it('are a watermark once they are large', () => {
    expect(letteringOpacity(68)).toBe(LETTERING_NEAR);
    expect(letteringOpacity(400)).toBe(LETTERING_NEAR);
    expect(letteringOpacity(Infinity)).toBe(LETTERING_NEAR);
  });

  it('fade evenly in between', () => {
    expect(letteringOpacity(51)).toBeCloseTo((LETTERING_FAR + LETTERING_NEAR) / 2, 6);
    expect(letteringOpacity(40)).toBeGreaterThan(letteringOpacity(60));
  });

  it('stay strong when the height is not known', () => {
    expect(letteringOpacity(Number.NaN)).toBe(LETTERING_FAR);
  });

  it('look half as tall at twice the distance', () => {
    const near = heightOnScreen(20, 100, 40, 800);
    expect(heightOnScreen(20, 200, 40, 800)).toBeCloseTo(near / 2, 6);
    // 20 tall, 100 away, a field of view of 40 degrees on 800 pixels
    expect(near).toBeCloseTo((20 * 800) / (2 * 100 * Math.tan(Math.PI / 9)), 6);
  });

  it('fill the screen at no distance', () => {
    expect(heightOnScreen(20, 0, 40, 800)).toBe(Infinity);
  });
});
