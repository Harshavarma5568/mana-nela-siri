import { services, type QuoteSource } from './shipping'

// Synthetic UI fixtures only. They have no relationship to postal tariffs.
export const mockQuote: QuoteSource = async ({ pincode }, signal) => {
  await new Promise<void>(resolve => setTimeout(resolve, 350))
  signal.throwIfAborted()
  const now = Date.now()
  return {
    success: true,
    data: {
      city: 'Test Town',
      state: 'Test State',
      destination: pincode,
      serverTime: new Date(now).toISOString(),
      options: Object.entries(services).map(
        ([serviceId, serviceName], index) => ({
          serviceId,
          serviceName,
          quoteId: 'mock-' + serviceId,
          available: true,
          shippingFeePaise: index === 0 ? 1234 : 2345,
          unavailableReason: null,
          expiresAt: new Date(now + 60_000).toISOString(),
        }),
      ),
    },
  }
}
