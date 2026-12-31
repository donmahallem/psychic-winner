import { Lead, Meeting } from './leads-model';

/** A lead for the tests, with what a scanner usually gives. */
export function aLead(id: number, over: Partial<Lead> = {}): Lead {
  return {
    id,
    source: 'review',
    status: 'new',
    title: `Lead number ${id}`,
    summary: `Text of lead ${id}`,
    suggested_tags: ['bug'],
    severity: 'low',
    baseline_commit: '812cd4aa24',
    metrics_json: '',
    status_reason: '',
    promoted_finding_id: null,
    files: [aFile('crates/scx-make/src/a.rs', 10, 20)],
    created_at: '2026-12-31T07:13:19',
    updated_at: '2026-12-31T07:13:19',
    ...over,
  };
}

export function aFile(path: string, start: number | null, end: number | null, symbol = '') {
  return {
    id: 1,
    file_path: path,
    crate_name: 'scx-make',
    start_line: start,
    end_line: end,
    symbol,
    note: '',
  };
}

export function aMeeting(lead: number, finding: number): Meeting {
  return {
    file_path: 'crates/scx-make/src/a.rs',
    reason: 'overlapping lines',
    lead: { id: lead, title: `Lead number ${lead}`, source: 'review', lines: 'L10-L20' },
    finding: {
      id: finding,
      legacy_id: null,
      title: `Finding ${finding}`,
      status: 'in_review',
      lines: 'L15',
    },
  };
}
