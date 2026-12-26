import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

const productListSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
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
    where: { isActive: true },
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
      isActive: true,
    },
    select: productListSelect,
  });
}
