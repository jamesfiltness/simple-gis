import { useState } from 'react'
import L from 'leaflet'
import { MapContainer, TileLayer, GeoJSON } from 'react-leaflet'
import { tools } from './tools'

const COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#9a6324']

let nextId = 1

function toCollection(json) {
  if (json.type === 'FeatureCollection') return json
  if (json.type === 'Feature') return { type: 'FeatureCollection', features: [json] }
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: json }] }
}

function escape(v) {
  return String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
}

function popup(feature, layer) {
  const rows = Object.entries(feature.properties || {})
    .map(([k, v]) => `<tr><th>${escape(k)}</th><td>${escape(typeof v === 'object' ? JSON.stringify(v) : v)}</td></tr>`)
    .join('')
  if (rows) layer.bindPopup(`<table>${rows}</table>`)
}

function propertiesOf(layer) {
  const keys = new Set()
  layer?.data.features.forEach(f => Object.keys(f.properties || {}).forEach(k => keys.add(k)))
  return [...keys]
}

function download(layer) {
  const blob = new Blob([JSON.stringify(layer.data)], { type: 'application/geo+json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${layer.name}.geojson`
  a.click()
  URL.revokeObjectURL(a.href)
}

export default function App() {
  const [map, setMap] = useState(null)
  const [layers, setLayers] = useState([])
  const [toolId, setToolId] = useState(tools[0].id)
  const [params, setParams] = useState({})
  const [error, setError] = useState(null)

  const tool = tools.find(t => t.id === toolId)
  const layerById = id => layers.find(l => l.id === Number(id))

  function addLayer(name, data) {
    const id = nextId++
    setLayers(ls => [...ls, { id, name, data, color: COLORS[(id - 1) % COLORS.length], visible: true }])
    const bounds = L.geoJSON(data).getBounds()
    if (map && bounds.isValid()) map.fitBounds(bounds, { padding: [20, 20] })
  }

  function updateLayer(id, changes) {
    setLayers(ls => ls.map(l => (l.id === id ? { ...l, ...changes } : l)))
  }

  async function upload(e) {
    setError(null)
    for (const file of e.target.files) {
      try {
        const json = JSON.parse(await file.text())
        addLayer(file.name.replace(/\.(geo)?json$/i, ''), toCollection(json))
      } catch (err) {
        setError(`Couldn't read ${file.name}: ${err.message}`)
      }
    }
    e.target.value = ''
  }

  function value(field) {
    if (field.name in params) return params[field.name]
    if (field.type === 'layer') return layers[0]?.id ?? ''
    return field.default ?? ''
  }

  function runTool(e) {
    e.preventDefault()
    setError(null)
    const args = {}
    for (const field of tool.fields) {
      const v = value(field)
      if (field.type === 'layer') {
        const layer = layerById(v)
        if (!layer) return setError(`Pick a layer for "${field.name}"`)
        args[field.name] = layer.data
      } else if (field.type === 'number') {
        args[field.name] = Number(v)
      } else {
        args[field.name] = v
      }
    }
    try {
      const result = tool.run(args)
      if (!result.features.length) return setError('That gave no features')
      addLayer(`${tool.label} of ${layerById(value(tool.fields[0])).name}`, result)
    } catch (err) {
      setError(err.message)
    }
  }

  function renderField(field) {
    const v = value(field)
    const set = val => setParams(p => ({ ...p, [field.name]: val }))
    switch (field.type) {
      case 'layer':
        return (
          <select value={v} onChange={e => set(e.target.value)}>
            {layers.map(l => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        )
      case 'property': {
        const source = layerById(value(tool.fields.find(f => f.name === field.of)))
        return (
          <select value={v} onChange={e => set(e.target.value)}>
            <option value="">{field.optional ? '(none)' : ''}</option>
            {propertiesOf(source).map(p => (
              <option key={p}>{p}</option>
            ))}
          </select>
        )
      }
      case 'units':
        return (
          <select value={v} onChange={e => set(e.target.value)}>
            <option value="kilometers">km</option>
            <option value="meters">m</option>
            <option value="miles">mi</option>
          </select>
        )
      case 'stat':
        return (
          <select value={v} onChange={e => set(e.target.value)}>
            {['sum', 'mean', 'min', 'max'].map(s => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )
      case 'checkbox':
        return <input type="checkbox" checked={v} onChange={e => set(e.target.checked)} />
      default:
        return <input type="number" step="any" value={v} onChange={e => set(e.target.value)} />
    }
  }

  return (
    <div className="app">
      <aside>
        <h1>Simple GIS</h1>

        <section>
          <h2>Layers</h2>
          <label className="upload">
            Add GeoJSON
            <input type="file" accept=".geojson,.json" multiple onChange={upload} hidden />
          </label>
          {layers.length === 0 && <p className="muted">No layers yet.</p>}
          <ul>
            {[...layers].reverse().map(l => (
              <li key={l.id}>
                <input type="checkbox" checked={l.visible} onChange={e => updateLayer(l.id, { visible: e.target.checked })} />
                <input type="color" value={l.color} onChange={e => updateLayer(l.id, { color: e.target.value })} />
                <span title={l.name}>
                  {l.name} <small>({l.data.features.length})</small>
                </span>
                <button title="Download" onClick={() => download(l)}>⤓</button>
                <button title="Remove" onClick={() => setLayers(ls => ls.filter(x => x.id !== l.id))}>×</button>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2>Analysis</h2>
          <form onSubmit={runTool}>
            <select
              value={toolId}
              onChange={e => {
                setToolId(e.target.value)
                setParams({})
              }}
            >
              {tools.map(t => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
            {tool.fields.map(f => (
              <label key={f.name} className="field">
                <span>{f.name}</span>
                {renderField(f)}
              </label>
            ))}
            <button type="submit" disabled={!layers.length}>Run</button>
          </form>
          {error && <p className="error">{error}</p>}
        </section>
      </aside>

      <MapContainer center={[20, 0]} zoom={2} ref={setMap}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {layers
          .filter(l => l.visible)
          .map(l => (
            <GeoJSON
              key={`${l.id}-${l.color}`}
              data={l.data}
              style={{ color: l.color, weight: 2, fillOpacity: 0.3 }}
              pointToLayer={(f, latlng) => L.circleMarker(latlng, { radius: 5, fillOpacity: 0.8 })}
              onEachFeature={popup}
            />
          ))}
      </MapContainer>
    </div>
  )
}
