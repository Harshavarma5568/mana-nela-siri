import { useEffect, useState } from 'react'
import { decodeCart, maxLines, maxUnits, type Line } from './apiCart'
import { readCatalogue } from './catalogueApi'
import type { CatalogueVariant, CatalogueProduct } from './catalogue'

function restore(key: string) {
  try {
    return decodeCart(localStorage.getItem(key))
  } catch {
    return null
  }
}

export function useApiCart(origin: string) {
  const key = 'mns:api-cart:v1:' + origin
  const [saved, setSaved] = useState(() => restore(key))
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const lines = saved ?? []
  useEffect(() => {
    function sync() {
      setSaved(restore(key))
      setMessage('')
    }
    window.addEventListener('storage', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [key])

  function save(next: Line[], notice = '') {
    try {
      if (JSON.stringify(restore(key)) !== JSON.stringify(saved)) {
        setSaved(restore(key))
        setMessage('Bag changed. Review it and try again.')
        return
      }
      localStorage.setItem(key, JSON.stringify(next))
      setSaved(next)
      setMessage(notice)
    } catch {
      setMessage('Could not save your bag. Check browser storage and retry.')
    }
  }
  function reduce(line: Line, remove = false) {
    save(
      remove || line.quantity === 1
        ? lines.filter(l => l !== line)
        : lines.map(l => (l === line ? { ...l, quantity: l.quantity - 1 } : l)),
    )
  }
  async function add(
    variant: CatalogueVariant,
    refresh: (items: readonly CatalogueProduct[]) => void,
  ) {
    const current = lines.find(l => l.productVariantId === variant.id)
    const quantity = (current?.quantity ?? 0) + 1
    if (!current && lines.length >= maxLines)
      return setMessage(
        'Your bag has reached the limit of ' + maxLines + ' different packs.',
      )
    if (quantity > maxUnits)
      return setMessage('Order limit reached for this pack.')
    if (variant.id.length > 128) return setMessage('This pack cannot be added.')
    setBusy(true)
    setMessage('')
    try {
      const catalogue = await readCatalogue(
        origin,
        new AbortController().signal,
      )
      refresh(catalogue.products)
      const latest = catalogue.findVariant(variant.id)
      if (!latest || latest.available === false || !latest.stockQuantity)
        return setMessage('This pack is unavailable.')
      if (latest.stockQuantity < quantity)
        return setMessage('Insufficient stock for this quantity.')
      if (latest.pricePaise !== variant.pricePaise)
        return setMessage('Price changed. Review the new price before adding.')
      const line = {
        productVariantId: variant.id,
        quantity,
        previousPricePaise: current?.previousPricePaise ?? latest.pricePaise,
      }
      save(
        current ? lines.map(l => (l === current ? line : l)) : [...lines, line],
        'Added to your bag.',
      )
    } catch {
      setMessage('Could not verify price and stock. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return {
    lines,
    reduce,
    add,
    blocked: busy || saved === null,
    message:
      saved === null
        ? 'Bag storage unavailable or invalid. Check site storage.'
        : busy
          ? 'Checking price and stock...'
          : message,
  }
}
export type ApiCart = ReturnType<typeof useApiCart>
