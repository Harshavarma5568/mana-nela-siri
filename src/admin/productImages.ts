import type { Content } from './management'

export type Upload = (
  file: File,
  progress: (percent: number) => void,
) => Promise<string>
export const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
export const maxImageBytes = 5 * 1024 * 1024
export async function readImage(
  file: File,
  upload?: Upload,
  progress: (percent: number) => void = () => {},
): Promise<Content['images'][number]> {
  if (!file.size || file.size > maxImageBytes)
    throw Error('Choose a nonempty image up to 5 MiB.')
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const starts = (bytes: number[], offset = 0) =>
    bytes.every((n, i) => head[i + offset] === n)
  const valid =
    file.type === 'image/png'
      ? starts([137, 80, 78, 71, 13, 10, 26, 10])
      : file.type === 'image/jpeg'
        ? starts([255, 216, 255])
        : file.type === 'image/webp' &&
          starts([82, 73, 70, 70]) &&
          starts([87, 69, 66, 80], 8)
  if (!valid)
    throw Error('Choose a JPEG, PNG or WebP file with matching content.')
  if (upload)
    return {
      id: crypto.randomUUID(),
      imageUrl: await upload(file, progress),
      altText: '',
      sortOrder: 0,
    }
  const imageUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(Error('Cannot read image.'))
    reader.readAsDataURL(file)
  })
  const image = new Image()
  image.src = imageUrl
  try {
    await image.decode()
  } catch {
    throw Error('Cannot decode this image.')
  }
  return { id: crypto.randomUUID(), imageUrl, altText: '', sortOrder: 0 }
}
