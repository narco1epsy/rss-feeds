import { defineWordpressShop } from './lib/scrapeWordpress.js';

const SHOP_NAME = 'Graphio/büro-stil';
const SITE_URL = 'https://graphio-buro.com';

export default defineWordpressShop({
    title: SHOP_NAME,
    link: `${SITE_URL}/selections/`,
    apiUrl: `${SITE_URL}/wp-json/wp/v2/selections?_embed&per_page=100`,
    feedFile: 'graphio-buro.xml',
    buildContent: (post) => post?.content?.rendered || undefined,
});
