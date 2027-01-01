# rss-feeds

家具・雑貨ショップの商品一覧からRSSフィードを生成し、GitHub Pagesで配信するリポジトリ。

## コマンド

- `npm ci`: 依存パッケージを入れる(Node.js 24以上)
- `npm run lint`: ESLintとPrettierの検査。`npm run lint -- --fix` で自動修正
- `npm test`: テスト。ショップのサイトにも本物のリモートにも接続しない
- `node run.js <shop>`: 指定したショップだけ実行し、`docs/` にXMLを出力する(ショップのサイトに接続する)。`<shop>` は `scrapers/` のファイル名から `.js` を除いたもの
- `node run.js`: 全ショップを実行する

変更したら `npm run lint` と `npm test` を通す。PRでも `.github/workflows/test.yaml` が同じものを実行する。

## 構成

- `run.js`: 実行の入口。取得、検証、書き出しは `scrapers/lib/runner.js` がまとめて行う
- `scrapers/*.js`: ショップごとのスクレイパー。1ファイルが1フィードに対応し、ショップ情報と `fetchItems` を default export する
- `scrapers/lib/`: 共通処理
- `test/`: `node:test` によるテスト
- `.github/workflows/scrape.yaml`: 毎時の生成と公開。`main` でスクレイパーなどを変更したときにも動く
- `docs/`: 実行時の一時的な出力先。`main` にはコミットしない

配信しているのは `gh-pages` ブランチの直下にあるXML。

## 守ること

- **検証で本物の `gh-pages` にpushしない。** 公開処理の確認には `test/publish.test.js` を使う。このテストは `scrape.yaml` の各ステップを、一時フォルダのbareリポジトリに対して実行する。手元で公開ステップを直接実行しない
- `scrape.yaml` の「Restore previous feeds」「Run scrapers」「Publish to gh-pages root」は、テストが名前で探す。名前を変えるときはテストも直す。中に `${{ }}` は書かない
- テストで本物のサイトに接続しない。`fetch` は差し替える
- テストファイルは `test/<対象>.test.js` とする。`test` で始まる `.js` は手元用として `.gitignore` で除外しているため、コミットされない
- フィードのファイル名は、スクレイパー内に `'shop.xml'` のようにシングルクォートの文字列で書く。復元ステップがこの文字列を探し、見つからないフィードを捨てる
- BASEのショップには同時にアクセスしない。別ドメインでも同じサーバーなので、`accessGroup` でまとめて間隔を空ける

## スクレイパーの追加

- 先に実際のページと通信を調べ、取得方法の候補を比較して示す。どれを採用するかはユーザーが決め、決まってからコードを書く
- エンドポイントやセレクタを推測で提示しない
- 詳細ページは原則として取得しない
- `fetchItems` は商品をショップの一覧と同じ順で返す。日付の補完がこの順番に依存している
- 商品名やURLが空の商品をスクレイパーで除かない。`feedBuilder.js` が除いて警告するので、セレクタの故障に気づける
