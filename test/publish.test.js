// scrape.yaml の復元・実行・公開の各ステップを、ローカルのbareリポジトリに対してそのまま実行する
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { makeTempDir } from './helpers.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const workflow = parse(
    await fs.readFile(path.join(ROOT, '.github/workflows/scrape.yaml'), 'utf-8')
);

function stepScript(name) {
    const step = workflow.jobs.build.steps.find((s) => s.name === name);
    assert.ok(step?.run, `scrape.yaml にステップ「${name}」がない`);
    assert.doesNotMatch(step.run, /\$\{\{/, '式を含むステップはローカルで実行できない');
    return step.run;
}

const RESTORE = stepScript('Restore previous feeds');
const SCRAPE = stepScript('Run scrapers');
const PUBLISH = stepScript('Publish to gh-pages root');

// Gitフックなどから渡る GIT_DIR などを消し、file 以外のプロトコルも禁止して、
// 何があっても本物のリポジトリとリモートに触れないようにする
function isolatedEnv(dir) {
    const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_TEST_CONTEXT$)/.test(key))
    );
    return {
        ...env,
        PATH: path.dirname(process.execPath) + path.delimiter + env.PATH,
        GIT_ALLOW_PROTOCOL: 'file',
        GIT_CONFIG_GLOBAL: path.join(dir, 'gitconfig'),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
    };
}

// 通信せず、渡された商品を返すスクレイパー
const scraper = (feedFile, items) => `
export default {
    title: 'SHOP',
    link: 'https://shop.example',
    feedFile: '${feedFile}',
    fetchItems: async () => (${JSON.stringify(items)}),
};
`;
const failing = (feedFile) => `
export default {
    title: 'SHOP',
    link: 'https://shop.example',
    feedFile: '${feedFile}',
    fetchItems: async () => { throw new Error('取得に失敗'); },
};
`;
const item = (name) => ({ title: name, link: `https://shop.example/${name}?a=1&b=2` });

async function setup(t) {
    const dir = await makeTempDir(t);
    const env = isolatedEnv(dir);
    await fs.writeFile(
        env.GIT_CONFIG_GLOBAL,
        '[user]\n\tname = test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n'
    );
    const remote = path.join(dir, 'remote.git');
    const remoteUrl = pathToFileURL(remote).href;

    const exec = (cwd, command, args, extraEnv = {}) => {
        const result = spawnSync(command, args, {
            cwd,
            env: { ...env, ...extraEnv },
            encoding: 'utf-8',
        });
        if (result.error) throw result.error;
        return result;
    };
    const git = (cwd, ...args) => {
        const result = exec(cwd, 'git', args);
        assert.equal(result.status, 0, `git ${args.join(' ')}\n${result.stderr}`);
        return result.stdout;
    };
    git(dir, 'init', '--quiet', '--bare', remote);

    let runs = 0;

    // ワークフロー1回分。Actionsと同じく、毎回新しいcheckoutで始める
    async function run(scrapers, { origin = remoteUrl } = {}) {
        const runDir = path.join(dir, `run${++runs}`);
        const work = path.join(runDir, 'work');
        const temp = path.join(runDir, 'temp');
        const outputFile = path.join(runDir, 'output');
        await fs.mkdir(path.join(work, 'scrapers'), { recursive: true });
        await fs.mkdir(temp);
        await fs.writeFile(outputFile, '');

        await fs.writeFile(path.join(work, 'package.json'), '{ "type": "module" }\n');
        await fs.writeFile(path.join(work, '.gitignore'), 'node_modules\n');
        await fs.cp(path.join(ROOT, 'scrapers/lib'), path.join(work, 'scrapers/lib'), {
            recursive: true,
        });
        await fs.copyFile(path.join(ROOT, 'run.js'), path.join(work, 'run.js'));
        for (const [name, source] of Object.entries(scrapers)) {
            await fs.writeFile(path.join(work, 'scrapers', name), source);
        }
        await fs.symlink(path.join(ROOT, 'node_modules'), path.join(work, 'node_modules'), 'dir');

        git(work, 'init', '--quiet');
        git(work, 'remote', 'add', 'origin', origin);
        git(work, 'add', '-A');
        git(work, 'commit', '--quiet', '-m', 'main');

        // Actionsの「shell: bash」と同じオプションで実行する
        const step = (script) =>
            exec(work, 'bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
                GITHUB_ACTIONS: 'true',
                GITHUB_OUTPUT: outputFile,
                RUNNER_TEMP: temp,
            });

        const restore = step(RESTORE);
        if (restore.status !== 0) return { restore };

        const scrape = step(SCRAPE);
        assert.equal(scrape.status, 0, scrape.stderr);
        const publish = step(PUBLISH);

        return {
            restore,
            scrape,
            publish,
            failed: /^failed=(\d)$/m.exec(await fs.readFile(outputFile, 'utf-8'))?.[1],
        };
    }

    // 公開済みの連続失敗の記録を書き換える
    async function setFailures(failures) {
        const clone = path.join(dir, 'clone');
        git(dir, 'clone', '--quiet', '--branch', 'gh-pages', remoteUrl, clone);
        await fs.writeFile(path.join(clone, 'failures.json'), JSON.stringify(failures));
        git(clone, 'commit', '--quiet', '-am', 'failures');
        git(clone, 'push', '--quiet', 'origin', 'gh-pages');
    }

    return {
        run,
        setFailures,
        files: () => git(remote, 'ls-tree', '--name-only', 'gh-pages').trim().split('\n').sort(),
        read: (file) => git(remote, 'show', `gh-pages:${file}`),
        head: () => git(remote, 'rev-parse', 'gh-pages').trim(),
        branches: () => git(remote, 'for-each-ref', '--format=%(refname:short)').trim(),
    };
}

