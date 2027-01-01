const RETRY_LIMIT = 3;
const TIMEOUT_MS = 30_000; // 1回の試行ごと。本文の受信も含む
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

async function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// 本文の受信中に止まった場合もリトライできるよう、本文まで読んで返す
async function fetchTextWithRetry(url, options) {
    let lastError;
    for (let attempt = 0; attempt < RETRY_LIMIT; attempt++) {
        if (attempt > 0) {
            await sleep(1000 * 2 ** (attempt - 1)); // 1s, 2s
        }
        try {
            const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
            if (RETRYABLE_STATUSES.has(res.status)) {
                lastError = new Error(`Failed request: ${res.status} ${res.statusText}`);
                continue;
            }
            if (!res.ok) {
                throw new Error(`Failed request: ${res.status} ${res.statusText}`);
            }
            return await res.text();
        } catch (err) {
            if (err.message.startsWith('Failed request:')) throw err; // 4xx は即スロー
            lastError = err;
        }
    }
    throw lastError;
}

// 想定外の応答の原因を調べるため、先頭だけを1行にしてエラーに含める
export function excerpt(text) {
    return JSON.stringify(text.slice(0, 300));
}

export async function fetchText(url, headers = {}) {
    return await fetchTextWithRetry(url, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; rss-feeds-bot/1.0; +GitHub Actions)',
            ...headers,
        },
    });
}

export async function fetchJson(url, headers = {}) {
    const text = await fetchTextWithRetry(url, {
        headers: {
            accept: 'application/json',
            'User-Agent': 'Mozilla/5.0 (compatible; rss-feeds-bot/1.0; +GitHub Actions)',
            ...headers,
        },
    });
    try {
        return JSON.parse(text);
    } catch (err) {
        throw new Error(`JSONではない応答 ${url}: ${excerpt(text)}`, { cause: err });
    }
}

export async function postForm(url, body, headers = {}) {
    return await fetchTextWithRetry(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'User-Agent': 'Mozilla/5.0 (compatible; rss-feeds-bot/1.0; +GitHub Actions)',
            ...headers,
        },
        body: body instanceof URLSearchParams ? body : new URLSearchParams(body),
    });
}

export async function postGraphQL(url, query, token) {
    const text = await fetchTextWithRetry(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Shopify-Storefront-Access-Token': token,
            'User-Agent': 'Mozilla/5.0 (compatible; rss-feeds-bot/1.0; +GitHub Actions)',
        },
        body: JSON.stringify({ query }),
    });

    const json = JSON.parse(text);

    if (json.errors?.length) {
        throw new Error(`GraphQL errors: ${json.errors.map((e) => e.message).join(', ')}`);
    }

    return json.data;
}
