import type { Delivery } from './delivery'
import { deliveryErrors } from './delivery'

type Props = {
  details: Delivery
  onChange: (details: Delivery) => void
  attempted: boolean
}

export function DeliveryFields({ details, onChange, attempted }: Props) {
  const errors = attempted ? deliveryErrors(details) : {}
  function field(key: keyof Delivery, label: string) {
    const error = errors[key]
    const props = {
      required: true,
      name: key,
      value: details[key],
      'aria-invalid': !!error,
      'aria-describedby': error ? key + '-error' : undefined,
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) => onChange({ ...details, [key]: event.target.value }),
    }
    return (
      <div className="delivery-field">
        <label>
          {label}
          {key === 'address' ? (
            <textarea {...props} />
          ) : (
            <input
              {...props}
              type={key === 'phone' ? 'tel' : 'text'}
              inputMode={
                key === 'phone' || key === 'pincode' ? 'numeric' : 'text'
              }
            />
          )}
        </label>
        {error && <span id={key + '-error'}>{error}</span>}
      </div>
    )
  }
  return (
    <>
      <p>
        Demo only. Use fictional details. This browser stores demo orders
        locally.
      </p>
      {field('name', 'Full name')}
      {field('phone', 'Mobile number (10 digits)')}
      {field('address', 'Delivery address')}
      <div className="mns-form-row">
        {field('city', 'City or village')}
        {field('pincode', 'PIN code')}
      </div>
    </>
  )
}
