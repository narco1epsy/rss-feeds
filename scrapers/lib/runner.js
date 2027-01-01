import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { addFeedItems, createFeed } from './feedBuilder.js';
import { writeFeed } from './feedWriter.js';
import { normalizeDate } from './normalize.js';
import { readKnownLinks } from './previousFeed.js';

const CONCURRENCY = 4;
const GROUP_INTERVAL_MS = 2000; // 同じ accessGroup のショップへ続けてアクセスするときの間隔
const DAY_MS = 24 * 60 * 60 * 1000;
const FAILURE_LIMIT_DAYS = 3; // 連続失敗がこの日数に達するまでは警告にとどめる
const FAILURES_FILE = 'failures.json';

async function listScrapers(scrapersDir) {
    const entries = await fs.readdir(scrapersDir, { withFileTypes: true });
    return entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
        .map((entry) => path.basename(entry.name, '.js'))
        .sort();
}

// 読み込めないスクレイパーも、そのショップだけの失敗として扱う
async function loadScraper(scrapersDir, name) {
    try {
        const module = await import(pathToFileURL(path.join(scrapersDir, `${name}.js`)).href);
        return { name, shop: module.default };
    } catch (error) {
        return { name, error };
    }
}

async function runShop({ name, shop, error }, docsDir) {
    try {
        if (error) throw error;
        // 失敗にはせず、取れた分を配信するときの警告
        const warn = (title, detail) => report('warning', name, title, detail);
        const feed = createFeed({ title: shop.title, link: shop.link });
        const items = await shop.fetchItems({
            knownLinks: await readKnownLinks(docsDir, shop.feedFile),
            warn,
        });
        addFeedItems(feed, items, warn);
        await writeFeed(docsDir, shop.feedFile, feed);
        return { name };
    } catch (error) {
        return { name, error };
    }
}

// 同じ accessGroup のショップは1つの列にまとめ、同時にアクセスしない
function buildQueues(scrapers) {
    const groups = Map.groupBy(scrapers, ({ name, shop }) => shop?.accessGroup ?? `shop:${name}`);
    // 長い列から始めて、全体の時間を短くする
    return [...groups.values()].sort((a, b) => b.length - a.length);
}

export async function runShops(names, { scrapersDir, docsDir, interval = GROUP_INTERVAL_MS }) {
    const scrapers = await Promise.all(names.map((name) => loadScraper(scrapersDir, name)));
    const queues = buildQueues(scrapers);
    const results = new Map();

    const worker = async () => {
        for (let queue = queues.shift(); queue; queue = queues.shift()) {
            for (const [i, scraper] of queue.entries()) {
                if (i > 0) await sleep(interval);
                results.set(scraper.name, await runShop(scraper, docsDir));
            }
        }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    // 終わった順ではなく、指定された順で返す
    return names.map((name) => results.get(name));
}

async function readFailures(filePath) {
    try {
        return JSON.parse(await fs.readFile(filePath, 'utf-8')) ?? {};
    } catch (err) {
        if (err.code !== 'ENOENT') console.warn(`${FAILURES_FILE} を読めません: ${err.message}`);
        return {};
    }
}

// 失敗が続いているショップがなければ、ファイルも残さない
async function writeFailures(filePath, failures) {
    if (Object.keys(failures).length === 0) {
        await fs.rm(filePath, { force: true });
        return;
    }
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, `${JSON.stringify(failures, null, 2)}\n`, 'utf-8');
}

function report(level, name, title, error) {
    const message = inspect(error);
    if (process.env.GITHUB_ACTIONS !== 'true') {
        console.error(`❌ ${name}: ${title}\n${message}`);
        return;
    }
    const escaped = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
    console.log(`::${level} file=scrapers/${name}.js,title=${name} ${title}::${escaped}`);
}

function printSummary(results) {
    const failed = results.filter(({ error }) => error).map(({ name }) => name);
    const detail = failed.length > 0 ? ` (${failed.join(', ')})` : '';
    console.log(`成功 ${results.length - failed.length}店 / 失敗 ${failed.length}店${detail}`);
}

/** 全ショップを実行する。失敗が何日も続いているショップがあれば false を返す */
export async function runAll(options) {
    const results = await runShops(await listScrapers(options.scrapersDir), options);

    const failuresPath = path.join(options.docsDir, FAILURES_FILE);
    const previous = await readFailures(failuresPath);
    const now = new Date();
    const failures = {};
    let ok = true;

    for (const { name, error } of results) {
        if (!error) continue;
        const since = normalizeDate(previous[name]) ?? now;
        failures[name] = since.toISOString();

        const days = (now - since) / DAY_MS;
        const prolonged = days >= FAILURE_LIMIT_DAYS;
        if (prolonged) ok = false;
        const title = prolonged
            ? `${Math.floor(days)}日間失敗が続いています`
            : `取得に失敗しました (${failures[name]} から)`;
        report(prolonged ? 'error' : 'warning', name, title, error);
    }

    await writeFailures(failuresPath, failures);
    printSummary(results);
    return ok;
}

/** 指定したショップだけを実行する。1店でも失敗すれば false を返す */
export async function runSelected(names, options) {
    const known = await listScrapers(options.scrapersDir);
    const unknown = names.filter((name) => !known.includes(name));
    if (unknown.length > 0) {
        console.error(
            `ショップが見つかりません: ${unknown.join(', ')}\n指定できる名前: ${known.join(', ')}`
        );
        return false;
    }

    const results = await runShops([...new Set(names)], options);
    for (const { name, error } of results) {
        if (error) report('error', name, '取得に失敗しました', error);
    }
    printSummary(results);
    return results.every(({ error }) => !error);
}
