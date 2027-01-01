import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { runAll, runSelected, runShops } from '../scrapers/lib/runner.js';
import { makeTempDir } from './helpers.js';

const START = new Date('2026-01-01T00:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

// 実行の開始と終了を globalThis.runnerEvents に記録するスクレイパー
const scraper = (name, { group, fail = false } = {}) => `
export default {
    title: '${name}',
    link: 'https://${name}.example',
    feedFile: '${name}.xml',
    accessGroup: ${JSON.stringify(group)},
    async fetchItems() {
        globalThis.runnerEvents.push({ name: '${name}', type: 'start', at: performance.now() });
        await new Promise((resolve) => setTimeout(resolve, 20));
        globalThis.runnerEvents.push({ name: '${name}', type: 'end', at: performance.now() });
        if (${fail}) throw new Error('100% 失敗\\n::error::偽の命令');
        return [{ title: '椅子', link: 'https://${name}.example/chair' }];
    },
};
`;

async function setup(t, scrapers) {
    const dir = await makeTempDir(t);
    const options = {
        scrapersDir: path.join(dir, 'scrapers'),
        docsDir: path.join(dir, 'docs'),
        interval: 0,
    };
    await fs.mkdir(options.scrapersDir);
    await fs.writeFile(path.join(dir, 'package.json'), '{ "type": "module" }');
    for (const [name, source] of Object.entries(scrapers)) {
        await fs.writeFile(path.join(options.scrapersDir, `${name}.js`), source);
    }

    globalThis.runnerEvents = [];
    t.after(() => delete globalThis.runnerEvents);

    const actions = process.env.GITHUB_ACTIONS;
    process.env.GITHUB_ACTIONS = 'true';
    t.after(() => {
        if (actions === undefined) delete process.env.GITHUB_ACTIONS;
        else process.env.GITHUB_ACTIONS = actions;
    });

    const logs = [];
    t.mock.method(console, 'log', (line) => logs.push(line));
    t.mock.method(console, 'warn', () => {});
    t.mock.method(console, 'error', () => {});

    const failuresPath = path.join(options.docsDir, 'failures.json');
    return {
        options,
        logs,
        failuresPath,
        failures: async () => JSON.parse(await fs.readFile(failuresPath, 'utf-8')),
        feeds: async () =>
            (await fs.readdir(options.docsDir)).filter((name) => name.endsWith('.xml')).sort(),
    };
}

test('同時に実行するのは4店まで。同じ accessGroup は間隔を空けて1店ずつ', async (t) => {
    const grouped = ['g1', 'g2', 'g3'];
    const names = [...grouped, 's1', 's2', 's3', 's4', 's5', 's6'];
    const { options } = await setup(
        t,
        Object.fromEntries(
            names.map((name) => [
                name,
                scraper(name, { group: grouped.includes(name) ? 'G' : undefined }),
            ])
        )
    );

    const results = await runShops(names, { ...options, interval: 50 });
    assert.deepEqual(
        results,
        names.map((name) => ({ name }))
    );

    let running = 0;
    let max = 0;
    for (const { type } of globalThis.runnerEvents) {
        running += type === 'start' ? 1 : -1;
        max = Math.max(max, running);
    }
    assert.equal(max, 4);

    const events = globalThis.runnerEvents.filter(({ name }) => grouped.includes(name));
    assert.deepEqual(
        events.map(({ name, type }) => `${name} ${type}`),
        grouped.flatMap((name) => [`${name} start`, `${name} end`])
    );
    // タイマーの誤差を見込んで、少し短めに確かめる
    assert.ok(events[2].at - events[1].at >= 45);
    assert.ok(events[4].at - events[3].at >= 45);
});

test('取得や読み込みに失敗しても他の店は書き出し、3日続くまでは警告にとどめる', async (t) => {
    const { options, logs, failures, feeds } = await setup(t, {
        good: scraper('good'),
        bad: scraper('bad', { fail: true }),
        broken: 'export default {',
    });
    t.mock.timers.enable({ apis: ['Date'], now: START });
    const since = { bad: START.toISOString(), broken: START.toISOString() };

    assert.equal(await runAll(options), true);
    assert.deepEqual(await feeds(), ['good.xml']);
    assert.deepEqual(await failures(), since);

    const annotations = logs.filter((line) => line.startsWith('::'));
    assert.equal(annotations.length, 2);
    assert.match(annotations[0], /^::warning file=scrapers\/bad\.js,title=bad .*100%25 失敗%0A::/);
    assert.ok(annotations.every((line) => !line.includes('\n')));
    assert.equal(logs.at(-1), '成功 1店 / 失敗 2店 (bad, broken)');

    t.mock.timers.setTime(START.getTime() + 3 * DAY_MS - 1);
    assert.equal(await runAll(options), true);

    t.mock.timers.setTime(START.getTime() + 3 * DAY_MS);
    assert.equal(await runAll(options), false);
    assert.ok(logs.some((line) => line.startsWith('::error file=scrapers/bad.js')));
    assert.deepEqual(await failures(), since);
});

test('回復した店と削除した店は記録から消し、残りがなければファイルも消す', async (t) => {
    const { options, failuresPath } = await setup(t, { good: scraper('good') });
    await fs.mkdir(options.docsDir);
    const old = START.toISOString();
    await fs.writeFile(failuresPath, JSON.stringify({ good: old, deleted: old }));

    assert.equal(await runAll(options), true);
    await assert.rejects(fs.access(failuresPath), { code: 'ENOENT' });
});

test('記録が壊れていても実行を続け、開始時刻を付け直す', async (t) => {
    const { options, failures, failuresPath } = await setup(t, {
        bad: scraper('bad', { fail: true }),
    });
    await fs.mkdir(options.docsDir);
    t.mock.timers.enable({ apis: ['Date'], now: START });

    for (const content of ['{', 'null', '{"bad":"不明"}']) {
        await fs.writeFile(failuresPath, content);
        assert.equal(await runAll(options), true);
        assert.deepEqual(await failures(), { bad: START.toISOString() });
    }
});

test('店を指定すると、その店だけを実行し、記録には触れない', async (t) => {
    const { options, feeds, failuresPath } = await setup(t, {
        a: scraper('a'),
        b: scraper('b'),
        bad: scraper('bad', { fail: true }),
    });

    assert.equal(await runSelected(['a'], options), true);
    assert.deepEqual(await feeds(), ['a.xml']);

    assert.equal(await runSelected(['bad'], options), false);
    assert.equal(await runSelected(['b', 'unknown'], options), false);
    assert.deepEqual(await feeds(), ['a.xml']);
    await assert.rejects(fs.access(failuresPath), { code: 'ENOENT' });
});

test('BASE: 24件を超える追加も、上限ページ内ならすべてフィードに載る', async (t) => {
    const lib = new URL('../scrapers/lib/scrapeBaseShop.js', import.meta.url).href;
    const { options } = await setup(t, {
        base: `
import { defineBaseShop } from '${lib}';
export default defineBaseShop({
    title: 'BASE', siteUrl: 'https://base.example', feedFile: 'base.xml', pageInterval: 0,
});`,
    });
    let newest = 30;
    t.mock.method(globalThis, 'fetch', async (url) => {
        const page = Number(/load_items\/(\d+)/.exec(url)[1]);
        const ids = Array.from({ length: newest }, (_, i) => newest - i);
        return Response.json(
            ids
                .slice((page - 1) * 24, page * 24)
                .map((id) => ({ title: `商品${id}`, url: `https://base.example/items/${id}` }))
        );
    });
    const read = async () => {
        const xml = await fs.readFile(path.join(options.docsDir, 'base.xml'), 'utf-8');
        return [...xml.matchAll(/<guid[^>]*>.*?\/items\/(\d+)<[\s\S]*?<pubDate>(.*?)</g)].map(
            ([, id, date]) => ({ id: Number(id), date: new Date(date).getTime() })
        );
    };
    t.mock.timers.enable({ apis: ['Date'], now: START });
    assert.equal(await runAll(options), true);
    assert.equal((await read()).length, 24); // 30〜7

    newest = 100; // 70件の追加
    const later = START.getTime() + DAY_MS;
    t.mock.timers.setTime(later);
    assert.equal(await runAll(options), true);

    const items = await read();
    assert.deepEqual(
        items.filter(({ date }) => date === later).map(({ id }) => id),
        Array.from({ length: 70 }, (_, i) => 100 - i)
    );
    // 3ページ目(52〜29)で前回の商品に届く。一覧から外れた 28〜7 も残る
    assert.equal(items.length, 94);
    assert.ok(items.filter(({ id }) => id <= 30).every(({ date }) => date === START.getTime()));
});
