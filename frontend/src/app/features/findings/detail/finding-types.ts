import {
  FindingStatus,
  Freshness,
  Heat,
  LeadStatus,
  PullOfFinding,
  PullRole,
  Rating,
  RelationOfFinding,
  Severity,
} from '../../../core/models';

/** One finding and its dependency tree, as `app/main.py` and `app/schemas.py` write them. */

/** A place in the code, as it is sent. */
export interface FilePlace {
  file_path: string;
  start_line: number | null;
  end_line: number | null;
}

export interface FindingFile extends FilePlace {
  id: number;
  crate_name: string;
  symbol: string;
  note: string;
  /**
   * Against what was noted when the finding was last checked. One that is gone since then has
   * changed; one that was gone already is `unknown`.
   */
  freshness: Freshness;
}

export interface FindingOverlap {
  other_id: number;
  other_title: string;
  other_status: FindingStatus;
  file_path: string;
  line_overlap: boolean;
  my_lines: string;
  other_lines: string;
}

export interface FindingEvent {
  id: number;
  event_type: string;
  summary: string;
  author: string;
  detail: string;
  created_at: string;
}

export interface FindingChild {
  id: number;
  title: string;
  status: FindingStatus;
  severity: Severity;
  heat_score: number;
}

export interface SourceLead {
  id: number;
  title: string;
  summary: string;
  source: string;
  status: LeadStatus;
}

/** Which values of the ranking somebody gave. The others the tracker fills in for the heat. */
export type RankGiven = Record<keyof Rating, boolean>;

/** The ranking as somebody gave it: `null` where nobody did. */
export type GivenRating = Record<keyof Rating, number | null>;

/** The fields that `PATCH /api/findings/{ref}` takes and that this page changes. */
export interface EditableFields {
  title: string;
  advice: string;
  status: FindingStatus;
  severity: Severity;
  tags: string[];
  crates: string[];
  issue_number: number | null;
  source: string;
  upstream_crate: string;
  baseline_commit: string;
  last_verified_commit: string;
  landed_commit: string;
  status_reason: string;
  remaining: string;
  problem: string;
  cause: string;
  plan: string;
  verification: string;
  scope_notes: string;
  extra_md: string;
}

export type FindingPatch = Partial<EditableFields>;

export interface FindingDetail extends EditableFields {
  id: number;
  legacy_id: string | null;
  revision: number;
  pr_note: string;
  prs: PullOfFinding[];
  claimed_by: string;
  claimed_at: string | null;
  freshness: Freshness;
  changed_files: string[];
  parent_id: number | null;
  blocked_by: number[];
  waits_for_prs: number[];
  clashing_prs: number[];
  heat_score: number;
  heat: Heat;
  rank_given: RankGiven;
  notes_md: string;
  source_md_file: string;
  created_at: string;
  updated_at: string;
  children: FindingChild[];
  source_leads: SourceLead[];
  files: FindingFile[];
  relations: RelationOfFinding[];
  overlaps: FindingOverlap[];
  events: FindingEvent[];
}

export interface DepNode {
  id: number;
  title: string;
  status: FindingStatus;
  severity: Severity;
  heat_score: number;
  blocked: boolean;
  /** Unfinished, and nothing it needs is missing. */
  ready_now: boolean;
  prs: { number: number; role: PullRole; state: string; landed: boolean; note: string }[];
  waits_for_prs: number[];
  relation_id: number | null;
  reason: string;
}

export interface DepTreeNode extends DepNode {
  /** It stands further up in the tree already, with what is below it. */
  already_shown: boolean;
  children: DepTreeNode[];
}

export interface Deps {
  root: DepNode;
  progress: {
    total_prereqs: number;
    done_prereqs: number;
    open_prereqs: number;
    ready_now_ids: number[];
  };
  prerequisites: DepTreeNode[];
  dependents: DepTreeNode[];
  execution_order: DepNode[];
}

/** What `POST /api/findings` takes. Fields that are left out get their usual value there. */
export interface NewFinding extends Partial<Rating> {
  title: string;
  severity: Severity;
  source: string;
  tags: string[];
  crates: string[];
  files: FilePlace[];
  advice?: string;
  baseline_commit?: string;
  issue_number?: number | null;
  prs?: Record<number, PullRole>;
  problem?: string;
  cause?: string;
  plan?: string;
  verification?: string;
  scope_notes?: string;
  extra_md?: string;
}
