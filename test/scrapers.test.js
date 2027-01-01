import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { test } from 'node:test';
import ambiant from '../scrapers/ambiant.js';
import elephant from '../scrapers/elephant.js';
import ideot from '../scrapers/ideot.js';
import letemin from '../scrapers/letemin.js';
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

// 1ページ2件。pages の要素が数値なら、そのステータスコードを返す
function setupBaseShop(t, pages) {
    const requested = [];
    t.mock.method(globalThis, 'fetch', async (url) => {
        const page = Number(/\/load_items\/(\d+)\?/.exec(url)[1]);
        requested.push(page);
        const ids = pages[page - 1] ?? [];
        if (typeof ids === 'number') return new Response('', { status: ids });
        return Response.json(ids.map((id) => ({ title: id, url: `https://shop.example/${id}` })));
    });
    const shop = defineBaseShop({
        title: 'SHOP',
        siteUrl: 'https://shop.example',
        feedFile: 'shop.xml',
        pageInterval: 0,
    });
    const warnings = [];
    return {
        requested,
        warnings,
        fetchTitles: async (...known) => {
            const items = await shop.fetchItems({
                knownLinks: new Set(known.map((id) => `https://shop.example/${id}`)),
                warn: (title) => warnings.push(title),
            });
            return items.map(({ title }) => title);
        },
    };
}

test('BASE: 前回の商品が出てくるまで次のページを取得し、重複はまとめる', async (t) => {
    const shop = setupBaseShop(t, [
        ['f', 'e'],
        ['e', 'd'],
        ['c', 'b'],
        ['a', 'z'],
    ]);
    assert.deepEqual(await shop.fetchTitles('c'), ['f', 'e', 'd', 'c', 'b']);
    assert.deepEqual(shop.requested, [1, 2, 3]);
    assert.deepEqual(shop.warnings, []);
});

test('BASE: 1ページ目に前回の商品があるか、前回のフィードがなければ、1ページだけ取得する', async (t) => {
    const shop = setupBaseShop(t, [
        ['d', 'c'],
        ['b', 'a'],
    ]);
    assert.deepEqual(await shop.fetchTitles('c'), ['d', 'c']);
    assert.deepEqual(await shop.fetchTitles(), ['d', 'c']);
    assert.deepEqual(shop.requested, [1, 1]);
});

test('BASE: 5ページで打ち切って警告する。一覧が先に終われば警告しない', async (t) => {
    const pages = [['g'], ['f'], ['e'], ['d'], ['c'], ['b']];
    const long = setupBaseShop(t, pages);
    assert.deepEqual(await long.fetchTitles('b'), ['g', 'f', 'e', 'd', 'c']);
    assert.deepEqual(long.requested, [1, 2, 3, 4, 5]);
    assert.equal(long.warnings.length, 1);

    const short = setupBaseShop(t, pages.slice(0, 2));
    assert.deepEqual(await short.fetchTitles('x'), ['g', 'f']);
    assert.deepEqual(short.requested, [1, 2, 3]);
    assert.deepEqual(short.warnings, []);
});

test('BASE: 2ページ目以降の失敗は警告し、取れた分を返す。1ページ目の失敗はエラー', async (t) => {
    const partial = setupBaseShop(t, [['c'], ['b'], 403]);
    assert.deepEqual(await partial.fetchTitles('a'), ['c', 'b']);
    assert.match(partial.warnings.join(), /^3ページ目/);

    await assert.rejects(setupBaseShop(t, [403]).fetchTitles('a'), /403/);
});

test('letemin: 相対URLの画像を絶対URLにする', async (t) => {
    const html = `<ul id="shopArchive"><li><figure class="shopArchiveThumb">
        <p class="shopArchiveThumbLink"><a href="/shopping/1"></a></p>
        <img src="/img/a-300x200.jpg">
        <figcaption><p>椅子</p><p>¥100</p></figcaption>
    </figure></li></ul>`;
    t.mock.method(globalThis, 'fetch', async () => new Response(html));
    const items = await letemin.fetchItems();
    assert.deepEqual(
        items.map((item) => [item.title, item.image]),
        [['椅子', 'https://letemin.jp/img/a.jpg']]
    );
});

