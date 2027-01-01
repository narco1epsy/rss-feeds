import * as cheerio from 'cheerio';

export function normalizeText(text = '') {
    return String(text).replace(/\s+/g, ' ').trim();
}

// XML 1.0 で使えない文字 (タブと改行以外の制御文字、対になっていないサロゲートなど) を取り除く
export function stripInvalidXmlChars(text) {
    return String(text ?? '').replace(
        /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu,
        ''
    );
}

export function normalizeUrl(rawUrl, baseUrl) {
    if (!rawUrl) return '';
    try {
        const url = new URL(rawUrl, baseUrl);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
        return url.href;
    } catch {
        return '';
    }
}

export function normalizeDate(value) {
    if (!value) return undefined;
    const d = new Date(value);
    return isNaN(d.getTime()) ? undefined : d;
}

export function stripHtml(html = '') {
    const $ = cheerio.load(html || '');
    return normalizeText($.text());
}
