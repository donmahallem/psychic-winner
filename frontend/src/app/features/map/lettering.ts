/** As strong as the name of a crate is drawn when it is small on the screen. */
export const LETTERING_FAR = 0.8;
/** As faint as it gets close up, where it is a watermark behind the marks. */
export const LETTERING_NEAR = 0.14;

const SMALL = 34;
const LARGE = 68;

/**
 * How strongly the name of a crate is drawn, by its height on the screen in pixels. From afar
 * the names are what one finds one's way by. Close up a name would lie across the marks and
 * their labels, so it fades to a watermark that still says where one is.
 */
export function letteringOpacity(heightOnScreen: number): number {
  if (!(heightOnScreen > SMALL)) return LETTERING_FAR;
  if (heightOnScreen >= LARGE) return LETTERING_NEAR;
  const along = (heightOnScreen - SMALL) / (LARGE - SMALL);
  return LETTERING_FAR - along * (LETTERING_FAR - LETTERING_NEAR);
}

/** The height on the screen, in pixels, of something `height` tall at `distance` from the eye. */
export function heightOnScreen(
  height: number,
  distance: number,
  fieldOfView: number,
  viewport: number,
): number {
  if (!(distance > 0)) return Infinity;
  return (height * viewport) / (2 * distance * Math.tan((fieldOfView * Math.PI) / 360));
}
