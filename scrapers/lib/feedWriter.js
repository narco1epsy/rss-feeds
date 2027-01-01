import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { Feed } from 'feed';
import { SaxesParser } from 'saxes';
import { normalizeDate, stripInvalidXmlChars } from './normalize.js';

const IMAGE_TYPES = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    heic: 'image/heic',
};

// RSS の enclosure は type が必須。拡張子がない、または不明なら、最も多い JPEG とみなす
const DEFAULT_IMAGE_TYPE = 'image/jpeg';

// 一覧から外れた商品は、フィード全体がこの件数になるまで残す。一覧にある商品は、超えていても削らない
const FEED_LIMIT = 150;

export function createFeed({ title, link }) {
    return new Feed({
        title,
        link,
        description: `${title} の新着商品フィード`,
        language: 'ja',
    });
}

function buildImage(url) {
    const ext = path.posix.extname(new URL(url).pathname).slice(1).toLowerCase();
    return { url, type: IMAGE_TYPES[ext] ?? DEFAULT_IMAGE_TYPE };
}

export function addFeedItems(feed, items) {
    for (const item of items) {
        const title = stripInvalidXmlChars(item?.title);
        const link = stripInvalidXmlChars(item?.link);
        if (!title || !link) continue;

        const image = stripInvalidXmlChars(item.image);

        feed.addItem({
            title,
            link,
            date: item.date || undefined, // 日付がない商品は writeFeed で補完する
            id: link,
            description: stripInvalidXmlChars(item.description),
            content: stripInvalidXmlChars(item.content) || undefined,
            image: image ? buildImage(image) : undefined,
        });
    }

    return feed;
}

function assertValidXml(xml, fileName) {
    try {
        new SaxesParser().write(xml).close();
    } catch (err) {
        throw new Error(`XMLが不正なため ${fileName} を更新しません: ${err.message}`, {
            cause: err,
        });
    }
}

function parseItem($, el) {
    const child = (name) => $(el).children(name);
    const enclosure = child('enclosure');
    return {
        title: child('title').text(),
        link: child('link').text(),
        id: child('guid').text(),
        date: normalizeDate(child('pubDate').text()),
        description: child('description').text(),
        content: child('content\\:encoded').text() || undefined,
        image: enclosure.length
            ? { url: enclosure.attr('url'), type: enclosure.attr('type') }
            : undefined,
    };
}

async function readPreviousFeed(filePath) {
    let xml;
    try {
        xml = await fs.readFile(filePath, 'utf-8');
    } catch (err) {
        if (err.code === 'ENOENT') return { xml: '', updated: undefined, items: [] };
        throw err;
    }

    const $ = cheerio.load(xml, { xml: true });
    const items = $('item')
        .toArray()
        .map((el) => parseItem($, el))
        .filter(({ id, date }) => id && date);
    return { xml, updated: normalizeDate($('channel > lastBuildDate').text()), items };
}

/** 前回のフィードに載っている商品のURL。一覧から外れて残している商品も含む */
export async function readKnownLinks(docsDir, fileName) {
    const { items } = await readPreviousFeed(path.join(docsDir, fileName));
    return new Set(items.map(({ id }) => id));
}

// 既知の商品がすべて前にある新顔は、削除された商品の分だけ繰り上がった古い商品とみなし、
// 直前の既知の商品の日付を付ける。一覧の途中に現れた商品は、登録順に並ぶ店で
// 後から公開されたものなので、新着として扱う
function fillDates(items, previousItems, now) {
    const dates = new Map(previousItems.map(({ id, date }) => [id, date]));
    const lastKnown = items.findLastIndex(({ id }) => dates.has(id));
    for (const item of items) item.date ??= dates.get(item.id);

    const oldDate = items[lastKnown]?.date ?? now;
    for (const [i, item] of items.entries()) {
        item.date ??= i > lastKnown ? oldDate : now;
    }
}

// 前回のフィードは「一覧の商品、外れた商品(新しく外れた順)」の並びなので、後ろほど先に消える
function keepDelistedItems(feed, previousItems) {
    const listed = new Set(feed.items.map(({ id }) => id));
    previousItems
        .filter(({ id }) => !listed.has(id))
        .slice(0, Math.max(0, FEED_LIMIT - feed.items.length))
        .forEach((item) => feed.addItem(item));
}

export async function writeFeed(docsDir, fileName, feed) {
    if (feed.items.length === 0) {
        throw new Error(`商品が0件のため ${fileName} を更新しません`);
    }

    const outPath = path.join(docsDir, fileName);
    const previous = await readPreviousFeed(outPath);
    const now = new Date();

    fillDates(feed.items, previous.items, now);
    keepDelistedItems(feed, previous.items);

    // 前回と同じ更新日時で出力して一致すれば、中身は変わっていない
    feed.options.updated = previous.updated ?? now;
    let xml = feed.rss2();
    if (xml !== previous.xml) {
        feed.options.updated = now;
        xml = feed.rss2();
    }

    assertValidXml(xml, fileName);

    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, xml, 'utf-8');
    console.log(`✅ ${feed.items.length}件 → ${outPath}`);
    return outPath;
}
