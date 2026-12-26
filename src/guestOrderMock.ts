import { stages, type GuestAccess, type Receipt } from './guestOrder'

export const trackingFixtures = {
  ...stages,
  pending: 'Update pending',
  unavailable: 'Unavailable',
  error: 'Network error',
}
type Fixture = keyof typeof trackingFixtures
export function guestOrderMock(receipt: Receipt) {
  const proof = crypto.randomUUID()
  let fixture: Fixture = 'awaiting_packing'
  let updatedAt = new Date().toISOString()
  const { order, review, service } = receipt
  const identity = {
    orderId: order.orderId,
    orderNumber: order.orderNumber,
    shippingServiceId: service,
    paymentStatus: 'CAPTURED',
    orderStatus: 'CONFIRMED',
    reconciliationStatus: 'CLEAR',
  }
  const denied = { success: false, code: 'UNAVAILABLE' }
  async function allowed(
    access: Parameters<GuestAccess['order']>[0],
    signal: AbortSignal,
  ) {
    await new Promise<void>(resolve => setTimeout(resolve, 300))
    signal.throwIfAborted()
    return access.proof === proof && access.orderNumber === order.orderNumber
  }
  const access: GuestAccess = {
    proof,
    order: async (credentials, signal) =>
      (await allowed(credentials, signal))
        ? {
            success: true,
            data: { ...identity, ...review, currency: order.currency },
          }
        : denied,
    shipment: async (credentials, signal) => {
      if (!(await allowed(credentials, signal)) || fixture === 'unavailable')
        return denied
      if (fixture === 'error') throw Error()
      const shipped = ['dispatched', 'in_transit', 'delivered'].includes(
        fixture,
      )
      const time = new Date().toISOString()
      return {
        success: true,
        data: {
          ...identity,
          status: fixture,
          carrier: 'India Post',
          updatedAt,
          serverTime: time,
          consignmentNumber: shipped ? 'MOCK-PARCEL-001' : null,
        },
      }
    },
  }
  return {
    access,
    select(value: string) {
      if (Object.hasOwn(trackingFixtures, value) && fixture !== value) {
        fixture = value as Fixture
        updatedAt = new Date().toISOString()
      }
    },
  }
}
export type GuestPreview = ReturnType<typeof guestOrderMock>
