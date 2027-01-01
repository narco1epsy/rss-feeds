import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { normalizeDate } from './normalize.js';

// 一覧から外れた商品は、フィード全体がこの件数になるまで残す。一覧にある商品は、超えていても削らない
const FEED_LIMIT = 150;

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

export async function readPreviousFeed(filePath) {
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
export function fillDates(items, previousItems, now) {
    const dates = new Map(previousItems.map(({ id, date }) => [id, date]));
    const lastKnown = items.findLastIndex(({ id }) => dates.has(id));
    for (const item of items) item.date ??= dates.get(item.id);

    const oldDate = items[lastKnown]?.date ?? now;
    for (const [i, item] of items.entries()) {
        item.date ??= i > lastKnown ? oldDate : now;
    }
}

// 前回のフィードは「一覧の商品、外れた商品(新しく外れた順)」の並びなので、後ろほど先に消える
export function keepDelistedItems(feed, previousItems) {
    const listed = new Set(feed.items.map(({ id }) => id));
    previousItems
        .filter(({ id }) => !listed.has(id))
        .slice(0, Math.max(0, FEED_LIMIT - feed.items.length))
        .forEach((item) => feed.addItem(item));
}
