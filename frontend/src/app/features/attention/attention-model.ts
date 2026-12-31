import { AttentionKind, AttentionRow, FindingStatus, Pull } from '../../core/models';

/** What has to be done; `other` for a kind that the tracker may report one day. */
export type Task = AttentionKind | 'other';

export interface FindingItem {
  number: number;
  status: FindingStatus;
  title: string;
  legacyId: string;
  /** What can only be done from the command line. */
  command: string;
}

/** One thing to do. */
export interface Item {
  key: string;
  task: Task;
  rank: number;
  /** The pull request it is about. */
  number: number | null;
  /** What the tracker knows of the pull request, if it could be read. */
  pull: Pull | null;
  /** What is expected. */
  sentence: string;
  /** What a maintainer wrote. */
  quote: string;
  /** When its pull request was marked as seen, if nothing changed there since. */
  seenAt: string | null;
  findings: FindingItem[];
}

export interface Group {
  task: Task;
  title: string;
  note: string;
  items: Item[];
}

/** The tasks, the most pressing first, for as far as the rank of the tracker leaves it open. */
const TASKS: readonly { task: Task; title: string; note?: string }[] = [
  { task: 'ci', title: 'CI is failing' },
  { task: 'review', title: 'Reviews to answer' },
  {
    task: 'landed',
    title: 'Landed, finding still open',
    note: 'A fix on main does not mean that the finding is done. Read what the commit covers, then run the command. If something is left, add --left "what is missing": the finding is then partly done.',
  },
  { task: 'closed', title: 'Closed without landing' },
  { task: 'can_start', title: 'Can start now' },
  { task: 'waits_for_closed', title: 'Waits for a closed pull request' },
  { task: 'maintainer_wrote', title: 'A maintainer wrote' },
  { task: 'no_pr', title: 'In review without a pull request' },
  { task: 'claim_ran_out', title: 'Claims that ran out' },
  { task: 'other', title: 'Also reported' },
];

function taskOf(kind: string): Task {
  return TASKS.find(({ task }) => task === kind)?.task ?? 'other';
}

/** The commit in a detail, short, or empty: a merged pull request may have none on record. */
export function commitOf(detail: string): string {
  return /^[0-9a-f]{7,64}$/.test(detail) ? detail.slice(0, 10) : '';
}

export function sentenceOf(row: AttentionRow): string {
  const commit = commitOf(row.detail);
  const onMain = commit ? `on main as ${commit}` : 'on main';
  const task = taskOf(row.kind);
  switch (task) {
    case 'ci':
      return 'CI failed. Find the check that fails and push a fix.';
    case 'review': {
      const n = Number.parseInt(row.what, 10);
      return n === 1
        ? 'One review thread is open: answer it.'
        : `${n || 'Some'} review threads are open: answer them.`;
    }
    case 'landed':
      return commit
        ? `The fix is ${onMain}. Check that it covers the whole finding, then land the finding.`
        : 'The fix is on main, but its commit is not on record. Find it, check that it covers the whole finding, then land the finding with it in place of COMMIT.';
    case 'closed':
      return 'It was closed, and no commit of it was found on main. Find out why, then open a new one or change the finding.';
    case 'can_start':
      return `What the finding waited for is ${onMain}. Claim the finding and start.`;
    case 'waits_for_closed':
      return 'It was closed, and no commit of it was found on main. Decide whether the finding still has to wait.';
    case 'maintainer_wrote':
      return 'Read what the maintainer wrote, and answer on GitHub if it asks for something.';
    case 'no_pr':
      return 'Link the pull request that fixes it, with its number in place of NUMBER, or set the finding back to open.';
    case 'claim_ran_out': {
      // Only the text says whose claim it was
      const by = /^the claim of (.*) ran out/.exec(row.what)?.[1];
      return `The claim${by ? ` of ${by}` : ''} ran out. Whoever works on it claims it again, otherwise release it.`;
    }
    case 'other':
      return row.what.charAt(0).toUpperCase() + row.what.slice(1);
  }
}

export function commandOf(row: AttentionRow): string {
  const id = `F${row.finding_id}`;
  switch (row.kind) {
    case 'landed':
      return `python cli.py land ${id} ${commitOf(row.detail) || 'COMMIT'}`;
    case 'can_start':
      return `python cli.py claim ${id}`;
    case 'no_pr':
      return `python cli.py link-pr ${id} fixes NUMBER`;
    case 'claim_ran_out':
      return `python cli.py release ${id}`;
    default:
      return '';
  }
}

/**
 * The rows of the tracker as things to do. A pull request that concerns several findings in the
 * same way is one thing, so what makes an item is the pull request, or the finding where there
 * is none, together with `what`. The number beside the tab is counted by the same rule:
 * `things_counted` in `app/workflow.py`.
 */
export function itemsOf(rows: readonly AttentionRow[], linked: readonly Pull[]): Item[] {
  const pulls = new Map(linked.map((pull) => [pull.number, pull]));
  const items = new Map<string, Item>();
  for (const row of rows) {
    const number = row.pr_number;
    const key = `${number == null ? `F${row.finding_id}` : `PR${number}`} ${row.what}`;
    let item = items.get(key);
    if (!item) {
      const task = taskOf(row.kind);
      item = {
        key,
        task,
        rank: row.rank,
        number,
        pull: (number == null ? null : pulls.get(number)) ?? null,
        sentence: sentenceOf(row),
        // Where something landed the detail is a commit, which the sentence names
        quote: task === 'landed' || task === 'can_start' ? '' : row.detail.trim(),
        seenAt: row.seen_at ?? null,
        findings: [],
      };
      items.set(key, item);
    }
    item.findings.push({
      number: row.finding_id,
      status: row.status,
      title: row.title,
      legacyId: row.legacy_id ?? '',
      command: commandOf(row),
    });
  }
  return [...items.values()];
}

/** The items by what has to be done, the most pressing group first. */
export function groupsOf(items: readonly Item[]): Group[] {
  return TASKS.map(({ task, title, note = '' }) => ({
    task,
    title,
    note,
    items: items.filter((item) => item.task === task),
  }))
    .filter((group) => group.items.length > 0)
    .sort((a, b) => rankOf(a) - rankOf(b));
}

function rankOf(group: Group): number {
  return Math.min(...group.items.map((item) => item.rank));
}

const LONG = 320;

/** The start of a long text, cut between two words. */
export function excerpt(text: string): string {
  if (text.length <= LONG) return text;
  const cut = text.slice(0, LONG);
  const space = cut.search(/\s\S*$/);
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()} …`;
}
