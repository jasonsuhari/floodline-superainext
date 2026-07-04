import { NextResponse } from 'next/server'
import type { SingaporeOohAsset, SingaporeOohType } from '@/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Singapore bounding box: south, west, north, east
const SG_BBOX = '1.1,103.5,1.5,104.1'

// In-memory cache — data is static enough to cache per server instance
let cachedAssets: SingaporeOohAsset[] | null = null
let cacheTime = 0
const CACHE_TTL_MS = 1000 * 60 * 60 // 1 hour

interface OverpassElement {
  type: 'node' | 'way' | 'relation'
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  tags?: Record<string, string>
}

interface OverpassResponse {
  elements: OverpassElement[]
}

function classifyOsmElement(tags: Record<string, string>): SingaporeOohType {
  const adv = tags['advertising']
  if (adv === 'billboard') return 'billboard'
  if (adv === 'column') return 'column'
  if (adv === 'screen' || adv === 'digital') return 'screen'
  if (adv === 'poster' || adv === 'board') return 'transit-ad'
  if (adv) return 'transit-ad'

  const railway = tags['railway']
  if (railway === 'station' || railway === 'halt') {
    const network = (tags['network'] ?? '').toLowerCase()
    const line = (tags['line'] ?? '').toLowerCase()
    if (network.includes('lrt') || line.includes('lrt')) return 'lrt-station'
    return 'mrt-station'
  }

  const highway = tags['highway']
  if (highway === 'bus_stop') {
    return tags['shelter'] === 'yes' ? 'bus-shelter' : 'bus-stop'
  }

  if (tags['amenity'] === 'bus_station') return 'bus-shelter'
  if (tags['public_transport'] === 'stop_position') return 'bus-stop'

  return 'other'
}

function parseOverpassElements(data: OverpassResponse): SingaporeOohAsset[] {
  return data.elements
    .filter(el => {
      const lat = el.lat ?? el.center?.lat
      const lon = el.lon ?? el.center?.lon
      return lat !== undefined && lon !== undefined
    })
    .map(el => {
      const lat = el.lat ?? el.center!.lat
      const lon = el.lon ?? el.center!.lon
      const tags = el.tags ?? {}
      return {
        id: `osm-${el.type}-${el.id}`,
        position: { lat, lng: lon },
        type: classifyOsmElement(tags),
        name: tags['name'] ?? tags['ref'] ?? undefined,
        operator: tags['operator'] ?? tags['network'] ?? undefined,
        source: 'osm' as const,
        tags,
      } satisfies SingaporeOohAsset
    })
}

async function fetchOverpass(): Promise<SingaporeOohAsset[]> {
  const query = [
    `[out:json][timeout:60];`,
    `(`,
    `node["advertising"](${SG_BBOX});`,
    `way["advertising"](${SG_BBOX});`,
    `node["highway"="bus_stop"](${SG_BBOX});`,
    `node["public_transport"="stop_position"]["bus"="yes"](${SG_BBOX});`,
    `node["railway"="station"](${SG_BBOX});`,
    `node["railway"="halt"](${SG_BBOX});`,
    `node["amenity"="bus_station"](${SG_BBOX});`,
    `);`,
    `out center;`,
  ].join('')

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ]

  let lastError: Error = new Error('No Overpass endpoint available')
  for (const endpoint of endpoints) {
    try {
      const url = `${endpoint}?data=${encodeURIComponent(query)}`
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(70_000),
      })
      if (!res.ok) {
        lastError = new Error(`Overpass ${endpoint} returned ${res.status}`)
        continue
      }
      const data = await res.json() as OverpassResponse
      return parseOverpassElements(data)
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
    }
  }
  throw lastError
}

interface LtaBusStop {
  BusStopCode: string
  RoadName: string
  Description: string
  Latitude: number
  Longitude: number
}

interface LtaResponse {
  value: LtaBusStop[]
}

async function fetchLtaBusStops(apiKey: string): Promise<SingaporeOohAsset[]> {
  const results: SingaporeOohAsset[] = []
  let skip = 0

  while (true) {
    const url = `https://datamall2.mytransport.sg/ltaodataservice/BusStops?$skip=${skip}`
    const res = await fetch(url, {
      headers: { AccountKey: apiKey, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) throw new Error(`LTA DataMall returned ${res.status}`)
    const data = await res.json() as LtaResponse
    if (!data.value?.length) break

    for (const stop of data.value) {
      if (!stop.Latitude || !stop.Longitude) continue
      results.push({
        id: `lta-bus-${stop.BusStopCode}`,
        position: { lat: stop.Latitude, lng: stop.Longitude },
        type: 'bus-stop',
        name: stop.Description || stop.RoadName,
        source: 'lta',
      })
    }

    if (data.value.length < 500) break
    skip += 500
  }

  return results
}

export async function GET(request: Request) {
  const now = Date.now()
  const force = new URL(request.url).searchParams.has('force')
  if (!force && cachedAssets && cachedAssets.length > 0 && now - cacheTime < CACHE_TTL_MS) {
    return NextResponse.json({ assets: cachedAssets, cached: true, count: cachedAssets.length })
  }

  const settled = await Promise.allSettled([
    fetchOverpass(),
    process.env.LTA_DATAMALL_API_KEY
      ? fetchLtaBusStops(process.env.LTA_DATAMALL_API_KEY)
      : Promise.resolve([] as SingaporeOohAsset[]),
  ])

  const osmAssets = settled[0].status === 'fulfilled' ? settled[0].value : []
  const ltaAssets = settled[1].status === 'fulfilled' ? settled[1].value : []

  // Deduplicate LTA bus stops against OSM bus stops by proximity (~30m)
  const osmBusPositions = osmAssets
    .filter(a => a.type === 'bus-stop' || a.type === 'bus-shelter')
    .map(a => a.position)

  const dedupedLta = ltaAssets.filter(lta => {
    return !osmBusPositions.some(osm => {
      const dLat = (osm.lat - lta.position.lat) * 111_000
      const dLng = (osm.lng - lta.position.lng) * 111_000 * Math.cos(lta.position.lat * Math.PI / 180)
      return Math.sqrt(dLat * dLat + dLng * dLng) < 30
    })
  })

  const allAssets = [...osmAssets, ...dedupedLta]
  if (allAssets.length > 0) {
    cachedAssets = allAssets
    cacheTime = now
  }

  const errors: string[] = []
  if (settled[0].status === 'rejected') errors.push(`OSM: ${settled[0].reason}`)
  if (settled[1].status === 'rejected') errors.push(`LTA: ${settled[1].reason}`)

  return NextResponse.json({
    assets: allAssets,
    cached: false,
    count: allAssets.length,
    sources: {
      osm: osmAssets.length,
      lta: ltaAssets.length,
      ltaDeduped: dedupedLta.length,
    },
    errors: errors.length ? errors : undefined,
  })
}
