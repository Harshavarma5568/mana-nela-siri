import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, ArrowDown, Trash2 } from 'lucide-react'
import { imageTypes, readImage } from './productImages'
import { catalogueIdentity } from './catalogueSlug'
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
function ProductFields({
  product,
  categories,
  products,
  live,
  images,
  change,
  loading,
}: {
  product?: Product
  categories: Category[]
  products: Product[]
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
  async function add(files: File[]) {
    setError('')
    loading(true)
    try {
      const next = [...images]
      for (const file of files) next.push(await readImage(file))
      update(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot preview this file.')
    } finally {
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
      {!live && (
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
      )}
      {live ? (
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
          <small>Choose an existing image. New uploads are not enabled.</small>
        </label>
      ) : (
        <small>
          JPEG, PNG or WebP up to 5 MiB each. First image is the cover.
        </small>
      )}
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
      <details className="cm-advanced">
        <summary>Search engine settings</summary>
        <label>
          SEO title
          <input
            name="seoTitle"
            maxLength={100}
            defaultValue={product?.seoTitle}
          />
        </label>
        <label>
          SEO description
          <textarea
            name="seoDescription"
            rows={2}
            maxLength={320}
            defaultValue={product?.seoDescription}
          />
        </label>
      </details>
    </>
  )
}
export function CatalogueEditor({
  live,
  editor,
  data,
  save,
  close,
  busy,
  retry,
  feedback,
}: {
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
      ? editor.action + ' ' + editor.product.name + '?'
      : editor.kind === 'category'
        ? editor.category
          ? 'Edit category'
          : 'Add category'
        : editor.product
          ? 'Edit product'
          : 'Add product'
  const submit =
    editor.kind === 'status'
      ? editor.action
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
          if (
            editor.kind === 'category' &&
            data.categories.some(
              category =>
                category.id !== editor.category?.id &&
                category.name.trim().toLowerCase() === name.toLowerCase(),
            )
          ) {
            setIdentityError('A category with this name already exists.')
            return
          }
          const identity =
            editor.kind === 'category'
              ? catalogueIdentity(
                  name,
                  'category',
                  editor.category,
                  data.categories,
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
              value: { ...identity, visible: fields.has('visible') },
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
              <label className="cm-check">
                <input
                  type="checkbox"
                  name="visible"
                  defaultChecked={editor.category?.visible ?? true}
                />
                Visible
              </label>
            </>
          ) : editor.kind === 'product' ? (
            <ProductFields
              product={editor.product}
              categories={data.categories}
              products={data.products}
              live={live}
              images={images}
              change={setImages}
              loading={setReading}
            />
          ) : (
            <p>
              {editor.action === 'Archive'
                ? 'Archiving is final. Product and variant references are retained.'
                : live
                  ? 'This changes publication on the live storefront.'
                  : 'This changes only the sample publication status. The storefront and order history stay unchanged.'}
            </p>
          )}
        </fieldset>
        {identityError && <p role="alert">{identityError}</p>}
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