test('ideot: REST APIの応答を商品にし、日付は date_gmt をUTCとして読む', async (t) => {
    const link = 'https://ideot.net/online_shop/la1/';
    const image = 'https://ideot.net/img/a.webp';
    t.mock.method(globalThis, 'fetch', async () =>
        Response.json([
            {
                date: '2026-12-24T14:41:13',
                date_gmt: '2026-12-24T05:41:13',
                link,
                title: { rendered: 'Lamp &#8211; 60s' },
                _embedded: {
                    'wp:featuredmedia': [{ source_url: image, alt_text: '照明' }],
                    'wp:term': [[{ taxonomy: 'item_category', name: 'lighting' }]],
                },
            },
        ])
    );
    assert.deepEqual(await ideot.fetchItems(), [
        {
            title: 'Lamp – 60s',
            link,
            date: new Date('2026-12-24T05:41:13Z'),
            description: 'カテゴリ: lighting / 照明',
            content: undefined,
            image,
        },
    ]);
});

test('ambiant: 200でも errors があれば失敗にする', async (t) => {
    t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ errors: [{ message: 'bad query' }] })
    );
    await assert.rejects(ambiant.fetchItems(), /GraphQL errors: bad query/);
});

test('ambiant: 全ページを取得し、公開日の新しい順に並べる', async (t) => {
    const pages = new Map([
        [null, { ids: { a: '2026-12-26', b: '2026-05-01' }, next: 'cursor1' }],
        ['cursor1', { ids: { c: '2026-06-05' }, next: null }],
    ]);
    t.mock.method(globalThis, 'fetch', async (_, { body }) => {
        const { ids, next } = pages.get(JSON.parse(body).variables.after);
        const nodes = Object.entries(ids).map(([handle, publishedAt]) => ({
            title: handle,
            handle,
            publishedAt,
        }));
        const pageInfo = { hasNextPage: next !== null, endCursor: next ?? 'last' };
        return Response.json({ data: { collection: { products: { pageInfo, nodes } } } });
    });
    const items = await ambiant.fetchItems();
    assert.deepEqual(
        items.map(({ title }) => title),
        ['a', 'c', 'b']
    );
});

// pages の要素が数値なら、そのステータスコードを返す
function mockElephant(t, pages) {
    return t.mock.method(globalThis, 'fetch', async (url) => {
        const page = pages[Number(new URL(url).searchParams.get('page')) - 1] ?? {};
        if (typeof page === 'number') return new Response('', { status: page });
        const products = Object.entries(page).map(([handle, published_at]) => ({
            title: handle,
            handle,
            published_at,
        }));
        return Response.json({ products });
    });
}

test('ELEPHANT: 空のページまで取得し、公開日の新しい順に並べる', async (t) => {
    const fetchMock = mockElephant(t, [{ a: '2026-12-22', b: '2025-10-09' }, { c: '2026-12-21' }]);
    const items = await elephant.fetchItems();
    assert.deepEqual(
        items.map(({ title }) => title),
        ['a', 'c', 'b']
    );
    assert.equal(fetchMock.mock.callCount(), 3);
});

test('ELEPHANT: 途中のページが失敗したら、一部だけで配信せず失敗にする', async (t) => {
    mockElephant(t, [{ a: '2026-12-22' }, 404]);
    await assert.rejects(elephant.fetchItems(), /404/);
});

test('ELEPHANT: 同じページが返り続けたら失敗にする', async (t) => {
    t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ products: [{ title: 'a', handle: 'a' }] })
    );
    await assert.rejects(elephant.fetchItems(), /一覧が終わりません/);
});
