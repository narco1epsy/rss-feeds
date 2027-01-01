import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTick } from 'node:timers/promises';
import { fetchJson, fetchText, postJson } from '../scrapers/lib/httpClient.js';

const URL = 'https://shop.example/';

// 応答を順に返す偽の fetch。本物の通信はしない
function mockFetch(t, ...responses) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    return t.mock.method(globalThis, 'fetch', async () => {
        assert.ok(responses.length > 0, '想定より多く fetch が呼ばれた');
        const response = responses.shift();
        if (response instanceof Error) throw response;
        return response;
    }).mock;
}

const status = (code) => new Response('', { status: code });

async function flush() {
    for (let i = 0; i < 5; i++) await nextTick();
}

test('5xx・429・通信エラーは、1秒、2秒と待ってリトライする', async (t) => {
    for (const failures of [
        [status(503), status(429)],
        [new TypeError('fetch failed'), status(500)],
    ]) {
        await t.test(async (t) => {
            const fetchMock = mockFetch(t, ...failures, new Response('ok'));
            const result = fetchText(URL);

            await flush();
            assert.equal(fetchMock.callCount(), 1);
            t.mock.timers.tick(999);
            await flush();
            assert.equal(fetchMock.callCount(), 1);
            t.mock.timers.tick(1);
            await flush();
            assert.equal(fetchMock.callCount(), 2);

            t.mock.timers.tick(1999);
            await flush();
            assert.equal(fetchMock.callCount(), 2);
            t.mock.timers.tick(1);
            assert.equal(await result, 'ok');
            assert.equal(fetchMock.callCount(), 3);
        });
    }
});

test('本文の受信中に失敗した場合もリトライする', async (t) => {
    const broken = new Response(
        new ReadableStream({ start: (controller) => controller.error(new Error('切断')) })
    );
    const fetchMock = mockFetch(t, broken, new Response('ok'));
    const result = fetchText(URL);

    await flush();
    t.mock.timers.tick(1000);
    assert.equal(await result, 'ok');
    assert.equal(fetchMock.callCount(), 2);
});

test('3回失敗したら最後のエラーを投げる', async (t) => {
    const fetchMock = mockFetch(t, status(500), status(502), status(503));
    const rejected = assert.rejects(fetchText(URL), /Failed request: 503/);

    await flush();
    t.mock.timers.tick(1000);
    await flush();
    t.mock.timers.tick(2000);
    await rejected;
    assert.equal(fetchMock.callCount(), 3);
});

test('404 はリトライしない', async (t) => {
    const fetchMock = mockFetch(t, status(404));
    await assert.rejects(fetchText(URL), /Failed request: 404/);
    assert.equal(fetchMock.callCount(), 1);
});

test('fetchJson: 既定のヘッダーを上書きでき、JSONを返す', async (t) => {
    const fetchMock = mockFetch(t, Response.json({ id: 1 }));
    assert.deepEqual(await fetchJson(URL, { 'User-Agent': 'custom' }), { id: 1 });

    const { headers } = fetchMock.calls[0].arguments[1];
    assert.equal(headers['User-Agent'], 'custom');
    assert.equal(headers.accept, 'application/json');
});

test('fetchJson: JSONでなければ、応答の先頭をエラーに含める', async (t) => {
    mockFetch(t, new Response('<html>\nメンテナンス中'));
    await assert.rejects(fetchJson(URL), /JSONではない応答 .*<html>\\nメンテナンス中/);
});

test('postJson: 本文とヘッダーを送り、JSONを返す。JSONでなければエラーにする', async (t) => {
    const fetchMock = mockFetch(t, Response.json({ id: 1 }), new Response('<html>'));
    assert.deepEqual(await postJson(URL, { query: '{}' }, { 'X-Token': 'token' }), { id: 1 });

    const { method, body, headers } = fetchMock.calls[0].arguments[1];
    assert.equal(method, 'POST');
    assert.equal(body, '{"query":"{}"}');
    assert.equal(headers['Content-Type'], 'application/json');
    assert.equal(headers['X-Token'], 'token');

    await assert.rejects(postJson(URL, {}), /JSONではない応答 .*<html>/);
});
