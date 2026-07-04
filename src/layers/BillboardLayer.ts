import { BitmapLayer, IconLayer, PathLayer, TextLayer } from '@deck.gl/layers'
import { BILLBOARD_SCORE_ICON, BILLBOARD_SCORE_TEXT_OFFSET } from '@/layers/BillboardScoreMarker'
import type { BillboardPlacement, LatLng } from '@/types'

interface BillboardPanel {
  placement: BillboardPlacement
  polygon: [number, number, number][]
  topCenter: [number, number, number]
}

interface BillboardPath {
  id: string
  placementId: string
  selected: boolean
  path: [number, number, number][]
  color: [number, number, number, number]
  width: number
}

const METERS_PER_LAT_DEGREE = 110540
const METERS_PER_LNG_DEGREE = 111320

// Cache 1×1 solid-color PNG data URLs so we don't recreate canvases on every render
const colorDataUrlCache = new Map<string, string>()
function solidColorDataUrl(hex: string): string {
  if (colorDataUrlCache.has(hex)) return colorDataUrlCache.get(hex)!
  if (typeof document === 'undefined') return ''
  const canvas = document.createElement('canvas')
  canvas.width = 1; canvas.height = 1
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.fillStyle = hex
  ctx.fillRect(0, 0, 1, 1)
  const url = canvas.toDataURL()
  colorDataUrlCache.set(hex, url)
  return url
}

function offsetLatLng(origin: LatLng, eastM: number, northM: number): LatLng {
  const lngScale = METERS_PER_LNG_DEGREE * Math.cos(origin.lat * Math.PI / 180)
  return {
    lat: origin.lat + northM / METERS_PER_LAT_DEGREE,
    lng: origin.lng + eastM / lngScale,
  }
}

function bearingVector(degrees: number) {
  const radians = degrees * Math.PI / 180
  return {
    east: Math.sin(radians),
    north: Math.cos(radians),
  }
}

function getPanelGeometry(placement: BillboardPlacement) {
  const side = bearingVector(placement.heading + 90)
  const halfWidth = placement.widthM / 2
  const left = offsetLatLng(placement.position, -side.east * halfWidth, -side.north * halfWidth)
  const right = offsetLatLng(placement.position, side.east * halfWidth, side.north * halfWidth)
  const baseZ = placement.clearanceM
  const topZ = placement.clearanceM + placement.heightM

  return {
    leftBottom: [left.lng, left.lat, baseZ] as [number, number, number],
    rightBottom: [right.lng, right.lat, baseZ] as [number, number, number],
    rightTop: [right.lng, right.lat, topZ] as [number, number, number],
    leftTop: [left.lng, left.lat, topZ] as [number, number, number],
    topCenter: [placement.position.lng, placement.position.lat, topZ + 1.3] as [number, number, number],
  }
}

function getBillboardScore(placement: BillboardPlacement) {
  const areaScore = Math.min(36, placement.widthM * placement.heightM * 0.42)
  const formatScore = placement.format === 'digital' ? 18 : placement.format === 'wallscape' ? 15 : 11
  const clearanceScore = Math.min(18, placement.clearanceM * 2.2)
  const brightnessScore = placement.brightness * 0.14
  return Math.round(Math.min(99, 18 + areaScore + formatScore + clearanceScore + brightnessScore))
}

function getBillboardScoreLabel(placement: BillboardPlacement) {
  return (getBillboardScore(placement) / 10).toFixed(1)
}

