import fs from 'node:fs/promises';
import path from 'node:path';
import { SaxesParser } from 'saxes';
import { fillDates, keepDelistedItems, readPreviousFeed } from './previousFeed.js';

function assertValidXml(xml, fileName) {
    try {
        new SaxesParser().write(xml).close();
    } catch (err) {
        throw new Error(`XMLが不正なため ${fileName} を更新しません: ${err.message}`, {
            cause: err,
        });
    }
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
