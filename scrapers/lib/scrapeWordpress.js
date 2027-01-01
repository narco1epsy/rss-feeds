import * as cheerio from 'cheerio';
import { fetchJson } from './httpClient.js';
import { normalizeDate, stripHtml } from './normalize.js';

export function getFeaturedImage(item) {
    const media = item?._embedded?.['wp:featuredmedia']?.[0];
    return (
        media?.media_details?.sizes?.full?.source_url ||
        media?.source_url ||
        media?.guid?.rendered ||
        ''
    );
}

export function getContentImage(item) {
    const html = item?.content?.rendered || '';
    const $ = cheerio.load(html);
    return $('img').first().attr('src') || '';
}

export function getImage(item) {
    return getFeaturedImage(item) || getContentImage(item);
}

export function getTerms(item, taxonomy) {
    const groups = item?._embedded?.['wp:term'] || [];
    return groups
        .flat()
        .filter((term) => term?.taxonomy === taxonomy && term?.name)
        .map((term) => stripHtml(term.name));
}

export function defineWordpressShop({
    title,
    link,
    apiUrl,
    feedFile,
    buildDescription = () => '',
    buildContent = () => undefined,
}) {
    return {
        title,
        link,
        feedFile,
        async fetchItems() {
            const rows = await fetchJson(apiUrl);

            return rows.map((item) => ({
                title: stripHtml(item?.title?.rendered || ''),
                link: item?.link || '',
                date: normalizeDate(item?.date || item?.modified),
                description: buildDescription(item),
                content: buildContent(item),
                image: getImage(item),
            }));
        },
    };
}
