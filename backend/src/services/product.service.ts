import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const publicProduct = { isActive: true, status: "Published", category: { visible: true, archived: false } };

const productListSelect = {
  category: { select: { id: true, name: true } },
  id: true,
  name: true,
  slug: true,
  description: true, seoTitle: true, seoDescription: true,
  sortOrder: true,
  images: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      imageUrl: true,
      altText: true,
      sortOrder: true,
    },
  },
  variants: {
    where: { isActive: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      sku: true,
      packLabel: true,
      pricePaise: true,
      compareAtPricePaise: true,
      stockQuantity: true,
    },
  },
} satisfies Prisma.ProductSelect;

export async function listActiveProducts() {
  return prisma.product.findMany({
    where: publicProduct,
    orderBy: [
      { sortOrder: "asc" },
      { name: "asc" },
      { id: "asc" },
    ],
    select: productListSelect,
  });
}

export async function getActiveProductBySlug(slug: string) {
  return prisma.product.findFirst({
    where: {
      slug,
      ...publicProduct,
    },
    select: productListSelect,
  });
}
