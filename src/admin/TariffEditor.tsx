import { useState } from 'react'
import { services } from '../shipping'
import {
  bands,
  zones,
  serviceIds,
  parseRate,
  dispatchPin,
  type Tariff,
  type Service,
} from './tariffs'
import type { Change } from './orders'
import { Panel } from './components'

export function TariffEditor({
  versions,
  submit,
  busy,
}: {
  versions: Tariff[]
  submit: (value: Change) => void
  busy: boolean
}) {
  const [version, setVersion] = useState(versions.length)
  const current = versions[version - 1]
  const locked = version !== versions.length
  return (
    <Panel title="Contractual tariffs" aside="Sample versions · INR">
      <p>India Post counter dispatch · Autonagar, Hyderabad {dispatchPin}</p>
      <p>
        Unverified chart. Eligibility, zone classification, taxes and
        extra-weight rounding require approval. No quote is generated.
      </p>
      <div className="ops-tools">
        <label>
          Version
          <select
            disabled={busy}
            value={version}
            onChange={e => setVersion(Number(e.target.value))}
          >
            {versions.map(v => (
              <option key={v.version} value={v.version}>
                v{v.version}
                {v.version === versions.length ? ' · latest' : ' · read only'}
              </option>
            ))}
          </select>
        </label>
        <p>{current.reason}</p>
      </div>
      <form
        key={version}
        onSubmit={event => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const rates = (service: Service) =>
            bands.map((_, i) =>
              zones.map((_, j) =>
                parseRate(String(form.get(service + i + '-' + j))),
              ),
            )
          submit({
            kind: 'rates',
            rates: { standard: rates('standard'), express: rates('express') },
            reason: String(form.get('reason')),
          })
        }}
      >
        <fieldset disabled={locked || busy}>
          {serviceIds.map(id => (
            <div key={id}>
              <h3>
                {id === 'standard' ? 'Standard' : 'Express'} · {services[id]}
              </h3>
              <div
                className="cm-scroll"
                role="region"
                tabIndex={0}
                aria-label={services[id]}
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Weight</th>
                      {zones.map(zone => (
                        <th scope="col" key={zone}>
                          {zone}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {bands.map((band, i) => (
                      <tr key={band}>
                        <th scope="row">{band}</th>
                        {zones.map((zone, j) => (
                          <td key={zone}>
                            <input
                              aria-label={
                                services[id] +
                                ', ' +
                                band +
                                ', ' +
                                zone +
                                ' in rupees'
                              }
                              name={id + i + '-' + j}
                              type="text"
                              inputMode="decimal"
                              required
                              defaultValue={(
                                current.rates[id][i][j] / 100
                              ).toFixed(2)}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          {!locked && (
            <>
              <label>
                Change reason
                <input required name="reason" />
              </label>
              <button className="cm-primary">
                {busy ? 'Saving…' : 'Save new tariff version'}
              </button>
            </>
          )}
        </fieldset>
      </form>
    </Panel>
  )
}
