import { AddressChange } from '../../core/address';
import { CodeIndex } from '../../core/models';
import { toDate } from '../../shared/ago';

// Which commit the page shows, and which one it compares with. The tracker keeps an index of a few.

/** A commit as the page writes it, in the address too. */
export function shortSha(commit: string): string {
  return commit.slice(0, 10);
}

/**
 * The index that a commit of the address means: the full name, the beginning of one, or nothing for
 * the newest. `null` if none that is loaded fits.
 */
export function indexFor(
  indexes: readonly CodeIndex[],
  commit: string | undefined,
): CodeIndex | null {
  if (!commit || commit === 'latest') {
    return indexes.find((one) => one.default) ?? indexes[0] ?? null;
  }
  const asked = commit.toLowerCase();
  return indexes.find((one) => one.commit.startsWith(asked)) ?? null;
}

/** The change of the address that chooses a commit. One does not compare a commit with itself. */
export function toCommit(
  indexes: readonly CodeIndex[],
  id: number,
  since: CodeIndex | null,
): AddressChange {
  const chosen = indexes.find((one) => one.id === id);
  const usual = indexFor(indexes, undefined);
  const change: AddressChange = {
    commit: !chosen || chosen.id === usual?.id ? null : shortSha(chosen.commit),
  };
  return since && since.id === id ? { ...change, since: null } : change;
}

const DAY = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });
const SUBJECT = 60;

/** One commit to choose from: "73563c1eec, 29 Dec 2026, Round the rim". */
export function commitWords({ commit, commit_date, commit_subject }: CodeIndex): string {
  const date = toDate(commit_date);
  const all = commit_subject ?? '';
  const subject = all.length > SUBJECT ? `${all.slice(0, SUBJECT - 1)}…` : all;
  return [shortSha(commit), date ? DAY.format(date) : '', subject].filter(Boolean).join(', ');
}
