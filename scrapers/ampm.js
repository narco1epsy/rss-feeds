import { defineBaseShop } from './lib/scrapeBaseShop.js';

export default defineBaseShop({
    title: 'vintage shop AM/PM',
    siteUrl: 'https://ampm.buyshop.jp',
    feedFile: 'ampm.xml',
});
