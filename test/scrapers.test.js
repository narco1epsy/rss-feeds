import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { test } from 'node:test';
import { defineBaseShop } from '../scrapers/lib/scrapeBaseShop.js';

const SCRAPERS = new URL('../scrapers/', import.meta.url);

test('全スクレイパーが決まった形で export し、import だけでは通信しない', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
        throw new Error('通信した');
    });
    const files = (await fs.readdir(SCRAPERS)).filter((name) => name.endsWith('.js'));
    const feedFiles = new Set();

    for (const file of files) {
        const url = new URL(file, SCRAPERS);
        const { default: shop } = await import(url.href);
        assert.ok(shop?.title, file);
        assert.ok(URL.canParse(shop.link), file);
        assert.equal(typeof shop.fetchItems, 'function', file);
        assert.match(shop.feedFile, /^[\w-]+\.xml$/, file);

        // scrape.yaml の復元ステップがこの文字列を探す。なければ前回のフィードが捨てられる
        const source = await fs.readFile(url, 'utf-8');
        assert.ok(source.includes(`'${shop.feedFile}'`), file);

        assert.ok(!feedFiles.has(shop.feedFile), `${shop.feedFile} が重複している`);
        feedFiles.add(shop.feedFile);
    }
    assert.ok(files.length > 0);
    assert.equal(fetchMock.mock.callCount(), 0);
});

test('BASE: 配列以外が返ったら、応答の先頭をエラーに含める', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'busy' }));
    const shop = defineBaseShop({
        title: 'SHOP',
        siteUrl: 'https://shop.example',
        feedFile: 'shop.xml',
    });
    await assert.rejects(shop.fetchItems(), /配列ではない応答 https:\/\/shop\.example.*busy/);
});
