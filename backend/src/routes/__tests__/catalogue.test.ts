import assert from "node:assert/strict";
import { once } from "node:events";
import test, { after, before, mock } from "node:test";
import express from "express";
import { errorHandler } from "../../middleware/error-handler.js";

// Synthetic fixture shared in shape and values with catalogueApi.test.ts.
const variant = {
  id: "variant", sku: "TEST", packLabel: "Test", stockQuantity: 0,
  pricePaise: 123, compareAtPricePaise: null,
};
const item = {
  category: { id: "category", name: "Fixture category" },
  id: "fixture", name: "Fixture", slug: "test-oil", description: null, seoTitle: "Fixture", seoDescription: "Copy", sortOrder: 0,
  images: [{ id: "image", imageUrl: "/photo", altText: null, sortOrder: 0 }],
  variants: [variant],
};

// Assert what Prisma is asked to filter, project and order independently of its result.
const select = {
  category: { select: { id: true, name: true } },
  id: true, name: true, slug: true, description: true, seoTitle: true, seoDescription: true, sortOrder: true,
  images: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { id: true, imageUrl: true, altText: true, sortOrder: true },
  },
  variants: {
    where: { isActive: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true, sku: true, packLabel: true, pricePaise: true,
      compareAtPricePaise: true, stockQuantity: true,
    },
  },
};
let result: unknown;
const queries: unknown[] = [];
async function query(args: unknown) {
  queries.push(args);
  if (result instanceof Error) throw result;
  return result;
}
mock.module(new URL("../../config/prisma.ts", import.meta.url), {
  namedExports: { prisma: { product: { findMany: query, findFirst: query } } },
});
const { default: router } = await import("../product.routes.js");
const app = express();
app.use("/api/products", router);
app.use(errorHandler);
const server = app.listen(0, "127.0.0.1");
before(async () => {
  if (!server.listening) await once(server, "listening");
});
after(() => server.close());

async function check(path: string, rows: unknown, status: number, body: unknown) {
  result = rows;
  queries.length = 0;
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/products${path}`);
  assert.equal(response.status, status);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
  assert.deepEqual(await response.json(), body);
}

test("list selects active rows in stable order and keeps zero-stock packs", async () => {
  await check("", [item], 200, { success: true, data: [item] });
  assert.deepEqual(queries, [{
    where: { isActive: true, status: "Published", category: { visible: true, archived: false } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
    select,
  }]);
});

test("detail uses the same projection and exact active slug", async () => {
  await check("/test-oil", item, 200, { success: true, data: item });
  assert.deepEqual(queries, [{ where: { slug: item.slug, isActive: true, status: "Published", category: { visible: true, archived: false } }, select }]);
});

test("empty catalogue and products without images or active packs are valid", async () => {
  await check("", [], 200, { success: true, data: [] });
  const empty = { ...item, images: [], variants: [] };
  await check("/test-oil", empty, 200, { success: true, data: empty });
});

test("unknown or inactive slug returns 404", async () => {
  await check("/missing", null, 404, { success: false, message: "Product not found." });
  assert.deepEqual(queries, [{ where: { slug: "missing", isActive: true, status: "Published", category: { visible: true, archived: false } }, select }]);
});

test("invalid slugs never reach Prisma", async () => {
  for (const slug of ["Upper", "bad--slug", "bad%2Fslug", "a".repeat(161), "%ZZ"]) {
    await check("/" + slug, null, 400, { success: false, message: "Invalid product slug." });
    assert.equal(queries.length, 0);
  }
});

const failure = { success: false, message: "An unexpected server error occurred." };
test("both database failure responses hide internal details", async t => {
  t.mock.method(console, "error", () => {});
  for (const path of ["", "/test-oil"]) {
    await check(path, new Error("internal test diagnostic"), 500, failure);
  }
});

test("invalid stored fields cannot produce a successful catalogue response", async t => {
  t.mock.method(console, "error", () => {});
  for (const change of [
    { pricePaise: 0 }, { pricePaise: 1.1 }, { stockQuantity: -1 },
    { compareAtPricePaise: -1 }, { sku: " " }, { packLabel: "" }, { id: "" },
  ]) {
    await check("", [{ ...item, variants: [{ ...variant, ...change }] }], 500, failure);
  }
  await check("/test-oil", { ...item, slug: "other" }, 500, failure);
});
