import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function makeTempDir(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rss-feeds-test-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    return dir;
}
