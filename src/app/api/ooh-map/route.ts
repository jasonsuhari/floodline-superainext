import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { NextRequest, NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type CompactPoint = [
  id: string,
  lng: number,
  lat: number,
  mediaTypeCode: string,
  priceAmount: number,
  weeklyImpressions: number,
  visibilityScore: number,
  sourceUrlIndex: number,
]

interface MapPointPayload {
  metadata: {
    built_at: string
    count: number
    schema: string
    media_type_codes: Record<string, string>
    source_input?: string
  }
  source_urls: string[]
  points: CompactPoint[]
}

interface CachedPayload {
  loadedAt: number
  payload: MapPointPayload
}

let cachedPayload: CachedPayload | null = null

const POINTS_PATH = path.join(process.cwd(), 'data', 'ooh-map', 'ooh-map-points.json')
const DEMO_DIR = path.join(process.cwd(), 'data', 'ooh-demo')
const LISTINGS_DIR = path.join(process.cwd(), 'data', 'ooh-listings')
const DEFAULT_LIMIT = 5000
const MAX_LIMIT = 25000
const MEDIA_TYPE_CODES: Record<string, string> = {
  billboard: 'bb',
  bus_shelter: 'bs',
  digital_billboard: 'db',
  digital_screen: 'ds',
  mural: 'mu',
  street_furniture: 'sf',
  transit: 'tr',
}

async function loadPayload() {
  if (cachedPayload) return cachedPayload.payload

  const payload = await loadCompactPayload()
    ?? await loadLatestListingPayload(DEMO_DIR, /^ooh-demo-.+\.json$/)
    ?? await loadLatestListingPayload(LISTINGS_DIR, /^ooh-listings-.+\.json$/)
    ?? emptyPayload()

  cachedPayload = {
    loadedAt: Date.now(),
    payload,
  }
  return payload
}

async function loadCompactPayload(): Promise<MapPointPayload | null> {
  try {
    const raw = await readFile(POINTS_PATH, 'utf8')
    return JSON.parse(raw) as MapPointPayload
  } catch (error: unknown) {
    if (isMissingFileError(error)) return null
    throw error
  }
}

async function loadLatestListingPayload(dir: string, pattern: RegExp): Promise<MapPointPayload | null> {
  let files: string[]
  try {
    files = (await readdir(dir, { withFileTypes: true }))
      .filter(file => file.isFile() && pattern.test(file.name))
      .map(file => file.name)
      .sort()
      .reverse()
  } catch (error: unknown) {
    if (isMissingFileError(error)) return null
    throw error
  }

  for (const file of files) {
    const inputPath = path.join(dir, file)
    const raw = await readFile(inputPath, 'utf8')
    const source = JSON.parse(raw) as { metadata?: { generated_at?: string; scraped_at?: string }; listings?: unknown[] }
    const listings = Array.isArray(source.listings) ? source.listings : []
    const payload = compactListings(listings, inputPath, source.metadata?.generated_at ?? source.metadata?.scraped_at)
    if (payload.points.length > 0) return payload
  }

  return null
}

function compactListings(listings: unknown[], inputPath: string, builtAt?: string): MapPointPayload {
  const sourceUrls = [
    ...new Set(listings
      .map(listing => getStringField(listing, 'source_url') ?? getStringField(listing, 'listing_url'))
      .filter((url): url is string => Boolean(url))),
  ]
  const sourceUrlIndexes = new Map(sourceUrls.map((sourceUrl, index) => [sourceUrl, index]))

  const points = listings
    .map((listing, index) => toCompactPoint(listing, index, sourceUrlIndexes))
    .filter((point): point is CompactPoint => Boolean(point))
    .sort((a, b) => a[1] - b[1] || a[2] - b[2])

  return {
    metadata: {
      built_at: builtAt ?? new Date().toISOString(),
      count: points.length,
      schema: '[id,lng,lat,mediaTypeCode,priceAmount,weeklyImpressions,visibilityScore,sourceUrlIndex]',
      media_type_codes: MEDIA_TYPE_CODES,
      source_input: inputPath,
    },
    source_urls: sourceUrls,
    points,
  }
}

function toCompactPoint(
  listing: unknown,
  index: number,
  sourceUrlIndexes: Map<string, number>,
): CompactPoint | null {
  const lng = getNumberField(listing, 'longitude')
  const lat = getNumberField(listing, 'latitude')
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null

  const sourceUrl = getStringField(listing, 'source_url') ?? getStringField(listing, 'listing_url')
  const visibility = getNumberField(listing, 'visibility_score')
  const visibilityScore = Number.isFinite(visibility)
    ? Math.round(visibility <= 1 ? visibility * 100 : visibility)
    : 60

  return [
    getStringField(listing, 'id') ?? `local_ooh_${String(index + 1).padStart(6, '0')}`,
    roundCoordinate(lng),
    roundCoordinate(lat),
    MEDIA_TYPE_CODES[getStringField(listing, 'media_type') ?? ''] ?? 'oo',
    Math.round(getNumberField(listing, 'price_amount') || 0),
    Math.round(getNumberField(listing, 'weekly_impressions_estimate') || 0),
    Math.max(0, Math.min(100, visibilityScore)),
    sourceUrl ? sourceUrlIndexes.get(sourceUrl) ?? -1 : -1,
  ]
}

function emptyPayload(): MapPointPayload {
  return {
    metadata: {
      built_at: new Date(0).toISOString(),
      count: 0,
      schema: '[id,lng,lat,mediaTypeCode,priceAmount,weeklyImpressions,visibilityScore,sourceUrlIndex]',
      media_type_codes: MEDIA_TYPE_CODES,
    },
    source_urls: [],
    points: [],
  }
}

function getStringField(value: unknown, field: string): string | null {
  if (!value || typeof value !== 'object' || !(field in value)) return null
  const raw = (value as Record<string, unknown>)[field]
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

function getNumberField(value: unknown, field: string): number {
  if (!value || typeof value !== 'object' || !(field in value)) return Number.NaN
  const raw = (value as Record<string, unknown>)[field]
  return typeof raw === 'number' ? raw : Number.parseFloat(String(raw))
}

function roundCoordinate(value: number) {
  return Number(value.toFixed(6))
}

function isMissingFileError(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 'ENOENT'
}

function parseBbox(value: string | null) {
  if (!value) return null

  const parts = value.split(',').map(part => Number.parseFloat(part.trim()))
  if (parts.length !== 4 || parts.some(part => !Number.isFinite(part))) {
    throw new Error('bbox must be west,south,east,north')
  }

  const [west, south, east, north] = parts
  if (west >= east || south >= north) {
    throw new Error('bbox must be ordered as west,south,east,north')
  }

  return { west, south, east, north }
}

function parseLimit(value: string | null) {
  const parsed = Number.parseInt(value ?? '', 10)
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_LIMIT
  return Math.min(parsed, MAX_LIMIT)
}

function parseTypes(value: string | null) {
  if (!value) return null
  return new Set(value.split(',').map(type => type.trim()).filter(Boolean))
}

function pointInBbox(point: CompactPoint, bbox: NonNullable<ReturnType<typeof parseBbox>>) {
  const lng = point[1]
  const lat = point[2]
  return lng >= bbox.west && lng <= bbox.east && lat >= bbox.south && lat <= bbox.north
}

export async function GET(req: NextRequest) {
  try {
    const payload = await loadPayload()
    const { searchParams } = req.nextUrl
    const bbox = parseBbox(searchParams.get('bbox'))
    const limit = parseLimit(searchParams.get('limit'))
    const types = parseTypes(searchParams.get('types'))
    const includeSourceUrls = searchParams.get('includeSourceUrls') === 'true'

    const points: CompactPoint[] = []
    for (const point of payload.points) {
      if (bbox && !pointInBbox(point, bbox)) continue
      if (types && !types.has(point[3])) continue

      points.push(point)
      if (points.length >= limit) break
    }

    return NextResponse.json(
      {
        metadata: {
          built_at: payload.metadata.built_at,
          total_points: payload.metadata.count,
          returned_points: points.length,
          schema: payload.metadata.schema,
          media_type_codes: payload.metadata.media_type_codes,
          bbox,
          limited: points.length >= limit,
        },
        source_urls: includeSourceUrls ? payload.source_urls : undefined,
        points,
      },
      {
        headers: {
          'Cache-Control': 'public, max-age=60, stale-while-revalidate=600',
        },
      },
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
