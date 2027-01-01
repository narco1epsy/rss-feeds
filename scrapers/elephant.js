import { fetchJson } from './lib/httpClient.js';
import { normalizeDate } from './lib/normalize.js';

const SHOP_NAME = 'ELEPHANT';
const SITE_URL = 'https://elephant-life.com';
const API_URL = `${SITE_URL}/collections/all/products.json?limit=250`;

async function fetchItems() {
    const data = await fetchJson(API_URL, {
        Accept: 'application/json,text/plain,*/*',
    });
    const products = Array.isArray(data?.products) ? data.products : [];
    products.sort((a, b) => new Date(b?.published_at || 0) - new Date(a?.published_at || 0));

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
