import path from 'node:path';
import { Feed } from 'feed';
import { stripInvalidXmlChars } from './normalize.js';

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
