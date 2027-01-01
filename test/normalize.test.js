import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    normalizeDate,
    normalizeText,
    normalizeUrl,
    stripHtml,
    stripInvalidXmlChars,
} from '../scrapers/lib/normalize.js';

test('stripInvalidXmlChars: XMLで使えない文字だけを取り除く', () => {
    assert.equal(stripInvalidXmlChars('a\u0000b\u0008c\u001Fd\uFFFE'), 'abcd');
    assert.equal(stripInvalidXmlChars('対なし\uD83D。'), '対なし。');
    assert.equal(stripInvalidXmlChars('タブ\t改行\n絵文字😀'), 'タブ\t改行\n絵文字😀');
    assert.equal(stripInvalidXmlChars(undefined), '');
});

test('normalizeUrl: 相対URLを絶対URLにし、http(s)以外は空にする', () => {
    assert.equal(
        normalizeUrl('/item?a=1&b=2', 'https://shop.example/list'),
        'https://shop.example/item?a=1&b=2'
    );
    assert.equal(normalizeUrl('javascript:void(0)', 'https://shop.example'), '');
    assert.equal(normalizeUrl('', 'https://shop.example'), '');
    assert.equal(normalizeUrl('/item'), '');
});

test('normalizeDate: 解釈できない日付は undefined にする', () => {
    assert.equal(normalizeDate('2026-01-02T03:04:05Z').toISOString(), '2026-01-02T03:04:05.000Z');
    assert.equal(normalizeDate('不明'), undefined);
    assert.equal(normalizeDate(''), undefined);
});

test('normalizeText / stripHtml: 空白をまとめ、タグと文字参照を外す', () => {
    assert.equal(normalizeText('  a\n\t b  '), 'a b');
    assert.equal(stripHtml('<p>椅子 &amp; <b>机</b></p>'), '椅子 & 机');
});
