import { FindingSummary, PullOfFinding } from '../../../core/models';

/** A pull request of a finding, for the specs of the list. */
export function samplePull(over: Partial<PullOfFinding> = {}): PullOfFinding {
  return {
    number: 2407,
    role: 'fixes',
    note: '',
    title: 'The search ends at neighbouring numbers',
    state: 'OPEN',
    ci: 'pass',
    unresolved: 0,
    landed_commit: '',
    landed: false,
    url: 'https://github.com/tangency-labs/scx/pull/2407',
    ...over,
  };
}

/** A finding as the list of the tracker answers it, for the specs of the list. */
export function sampleFinding(over: Partial<FindingSummary> = {}): FindingSummary {
  return {
    id: 119,
    legacy_id: null,
    title: 'trace_drop can loop forever',
    status: 'in_review',
    severity: 'medium',
    tags: ['bug'],
    advice: '',
    baseline_commit: 'cafe8b1dce',
    last_verified_commit: 'cafe8b1dce',
    source: 'manual',
    upstream_crate: '',
    pr_number: null,
    pr_url: '',
    pr_state: '',
    pr_ci: '',
    pr_note: '',
    prs: [],
    issue_number: null,
    status_reason: '',
    remaining: '',
    landed_commit: '',
    claimed_by: '',
    claimed_at: null,
    revision: 1,
    freshness: 'unknown',
    changed_files: [],
    crates: ['scx-surface'],
    file_count: 1,
    parent_id: null,
    child_count: 0,
    blocked_by: [],
    waits_for_prs: [],
    clashing_prs: [],
    heat_score: 84.6,
    heat: {
      score: 84.6,
      impact: 5,
      confidence: 5,
      effort: 1,
      conflict_risk: 1,
      maintainer_signal: 0,
      unblocks_count: 0,
      blocked: false,
      overlaps_in_review: false,
      clashes_with_open_pr: false,
    },
    updated_at: '2026-12-29T08:40:13',
    ...over,
  };
}
