import { describe, it, expect } from 'vitest'
import { sampleOrders } from './operationsMock'
import { previewLedger } from './reconciliationMock'
import {
  decodeMessages,
  decodePayments,
  issues,
  lastEvent,
} from './reconciliation'
import { Conflict } from './validation'

const signal = new AbortController().signal
describe('Owner reconciliation preview', () => {
  it('limits automatic messages to verified, matched, unique captures', async () => {
    const client = previewLedger(sampleOrders())
    const { payments, messages } = await client.request(null, signal)
    expect(payments.flatMap(p => (p.issue ? [p.issue] : []))).toEqual(issues)
    expect(messages.map(m => m.paymentId)).toEqual(
      payments.filter(p => p.state === 'Captured').map(p => p.id),
    )
    const first = payments[0]
    for (const patch of [
      { verifiedPaise: null },
      { verifiedPaise: first.expected + 1 },
      { currency: 'USD' },
      { expected: 1.1 },
      { at: 'invalid' },
      { gatewayOrder: '' },
      { issue: 'Late capture' },
      { state: 'unknown' },
      { orderId: 'absent' },
    ]) {
      expect(() =>
        decodePayments([{ ...first, ...patch }], client.orders),
      ).toThrow()
    }
    expect(() =>
      decodePayments([first, { ...first, id: 'pay_copy' }], client.orders),
    ).toThrow()
    for (const p of payments.filter(p => p.state !== 'Captured')) {
      expect(() =>
        decodeMessages(
          [{ ...messages[0], paymentId: p.id, orderId: p.orderId }],
          payments,
        ),
      ).toThrow()
    }
    expect(() => decodeMessages([...messages, messages[0]], payments)).toThrow()
    for (const history of [
      [],
      [{ state: 'Sent', at: first.at }],
      [
        ...messages[3].history,
        { state: 'Queued', at: messages[3].history[2].at },
      ],
    ]) {
      expect(() =>
        decodeMessages([{ ...messages[0], history }], payments),
      ).toThrow()
    }
    const invalid = sampleOrders()
    Object.assign(invalid[0], { verified: false })
    expect(() => previewLedger(invalid)).toThrow()
  })
  it('recovers a lost response once and leaves paid orders untouched', async () => {
    const orders = sampleOrders()
    const before = structuredClone(orders)
    const client = previewLedger(orders)
    const retry = { key: 'same', orderId: orders[0].id, version: 2 }
    client.simulate('Lost response')
    await expect(client.request(retry, signal)).rejects.toThrow()
    const { messages } = await client.request(retry, signal)
    expect(messages[0].history.map(e => e.state)).toEqual([
      'Queued',
      'Failed',
      'Queued',
    ])
    expect(client.summary()).toEqual({ exceptions: 4, failures: 0 })
    for (const patch of [
      { key: 'another' },
      { version: 3 },
      { key: 'new', version: 3 },
      { orderId: orders[3].id, key: 'delivered', version: 3 },
    ]) {
      await expect(
        client.request({ ...retry, ...patch }, signal),
      ).rejects.toThrow(Conflict)
    }
    expect(orders).toEqual(before)
  })
  it('accepts only one concurrent retry and handles empty data', async () => {
    const client = previewLedger(sampleOrders())
    const results = await Promise.allSettled(
      ['a', 'b'].map(key =>
        client.request({ key, orderId: 'S-1074', version: 2 }, signal),
      ),
    )
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(
      lastEvent((await client.request(null, signal)).messages[0]).state,
    ).toBe('Queued')
    expect(await previewLedger([]).request(null, signal)).toEqual({
      payments: [],
      messages: [],
    })
  })
})
