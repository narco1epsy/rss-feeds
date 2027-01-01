import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { Feed } from 'feed';
import { normalizeDate } from './normalize.js';

export function resolveDocsPath(metaUrl, fileName) {
    const currentFile = fileURLToPath(metaUrl);
    const currentDir = path.dirname(currentFile);
    return path.resolve(currentDir, '../docs', fileName);
}

export function createFeed({ title, link }) {
    return new Feed({
        title,
        link,
        description: `${title} の新着商品フィード`,
        language: 'ja',
    });
}

export function addFeedItems(feed, items) {
    for (const item of items) {
        if (!item?.title || !item?.link) continue;

        feed.addItem({
            title: item.title,
            link: item.link,
            date: item.date || undefined, // 日付がない商品は writeFeed で補完する
            id: item.link,
            description: item.description || '',
            content: item.content || undefined,
            image: item.image || undefined,
        });
    }

    return feed;
}

async function readPreviousFeed(filePath) {
    let xml;
    try {
        xml = await fs.readFile(filePath, 'utf-8');
    } catch (err) {
        if (err.code === 'ENOENT') return { xml: '', updated: undefined, dates: new Map() };
        throw err;
    }

    const $ = cheerio.load(xml, { xml: true });
    const dates = new Map();
    $('item').each((_, el) => {
        const date = normalizeDate($(el).children('pubDate').text());
        if (date) dates.set($(el).children('guid').text(), date);
    });
    return { xml, updated: normalizeDate($('channel > lastBuildDate').text()), dates };
}

export async function writeFeed(metaUrl, fileName, feed) {
    const count = feed.items.length;
    if (count === 0) {
        throw new Error(`商品が0件のため ${fileName} を更新しません`);
    }

    const outPath = resolveDocsPath(metaUrl, fileName);
    const previous = await readPreviousFeed(outPath);
    const now = new Date();

    for (const item of feed.items) {
        item.date ??= previous.dates.get(item.id) ?? now;
    }

    // 前回と同じ更新日時で出力して一致すれば、中身は変わっていない
    feed.options.updated = previous.updated ?? now;
    let xml = feed.rss2();
    if (xml !== previous.xml) {
        feed.options.updated = now;
        xml = feed.rss2();
    }

    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, xml, 'utf-8');
    console.log(`✅ ${count}件 → ${outPath}`);
    return outPath;
}
