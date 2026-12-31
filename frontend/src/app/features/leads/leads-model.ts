import { SelectionModel } from '@angular/cdk/collections';
import { HttpErrorResponse } from '@angular/common/http';
import { computed, signal } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { AddressChange } from '../../core/address';
import { FindingStatus, LeadStatus, Severity } from '../../core/models';
import { PageWindow, pageFrom, query, slice } from '../../core/paging';

/** What the tracker answers about leads, as `LeadOut` and its neighbours in `app/schemas.py`. */
export interface LeadFile {
  id: number;
  file_path: string;
  crate_name: string;
  start_line: number | null;
  end_line: number | null;
  symbol: string;
  note: string;
}

export interface Lead {
  id: number;
  source: string;
  status: LeadStatus;
  title: string;
  summary: string;
  suggested_tags: string[];
  severity: string;
  baseline_commit: string;
  metrics_json: string;
  status_reason: string;
  promoted_finding_id: number | null;
  files: LeadFile[];
  created_at: string;
  updated_at: string;
}

/** How many leads there are of each kind, whatever their state. */
export interface Facets {
  by_status: Partial<Record<LeadStatus, number>>;
  by_source: Record<string, number>;
  /** A lead with several tags counts for each of them. */
  by_tag: Record<string, number>;
  total: number;
}

/** A new lead and an unfinished finding about the same lines (`GET /api/collisions`). */
export interface Meeting {
  file_path: string;
  reason: string;
  lead: { id: number; title: string; source: string; lines: string };
  finding: {
    id: number;
    legacy_id: string | null;
    title: string;
    status: FindingStatus;
    lines: string;
  };
}

/** A finding that leads are folded into. */
export interface Target {
  id: number;
  title: string;
  status: FindingStatus;
}

export interface SlowTest {
  id: number;
  crate_name: string;
  test_name: string;
  verdict: string;
  expected_max_seconds: number;
  last_observed_seconds: number | null;
  reason: string;
}

export interface Ingested {
  created_count: number;
  skipped_existing: number;
  left_over: Record<string, number>;
}

export interface PromoteBody {
  title: string;
  severity: Severity;
  tags: string[];
  problem: string;
  cause: string;
  plan: string;
  verification: string;
  scope_notes: string;
}

export interface SlowBody {
  reason: string;
  max_seconds?: number;
}

export const LEAD_STATUSES: readonly LeadStatus[] = ['new', 'promoted', 'folded', 'dismissed'];

// ---- the address -------------------------------------------------------------------------

export const SORTS = ['id', 'updated', 'source', 'title'] as const;
export type LeadSort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';

/** The query parameters of the page, as the router gives them. */
export interface LeadAddress {
  q?: string;
  status?: string;
  source?: string;
  tag?: string;
  sort?: string;
  dir?: string;
  page?: string;
  size?: string;
}

export interface Choice {
  q: string;
  statuses: LeadStatus[];
  source: string;
  tag: string;
  sort: LeadSort;
  dir: Direction;
  window: PageWindow;
}

/** The orders to choose from: every one that the address can hold has its words here. */
export const ORDERS: readonly { key: string; sort: LeadSort; dir: Direction; words: string }[] = [
  { key: 'id-desc', sort: 'id', dir: 'desc', words: 'Newest first' },
  { key: 'id-asc', sort: 'id', dir: 'asc', words: 'Oldest first' },
  { key: 'updated-desc', sort: 'updated', dir: 'desc', words: 'Last changed first' },
  { key: 'updated-asc', sort: 'updated', dir: 'asc', words: 'Last changed last' },
  { key: 'title-asc', sort: 'title', dir: 'asc', words: 'Title, A to Z' },
  { key: 'title-desc', sort: 'title', dir: 'desc', words: 'Title, Z to A' },
  { key: 'source-asc', sort: 'source', dir: 'asc', words: 'Source, A to Z' },
  { key: 'source-desc', sort: 'source', dir: 'desc', words: 'Source, Z to A' },
];

/** The states named in the address. Nothing, or nothing known, means the new leads. */
export function statusesFrom(text: string | undefined): LeadStatus[] {
  const words = (text ?? '').split(',').map((w) => w.trim());
  if (words.includes('all')) return [...LEAD_STATUSES];
  const known = LEAD_STATUSES.filter((s) => words.includes(s));
  return known.length ? known : ['new'];
}

/** No state chosen is no filter: all of them. */
export function statusesToAddress(chosen: readonly string[]): string | null {
  const known = LEAD_STATUSES.filter((s) => chosen.includes(s));
  if (!known.length || known.length === LEAD_STATUSES.length) return 'all';
  return known.length === 1 && known[0] === 'new' ? null : known.join(',');
}

export function choiceFrom(address: LeadAddress): Choice {
  const sort = SORTS.find((s) => s === address.sort) ?? 'id';
  return {
    q: address.q?.trim() ?? '',
    statuses: statusesFrom(address.status),
    source: address.source ?? '',
    tag: address.tag ?? '',
    sort,
    dir: address.dir === 'asc' || address.dir === 'desc' ? address.dir : usualDirection(sort),
    window: pageFrom(address.page, address.size),
  };
}

