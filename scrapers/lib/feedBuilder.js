import path from 'node:path';
import { Feed } from 'feed';
import { normalizeText, normalizeUrl, stripInvalidXmlChars } from './normalize.js';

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

/**
 * 商品をフィードに加える。商品名の空白の整理、重複の除去、使えない値の除外は、ここでまとめて行う。
 * セレクタなどが一部だけ壊れたときに気づけるよう、除いたものがあれば warn で知らせる
 */
export function addFeedItems(feed, items, warn = console.warn) {
    const seen = new Set();
    const incomplete = [];
    const badImages = [];

    for (const item of items) {
        const title = normalizeText(stripInvalidXmlChars(item?.title));
        const link = stripInvalidXmlChars(item?.link);
        if (!title || !link) {
            incomplete.push({ title, link });
            continue;
        }
        if (seen.has(link)) continue;
        seen.add(link);

        const image = stripInvalidXmlChars(item.image);
        const validImage = normalizeUrl(image) !== '';
        if (image && !validImage) badImages.push({ link, image: image.slice(0, 100) });

        feed.addItem({
            title,
            link,
            date: item.date || undefined, // 日付がない商品は writeFeed で補完する
            id: link,
            description: stripInvalidXmlChars(item.description),
            content: stripInvalidXmlChars(item.content) || undefined,
            image: validImage ? buildImage(image) : undefined,
        });
    }

    if (incomplete.length > 0) {
        warn(`商品名かURLのない商品を${incomplete.length}件除きました`, incomplete.slice(0, 3));
    }
    if (badImages.length > 0) {
        warn(`画像URLが不正な商品が${badImages.length}件あります`, badImages.slice(0, 3));
    }
    return feed;
}
