import { edgePhrase, findingWords } from '../../../core/look';
import { EdgeKind, FindingStatus } from '../../../core/models';
import { FIELD_NAME, RATING_FIELDS, shortCommit } from './finding-model';
import { FindingEvent } from './finding-types';

/** An event of the history as a person would tell it. `more` is the reason, or what is left. */
export interface Told {
  text: string;
  more: string;
}

type Happened = Pick<FindingEvent, 'event_type' | 'summary' | 'author' | 'detail'>;

/** The tracker cuts a summary here (`FindingEvent` in `app/models.py`). */
const LONGEST = 255;

/** The fields that a change can name and that have no form of their own on the page. */
const OTHER_NAME: Record<string, string> = {
  parent_id: 'bundle',
  ...Object.fromEntries(RATING_FIELDS.map(({ key, name }) => [key, name.toLowerCase()])),
};

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const small = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
const status = (name = ''): string => findingWords(name as FindingStatus);

function nameOf(field: string): string {
  const name = (FIELD_NAME as Record<string, string | undefined>)[field] ?? OTHER_NAME[field];
  return small(name ?? field.replaceAll('_', ' '));
}

/** "a", "a and b", "a, b and c" */
function list(names: readonly string[]): string {
  return names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

/** What stands in the brackets at the end of a summary, which may be cut off before the last. */
function bracket(text: string | undefined): string {
  if (!text) return '';
  return text.endsWith(')') ? text.slice(0, -1) : `${text}…`;
}

function pull(summary: string): string | null {
  const [, removed] = /^PR #(\d+) removed$/.exec(summary) ?? [];
  if (removed) return `Unlinked #${removed}`;
  const [, number, role] = /^PR #(\d+): (\w+)$/.exec(summary) ?? [];
  if (!number) return null;
  switch (role) {
    case 'fixes':
      return `Linked #${number}, which fixes it`;
    case 'waits_for':
      return `Linked #${number}, which it waits for`;
    default:
      return `Linked #${number}, which is related`;
  }
}

function change(part: string): string | null {
  const [, field, before, after] =
    /^(status|severity|issue_number): (\S+) -> (\S+)$/.exec(part) ?? [];
  switch (field) {
    case 'status':
      return `State changed from ${status(before)} to ${status(after)}`;
    case 'severity':
      return `Severity changed from ${before} to ${after}`;
    case 'issue_number':
      if (before === 'None') return `Issue #${after} was named`;
      return after === 'None'
        ? `Issue #${before} was taken away`
        : `Issue changed from #${before} to #${after}`;
    default:
      return pull(part);
  }
}

/** `status: open -> blocked, status_reason, plan` */
function changes(summary: string): string {
  const said: string[] = [];
  const fields: string[] = [];
  for (const part of summary.split(', ')) {
    const words = change(part);
    if (words) said.push(words);
    else fields.push(nameOf(part));
  }
  if (fields.length) said.push(`${capital(list(fields))} changed`);
  return said.join('. ');
}

/** `impact=5, effort=1 (a reason)`, or the reason alone */
function ranking(summary: string): Told {
  const [, values, reason] = /^(\w+=\d+(?:, \w+=\d+)*)(?: \((.*))?$/s.exec(summary) ?? [];
  if (!values) {
    return {
      text: 'The reason for the ranking was given',
      more: summary.length < LONGEST ? summary : `${summary}…`,
    };
  }
  const rated = values.split(', ').map((value) => {
    const [field, points] = value.split('=');
    return `${nameOf(field)} ${points}`;
  });
  return { text: `Rated ${list(rated)}`, more: bracket(reason) };
}

function relation(summary: string): Told | null {
  const [, kind, to, reason] = /^(\w+) -> #(\d+)(?: \((.*))?$/s.exec(summary) ?? [];
  if (!kind) return null;
  const words = edgePhrase(kind as EdgeKind, 'out').toLowerCase();
  return { text: `Relation added: ${words} F${to}`, more: bracket(reason) };
}

/** The sentence for an event, or `null` where its summary is not written as expected. */
function sentence({ event_type, summary, author }: Happened): string | Told | null {
  switch (event_type) {
    case 'created': {
      const [, state, severity] = /^Created \((\w+), (\w+)\)$/.exec(summary) ?? [];
      return state ? `Created as ${status(state)}, with the severity ${severity}` : null;
    }
    case 'updated':
      return changes(summary);
    case 'pr':
      return pull(summary);
    case 'claim':
      if (summary === 'Claimed') return `${author || 'Somebody'} claimed it`;
      return summary === 'Released' ? `${author || 'Somebody'} released it` : null;
    case 'ranked':
      return ranking(summary);
    case 'landed': {
      const [, commit, state] = /^On main as (\w+), (\w+)$/.exec(summary) ?? [];
      if (!commit) return null;
      return state === 'partial'
        ? `A part of it landed on main as ${commit}`
        : `Landed on main as ${commit}`;
    }
    case 'verified': {
      const [, commit] = /^Checked against (\w+) \(\d+ locations\)$/.exec(summary) ?? [];
      return commit ? `Checked against the code at ${shortCommit(commit)}` : null;
    }
    case 'relation':
      return relation(summary);
    case 'bundled': {
      const parts = summary.match(/#\d+/g)?.map((name) => name.replace('#', 'F'));
      return parts ? `Took ${list(parts)} into its bundle` : null;
    }
    case 'unbundled': {
      const [, parent] = /#(\d+)$/.exec(summary) ?? [];
      return parent ? `Taken out of the bundle of F${parent}` : null;
    }
    case 'folded': {
      const [, lead, source] = /^Folded lead (L-\d+) \((.+)\)$/.exec(summary) ?? [];
      return lead ? `Took in the lead ${lead} from ${source}` : null;
    }
    case 'migrated': {
      const [, old] = /\((.+) -> #\d+\)$/.exec(summary) ?? [];
      return old ? `Moved here from the old database, where it was ${old}` : null;
    }
    default:
      return null;
  }
}

/** The line of the history for an event. What it does not know, it shows as the tracker wrote it. */
export function tell(event: Happened): Told {
  const { event_type, summary, author, detail } = event;
  const found = sentence(event) ?? (summary || capital(event_type.replaceAll('_', ' ')));
  const told = typeof found === 'string' ? { text: found, more: '' } : found;
  const left = event_type === 'landed' && detail ? `Left: ${detail}` : detail;
  // Who claimed it stands in the sentence
  const by = author && event_type !== 'claim' ? `by ${author}` : '';
  return { text: told.text, more: [told.more, left, by].filter(Boolean).join(', ') };
}
