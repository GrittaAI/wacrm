import { describe, expect, it } from 'vitest';
import { generateCheckinToken, hashCheckinToken, isWellFormedToken } from './token';

describe('check-in tokens', () => {
  it('makes unguessable, well-formed tokens', () => {
    const a = generateCheckinToken();
    const b = generateCheckinToken();
    expect(a).not.toBe(b);
    expect(isWellFormedToken(a)).toBe(true);
  });

  it('stores only a sha256', () => {
    expect(hashCheckinToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('rejects anything that is not a token', () => {
    expect(isWellFormedToken('')).toBe(false);
    expect(isWellFormedToken('../../etc/passwd')).toBe(false);
    expect(isWellFormedToken('a'.repeat(44))).toBe(false);
  });
});
