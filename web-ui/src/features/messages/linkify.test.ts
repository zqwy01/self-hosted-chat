import { describe, expect, it } from 'vitest';
import { linkify } from './linkify';

describe('linkify', () => {
  it('splits plain text, http links and #tags without overlap', () => {
    expect(linkify('Смотри #Круто и https://example.com/#frag')).toEqual([
      'Смотри ',
      { tag: 'круто', text: '#Круто' },
      ' и ',
      { href: 'https://example.com/#frag', text: 'https://example.com/#frag' },
    ]);
  });
  it('ignores # inside words and keeps raw tag text for display', () => {
    expect(linkify('foo#bar #Ёлка!')).toEqual(['foo#bar ', { tag: 'елка', text: '#Ёлка' }, '!']);
  });
});
