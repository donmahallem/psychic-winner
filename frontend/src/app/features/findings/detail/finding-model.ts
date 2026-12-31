import { findingNumber } from '../../../core/ids';
import { State, edgePhrase } from '../../../core/look';
import {
  FindingStatus,
  Freshness,
  Heat,
  PullRole,
  RELATION_KINDS,
  Rating,
  RelationOfFinding,
  isFinished,
} from '../../../core/models';
import {
  DepNode,
  EditableFields,
  FilePlace,
  FindingDetail,
  FindingFile,
  FindingPatch,
  GivenRating,
  RankGiven,
} from './finding-types';

/** What the page knows about a finding beyond what it draws: plain functions, tested alone. */

export const issueUrl = (number: number): string =>
  `https://github.com/tangency-labs/scx/issues/${number}`;

/** The name that claims and notes of this page are signed with, as in the pages before it. */
export const ME = 'web';

// ─────────────────────────── what somebody types ───────────────────────────

/** What the address names, as the API takes it. Old names (`bugs-0013`) go through as they are. */
export function refOf(id: string): string {
  return String(findingNumber(id) ?? id.trim());
}

/** Names with commas between them, each once: `bug, perf`. */
export function names(text: string): string[] {
  return [
    ...new Set(
      text
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
}

/** Numbers with commas between them. `wrong` has what is no number, so that it can be said. */
export function numbers(
  text: string,
  read: (text: string) => number | null,
): { numbers: number[]; wrong: string[] } {
  const found = new Set<number>();
  const wrong: string[] = [];
  for (const name of names(text)) {
    const number = read(name);
    if (number === null) wrong.push(name);
    else found.add(number);
  }
  return { numbers: [...found], wrong };
}

export type PlaceOrError = { place: FilePlace; error?: never } | { place?: never; error: string };

/**
 * A place in the code: `crates/x/src/a.rs`, `…:42` or `…:42-60`. What cannot be read is said:
 * the pages before this one left such a file out of the finding without a word.
 */
export function parsePlace(text: string): PlaceOrError {
  const [, path, start, end] =
    /^([^:]+)(?::(\d+)(?:-(\d+))?)?$/.exec(text.trim().replaceAll('\\', '/')) ?? [];
  if (!path) {
    return { error: 'Write it like crates/scx-curve/src/area.rs:42-60, one range at a time' };
  }
  if (path.startsWith('/')) return { error: 'Write the path from the root of the repository' };
  if (path.length > 255) return { error: 'The path is longer than 255 characters' };
  const first = start ? Number(start) : null;
  const last = end ? Number(end) : first;
  if (first === 0 || (first !== null && last !== null && last < first)) {
    return { error: 'The lines count from 1, the first one before the last one' };
  }
  return { place: { file_path: path.trim(), start_line: first, end_line: last } };
}

/** Several places, one on each line. */
export function parsePlaces(text: string): { places: FilePlace[]; error: string } {
  const places: FilePlace[] = [];
  for (const [i, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    const { place, error } = parsePlace(line);
    if (!place) return { places: [], error: `Line ${i + 1}: ${error}` };
    places.push(place);
  }
  return { places, error: '' };
}

export function linesOf(file: FilePlace): string {
  if (file.start_line === null) return '';
  return file.end_line === null || file.end_line === file.start_line
    ? `${file.start_line}`
    : `${file.start_line}-${file.end_line}`;
}

// ─────────────────────────── saving a part ───────────────────────────

type Field = keyof EditableFields;

/** How the tracker keeps a list of names: the order and doubles do not count. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return [...new Set(a)].sort().join('\n') === [...new Set(b)].sort().join('\n');
  }
  return a === b;
}

/** The fields of a draft that are not as they were when it was begun. Only these are sent. */
export function changedFields(base: FindingDetail, draft: FindingPatch): FindingPatch {
  return Object.fromEntries(
    Object.entries(draft).filter(([field, value]) => !same(base[field as Field], value)),
  ) as FindingPatch;
}

/**
 * Fields that would be overwritten: somebody else changed them after the draft was begun, to
 * something other than what the draft says.
 */
export function overwritten(base: FindingDetail, now: FindingDetail, patch: FindingPatch): Field[] {
  return (Object.keys(patch) as Field[]).filter(
    (field) => !same(base[field], now[field]) && !same(now[field], patch[field]),
  );
}

export const FIELD_NAME: Record<Field, string> = {
  title: 'Title',
  advice: 'Advice',
  status: 'State',
  severity: 'Severity',
  tags: 'Tags',
  crates: 'Crates',
  issue_number: 'Issue',
  source: 'Source',
  upstream_crate: 'Upstream crate',
  baseline_commit: 'Written against commit',
  last_verified_commit: 'Checked against commit',
  landed_commit: 'Commit on main',
  status_reason: 'Reason for the state',
  remaining: 'What is left',
  problem: 'Problem',
  cause: 'Cause',
  plan: 'Plan',
  verification: 'Verification',
  scope_notes: 'Scope notes',
  extra_md: 'Further text',
};

// ─────────────────────────── the texts of a finding ───────────────────────────

export type TextField =
  | 'problem'
  | 'cause'
  | 'plan'
  | 'verification'
  | 'scope_notes'
  | 'extra_md'
  | 'status_reason'
  | 'remaining';

/** What each text is for, said where it is written. */
export const TEXT_HINT: Record<TextField, string> = {
  problem: 'What goes wrong, where, and with which input',
  cause: 'Why it happens',
  plan: 'What to change',
  verification: 'Which test or measurement shows that it is right',
  scope_notes: 'What it does not cover, and what was not checked',
  extra_md: 'Evidence, exact places, verdicts',
  status_reason: "Why it is blocked, done or won't be fixed",
  remaining: 'What is still missing after the part that is on main or in a pull request',
};

/** These always have a place on the page, also when nothing is written there yet. */
const ALWAYS: readonly TextField[] = ['problem', 'cause', 'plan', 'verification'];
const ORDER: readonly TextField[] = [
  'status_reason',
  'remaining',
  ...ALWAYS,
  'scope_notes',
  'extra_md',
];

/** The texts that are shown, and those that can be added. `begun` are being written now. */
export function textsOf(
  finding: FindingDetail,
  begun: ReadonlySet<TextField>,
): { shown: TextField[]; more: TextField[] } {
  const has = (field: TextField): boolean =>
    ALWAYS.includes(field) || !!finding[field].trim() || begun.has(field);
  return { shown: ORDER.filter(has), more: ORDER.filter((field) => !has(field)) };
}

// ─────────────────────────── changing the state ───────────────────────────

export interface StateQuestion {
  field: 'status_reason' | 'remaining';
  title: string;
  text: string;
  label: string;
  value: string;
  required: boolean;
}

/** The words of the action, for its button and for the message after it. */
export const STATE_ACTION: Record<FindingStatus, { button: string; done: (id: number) => string }> =
  {
    open: { button: 'Set to open', done: (id) => `Set F${id} to open` },
    in_review: { button: 'Set to in review', done: (id) => `Set F${id} to in review` },
    partial: { button: 'Set to partly done', done: (id) => `Set F${id} to partly done` },
    blocked: { button: 'Set to blocked', done: (id) => `Set F${id} to blocked` },
    done: { button: 'Close as done', done: (id) => `Closed F${id} as done` },
    wontfix: { button: "Close as won't fix", done: (id) => `Closed F${id} as won't fix` },
  };

/**
 * What has to be said before a finding goes into a state, or `null` when nothing has. These are
 * the rules of `_check_status` in `app/main.py`, and that a partly done one says what is left.
 */
export function stateQuestion(finding: FindingDetail, to: FindingStatus): StateQuestion | null {
  const id = `F${finding.id}`;
  const replaces = finding.status_reason ? ` It replaces: "${finding.status_reason}"` : '';
  switch (to) {
    case 'partial':
      return {
        field: 'remaining',
        title: `Set ${id} to partly done`,
        text: 'Part of it is on main or in a pull request.',
        label: 'What is left',
        value: finding.remaining,
        required: true,
      };
    case 'blocked':
      return {
        field: 'status_reason',
        title: `Set ${id} to blocked`,
        text: `Somebody who finds it later has to see what it needs.${replaces}`,
        label: 'Why it is blocked',
        value: '',
        required: true,
      };
    case 'wontfix':
      return {
        field: 'status_reason',
        title: `Close ${id} as won't fix`,
        text: `For example that it was tested and no fault was found.${replaces}`,
        label: "Why it won't be fixed",
        value: '',
        required: true,
      };
    case 'done':
      return {
        field: 'status_reason',
        title: `Close ${id} as done`,
        text: finding.landed_commit
          ? `It is on main as ${shortCommit(finding.landed_commit)}. A reason is not needed.`
          : 'If a commit on main fixed it, use "Land with a commit" instead. Without one, say why it is done.',
        label: 'Why it is done',
        value: '',
        required: !finding.landed_commit,
      };
    default:
      return null;
  }
}

/** What is sent for a new state. Like `land`, closing as done takes away what was left. */
export function statePatch(
  finding: FindingDetail,
  to: FindingStatus,
  answer: string | null,
): FindingPatch {
  const patch: FindingPatch = { status: to };
  const question = stateQuestion(finding, to);
  if (question && answer) patch[question.field] = answer;
  if (to === 'done' && finding.remaining) patch.remaining = '';
  return patch;
}

/** The commit that a pull request of this finding landed with, to begin the form with. */
export function commitToLand(finding: FindingDetail): string {
  return (
    finding.landed_commit ||
    (finding.prs.find((pr) => pr.role === 'fixes' && pr.landed_commit)?.landed_commit ?? '')
  );
}

/** The commit as it is sent, or `null` when it is none. */
export function commitOf(text: string): string | null {
  const commit = text.trim().toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(commit) ? commit : null;
}

/**
 * The same on the command line. What is left stands in single quotes, in which neither Bash nor
 * PowerShell reads anything into the text, so none may be in it.
 */
export function landCommand(id: number, commit: string, remaining: string): string {
  const left = remaining
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/['‘’‚‛]/g, '´');
  const command = `python cli.py land ${id} ${commitOf(commit) ?? 'COMMIT'}`;
  return left ? `${command} --left '${left}'` : command;
}

export const shortCommit = (commit: string): string => commit.slice(0, 10);

// ─────────────────────────── what is shown ───────────────────────────

/** Whether a file is as it was. The words say it, the colour only repeats it. */
const FILE_STATE: Record<Freshness, { state: State; words: string }> = {
  fresh: { state: 'done', words: 'as it was' },
  // The tracker does not tell the two apart
  changed: { state: 'partial', words: 'changed or gone since the check' },
  // Nothing was noted, as for a file that was gone when it was checked, or there is no repository
  unknown: { state: 'plain', words: 'could not be compared' },
};

export function fileState(file: FindingFile): { state: State; words: string } {
  return FILE_STATE[file.freshness] ?? FILE_STATE.unknown;
}

/** The line above the files: how many are as they were, and why that cannot be said of some. */
export function freshnessWords(finding: FindingDetail): string {
  const all = finding.files.length;
  if (!all) return 'It names no file.';
  const count = (freshness: Freshness): number =>
    finding.files.filter((file) => file.freshness === freshness).length;
  // One file may stand there with several places
  const some = (number: number): string => `${number} of ${all} places`;
  const at = finding.last_verified_commit;
  const check = `the last check${at ? ` (${shortCommit(at)})` : ''}`;

  const [changed, unknown] = [count('changed'), count('unknown')];
  if (!changed && !unknown) {
    return all === 1
      ? `The file is as it was at ${check}.`
      : `The files are as they were at ${check}.`;
  }
  const words: string[] = [];
  if (changed) {
    const what =
      all === 1
        ? 'The file changed or is gone'
        : `${some(changed)} ${changed === 1 ? 'is' : 'are'} in files that changed or are gone`;
    words.push(`${what} since ${check}.`);
  }
  if (unknown) {
    words.push(
      `${all === 1 ? 'The file' : some(unknown)} could not be compared: nothing was noted at the last check, or the file was gone by then.`,
    );
  }
  return words.join(' ');
}

export const ROLE_WORDS: Record<PullRole, string> = {
  fixes: 'Fixes it',
  waits_for: 'It waits for',
  related: 'Related',
};

export function relationWords(relation: Pick<RelationOfFinding, 'kind' | 'direction'>): string {
  return edgePhrase(relation.kind, relation.direction === 'outgoing' ? 'out' : 'in');
}

/** The relations under the words for them, in the order of `RELATION_KINDS`. */
export function relationGroups(
  relations: readonly RelationOfFinding[],
): { words: string; relations: RelationOfFinding[] }[] {
  const groups = new Map<string, RelationOfFinding[]>();
  for (const kind of RELATION_KINDS) {
    for (const direction of ['outgoing', 'incoming'] as const) {
      const some = relations.filter((r) => r.kind === kind && r.direction === direction);
      if (!some.length) continue;
      const words = relationWords({ kind, direction });
      groups.set(words, [...(groups.get(words) ?? []), ...some]);
    }
  }
  return [...groups].map(([words, some]) => ({ words, relations: some }));
}

/** What can be said of a finding in a tree beside its state. */
export function readiness(node: DepNode): string {
  if (isFinished(node.status)) return '';
  if (node.ready_now) return 'can start now';
  return node.status === 'blocked' ? '' : 'has to wait';
}

// ─────────────────────────── the ranking ───────────────────────────

export interface RatingField {
  key: keyof Rating;
  name: string;
  hint: string;
  least: number;
}

export const RATING_FIELDS: readonly RatingField[] = [
  { key: 'impact', name: 'Impact', hint: '5 is the worst fault', least: 1 },
  { key: 'confidence', name: 'Confidence', hint: '5 is shown to be so', least: 1 },
  { key: 'effort', name: 'Effort', hint: '1 is the least work', least: 1 },
  { key: 'conflict_risk', name: 'Conflict risk', hint: '1 is out of the way', least: 1 },
  { key: 'maintainer_signal', name: 'Maintainer signal', hint: '0 is none', least: 0 },
];

export const ratingValues = (field: RatingField): number[] =>
  Array.from({ length: 6 - field.least }, (_, i) => field.least + i);

/** The values that somebody gave. The heat has a number for each, also for those nobody gave. */
export function givenRating({ heat, rank_given }: FindingDetail): GivenRating {
  const value = (key: keyof Rating): number | null => (rank_given[key] ? heat[key] : null);
  return {
    impact: value('impact'),
    confidence: value('confidence'),
    effort: value('effort'),
    conflict_risk: value('conflict_risk'),
    maintainer_signal: value('maintainer_signal'),
  };
}

const isRated = (given: RankGiven): boolean => RATING_FIELDS.some(({ key }) => given[key]);

/** The given values in one line, such as "impact 5, effort 1". Empty when nobody gave any. */
export function ratingWords(finding: FindingDetail): string {
  const given = givenRating(finding);
  return RATING_FIELDS.filter(({ key }) => given[key] !== null)
    .map(({ key, name }) => `${name.toLowerCase()} ${given[key]}`)
    .join(', ');
}

/** What the heat rests on where nobody rated the finding. Empty when each value was given. */
export function heatBasis(given: RankGiven): string {
  if (!isRated(given)) return 'Nobody rated it: this rests on the severity alone.';
  if (RATING_FIELDS.every(({ key }) => given[key])) return '';
  return given.impact
    ? 'Where no value was given, a usual one counts.'
    : 'Where no value was given, a usual one counts, and for the impact the severity.';
}

/** Where the heat comes from: the same sum as `_compute_heat` in `app/main.py`. */
export function heatParts(
  heat: Heat,
  given: RankGiven,
): { name: string; value: string; points: number }[] {
  const points: Record<keyof Rating, number> = {
    impact: heat.impact * 6,
    confidence: heat.confidence * 4,
    effort: (6 - heat.effort) * 4,
    conflict_risk: (6 - heat.conflict_risk) * 3,
    maintainer_signal: heat.maintainer_signal * 3,
  };
  const parts = RATING_FIELDS.map(({ key, name }) => ({
    name,
    value: given[key] ? `${heat[key]} of 5` : 'not given',
    points: points[key],
  }));
  if (heat.unblocks_count) {
    parts.push({
      name: 'Findings that need it',
      value: `${heat.unblocks_count}`,
      points: Math.min(heat.unblocks_count * 4, 12),
    });
  }
  if (heat.blocked) parts.push({ name: 'Has to wait', value: '', points: -25 });
  if (heat.overlaps_in_review || heat.clashes_with_open_pr) {
    parts.push({ name: 'Others work on its files', value: '', points: -5 });
  }
  return parts;
}

/**
 * The values that were changed, and only those. The two editors before sent all five each
 * time, which fixed the impact at what the severity gave on that day. `null` is never sent:
 * ranking takes no value back.
 */
export function changedRating(base: GivenRating, draft: GivenRating): Partial<Rating> {
  const changed: Partial<Rating> = {};
  for (const { key } of RATING_FIELDS) {
    const value = draft[key];
    if (value !== null && value !== base[key]) changed[key] = value;
  }
  return changed;
}
