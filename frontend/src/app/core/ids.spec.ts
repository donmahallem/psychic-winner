import { findingNumber, githubNumber } from './ids';

describe('ids', () => {
  it('reads the number of a finding as people write it', () => {
    for (const text of ['F119', 'f119', '119', '#119', ' F0119 ']) {
      expect(findingNumber(text)).toBe(119);
    }
    for (const text of ['', 'F', '0', 'F0', 'L-119', 'F119 F120', 'sweep']) {
      expect(findingNumber(text)).toBeNull();
    }
  });

  it('reads the number of a pull request', () => {
    expect(githubNumber('#2407')).toBe(2407);
    expect(githubNumber('2407')).toBe(2407);
    expect(githubNumber('F2407')).toBeNull();
  });
});
