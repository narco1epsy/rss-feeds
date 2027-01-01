import { fetchJson } from './lib/httpClient.js';
import { normalizeDate } from './lib/normalize.js';

const SHOP_NAME = 'ELEPHANT';
const SITE_URL = 'https://elephant-life.com';
const API_URL = `${SITE_URL}/collections/all/products.json?limit=250`;
const MAX_PAGES = 20; // page の指定が効かなくなったときに、取得し続けないための上限

// 最後のページより後ろは空の配列が返る
async function fetchAllProducts() {
    const all = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
        const url = `${API_URL}&page=${page}`;
        const { products } = await fetchJson(url);
        if (!Array.isArray(products)) throw new Error(`products が配列ではない応答 ${url}`);
        if (products.length === 0) return all;
        all.push(...products);
    }
    throw new Error(`${MAX_PAGES}ページ取得しても一覧が終わりません`);
}

// 一覧は新着順ではなく、並び順の指定も効かないため、全ページを取得して公開日順に並べる
async function fetchItems() {
    const products = await fetchAllProducts();
    products.sort((a, b) => new Date(b.published_at || 0) - new Date(a.published_at || 0));

    return products.map((product) => ({
        title: product.title || '',
        link: `${SITE_URL}/products/${product.handle}`,
        date: normalizeDate(product.published_at),
        content: product.body_html || undefined,
        image: product?.images?.[0]?.src || product?.image?.src || '',
    }));
}

export default {
    title: SHOP_NAME,
    link: SITE_URL,
    feedFile: 'elephant-life.xml',
    fetchItems,
};
