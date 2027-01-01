import { describe, expect, it } from 'vitest';
import { collectTags } from './TagSuggest';
import { jump, openTagSearch } from './state';

describe('#tag suggestions and jump', () => {
  it('collects distinct tags, most frequent first, folded, ignoring # inside words/URLs', () => {
    const items = collectTags([
      'Вечер #Круто! #Ёлка',
      '#круто снова',
      'Ссылка https://example.com/#frag и foo#bar',
      '#отдых',
    ]);
    expect(items.map((x) => x.folded)).toEqual(['круто', 'елка', 'отдых']);
    expect(items[0]?.count).toBe(2);
    expect(items[0]?.text).toBe('Круто');
    expect(collectTags(['#Круто', '#крутой', '#отдых'], 'крут').map((x) => x.folded)).toEqual(['круто', 'крутои']);
  });

  it('opens in-chat search for all messages carrying the tapped tag', () => {
    openTagSearch('c1', 'елка');
    expect(jump.peek()).toEqual({ chatId: 'c1', seq: 0, query: '#елка', n: 0 });
  });
});
