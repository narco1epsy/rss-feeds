import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import * as cheerio from 'cheerio';
import { addFeedItems, createFeed } from '../scrapers/lib/feedBuilder.js';
import { writeFeed } from '../scrapers/lib/feedWriter.js';
import { makeTempDir } from './helpers.js';

const FEED_FILE = 'shop.xml';
const DAY1 = new Date('2026-01-01T00:00:00Z');
const DAY2 = new Date('2026-01-02T00:00:00Z');
const CHAIR = { title: '椅子', link: 'https://shop.example/chair' };
const DESK = { title: '机', link: 'https://shop.example/desk' };

async function setup(t) {
    t.mock.method(console, 'log', () => {});
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });

    const dir = await makeTempDir(t);
    const docsDir = path.join(dir, 'docs');
    const outPath = path.join(docsDir, FEED_FILE);

    return {
        outPath,
        read: () => fs.readFile(outPath, 'utf-8'),
        write: (items) => {
            const feed = createFeed({ title: 'SHOP', link: 'https://shop.example' });
            return writeFeed(
                docsDir,
                FEED_FILE,
                addFeedItems(feed, items, () => {})
            );
        },
    };
}

function parse(xml) {
    const $ = cheerio.load(xml, { xml: true });
    const items = $('item')
        .toArray()
        .map((el) => {
            const child = (name) => $(el).children(name);
            return {
                title: child('title').text(),
                link: child('link').text(),
                guid: child('guid').text(),
                description: child('description').text(),
                date: new Date(child('pubDate').text()),
                image: child('enclosure').attr('url'),
                imageType: child('enclosure').attr('type'),
            };
        });
    return { updated: new Date($('channel > lastBuildDate').text()), items };
}

test('日付のない商品は、初めて見つけた日付を次回以降も引き継ぐ', async (t) => {
    const shop = await setup(t);
    await shop.write([CHAIR]);

    t.mock.timers.setTime(DAY2.getTime());
    await shop.write([DESK, CHAIR]);

    const { updated, items } = parse(await shop.read());
    const dates = Object.fromEntries(items.map((item) => [item.title, item.date]));
    assert.deepEqual(dates, { 椅子: DAY1, 机: DAY2 });
    assert.deepEqual(updated, DAY2);
});

test('ショップが返した日付は、前回の日付より優先する', async (t) => {
    const shop = await setup(t);
    await shop.write([CHAIR]);

    const date = new Date('2025-12-01T00:00:00Z');
    await shop.write([{ ...CHAIR, date }]);

    assert.deepEqual(parse(await shop.read()).items[0].date, date);
});

test('商品に変更がなければ、時間が経っても出力は同じ', async (t) => {
    const shop = await setup(t);
    await shop.write([CHAIR, DESK]);
    const before = await shop.read();

    t.mock.timers.setTime(DAY2.getTime());
    await shop.write([CHAIR, DESK]);

    assert.equal(await shop.read(), before);
});

test('0件ならエラーにし、前回のフィードを残す', async (t) => {
    const shop = await setup(t);
    await shop.write([CHAIR]);
    const before = await shop.read();

    await assert.rejects(shop.write([]), /商品が0件/);
    // 商品名やURLを取れなかった商品は数えない
    await assert.rejects(shop.write([{ title: '', link: CHAIR.link }, { title: '椅子' }]), /0件/);

    assert.equal(await shop.read(), before);
});

test('前回のフィードがなければ、0件でもファイルを作らない', async (t) => {
    const shop = await setup(t);
    await assert.rejects(shop.write([]), /商品が0件/);
    await assert.rejects(fs.access(shop.outPath), { code: 'ENOENT' });
});

