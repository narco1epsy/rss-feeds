import { defineWordpressShop, getTerms } from './lib/scrapeWordpress.js';
import { normalizeText } from './lib/normalize.js';

const SHOP_NAME = 'ideot';
const SITE_URL = 'https://ideot.net';

export default defineWordpressShop({
    title: SHOP_NAME,
    link: `${SITE_URL}/online_shop/`,
    // /wp-json/ は403になるため、同じAPIを rest_route で呼ぶ
    apiUrl: `${SITE_URL}/?rest_route=/wp/v2/online_shop&_embed=1&per_page=100`,
    feedFile: 'ideot.xml',
    buildDescription: (item) => {
        const categories = getTerms(item, 'item_category');
        const alt = normalizeText(item?._embedded?.['wp:featuredmedia']?.[0]?.alt_text);
        return [categories.length ? `カテゴリ: ${categories.join(', ')}` : '', alt]
            .filter(Boolean)
            .join(' / ');
    },
});
