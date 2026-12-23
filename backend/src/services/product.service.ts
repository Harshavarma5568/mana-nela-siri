import { prisma } from "../config/prisma.js";

const productListSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  sortOrder: true,
  images: {
    orderBy: { sortOrder: "asc" as const },
    select: {
      id: true,
      imageUrl: true,
      altText: true,
      sortOrder: true,
    },
  },
  variants: {
    where: { isActive: true },
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      sku: true,
      packLabel: true,
      pricePaise: true,
      compareAtPricePaise: true,
      stockQuantity: true,
    },
  },
} as const;

export async function listActiveProducts() {
  return prisma.product.findMany({
    where: { isActive: true },
    orderBy: [
      { sortOrder: "asc" },
      { name: "asc" },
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