test('制御文字を取り除いて出力する', async (t) => {
    const shop = await setup(t);
    await shop.write([
        {
            title: '椅\u0008子',
            link: `${CHAIR.link}\u0000`,
            description: '説\u000B明',
            content: '本\u001F文',
        },
    ]);

    const xml = await shop.read();
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(xml, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    const [item] = parse(xml).items;
    assert.equal(item.title, '椅子');
    assert.equal(item.link, CHAIR.link);
    assert.equal(item.description, '説明');
});

test('& を含むURLを壊さずに出力し、日付も引き継ぐ', async (t) => {
    const shop = await setup(t);
    const item = {
        title: '椅子 & 机',
        link: 'https://shop.example/item?id=1&color=red',
        image: 'https://shop.example/image.png?w=100&h=200',
    };
    await shop.write([item]);

    const before = await shop.read();
    const [parsed] = parse(before).items;
    assert.equal(parsed.title, item.title);
    assert.equal(parsed.link, item.link);
    assert.equal(parsed.guid, item.link);
    assert.equal(parsed.image, item.image);
    assert.equal(parsed.imageType, 'image/png');

    t.mock.timers.setTime(DAY2.getTime());
    await shop.write([item]);
    assert.equal(await shop.read(), before);
});

const product = (id) => ({ title: `${id}`, link: `https://shop.example/${id}` });
const titles = (xml) => parse(xml).items.map(({ title }) => title);

test('繰り上がった古い商品には直前の既知の商品の日付を、途中に現れた商品には現在時刻を付ける', async (t) => {
    const shop = await setup(t);
    await shop.write(['d', 'c', 'b'].map(product));

    t.mock.timers.setTime(DAY2.getTime());
    await shop.write(['e', 'd', 'c2', 'b', 'a', 'z'].map(product));

    const dates = parse(await shop.read()).items.map(({ title, date }) => [title, date]);
    assert.deepEqual(dates, [
        ['e', DAY2],
        ['d', DAY1],
        ['c2', DAY2],
        ['b', DAY1],
        ['a', DAY1],
        ['z', DAY1],
        ['c', DAY1],
    ]);
});

test('既知の商品が1つもなければ、すべて新着とみなす', async (t) => {
    const shop = await setup(t);
    await shop.write(['a'].map(product));

    t.mock.timers.setTime(DAY2.getTime());
    await shop.write(['c', 'b'].map(product));

    const dates = parse(await shop.read()).items.map(({ date }) => date);
    assert.deepEqual(dates, [DAY2, DAY2, DAY1]);
});

test('一覧から外れた商品は、内容を変えずに残す', async (t) => {
    const shop = await setup(t);
    const full = {
        title: '椅子 & <机>',
        link: 'https://shop.example/item?id=1&color=red',
        description: '¥100 & ]]> 在庫',
        content: '<p>1行目 &amp; ]]></p>\n2行目',
        image: 'https://shop.example/image.png?w=1&h=2',
    };
    const itemXml = async (title) =>
        (await shop.read()).match(/<item>[\s\S]*?<\/item>/g).find((xml) => xml.includes(title));
    await shop.write([full]);
    const before = await itemXml('椅子');

    for (const day of [2, 3]) {
        t.mock.timers.setTime(new Date(`2026-01-0${day}T00:00:00Z`).getTime());
        await shop.write([DESK]);
        assert.equal(await itemXml('椅子'), before);
    }
    // 外れた商品を残していても、変更がなければ更新日時は変わらない
    assert.deepEqual(parse(await shop.read()).updated, DAY2);
});

test('外れた商品は全体で150件まで、古く外れたものから消す。一覧の商品は削らない', async (t) => {
    const shop = await setup(t);
    const range = (from, to) => Array.from({ length: to - from }, (_, i) => `p${from + i}`);

    await shop.write(range(0, 100).map(product));
    await shop.write(range(100, 200).map(product));
    assert.deepEqual(titles(await shop.read()), [...range(100, 200), ...range(0, 50)]);

    await shop.write(range(200, 220).map(product));
    assert.deepEqual(titles(await shop.read()), [
        ...range(200, 220),
        ...range(100, 200),
        ...range(0, 30),
    ]);

    await shop.write(range(300, 500).map(product));
    assert.deepEqual(titles(await shop.read()), range(300, 500));
});