function assertPublished(result, failed) {
    assert.equal(result.publish.status, 0, result.publish.stderr);
    assert.equal(result.failed, failed, result.scrape.stdout);
}

test('初回は gh-pages を作り、フィードと .nojekyll だけを公開する', async (t) => {
    const repo = await setup(t);
    assertPublished(await repo.run({ 'a.js': scraper('a.xml', [item('chair')]) }), '0');

    assert.deepEqual(repo.files(), ['.nojekyll', 'a.xml']);
    assert.match(repo.read('a.xml'), /chair\?a=1&amp;b=2/);
});

test('変更がなければコミットしない', async (t) => {
    const repo = await setup(t);
    const scrapers = { 'a.js': scraper('a.xml', [item('chair')]) };
    assertPublished(await repo.run(scrapers), '0');
    const before = repo.head();

    // 日付は秒単位なので、秒が変わってから実行する
    await new Promise((resolve) => setTimeout(resolve, 1100));
    assertPublished(await repo.run(scrapers), '0');
    assert.equal(repo.head(), before);
});

test('取得失敗と0件のショップは前回のフィードを残し、他は更新する', async (t) => {
    const repo = await setup(t);
    assertPublished(
        await repo.run({
            'a.js': scraper('a.xml', [item('chair')]),
            'b.js': scraper('b.xml', [item('desk')]),
            'c.js': scraper('c.xml', [item('lamp')]),
        }),
        '0'
    );
    const [b, c] = [repo.read('b.xml'), repo.read('c.xml')];

    const result = await repo.run({
        'a.js': scraper('a.xml', [item('sofa'), item('chair')]),
        'b.js': failing('b.xml'),
        'c.js': scraper('c.xml', []),
    });
    assertPublished(result, '0');
    assert.match(result.scrape.stdout, /::warning file=scrapers\/b\.js/);
    assert.match(result.scrape.stdout, /::warning file=scrapers\/c\.js/);

    assert.match(repo.read('a.xml'), /sofa/);
    assert.equal(repo.read('b.xml'), b);
    assert.equal(repo.read('c.xml'), c);
});

test('連続失敗の開始時刻を引き継ぎ、数日続いたら公開後に失敗、回復したら記録を消す', async (t) => {
    const repo = await setup(t);
    const a = { 'a.js': scraper('a.xml', [item('chair')]) };
    const b = { 'b.js': scraper('b.xml', [item('desk')]) };
    const brokenB = { 'b.js': failing('b.xml') };
    assertPublished(await repo.run({ ...a, ...b }), '0');

    assertPublished(await repo.run({ ...a, ...brokenB }), '0');
    assert.deepEqual(Object.keys(JSON.parse(repo.read('failures.json'))), ['b']);

    // 失敗が続いているだけなら、記録は変わらずコミットもしない
    const before = repo.head();
    assertPublished(await repo.run({ ...a, ...brokenB }), '0');
    assert.equal(repo.head(), before);

    await repo.setFailures({ b: '2026-01-01T00:00:00.000Z' });
    const result = await repo.run({ 'a.js': scraper('a.xml', [item('sofa')]), ...brokenB });
    assertPublished(result, '1');
    assert.match(result.scrape.stdout, /::error file=scrapers\/b\.js/);
    assert.match(repo.read('a.xml'), /sofa/);
    assert.match(repo.read('b.xml'), /desk/);
    assert.deepEqual(JSON.parse(repo.read('failures.json')), { b: '2026-01-01T00:00:00.000Z' });

    assertPublished(await repo.run({ ...a, ...b }), '0');
    assert.deepEqual(repo.files(), ['.nojekyll', 'a.xml', 'b.xml']);
});

test('スクレイパーを削除したショップのフィードは公開から外す', async (t) => {
    const repo = await setup(t);
    const a = { 'a.js': scraper('a.xml', [item('chair')]) };
    assertPublished(await repo.run({ ...a, 'b.js': scraper('b.xml', [item('desk')]) }), '0');
    assert.deepEqual(repo.files(), ['.nojekyll', 'a.xml', 'b.xml']);

    assertPublished(await repo.run(a), '0');
    assert.deepEqual(repo.files(), ['.nojekyll', 'a.xml']);
});

test('前回のフィードを確認できなければ、公開せずに止まる', async (t) => {
    const repo = await setup(t);
    const result = await repo.run(
        { 'a.js': scraper('a.xml', [item('chair')]) },
        { origin: 'file:///nonexistent/remote.git' }
    );
    assert.notEqual(result.restore.status, 0);
    assert.equal(result.publish, undefined);
    assert.equal(repo.branches(), '');
});
