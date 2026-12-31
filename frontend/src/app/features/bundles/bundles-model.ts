import { FindingStatus, Severity, isFinished } from '../../core/models';
import { query } from '../../core/paging';

/** A finding with the findings under it, as `GET /api/bundles` gives it. */
export interface BundleNode {
  id: number;
  legacy_id: string | null;
  title: string;
  status: FindingStatus;
  severity: Severity;
  tags: string[];
  heat_score: number;
  pr_number: number | null;
  parent_id: number | null;
  crates: string[];
  file_count: number;
  children: BundleNode[];
}

export interface Member {
  number: number;
  title: string;
  status: FindingStatus;
  severity: Severity;
  heat: number;
  tags: string[];
  pr: number | null;
  files: number;
  /** How far down it stands: 0 for the finding that heads the bundle. */
  depth: number;
}

export interface Bundle {
  head: Member;
  /** Everything under the head, each finding followed by what is under it. */
  under: Member[];
  /** Findings of the bundle, the head counted too. */
  total: number;
  finished: number;
  /** The crates that at least two findings of the bundle name. */
  crates: string[];
}

function toMember(node: BundleNode, depth: number): Member {
  return {
    number: node.id,
    title: node.title,
    status: node.status,
    severity: node.severity,
    heat: node.heat_score,
    tags: node.tags,
    pr: node.pr_number,
    files: node.file_count,
    depth,
  };
}

/** The tracker sends the hottest first. What is finished goes to the end: nothing is to do there. */
function inOrder(nodes: readonly BundleNode[]): BundleNode[] {
  return [
    ...nodes.filter((node) => !isFinished(node.status)),
    ...nodes.filter((node) => isFinished(node.status)),
  ];
}

function walk(
  node: BundleNode,
  depth: number,
  visit: (node: BundleNode, depth: number) => void,
): void {
  visit(node, depth);
  for (const child of inOrder(node.children)) walk(child, depth + 1, visit);
}

export function toBundle(root: BundleNode): Bundle {
  const members: Member[] = [];
  const named = new Map<string, number>();
  walk(root, 0, (node, depth) => {
    members.push(toMember(node, depth));
    for (const crate of node.crates) named.set(crate, (named.get(crate) ?? 0) + 1);
  });
  const [head, ...under] = members;
  return {
    head,
    under,
    total: members.length,
    finished: members.filter((member) => isFinished(member.status)).length,
    crates: [...named]
      .filter(([, times]) => times > 1)
      .map(([crate]) => crate)
      .sort(),
  };
}

/** The bundles, and the findings that are in none. Finished ones only when everything is asked for. */
export function sortOut(
  roots: readonly BundleNode[],
  everything: boolean,
): { bundles: Bundle[]; alone: Member[] } {
  const all = roots.map(toBundle).filter((b) => everything || b.finished < b.total);
  return {
    bundles: all.filter((b) => b.under.length),
    alone: all.filter((b) => !b.under.length).map((b) => b.head),
  };
}

/**
 * What to ask the tracker for. Finished findings are always asked for: without them it could not
 * be said how much of a bundle is done, and what is under a finished head would stand alone.
 */
export function bundlesRequest(withAlone: boolean) {
  return {
    url: '/api/bundles',
    params: query({ include_resolved: true, bundled_only: !withAlone }),
  };
}
