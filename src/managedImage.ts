export function managedImage(url: string) {
  return /^(?:https:\/\/[a-zA-Z0-9.-]+\/products|(?:https?:\/\/[a-zA-Z0-9.:[\]-]+)?\/product-uploads)\/[a-f0-9-]{36}\.webp$/.test(
    url,
  )
}
