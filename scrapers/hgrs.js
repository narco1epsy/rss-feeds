import { defineWixStore } from './lib/scrapeWixStore.js';

export default defineWixStore({
    title: 'higurashi',
    shopUrl: 'https://www.hgrs.jp/online-shop',
    siteUrl: 'https://www.hgrs.jp',
    feedFile: 'hgrs.xml',
});
