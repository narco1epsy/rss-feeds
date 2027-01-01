import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

    assertValidXml(xml, fileName);

    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, xml, 'utf-8');
    console.log(`✅ ${count}件 → ${outPath}`);
    return outPath;
}
