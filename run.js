// 全ショップ、または引数で指定したショップのフィードを作る
//   node run.js          全ショップ。連続失敗の開始時刻を docs/failures.json に記録する
//   node run.js jokei    指定したショップだけ。記録には触れず、失敗したら終了コード1にする
import { fileURLToPath } from 'node:url';
import { runAll, runSelected } from './scrapers/lib/runner.js';

const dirs = {
    scrapersDir: fileURLToPath(new URL('scrapers', import.meta.url)),
    docsDir: fileURLToPath(new URL('docs', import.meta.url)),
};
const names = process.argv.slice(2);

const ok = names.length > 0 ? await runSelected(names, dirs) : await runAll(dirs);
process.exitCode = ok ? 0 : 1;
