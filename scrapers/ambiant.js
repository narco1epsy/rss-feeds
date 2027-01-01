import { postJson } from './lib/httpClient.js';
import { normalizeText, normalizeDate } from './lib/normalize.js';

const SHOP_NAME = 'ambiant';
const SITE_URL = 'https://ambiant.jp';
const COLLECTION_URL = `${SITE_URL}/collections/antiques`;
const API_URL = `${SITE_URL}/api/2026-10/graphql.json`;
const STOREFRONT_TOKEN = '9ae7f5d83648ec4d45654360be9a86fb';

const QUERY = `query ($after: String) {
  collection(handle: "antiques") {
    products(first: 250, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        title
        handle
        availableForSale
        publishedAt
        description(truncateAt: 200)
        onlineStoreUrl
        featuredImage { url altText }
        priceRange {
          minVariantPrice { amount currencyCode }
        }
      }
    }
  }
}`;

async function fetchPage(after) {
    const { data, errors } = await postJson(
        API_URL,
        { query: QUERY, variables: { after } },
        { 'X-Shopify-Storefront-Access-Token': STOREFRONT_TOKEN }
    );
    // GraphQL は失敗しても 200 を返す
    if (errors?.length) {
        throw new Error(`GraphQL errors: ${errors.map((e) => e.message).join(', ')}`);
    }
    const products = data?.collection?.products;
    if (!products) throw new Error('コレクション antiques の商品が応答にありません');
    return products;
}

// 登録から時間がたって公開される商品は一覧の後ろに入るため、全ページを取得して公開日順に並べる
async function fetchItems() {
    const nodes = [];
    let after = null;
    do {
        const products = await fetchPage(after);
        nodes.push(...products.nodes);
        after = products.pageInfo.hasNextPage ? products.pageInfo.endCursor : null;
    } while (after);
    nodes.sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));

    return nodes.map((node) => {
        const link = node.onlineStoreUrl ?? `${SITE_URL}/products/${node.handle}`;
        const amount = node.priceRange?.minVariantPrice?.amount ?? '0';
        const currencyCode = node.priceRange?.minVariantPrice?.currencyCode ?? 'JPY';
        const price = `${Number(amount).toLocaleString('ja-JP')}${currencyCode}`;
        const stock = node.availableForSale ? '在庫あり' : '売切れ';
        const description = [normalizeText(node.description), `${price} / ${stock}`]
            .filter(Boolean)
            .join(' — ');

        return {
            title: normalizeText(node.title),
            link,
            date: normalizeDate(node.publishedAt),
            description,
            image: node.featuredImage?.url || undefined,
        };
    });
}

export default {
    title: SHOP_NAME,
    link: COLLECTION_URL,
    feedFile: 'ambiant.xml',
    fetchItems,
};
