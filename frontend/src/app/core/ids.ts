/** The number of a finding as people write it: `F119`, `119` or `#119`. */
export function findingNumber(text: string): number | null {
  const digits = /^\s*[Ff#]?0*([1-9]\d*)\s*$/.exec(text)?.[1];
  return digits ? Number(digits) : null;
}

/** The number of a pull request or an issue: `2407` or `#2407`. */
export function githubNumber(text: string): number | null {
  const digits = /^\s*#?0*([1-9]\d*)\s*$/.exec(text)?.[1];
  return digits ? Number(digits) : null;
}
