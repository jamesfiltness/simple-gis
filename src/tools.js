import * as turf from '@turf/turf'
import polygonClipping from 'polygon-clipping'

const isPoly = f => /Polygon/.test(f.geometry?.type)
const anchor = f => (f.geometry.type === 'Point' ? f : turf.centroid(f))
const round = n => Math.round(n * 1000) / 1000

function mergeProps(a = {}, b = {}) {
  const out = { ...a }
  for (const k in b) out[k in out ? `${k}_2` : k] = b[k]
  return out
}

function unionTree(geoms) {
  while (geoms.length > 1) {
    const next = []
    for (let i = 0; i < geoms.length; i += 2) {
      next.push(i + 1 < geoms.length ? polygonClipping.union(geoms[i], geoms[i + 1]) : geoms[i])
    }
    geoms = next
  }
  return geoms[0]
}

function unionAll(features) {
  if (features.length <= 1) return features[0] ?? null
  const geoms = features.map(f =>
    f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
  )
  let coords
  try {
    coords = polygonClipping.union(...geoms)
  } catch {
    coords = unionTree(geoms)
  }
  if (!coords.length) return null
  return coords.length === 1 ? turf.polygon(coords[0]) : turf.multiPolygon(coords)
}

function stat(features, property, type) {
  if (!property) return {}
  const vals = features
    .map(f => f.properties[property])
    .filter(v => v !== null && v !== '')
    .map(Number)
    .filter(Number.isFinite)
  const sum = vals.reduce((a, b) => a + b, 0)
  const result = {
    sum,
    mean: vals.length ? sum / vals.length : null,
    min: vals.length ? Math.min(...vals) : null,
    max: vals.length ? Math.max(...vals) : null,
  }[type]
  return { [`${property}_${type}`]: result }
}

const fc = features => turf.featureCollection(features.filter(Boolean))

function buffer({ layer, distance, units, merge }) {
  const out = layer.features.map(f => turf.buffer(f, distance, { units })).filter(Boolean)
  return merge ? fc([unionAll(out)]) : fc(out)
}

function intersect({ layer, areas }) {
  const out = []
  for (const f of layer.features) {
    for (const a of areas.features.filter(isPoly)) {
      let hit = null
      if (isPoly(f)) hit = turf.intersect(f, a)
      else if (turf.booleanIntersects(f, a)) hit = f
      if (hit) out.push(turf.feature(hit.geometry, mergeProps(f.properties, a.properties)))
    }
  }
  return fc(out)
}

function subtract({ layer, areas }) {
  const mask = unionAll(areas.features.filter(isPoly))
  if (!mask) return fc(layer.features)
  return fc(
    layer.features.map(f => {
      if (isPoly(f)) {
        const diff = turf.difference(f, mask)
        return diff && turf.feature(diff.geometry, f.properties)
      }
      return turf.booleanIntersects(f, mask) ? null : f
    })
  )
}

function dissolve({ layer, property }) {
  const groups = {}
  for (const f of layer.features) {
    const key = property ? String(f.properties[property]) : 'all'
    ;(groups[key] ||= []).push(f)
  }
  return fc(
    Object.values(groups).flatMap(fs => {
      const props = { count: fs.length }
      if (property) props[property] = fs[0].properties[property]
      if (fs.every(isPoly)) return turf.feature(unionAll(fs).geometry, props)
      return turf.combine(fc(fs)).features.map(c => turf.feature(c.geometry, props))
    })
  )
}

function summarizeWithin({ areas, layer, property, stat: type }) {
  return fc(
    areas.features.filter(isPoly).map(a => {
      const inside = layer.features.filter(f => turf.booleanPointInPolygon(anchor(f), a))
      return turf.feature(a.geometry, {
        ...a.properties,
        count: inside.length,
        ...stat(inside, property, type),
      })
    })
  )
}

function summarizeNearby({ layer, other, distance, units, property, stat: type }) {
  const same = layer === other
  return fc(
    layer.features.map((f, i) => {
      const zone = f.geometry.type === 'Point' ? null : turf.buffer(f, distance, { units })
      const near = other.features.filter((o, j) => {
        if (same && i === j) return false
        const p = anchor(o)
        return zone ? turf.booleanPointInPolygon(p, zone) : turf.distance(f, p, { units }) <= distance
      })
      return turf.feature(f.geometry, {
        ...f.properties,
        count: near.length,
        ...stat(near, property, type),
      })
    })
  )
}

function spatialJoin({ layer, other, distance, units }) {
  return fc(
    layer.features.map(f => {
      let best = null
      let bestDist = Infinity
      for (const o of other.features) {
        const d = turf.distance(anchor(f), anchor(o), { units })
        if (d < bestDist) {
          best = o
          bestDist = d
        }
      }
      if (!best || bestDist > distance) return f
      return turf.feature(f.geometry, {
        ...mergeProps(f.properties, best.properties),
        [`join_distance_${units}`]: round(bestDist),
      })
    })
  )
}

function centroid({ layer }) {
  return fc(layer.features.map(f => turf.centroid(f, { properties: f.properties })))
}

function combine({ layer, other }) {
  return fc([...layer.features, ...other.features])
}

const units = { name: 'units', type: 'units', default: 'kilometers' }
const statField = { name: 'stat', type: 'stat', default: 'sum' }

export const tools = [
  {
    id: 'buffer',
    label: 'Buffer',
    run: buffer,
    fields: [
      { name: 'layer', type: 'layer' },
      { name: 'distance', type: 'number', default: 1 },
      units,
      { name: 'merge', type: 'checkbox', default: false },
    ],
  },
  {
    id: 'intersect',
    label: 'Intersect',
    run: intersect,
    fields: [
      { name: 'layer', type: 'layer' },
      { name: 'areas', type: 'layer' },
    ],
  },
  {
    id: 'subtract',
    label: 'Subtract',
    run: subtract,
    fields: [
      { name: 'layer', type: 'layer' },
      { name: 'areas', type: 'layer' },
    ],
  },
  {
    id: 'dissolve',
    label: 'Dissolve',
    run: dissolve,
    fields: [
      { name: 'layer', type: 'layer' },
      { name: 'property', type: 'property', of: 'layer', optional: true },
    ],
  },
  {
    id: 'summarize',
    label: 'Summarize within',
    run: summarizeWithin,
    fields: [
      { name: 'areas', type: 'layer' },
      { name: 'layer', type: 'layer' },
      { name: 'property', type: 'property', of: 'layer', optional: true },
      statField,
    ],
  },
  {
    id: 'nearby',
    label: 'Summarize nearby',
    run: summarizeNearby,
    fields: [
      { name: 'layer', type: 'layer' },
      { name: 'other', type: 'layer' },
      { name: 'distance', type: 'number', default: 1 },
      units,
      { name: 'property', type: 'property', of: 'other', optional: true },
      statField,
    ],
  },
  {
    id: 'join',
    label: 'Spatial join',
    run: spatialJoin,
    fields: [
      { name: 'layer', type: 'layer' },
      { name: 'other', type: 'layer' },
      { name: 'distance', type: 'number', default: 5 },
      units,
    ],
  },
  {
    id: 'centroid',
    label: 'Centroid',
    run: centroid,
    fields: [{ name: 'layer', type: 'layer' }],
  },
  {
    id: 'combine',
    label: 'Combine',
    run: combine,
    fields: [
      { name: 'layer', type: 'layer' },
      { name: 'other', type: 'layer' },
    ],
  },
]
