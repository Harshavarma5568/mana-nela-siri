import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, ArrowDown, Trash2 } from 'lucide-react'
import { imageTypes, readImage, type Upload } from './productImages'
import { catalogueIdentity } from './catalogueSlug'
import { actionLabels } from './management'
import type {
  Category,
  Product,
  Content,
  Command,
  Snapshot,
  Lifecycle,
} from './management'

export type Editor =
  | { kind: 'product'; product?: Product }
  | { kind: 'category'; category?: Category }
  | { kind: 'status'; product: Product; action: Lifecycle }
type Submit = (command: Command, manage?: boolean) => void
export function MoveButtons({
  name,
  index,
  count,
  move,
}: {
  name: string
  index: number
  count: number
  move: (step: 1 | -1) => void
}) {
  return (
    <>
      <button
        type="button"
        aria-label={'Move ' + name + ' up'}
        disabled={!index}
        onClick={() => move(-1)}
      >
        <ArrowUp size={16} />
      </button>
      <button
        type="button"
        aria-label={'Move ' + name + ' down'}
        disabled={index >= count - 1}
        onClick={() => move(1)}
      >
        <ArrowDown size={16} />
      </button>
    </>
  )
}
function IdentityFields({ name }: { name?: string }) {
  return (
    <label>
      Name
      <input name="name" required maxLength={120} defaultValue={name} />
    </label>
  )
}
function SeoFields({ item }: { item?: Category | Product }) {
  return (
    <details className="cm-advanced">
      <summary>Search engine settings (optional)</summary>
      <small>Leave blank to use the name and description automatically.</small>
      <label>
        SEO title
        <input name="seoTitle" maxLength={100} defaultValue={item?.seoTitle} />
      </label>
      <label>
        SEO description
        <textarea
          name="seoDescription"
          rows={2}
          maxLength={320}
          defaultValue={item?.seoDescription}
        />
      </label>
    </details>
  )
}
function ProductFields({
  product,
  categories,
  products,
  upload,
  live,
  images,
  change,
  loading,
}: {
  product?: Product
  categories: Category[]
  products: Product[]
  upload?: Upload
  live: boolean
  images: Content['images']
  change: (next: Content['images']) => void
  loading: (busy: boolean) => void
}) {
  const [error, setError] = useState('')
  const library = new Map<string, string>(
    [
      ['coconut-oil', 'Coconut Oil'],
      ['kusuma-oil', 'Kusuma Oil'],
      ['pure-peanut-oil', 'Peanut Oil'],
      ['sesame-oil', 'Sesame Oil'],
      ['sunflower-oil', 'Sunflower Oil'],
    ].map(([file, name]) => [
      import.meta.env.BASE_URL + 'optimized/' + file + '.webp',
      name,
    ]),
  )
  for (const item of products)
    for (const image of item.images)
      library.set(image.imageUrl, image.altText || item.name)
  function update(next: Content['images']) {
    change(next.map((image, sortOrder) => ({ ...image, sortOrder })))
  }
  const [progress, setProgress] = useState('')
  async function add(files: File[], replace?: number) {
    if (replace === undefined && images.length + files.length > 12)
      return setError('Choose up to 12 images per product.')
    if (live && !upload) return setError('Uploads unavailable.')
    setError('')
    loading(true)
    try {
      const next = [...images]
      for (const [i, file] of files.entries()) {
        const report = (percent: number) =>
          setProgress(
            'Image ' +
              (i + 1) +
              ' of ' +
              files.length +
              ' - ' +
              (percent === 100 ? 'Processing...' : percent + '%'),
          )
        report(0)
        const image = await readImage(file, upload, report)
        if (replace === undefined) next.push(image)
        else next[replace] = image
      }
      update(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot preview this file.')
    } finally {
      setProgress('')
      loading(false)
    }
  }
  return (
    <>
      <IdentityFields name={product?.name} />
      <label>
        Category
        <select
          name="category"
          required
          defaultValue={product?.categoryId ?? ''}
        >
          <option value="">Choose category</option>
          {categories.map(c => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.visible ? '' : ' (hidden)'}
            </option>
          ))}
        </select>
      </label>
      <label>
        Description
        <textarea
          name="description"
          rows={3}
          maxLength={5000}
          defaultValue={product?.description}
        />
      </label>
      {progress && <span role="status">{progress}</span>}
      <label>
        Product images
        <input
          type="file"
          multiple
          accept={imageTypes.join(',')}
          onChange={event => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (files.length) void add(files)
          }}
        />
      </label>
      {live && (
        <label>
          Product images (existing library)
          <select
            value=""
            disabled={images.length >= 12}
            onChange={e => {
              if (e.target.value)
                update([
                  ...images,
                  {
                    id: crypto.randomUUID(),
                    imageUrl: e.target.value,
                    altText: library.get(e.target.value) ?? '',
                    sortOrder: images.length,
                  },
                ])
            }}
          >
            <option value="">Choose image</option>
            {[...library].map(([url, name]) => (
              <option
                key={url}
                value={url}
                disabled={images.some(image => image.imageUrl === url)}
              >
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <small>
        Up to 12 JPEG, PNG or WebP images, 5 MiB each. First image is the cover.
      </small>
      {error && <p role="alert">{error}</p>}
      {images.map((image, index) => (
        <div key={image.id} className="cm-image">
          <img src={image.imageUrl} alt={image.altText || 'Product preview'} />
          <label>
            Image description {index + 1}
            <input
              value={image.altText ?? ''}
              onChange={event =>
                change(
                  images.map(i =>
                    i === image ? { ...image, altText: event.target.value } : i,
                  ),
                )
              }
            />
          </label>
          <div className="cm-actions">
            {index === 0 ? (
              <strong>Primary</strong>
            ) : (
              <button
                type="button"
                onClick={() =>
                  update([image, ...images.filter(i => i !== image)])
                }
              >
                Make primary
              </button>
            )}
            <label>
              Replace image {index + 1}
              <input
                type="file"
                accept={imageTypes.join(',')}
                onChange={event => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void add([file], index)
                }}
              />
            </label>
            <MoveButtons
              name={'image ' + (index + 1)}
              index={index}
              count={images.length}
              move={step => {
                const next = [...images]
                next.splice(index + step, 0, ...next.splice(index, 1))
                update(next)
              }}
            />
            <button
              type="button"
              aria-label={'Remove image ' + (index + 1)}
              onClick={() => update(images.filter(i => i !== image))}
            >
              <Trash2 size={16} />
            </button>
          </div>
        </div>
      ))}
      <SeoFields item={product} />
    </>
  )
}
export function CatalogueEditor({
  upload,
  live,
  editor,
  data,
  save,
  close,
  busy,
  retry,
  feedback,
}: {
  upload?: Upload
  live: boolean
  editor: Editor
  data: Snapshot
  save: Submit
  close: () => void
  busy: boolean
  retry: boolean
  feedback: ReactNode
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const [images, setImages] = useState(
    editor.kind === 'product' ? (editor.product?.images ?? []) : [],
  )
  const [reading, setReading] = useState(false)
  const [identityError, setIdentityError] = useState('')
  const [recover, setRecover] = useState<Category>()
  const allCategories = [...data.categories, ...(data.archivedCategories ?? [])]
  const [categoryKey] = useState(() =>
    editor.kind === 'category' && !editor.category
      ? crypto.randomUUID().replaceAll('-', '').slice(0, 16)
      : '',
  )
  useEffect(() => {
    const node = modal.current!
    node.showModal()
    return () => node.close()
  }, [])
  const title =
    editor.kind === 'status'
      ? actionLabels[editor.action] + ' ' + editor.product.name + '?'
      : editor.kind === 'category'
        ? editor.category
          ? 'Edit category'
          : 'Add category'
        : editor.product
          ? 'Edit product'
          : 'Add product'
  const submit =
    editor.kind === 'status'
      ? actionLabels[editor.action]
      : editor.kind === 'product' && !editor.product
        ? 'Save draft'
        : 'Save changes'
  return (
    <dialog
      ref={modal}
      aria-labelledby="cm-title"
      onCancel={e => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <form
        onChange={() => {
          setRecover(undefined)
          setIdentityError('')
        }}
        onSubmit={event => {
          event.preventDefault()
          if (busy || reading) return
          if (editor.kind === 'status')
            return save({
              kind: 'status',
              id: editor.product.id,
              action: editor.action,
            })
          const fields = new FormData(event.currentTarget)
          const field = (key: string) => String(fields.get(key) ?? '').trim()
          const name = field('name')
          setIdentityError('')
          if (!name) {
            setIdentityError('Enter a name.')
            return
          }
          if (editor.kind === 'category') {
            const match = allCategories.find(
              category =>
                category.id !== editor.category?.id &&
                category.name.trim().toLowerCase() === name.toLowerCase(),
            )
            if (match) {
              if (!editor.category && !match.visible) {
                setRecover(match)
                setIdentityError(
                  'This category is disabled or deleted. Restore it with its original URL?',
                )
              } else
                setIdentityError(
                  'This category name is already in use. Choose another name or edit the existing category.',
                )
              return
            }
          }
          const identity =
            editor.kind === 'category'
              ? catalogueIdentity(
                  name,
                  'category',
                  editor.category,
                  allCategories,
                  categoryKey,
                )
              : catalogueIdentity(
                  name,
                  'product',
                  editor.product,
                  data.products,
                )
          if (editor.kind === 'category')
            return save({
              kind: 'category',
              id: editor.category?.id,
              value: {
                ...identity,
                description: field('description'),
                seoTitle: field('seoTitle'),
                seoDescription: field('seoDescription'),
                visible: fields.has('visible'),
              },
            })
          save(
            {
              kind: 'product',
              id: editor.product?.id,
              value: {
                ...identity,
                categoryId: field('category'),
                description: field('description'),
                seoTitle: field('seoTitle'),
                seoDescription: field('seoDescription'),
                images,
              },
            },
            event.nativeEvent instanceof SubmitEvent &&
              event.nativeEvent.submitter?.getAttribute('value') === 'variants',
          )
        }}
      >
        {!live && <small>Development preview</small>}
        <h2 id="cm-title">{title}</h2>
        <fieldset disabled={busy || reading}>
          {editor.kind === 'category' ? (
            <>
              <IdentityFields name={editor.category?.name} />
              <label>
                Description
                <textarea
                  name="description"
                  maxLength={5000}
                  defaultValue={editor.category?.description}
                />
              </label>
              <SeoFields item={editor.category} />
              <label className="cm-check">
                <input
                  type="checkbox"
                  name="visible"
                  defaultChecked={editor.category?.visible ?? true}
                />
                Enabled
              </label>
            </>
          ) : editor.kind === 'product' ? (
            <ProductFields
              product={editor.product}
              categories={data.categories}
              products={data.products}
              live={live}
              upload={upload}
              images={images}
              change={setImages}
              loading={setReading}
            />
          ) : (
            <p>
              {editor.action === 'Archive'
                ? 'Delete this product from the storefront? Order history is preserved. You can restore it as a draft.'
                : live
                  ? 'This changes publication on the live storefront.'
                  : 'This changes only the sample publication status. The storefront and order history stay unchanged.'}
            </p>
          )}
        </fieldset>
        {identityError && <p role="alert">{identityError}</p>}
        {recover && (
          <button
            type="button"
            disabled={busy}
            onClick={() => save({ kind: 'restoreCategory', id: recover.id })}
          >
            Restore and enable {recover.name}
          </button>
        )}
        {feedback}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button disabled={busy || reading} className="cm-primary">
            {reading
              ? 'Reading images…'
              : busy
                ? 'Saving…'
                : retry
                  ? 'Retry save'
                  : submit}
          </button>
          {editor.kind === 'product' && (
            <button disabled={busy || reading} value="variants">
              Save and manage variants
            </button>
          )}
        </footer>
      </form>
    </dialog>
  )
}
