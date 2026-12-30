export function oilArtwork(name: string): string | undefined {
  const n = name.toLowerCase()
  const base = import.meta.env.BASE_URL + 'brand/mana-nela-siri-'
  if (n.includes('black') && n.includes('sesame'))
    return base + 'BlackSesameOil.png'
  if (n.includes('white') && n.includes('sesame'))
    return base + 'WhiteSesameOil.png'
  if (n.includes('sesame') || n.includes('nuvvula'))
    return base + 'SesameOil.png'
  if (n.includes('sunflower')) return base + 'SunflowerOil.png'
  if (n.includes('peanut') || n.includes('groundnut'))
    return base + 'PeanutOil.png'
  if (n.includes('kusuma') || n.includes('safflower'))
    return base + 'KusumaOil.png'
  if (n.includes('coconut')) return base + 'CoconutOil.png'
}

export function OrderPackingAnimation({ product }: { product: string }) {
  const image = oilArtwork(product)
  return (
    <figure className="lux-packing">
      <div className="lux-scene" aria-hidden="true">
        <div className="lux-halo" />
        <div className="lux-orbit" />
        <div className="lux-parcel">
          <div className="lux-box-back" />
          {image && <img className="lux-bottle" src={image} alt="" />}
          <div className="lux-box-front">
            <img
              src={import.meta.env.BASE_URL + 'optimized/logo.webp'}
              alt=""
            />
            <span>PACKED WITH CARE</span>
          </div>
          <div className="lux-box-lid" />
          <div className="lux-ribbon" />
          <div className="lux-seal">
            <svg viewBox="0 0 32 32">
              <path
                d="M8 16l6 6 11-13"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </div>
        <div className="lux-floor" />
      </div>
      <figcaption>
        Packaging illustration · Follow tracking for actual dispatch.
      </figcaption>
    </figure>
  )
}
