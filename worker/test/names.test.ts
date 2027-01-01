import { describe, expect, it } from 'vitest';
import { cleanName } from '../src/files.ts';

describe('file names', () => {
  it('cannot be written backwards to hide what the file is', () => {
    expect(cleanName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe');
    for (const code of [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
      expect(cleanName(`a${String.fromCodePoint(code)}b.pdf`)).toBe('ab.pdf');
    }
  });

  it('cannot hold folders, line breaks or control characters', () => {
    expect(cleanName('../../etc/passwd')).toBe('.._.._etc_passwd');
    expect(cleanName('a\\b\r\nc\u0000\u2028d.txt')).toBe('a_b__c__d.txt');
  });

  it('keep every real letter, in any language', () => {
    for (const name of ['Rechnung für März.pdf', 'عقد العمل.docx', 'می‌خواهم.txt', '履歴書.pdf', 'family 👨‍👩‍👧.jpg']) expect(cleanName(name)).toBe(name);
  });
});
