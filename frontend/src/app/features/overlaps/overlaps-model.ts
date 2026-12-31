import { FindingStatus } from '../../core/models';
import { query } from '../../core/paging';

/** A finding on a file, as `GET /api/overlaps` gives it. */
export interface OverlapFinding {
  id: number;
  legacy_id: string | null;
  title: string;
  status: FindingStatus;
  pr_number: number | null;
  /** "L10394-L10410, L5359-L5393", with "whole file" for a place without lines. */
  lines: string;
}

export interface OverlapGroup {
  file_path: string;
  crate_name: string;
  finding_count: number;
  /** Two findings name lines that meet. */
  line_overlap: boolean;
  findings: OverlapFinding[];
}

export interface Span {
  text: string;
  /** `null` for the whole file. */
  from: number | null;
  to: number | null;
}

/** A span with its place on the strip that stands for the file, in per cent. */
export interface Place extends Span {
  /** Another finding names some of the same lines. */
  meets: boolean;
  start: number;
  width: number;
}

export interface FindingOnFile {
  number: number;
  title: string;
  status: FindingStatus;
  pr: number | null;
  places: Place[];
  /** The findings that name some of the same lines. */
  meets: string[];
}

export interface ContestedFile {
  path: string;
  folder: string;
  name: string;
  crate: string;
  meets: boolean;
  /** The lines that the strips run from and to; `null` when no finding names lines. */
  range: { from: number; to: number } | null;
  findings: FindingOnFile[];
}

export function spansOf(lines: string): Span[] {
  return lines
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part)
    .map((text) => {
      const found = /^L(\d+)(?:-L(\d+))?$/.exec(text);
      if (!found) return { text, from: null, to: null };
      const from = Number(found[1]);
      return { text, from, to: found[2] ? Number(found[2]) : from };
    });
}

/** The rule of the tracker: a place without lines meets nothing. */
export function meet(a: Span, b: Span): boolean {
  if (a.from === null || a.to === null || b.from === null || b.to === null) return false;
  return a.from <= b.to && b.from <= a.to;
}

export function toFile(group: OverlapGroup): ContestedFile {
  const cut = group.file_path.lastIndexOf('/') + 1;
  const read = group.findings.map((finding) => ({ finding, spans: spansOf(finding.lines) }));
  const ends = read
    .flatMap(({ spans }) => spans.flatMap((s) => [s.from, s.to]))
    .filter((line) => line !== null);
  const range = ends.length ? { from: Math.min(...ends), to: Math.max(...ends) } : null;
  const length = range ? range.to - range.from + 1 : 1;

  const findings = read.map(({ finding, spans }) => {
    const others = read.filter((other) => other.finding.id !== finding.id);
    return {
      number: finding.id,
      title: finding.title,
      status: finding.status,
      pr: finding.pr_number,
      places: spans.map((span) => ({
        ...span,
        meets: others.some((other) => other.spans.some((s) => meet(span, s))),
        start: range && span.from !== null ? ((span.from - range.from) / length) * 100 : 0,
        width:
          span.from !== null && span.to !== null
            ? (Math.max(span.to - span.from + 1, 1) / length) * 100
            : 100,
      })),
      meets: others
        .filter((other) => other.spans.some((s) => spans.some((span) => meet(span, s))))
        .map((other) => `F${other.finding.id}`),
    };
  });

  return {
    path: group.file_path,
    folder: group.file_path.slice(0, cut),
    name: group.file_path.slice(cut),
    crate: group.crate_name,
    meets: group.line_overlap,
    range,
    findings,
  };
}

export interface FileChoice {
  crate?: string;
  /** A part of the path. */
  file?: string;
  /** Only files where lines meet. */
  meeting?: boolean;
}

export function choose(files: readonly ContestedFile[], choice: FileChoice): ContestedFile[] {
  const part = choice.file?.trim().toLowerCase() ?? '';
  return files.filter(
    (file) =>
      (!choice.crate || file.crate === choice.crate) &&
      (!choice.meeting || file.meets) &&
      file.path.toLowerCase().includes(part),
  );
}

/** The crates to choose from. One that the address names stays, also when it has no file now. */
export function cratesOf(files: readonly ContestedFile[], chosen = ''): string[] {
  return [...new Set([chosen, ...files.map((file) => file.crate)])].filter((c) => c).sort();
}

/** What to ask the tracker for. It leaves finished findings out unless it is told `false`. */
export function overlapsRequest(everything: boolean) {
  return { url: '/api/overlaps', params: query({ active_only: !everything }) };
}
