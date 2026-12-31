import { findingNumber, githubNumber } from '../../../core/ids';
import { PullRole, Severity } from '../../../core/models';
import { PlannedRelation } from './creation';
import { names, numbers, parsePlaces } from './finding-model';
import { GivenRating, NewFinding } from './finding-types';

/** The form for a new finding as it is typed. A rating of `null` is none. */
export interface NewFindingText extends GivenRating {
  title: string;
  severity: Severity;
  tags: string;
  files: string;
  problem: string;
  cause: string;
  plan: string;
  verification: string;
  scope_notes: string;
  extra_md: string;
  advice: string;
  crates: string;
  source: string;
  baseline_commit: string;
  issue: string;
  fixes: string;
  waits_for: string;
  found_during: string;
  depends_on: string;
}

/** What is sent for it. What was left empty is left out, so the tracker takes its usual value. */
export function newFinding(text: NewFindingText): NewFinding {
  const prs: Record<number, PullRole> = {};
  // As `cli.py add` does it: a number in both is one that it waits for
  for (const n of numbers(text.fixes, githubNumber).numbers) prs[n] = 'fixes';
  for (const n of numbers(text.waits_for, githubNumber).numbers) prs[n] = 'waits_for';

  const out: NewFinding = {
    title: text.title.trim(),
    severity: text.severity,
    source: text.source.trim() || 'manual',
    tags: names(text.tags.toLowerCase()),
    crates: names(text.crates),
    files: parsePlaces(text.files).places,
  };
  const texts = ['problem', 'cause', 'plan', 'verification', 'scope_notes', 'extra_md'] as const;
  for (const key of texts) if (text[key].trim()) out[key] = text[key];
  for (const key of ['advice', 'baseline_commit'] as const) {
    if (text[key].trim()) out[key] = text[key].trim();
  }
  const issue = githubNumber(text.issue);
  if (issue) out.issue_number = issue;
  if (Object.keys(prs).length) out.prs = prs;
  const ratings = ['impact', 'confidence', 'effort', 'conflict_risk', 'maintainer_signal'] as const;
  for (const key of ratings) {
    const value = text[key];
    if (value !== null) out[key] = value;
  }
  return out;
}

/** The relations that are made once it has a number. */
export function newRelations(text: NewFindingText): PlannedRelation[] {
  const during = numbers(text.found_during, findingNumber).numbers;
  const needs = numbers(text.depends_on, findingNumber).numbers;
  return [
    ...during.map((to) => ({
      from: 'new' as const,
      to,
      kind: 'found_during' as const,
      reason: `Discovered while working on F${to}`,
    })),
    ...needs.map((to) => ({
      from: 'new' as const,
      to,
      kind: 'depends_on' as const,
      reason: `Depends on F${to}`,
    })),
  ];
}