export function makeBillboardLayers(
  placements: BillboardPlacement[],
  selectedBillboardId: string | null,
  onPickBillboard: (placementId: string) => void,
  opacity = 1,
  layerPrefix = '',
  showScoreBadge = true,
) {
  const panels: BillboardPanel[] = placements.map(placement => {
    const geometry = getPanelGeometry(placement)
    return {
      placement,
      polygon: [geometry.leftBottom, geometry.rightBottom, geometry.rightTop, geometry.leftTop],
      topCenter: geometry.topCenter,
    }
  })

  const framePaths: BillboardPath[] = panels.flatMap(panel => {
    const selected = panel.placement.id === selectedBillboardId
    const [leftBottom, rightBottom, rightTop, leftTop] = panel.polygon
    const frameColor: [number, number, number, number] = selected ? [255, 211, 92, 255] : [224, 230, 240, 230]

    return [
      {
        id: `${panel.placement.id}-frame`,
        placementId: panel.placement.id,
        selected,
        path: [leftBottom, rightBottom, rightTop, leftTop, leftBottom],
        color: frameColor,
        width: selected ? 0.55 : 0.32,
      },
    ]
  })

  // Pole paths (ground → panel base)
  const polePaths: BillboardPath[] = panels.flatMap(panel => {
    const poleInset = panel.placement.widthM * 0.28
    const braceInset = panel.placement.widthM * 0.16
    const side = bearingVector(panel.placement.heading + 90)
    const leftPole = offsetLatLng(panel.placement.position,
      -side.east * poleInset, -side.north * poleInset)
    const rightPole = offsetLatLng(panel.placement.position,
      side.east * poleInset, side.north * poleInset)
    const leftBraceTop = offsetLatLng(panel.placement.position,
      -side.east * braceInset, -side.north * braceInset)
    const rightBraceTop = offsetLatLng(panel.placement.position,
      side.east * braceInset, side.north * braceInset)
    const bz = panel.placement.clearanceM
    const selected = panel.placement.id === selectedBillboardId
    const poleColor: [number, number, number, number] = selected ? [255, 207, 92, 245] : [138, 154, 176, 240]
    const braceColor: [number, number, number, number] = selected ? [255, 232, 146, 225] : [106, 122, 145, 220]

    return [
      {
        id: `${panel.placement.id}-pole-left`,
        placementId: panel.placement.id,
        selected,
        path: [
          [leftPole.lng, leftPole.lat, 0] as [number, number, number],
          [leftPole.lng, leftPole.lat, bz] as [number, number, number],
        ],
        color: poleColor,
        width: selected ? 0.8 : 0.62,
      },
      {
        id: `${panel.placement.id}-pole-right`,
        placementId: panel.placement.id,
        selected,
        path: [
          [rightPole.lng, rightPole.lat, 0] as [number, number, number],
          [rightPole.lng, rightPole.lat, bz] as [number, number, number],
        ],
        color: poleColor,
        width: selected ? 0.8 : 0.62,
      },
      {
        id: `${panel.placement.id}-bottom-rail`,
        placementId: panel.placement.id,
        selected,
        path: [
          [leftPole.lng, leftPole.lat, bz] as [number, number, number],
          [rightPole.lng, rightPole.lat, bz] as [number, number, number],
        ],
        color: braceColor,
        width: selected ? 0.55 : 0.42,
      },
      {
        id: `${panel.placement.id}-brace-left`,
        placementId: panel.placement.id,
        selected,
        path: [
          [leftPole.lng, leftPole.lat, 0] as [number, number, number],
          [leftBraceTop.lng, leftBraceTop.lat, bz] as [number, number, number],
        ],
        color: braceColor,
        width: selected ? 0.5 : 0.36,
      },
      {
        id: `${panel.placement.id}-brace-right`,
        placementId: panel.placement.id,
        selected,
        path: [
          [rightPole.lng, rightPole.lat, 0] as [number, number, number],
          [rightBraceTop.lng, rightBraceTop.lat, bz] as [number, number, number],
        ],
        color: braceColor,
        width: selected ? 0.5 : 0.36,
      },
    ]
  })

  // BitmapLayer face layers — one per billboard.
  // BitmapLayer with 4-corner 3D bounds renders a textured quad at an arbitrary
  // orientation in deck.gl's coordinate space (the only layer that works for
  // vertical panels; SolidPolygonLayer only fills horizontal surfaces).
  // Front face: creative image if available, otherwise primary color solid.
  // Back face: dark metallic so the panel is visible from both sides.
  const ghostSuffix = opacity < 1 ? '-ghost' : ''
  const idSuffix = `${layerPrefix}${ghostSuffix}`

  const faceLayers = panels.flatMap(p => {
    const [lb, rb, rt, lt] = p.polygon
    const image = p.placement.mediaUrl || solidColorDataUrl(p.placement.primaryColor)
    const backImage = solidColorDataUrl('#2a3040')

    return [
      new BitmapLayer({
        id: `billboard-back-${p.placement.id}${idSuffix}`,
        // layerPrefix disambiguates OOH vs user-placed billboard layers
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        bounds: [rb, rt, lt, lb] as any,
        image: backImage,
        pickable: false,
        opacity,
        parameters: { depthTest: true },
      }),
      new BitmapLayer({
        id: `billboard-face-${p.placement.id}${idSuffix}`,
        // layerPrefix disambiguates OOH vs user-placed billboard layers
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        bounds: [lb, lt, rt, rb] as any,
        image,
        pickable: opacity >= 1,
        opacity,
        parameters: { depthTest: true },
        onClick: opacity >= 1 ? () => onPickBillboard(p.placement.id) : undefined,
      }),
    ]
  })

  const scoreLayers = showScoreBadge ? [
    new IconLayer<BillboardPanel>({
      id: `billboard-score-icons${idSuffix}`,
      // idSuffix already includes layerPrefix
      data: panels,
      billboard: true,
      sizeUnits: 'pixels',
      alphaCutoff: 0.02,
      getPosition: panel => panel.topCenter,
      getIcon: () => BILLBOARD_SCORE_ICON,
      getSize: panel => panel.placement.id === selectedBillboardId ? 44 : 38,
      getColor: panel => panel.placement.id === selectedBillboardId ? [255, 207, 92, 245] : [8, 12, 20, 220],
      pickable: opacity >= 1,
      onClick: opacity >= 1 ? (info => {
        const id = (info.object as BillboardPanel | null)?.placement.id
        if (id) onPickBillboard(id)
      }) : undefined,
      opacity,
    }),

    new TextLayer<BillboardPanel>({
      id: `billboard-score-icon-text${idSuffix}`,
      // idSuffix already includes layerPrefix
      data: panels,
      getPosition: panel => panel.topCenter,
      getText: panel => getBillboardScoreLabel(panel.placement),
      getPixelOffset: BILLBOARD_SCORE_TEXT_OFFSET,
      getColor: panel => panel.placement.id === selectedBillboardId ? [18, 20, 28, 255] : [255, 207, 92, 255],
      getSize: panel => panel.placement.id === selectedBillboardId ? 11 : 10,
      sizeUnits: 'pixels',
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
      fontWeight: 900,
      pickable: false,
      opacity,
    }),
  ] : []

  return [
    ...faceLayers,

    new PathLayer<BillboardPath>({
      id: `billboard-poles${idSuffix}`,
      // idSuffix already includes layerPrefix
      data: polePaths,
      getPath: pole => pole.path,
      getColor: pole => pole.color,
      getWidth: pole => pole.width,
      widthUnits: 'meters',
      widthMinPixels: 2,
      rounded: true,
      pickable: false,
      opacity,
    }),

    new PathLayer<BillboardPath>({
      id: `billboard-frames${idSuffix}`,
      // idSuffix already includes layerPrefix
      data: framePaths,
      getPath: frame => frame.path,
      getColor: frame => frame.color,
      getWidth: frame => frame.width,
      widthUnits: 'meters',
      widthMinPixels: 1,
      rounded: true,
      pickable: opacity >= 1,
      autoHighlight: opacity >= 1,
      highlightColor: [255, 255, 255, 30],
      opacity,
      onClick: opacity >= 1 ? (info => {
        const id = (info.object as BillboardPath | null)?.placementId
        if (id) onPickBillboard(id)
      }) : undefined,
    }),

    ...scoreLayers,
  ]
}
