import { State, findingState, findingWords } from '../../../core/look';
import { FindingSummary, PullOfFinding, PullRole } from '../../../core/models';

/** A pull request in a row, with a word for what it is where it is not the one that fixes. */
export interface PullRow {
  role: string;
  pull: PullOfFinding;
}

/** A finding as a row of the list shows it. */
export interface Row {
  id: string;
  number: number;
  legacy: string;
  title: string;
  state: State;
  stateWords: string;
  /** The findings that it waits for, by their ids. */
  waitsFor: string[];
  /** The numbers of the pull requests that it waits for. */
  waitsForPulls: number[];
  claimedBy: string;
  claimedAt: string | null;
  severity: string;
  heat: string;
  left: string;
  tags: string[];
  crates: string[];
  files: number;
  filesWords: string;
  filesChanged: boolean;
  /** The numbers of open pull requests, not its own, that change its files. */
  clashes: number[];
  /** How many more pull requests clash than are named. */
  moreClashes: number;
  pulls: PullRow[];
  updated: string;
}

const CLASHES_NAMED = 4;
const ROLE_WORDS: Readonly<Record<PullRole, string>> = {
  fixes: '',
  waits_for: 'waits for',
  related: 'see',
};

export function rowOf(finding: FindingSummary): Row {
  return {
    id: `F${finding.id}`,
    number: finding.id,
    legacy: finding.legacy_id ?? '',
    title: finding.title,
    state: findingState(finding.status),
    stateWords: findingWords(finding.status),
    waitsFor: finding.blocked_by.map((id) => `F${id}`),
    waitsForPulls: finding.waits_for_prs,
    claimedBy: finding.claimed_by,
    claimedAt: finding.claimed_at,
    severity: finding.severity,
    heat: finding.heat_score.toFixed(0),
    left: finding.remaining,
    tags: finding.tags,
    crates: finding.crates,
    files: finding.file_count,
    filesWords: finding.file_count === 1 ? '1 file' : `${finding.file_count} files`,
    filesChanged: finding.freshness === 'changed',
    clashes: finding.clashing_prs.slice(0, CLASHES_NAMED),
    moreClashes: Math.max(finding.clashing_prs.length - CLASHES_NAMED, 0),
    pulls: finding.prs.map((pull) => ({ role: ROLE_WORDS[pull.role] ?? '', pull })),
    updated: finding.updated_at,
  };
}

/** How much room there is for the table. */
export type Room = 'wide' | 'middle' | 'narrow';

export type Column =
  'id' | 'heat' | 'status' | 'severity' | 'title' | 'files' | 'pulls' | 'updated' | 'map';

const COLUMNS: Readonly<Record<Room, Column[]>> = {
  wide: ['id', 'heat', 'status', 'severity', 'title', 'files', 'pulls', 'updated', 'map'],
  middle: ['id', 'heat', 'status', 'title', 'pulls', 'map'],
  narrow: ['id', 'title', 'map'],
};

/** The columns that fit. What a column gives up stands under the title of the finding. */
export function columnsFor(room: Room): Column[] {
  return COLUMNS[room];
}
