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
  - `runner.js`: 並列実行、失敗の集計と記録。BASEのショップは同時にアクセスせず、間隔を空ける
  - `feedBuilder.js`: 取得した商品からのフィードの組み立て。商品名の空白の整理、重複の除去、商品名やURLのない商品と不正な画像URLの除外もここで行い、除いたら警告する
  - `previousFeed.js`: 前回のフィードの読み込み、日付の引き継ぎ、一覧から外れた商品の保持(全体で150件まで)
  - `feedWriter.js`: 前回のフィードとの統合、検証、書き出し
  - `httpClient.js`: タイムアウトとリトライ付きの通信
  - `normalize.js`: 文字列、URL、日付の整形
  - `scrapeBaseShop.js` / `scrapeWixStore.js` / `scrapeWordpress.js`: BASE / Wix / WordPress の共通スクレイパー
- `test/`: `node:test` によるテスト
- `.github/workflows/scrape.yaml`: 毎時の生成と公開。`main` でスクレイパーなどを変更したときにも動く
- `docs/`: 実行時の一時的な出力先。`main` にはコミットしない

配信しているのは `gh-pages` ブランチの直下にあるXML。`scrape.yaml` が次の順に処理する。

1. 前回のフィードを `gh-pages` から `docs/` に復元する。対応するスクレイパーがないフィードは捨てる
2. 全スクレイパーを実行する。失敗したショップは前回のフィードが残る
3. `docs/` のXMLと `failures.json` を `gh-pages` に公開する。変更がなければコミットしない
4. 失敗が3日以上続いているショップがあれば、公開した後でジョブを失敗にする。それまでは警告だけを出す

`failures.json` は、失敗が続いているショップと、その開始時刻の記録。成功すると消える。

## 守ること

- **検証で本物の `gh-pages` にpushしない。** 公開処理の確認には `test/publish.test.js` を使う。このテストは `scrape.yaml` の各ステップを、一時フォルダのbareリポジトリに対して実行する。手元で公開ステップを直接実行しない(作業ツリーのファイルも消える)
- `scrape.yaml` の「Restore previous feeds」「Run scrapers」「Publish to gh-pages root」は、テストが名前で探す。名前を変えるときはテストも直す。中に `${{ }}` は書かない
- テストで本物のサイトに接続しない。`fetch` は差し替える
- テストファイルは `test/<対象>.test.js` とする。`test` で始まる `.js` は手元用として `.gitignore` で除外しているため、コミットされない
- フィードのファイル名は、スクレイパー内に `'shop.xml'` のようにシングルクォートの文字列で書く。復元ステップがこの文字列を探し、見つからないフィードを捨てる

## スクレイパーの追加

### 1. 調査

URLを渡されたら、コードを書く前に必ず次の順で調べる。
調査せずにエンドポイント、セレクタ、APIパスを推測で提示しない。ほかのプラットフォーム(Shopify、WooCommerceなど)の既知のパターンも、確認せずに流用しない。

1. **HTML**: ページを取得し、次を確認する
   - `<script src="...">` のURL
   - 埋め込みJSON、JSON-LD、schema.org、microdata
   - 商品一覧のセレクタ
2. **フロントエンドのJS**: 見つけたJSを取得し、`fetch(`、`XMLHttpRequest`、`axios`、`$.ajax`、`graphql`、`admin-ajax`、`/api/` を探す
   - WordPressでは `ajax_object.ajax_url` と `ajaxurl` も確認し、`admin-ajax.php` の `action` 名と送信パラメータを特定する
   - 候補ごとに、送信先URL、HTTPメソッド、ヘッダー、パラメータ、レスポンス形式を特定する

### 2. 比較と採用

候補を「通信」「構造化データ」「HTML抽出」の3系統に分け、それぞれ次を簡潔に示す。

- 商品名、商品URL、画像URLの取得位置(セレクタ、JSONパス、キー名など)
- 取得できる項目
- 壊れにくさ
- GitHub Actions上で通る見込み

どれを採用するかはユーザーが決める。採用が決まってからコードを書く。詳細ページの取得は原則として考えない。

### 3. 実装

- ES Modulesで書き、`{ title, link, feedFile, fetchItems }` を default export する。`fetchItems` は商品の配列を、ショップの一覧と同じ順で返す。引数の `knownLinks`(前回のフィードにある商品URLのSet)と `warn`(失敗にせず警告を出す関数)は、複数ページを取得するときに使う。import しただけで通信しないようにする
- BASE、Wix、WordPressのショップでは `scrapers/lib/` の共通スクレイパーを使う
- 通信は `httpClient.js` を通す。フィードの作成と書き出しは `runner.js` が行う
- 商品名、商品URL、画像URLを必ず取得する。URLは絶対URLにする(`normalizeUrl`)
- 重複の除去や、商品名やURLが空の商品の除外は `feedBuilder.js` に任せる。スクレイパーで黙って捨てると、セレクタが壊れても気づけない
- `title` には商品名だけを入れる
- `description` には、価格や在庫など一覧から取れる情報をまとめる。画像URLは `image` に渡す
- 日付は、ショップから取れるときだけ `date` に渡す。なければ `writeFeed` が初めて見つけた日付を補い、次回以降も引き継ぐ。既知の商品より後ろに初めて現れた商品は、繰り上がった古い商品とみなし、直前の既知の商品の日付を付ける
- 商品が0件なら `writeFeed` がエラーにする。取得の失敗を握りつぶさない