/** Numbers and times start with the newest, words with A. */
function usualDirection(sort: LeadSort): Direction {
  return sort === 'id' || sort === 'updated' ? 'desc' : 'asc';
}

export function sortToAddress(sort: string, dir: string): AddressChange {
  const known = SORTS.find((s) => s === sort) ?? 'id';
  return {
    sort: known === 'id' ? null : known,
    dir: dir === usualDirection(known) || !dir ? null : dir,
  };
}

/** What `GET /api/leads` is asked for. */
export function requestFor(choice: Choice): Record<string, string | number | boolean> {
  return query({
    q: choice.q,
    status: choice.statuses.length === LEAD_STATUSES.length ? 'all' : choice.statuses,
    // The whole name: `source` would find "manual: scan of scx-num" for "manual" too
    source_is: choice.source,
    tag: choice.tag,
    sort: choice.sort,
    dir: choice.dir,
    ...slice(choice.window),
  });
}

/** The number of a lead that is named as such: `L-5`, `l5`. A bare number may be anything. */
export function leadNumber(text: string | undefined): number | null {
  const found = /^\s*l-?(\d+)\s*$/i.exec(text ?? '');
  return found ? Number(found[1]) : null;
}

/** The opened lead: the one named by `open`, or else the one that the search names. */
export function openedFrom(open: string | undefined, q: string | undefined): number | null {
  return open ? leadNumber(open) : leadNumber(q);
}

export function openedToAddress(id: number | null, q: string | undefined): string | null {
  const byItself = leadNumber(q);
  if (id === byItself) return null;
  return id === null ? 'none' : `L-${id}`;
}

/** The number of the last page, counted from 1 as in the address. */
export function lastPage(total: number, size: number): number {
  return Math.max(Math.ceil(total / size), 1);
}

/** What to take back when nothing was found: each choice by itself, then all of them. */
export function waysToLoosen(choice: Choice): { words: string; change: AddressChange }[] {
  const ways: { words: string; change: AddressChange }[] = [];
  if (choice.statuses.length < LEAD_STATUSES.length) {
    ways.push({ words: 'Look in all states', change: { status: 'all' } });
  }
  if (choice.source) ways.push({ words: 'Look in any source', change: { source: null } });
  if (choice.tag) ways.push({ words: 'Look at any tag', change: { tag: null } });
  if (choice.q) ways.push({ words: 'Clear the search', change: { q: null } });
  if (ways.length > 1) {
    const change: AddressChange = Object.assign({}, ...ways.map((way) => way.change));
    ways.push({ words: 'Clear all of these filters', change });
  }
  return ways;
}

// ---- one lead ----------------------------------------------------------------------------

/** Only a lead that nobody has decided on is dismissed. */
export function canDismiss(lead: Lead): boolean {
  return lead.status === 'new';
}

/** A dismissed lead can still be taken up: the reason may turn out to be wrong. */
export function canFold(lead: Lead): boolean {
  return lead.status === 'new' || lead.status === 'dismissed';
}

/** The tracker makes no second finding of a lead that led to one, and does not say so. */
export function canPromote(lead: Lead): boolean {
  return canFold(lead) && lead.promoted_finding_id === null;
}

export function isSlowTest(lead: Lead): boolean {
  return lead.status === 'new' && lead.suggested_tags.includes('slow-test');
}

/** Files of a dismissed lead need not be on the map. */
export function filesAreOnMap(lead: Lead): boolean {
  return lead.status === 'new' || lead.promoted_finding_id !== null;
}

