import { HttpHeaders } from '@angular/common/http';

/** The sizes of a page that a list offers. */
export const PAGE_SIZES: readonly number[] = [25, 50, 100];
const PAGE_SIZE = 50;

export interface PageWindow {
  /** The page, counted from 0, as `mat-paginator` counts. */
  index: number;
  size: number;
}

/**
 * The page named in the address (`?page=3&size=25`): pages are counted from 1 there, as a
 * person would say them. Anything that is no number gives the first page of the usual size.
 */
export function pageFrom(page: unknown, size: unknown, usual = PAGE_SIZE): PageWindow {
  const wanted = Math.trunc(Number(size));
  const number = Math.trunc(Number(page));
  return {
    index: Number.isFinite(number) && number > 1 ? number - 1 : 0,
    size: PAGE_SIZES.includes(wanted) ? wanted : usual,
  };
}

/** The same for the address: the first page and the usual size are left out (`null`). */
export function pageToAddress(
  window: PageWindow,
  usual = PAGE_SIZE,
): { page: number | null; size: number | null } {
  return {
    page: window.index > 0 ? window.index + 1 : null,
    size: window.size === usual ? null : window.size,
  };
}

/** What the tracker's lists take to give one page. */
export function slice(window: PageWindow): { offset: number; limit: number } {
  return { offset: window.index * window.size, limit: window.size };
}

/**
 * The number of all rows that match, of which a page was sent. The tracker says it in the
 * header `X-Total-Count`; `httpResource` gives the headers as `resource.headers()`.
 */
export function totalOf(headers: HttpHeaders | undefined, shown: number): number {
  const total = Number(headers?.get('X-Total-Count'));
  return Number.isFinite(total) && total >= shown ? total : shown;
}

export type Query = Record<
  string,
  string | number | boolean | readonly string[] | null | undefined
>;

/**
 * Query parameters without the empty ones: `null`, `undefined`, an empty text and an empty list
 * are left out, and a list goes as one value with commas. `false` is a value and is sent, because
 * the tracker takes some switches as on unless it is told otherwise. For a switch that is better
 * left out when it is off, write `on || null`.
 */
export function query(from: Query): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(from)) {
    if (value == null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length) out[key] = value.join(',');
    } else {
      out[key] = value as string | number | boolean;
    }
  }
  return out;
}
