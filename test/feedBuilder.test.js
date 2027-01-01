import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addFeedItems, createFeed } from '../scrapers/lib/feedBuilder.js';

const CHAIR = { title: '椅子', link: 'https://shop.example/chair' };
const DESK = { title: '机', link: 'https://shop.example/desk' };

function build(items) {
    const warnings = [];
    const feed = createFeed({ title: 'SHOP', link: 'https://shop.example' });
    addFeedItems(feed, items, (title, detail) => warnings.push({ title, detail }));
    return { items: feed.items, warnings };
}

test('商品名の空白を整理し、同じURLの商品は最初の1件だけ残す', () => {
    const { items, warnings } = build([
        { ...CHAIR, title: ' 椅子\n  赤 ' },
        DESK,
        { ...CHAIR, title: '椅子 青' },
    ]);
    assert.deepEqual(
        items.map(({ title }) => title),
        ['椅子 赤', '机']
    );
    assert.deepEqual(warnings, []);
});

test('商品名かURLのない商品は除き、まとめて1回だけ警告する', () => {
    const { items, warnings } = build([
        { ...CHAIR, title: ' \n ' },
        { title: '棚' },
        undefined,
        DESK,
    ]);
    assert.deepEqual(
        items.map(({ title }) => title),
        ['机']
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].title, /3件除きました/);
});

test('画像URLが不正なら、画像だけを外して警告する。画像がないだけなら警告しない', () => {
    const { items, warnings } = build([
        { ...CHAIR, image: '/img/chair.jpg' },
        { ...DESK, image: 'https://shop.example/desk.png' },
        { title: '棚', link: 'https://shop.example/shelf', image: '' },
    ]);
    assert.deepEqual(
        items.map(({ image }) => image?.url),
        [undefined, 'https://shop.example/desk.png', undefined]
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].title, /画像URLが不正な商品が1件/);
    assert.deepEqual(warnings[0].detail, [{ link: CHAIR.link, image: '/img/chair.jpg' }]);
});
