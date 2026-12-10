// App emoji per deployment (second-guild plan A4): the committed map is Vintage's; a host's map
// (VINTAGE_APP_EMOJI) replaces it whole.
import { afterEach, describe, expect, it } from 'vitest';
import { parseAppEmoji, useAppEmoji } from '../src/domain/app-emoji';
import { emoji } from '../src/domain/card';
import { EMOJI_IDS } from '../src/domain/emoji-ids';

afterEach(() => useAppEmoji(() => null));

describe('app emoji', () => {
  it('uses Vintage’s committed ids by default', () => {
    expect(emoji('class_druid')).toBe(`<:class_druid:${EMOJI_IDS.class_druid}>`);
  });

  it('uses the host’s map instead, with no fallback to Vintage’s', () => {
    useAppEmoji(() => parseAppEmoji('{"class_druid":"222222222222222222"}'));
    expect(emoji('class_druid')).toBe('<:class_druid:222222222222222222>');
    expect(emoji('class_mage')).toBe('');
  });

  it('reads blank as unset and refuses anything but name → id', () => {
    expect(parseAppEmoji(undefined)).toBeNull();
    expect(parseAppEmoji('  ')).toBeNull();
    expect(() => parseAppEmoji('not json')).toThrow(/VINTAGE_APP_EMOJI/);
    expect(() => parseAppEmoji('["class_druid"]')).toThrow(/VINTAGE_APP_EMOJI/);
    expect(() => parseAppEmoji('{"class druid":"222222222222222222"}')).toThrow(/class druid/);
    expect(() => parseAppEmoji('{"class_druid":"abc"}')).toThrow(/class_druid/);
  });
});
