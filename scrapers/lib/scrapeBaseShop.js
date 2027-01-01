import { excerpt, fetchJson } from './httpClient.js';

export function defineBaseShop({ title, siteUrl, feedFile }) {
    const apiUrl = `${siteUrl}/load_items/1?response_type=json`;

    return {
        title,
        link: siteUrl,
        feedFile,
        accessGroup: 'BASE', // 別ドメインでも同じBASEのサーバーなので、同時にアクセスしない
        async fetchItems() {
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
        },
    };
}
