import { it, expect } from 'vitest'
import { sampleOrders } from './operationsMock'
import { previewLedger } from './reconciliationMock'
import { report, csv } from './reports'
const orders = sampleOrders()
async function ledger() {
  return (
    await previewLedger(orders).request(null, new AbortController().signal)
  ).payments
}
it('counts unique matched orders and preserves fulfilment', async () => {
  const payments = await ledger()
  const result = report(orders, [
    ...payments,
    payments[0],
    { ...payments[0], id: 'duplicate' },
  ])
  expect(result.count).toBe(orders.length)
  expect(result.captured).toBe(orders.reduce((sum, o) => sum + o.totalPaise, 0))
  expect(result.gross).toBe(
    orders.reduce(
      (sum, o) => sum + o.totalPaise - o.shippingPaise - o.taxPaise,
      0,
    ),
  )
  expect(result.products.reduce((sum, r) => sum + r.gross, 0)).toBe(
    result.gross,
  )
  expect(result.fulfilment.reduce((sum, r) => sum + r[1], 0)).toBe(
    orders.length,
  )
  expect(
    report(
      orders,
      payments.filter(p => p.state !== 'Captured'),
    ).gross,
  ).toBe(0)
  expect(result.netCollected).toBeNull()
})
it('uses inclusive India dates and Monday weeks', async () => {
  const p = { ...(await ledger())[0], at: '2026-12-20T18:30:00.000Z' }
  expect(report(orders, [p], '', '2026-12-20').count).toBe(0)
  expect(
    report(orders, [p], '2026-12-21', '2026-12-21', 'Weekly').periods[0].label,
  ).toBe('2026-12-21')
  expect(report(orders, [p], '', '', 'Monthly').periods[0].label).toBe(
    '2026-12',
  )
})
it('requires complete refunds and separate allocation', async () => {
  const p = (await ledger())[0]
  const r = {
    id: 'a',
    paymentId: p.id,
    verified: true,
    status: 'processed' as const,
    paise: 150,
  }
  const feed = {
    complete: true,
    records: [
      r,
      r,
      { ...r, id: 'b', verified: false },
      { ...r, id: 'c', status: 'pending' as const },
    ],
  }
  const run = (input: Parameters<typeof report>[5]) =>
    report(orders, [p], '', '', 'Daily', input)
  expect(run({ ...feed, complete: false }).refunds).toBeNull()
  expect(run(feed)).toMatchObject({
    refunds: 150,
    netCollected: p.expected - 150,
    netMerchandise: null,
  })
  const result = run({
    complete: true,
    records: [{ ...r, merchandisePaise: 100 }],
  })
  expect(result.netMerchandise).toBe(result.gross - 100)
})
it('quotes delimiters and neutralizes formulas', () => {
  for (const s of [' =1', '+2', '-1', '@SUM', '\ttext', '\r=1', '\u200b=1'])
    expect(csv([[s]])[1]).toBe("'")
  expect(csv([['a,"b', 12]])).toBe('"a,""b","12"')
})