/** The seconds that a slow test took, as its scanner wrote them down. */
export function measuredSeconds(lead: Lead): number | null {
  try {
    const seconds = Number((JSON.parse(lead.metrics_json) as { seconds?: unknown }).seconds);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch {
    return null;
  }
}

export interface FilePlaces {
  path: string;
  crate: string;
  /** "560-568", "write, 962" */
  places: string[];
}

/** The files of a lead, each once with all of its places. */
export function filePlaces(files: readonly LeadFile[]): FilePlaces[] {
  const byPath = new Map<string, FilePlaces>();
  for (const file of files) {
    let entry = byPath.get(file.file_path);
    if (!entry) {
      entry = { path: file.file_path, crate: file.crate_name, places: [] };
      byPath.set(file.file_path, entry);
    }
    const place = [file.symbol, span(file.start_line, file.end_line)].filter(Boolean).join(', ');
    if (place && !entry.places.includes(place)) entry.places.push(place);
  }
  return [...byPath.values()];
}

function span(start: number | null, end: number | null): string {
  if (start === null) return '';
  return end === null || end === start ? `${start}` : `${start}-${end}`;
}

// ---- what is offered ---------------------------------------------------------------------

export interface Option {
  name: string;
  /** `null` for one that the tracker does not count, because no lead has it. */
  count: number | null;
}

/**
 * The sources or the tags, those with the most leads first. One that the address names and the
 * tracker does not is offered too, so that the field shows what is chosen.
 */
export function optionsFrom(counts: Record<string, number> | undefined, chosen: string): Option[] {
  const options = Object.entries(counts ?? {})
    .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
    .map(([name, count]): Option => ({ name, count }));
  if (chosen && !options.some((o) => o.name === chosen)) {
    options.unshift({ name: chosen, count: null });
  }
  return options;
}

/** The findings that meet any of these leads, each once. */
export function targetsNear(
  meetings: readonly Meeting[],
  leads: readonly { id: number }[],
): Target[] {
  const ids = new Set(leads.map((lead) => lead.id));
  const found = new Map<number, Target>();
  for (const { lead, finding } of meetings) {
    if (ids.has(lead.id)) {
      found.set(finding.id, { id: finding.id, title: finding.title, status: finding.status });
    }
  }
  return [...found.values()];
}

// ---- the selection -----------------------------------------------------------------------

/** The leads that are ticked on the page that is shown, as a signal around `SelectionModel`. */
export class LeadSelection {
  private readonly model = new SelectionModel<number>(true);
  private readonly changes = signal(0);

  readonly ids = computed<ReadonlySet<number>>(() => {
    this.changes();
    return new Set(this.model.selected);
  });

  constructor() {
    this.model.changed.subscribe(() => this.changes.update((n) => n + 1));
  }

  toggle(id: number): void {
    this.model.toggle(id);
  }

  /** Ticks all of a page, or none when all of them were ticked. */
  toggleAll(ids: readonly number[]): void {
    if (ids.length && ids.every((id) => this.model.isSelected(id))) this.model.clear();
    else this.model.select(...ids);
  }

  drop(ids: readonly number[]): void {
    this.model.deselect(...ids);
  }

  /** What is not on the page any more cannot stay ticked. */
  keepOnly(ids: readonly number[]): void {
    this.drop(this.model.selected.filter((id) => !ids.includes(id)));
  }

  clear(): void {
    this.model.clear();
  }
}

// ---- what an action does, and its words ----------------------------------------------------

export interface Outcome<T> {
  done: { id: number; answer: T }[];
  failed: { id: number; error: unknown }[];
}

/**
 * Does something with each lead, one after the other: the tracker takes one lead at a time. One
 * that fails does not hold up the rest, unless the tracker does not answer at all.
 */
export async function runEach<T>(
  ids: readonly number[],
  act: (id: number) => Observable<T>,
  step: (tried: number) => void = () => undefined,
): Promise<Outcome<T>> {
  const outcome: Outcome<T> = { done: [], failed: [] };
  for (const [i, id] of ids.entries()) {
    try {
      outcome.done.push({ id, answer: await firstValueFrom(act(id)) });
    } catch (error) {
      outcome.failed.push({ id, error });
      if (error instanceof HttpErrorResponse && error.status === 0) break;
    }
    step(i + 1);
  }
  return outcome;
}

/** "L-5" for one lead, "12 leads" for more. */
export function nameOf(leads: readonly { id: number }[]): string {
  return leads.length === 1 ? `L-${leads[0].id}` : `${leads.length} leads`;
}

/** "Dismissed 12 leads", "Dismissed 10 of 12 leads, not L-5, L-7", "L-5 was not dismissed". */
export function outcomeWords(
  verb: string,
  leads: readonly { id: number }[],
  outcome: Outcome<unknown>,
  tail = '',
): string {
  const done = new Set(outcome.done.map((d) => d.id));
  const left = leads.filter((lead) => !done.has(lead.id)).map((lead) => `L-${lead.id}`);
  if (!left.length) return `${verb} ${nameOf(leads)}${tail}`;
  if (!done.size) {
    const were = leads.length === 1 ? 'was' : 'were';
    return `${nameOf(leads)} ${were} not ${verb.toLowerCase()}`;
  }
  const more = left.length > 5 ? ` and ${left.length - 5} more` : '';
  return `${verb} ${done.size} of ${leads.length} leads${tail}, not ${left.slice(0, 5).join(', ')}${more}`;
}

const TOOL_NAMES: Record<string, string> = {
  crap: 'coverage',
  rca: 'complexity',
  jscpd: 'duplicates',
};

export function ingestWords(result: Ingested): string {
  const { created_count: made, skipped_existing: known } = result;
  const left = Object.entries(result.left_over)
    .filter(([, n]) => n > 0)
    .map(([tool, n]) => `${count(n)} of ${TOOL_NAMES[tool] ?? tool}`);
  return [
    `Took in ${count(made)} new ${made === 1 ? 'lead' : 'leads'}, ${count(known)} hits were known.`,
    left.length ? `Not taken yet: ${left.join(', ')}. Take in more for the next ones.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function count(n: number): string {
  return n.toLocaleString('en');
}

/** Words between commas, each once, as the tracker keeps tags. */
export function tagsFrom(text: string): string[] {
  const tags = text.split(',').map((t) => t.trim().toLowerCase());
  return [...new Set(tags.filter(Boolean))];
}

/** The limit in a form: a number above 0, `null` when left empty, `undefined` when it is wrong. */
export function secondsFrom(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const seconds = Number(text.trim().replace(',', '.'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}
