import { setTimeout as sleep } from 'node:timers/promises';
import { excerpt, fetchJson } from './httpClient.js';

const MAX_PAGES = 5; // 1ページは24件
const PAGE_INTERVAL_MS = 2000;

export function defineBaseShop({ title, siteUrl, feedFile, pageInterval = PAGE_INTERVAL_MS }) {
    // 最後のページより後ろは空の配列が返る
    async function fetchPage(page) {
        const apiUrl = `${siteUrl}/load_items/${page}?response_type=json`;
        const rows = await fetchJson(apiUrl);
        if (!Array.isArray(rows)) {
            throw new Error(`配列ではない応答 ${apiUrl}: ${excerpt(JSON.stringify(rows))}`);
        }

        return rows.map((item) => ({
            title: item?.title || '',
            link: item?.url || '',
            content: item?.description || undefined,
            image: item?.images?.[0]?.origin || undefined,
        }));
    }

    return {
        title,
        link: siteUrl,
        feedFile,
        accessGroup: 'BASE', // 別ドメインでも同じBASEのサーバーなので、同時にアクセスしない
        // 前回の商品が出てくるまで次のページを取得する。前回のフィードがなければ1ページだけ
        async fetchItems({ knownLinks = new Set(), warn = console.warn } = {}) {
            let rows = await fetchPage(1);
            // 取得中に商品が増えるとページの境目がずれ、同じ商品が2回出るため、URLでまとめる
            const items = new Map(rows.map((item) => [item.link, item]));
            const reachedKnown = () => rows.some(({ link }) => knownLinks.has(link));
            if (knownLinks.size === 0) return [...items.values()];

            for (let page = 2; rows.length > 0 && !reachedKnown(); page++) {
                if (page > MAX_PAGES) {
                    warn(
                        '新着を取りこぼした可能性があります',
                        `${MAX_PAGES}ページ目までに前回の商品がありません`
                    );
                    break;
                }
                await sleep(pageInterval);
                try {
                    rows = await fetchPage(page);
                } catch (error) {
                    warn(`${page}ページ目を取得できず、取れた分だけ配信します`, error);
                    break;
                }
                for (const item of rows) {
                    if (!items.has(item.link)) items.set(item.link, item);
                }
            }
            return [...items.values()];
        },
    };
}
