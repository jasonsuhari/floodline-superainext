import { IconLayer, TextLayer } from '@deck.gl/layers'
import type { StaticImageData } from 'next/image'
import type { SingaporeOohAsset, SingaporeOohType } from '@/types'

// SVG imports — resolved to URL strings by Next.js
import billboardSvg from '../../custom_icons/billboard.svg'
import busShelterSvg from '../../custom_icons/bus-shelter.svg'
import busStopSvg from '../../custom_icons/bus-stop.svg'
import mrtSvg from '../../custom_icons/mrt-station.svg'
import lrtSvg from '../../custom_icons/lrt-station.svg'
import transitAdSvg from '../../custom_icons/transit-ad.svg'
import columnSvg from '../../custom_icons/column.svg'
import screenSvg from '../../custom_icons/screen.svg'
import otherSvg from '../../custom_icons/other.svg'

function svgUrl(mod: string | StaticImageData): string {
  return typeof mod === 'string' ? mod : (mod as StaticImageData).src
}

// Deck.gl icon definition per type. anchorY near bottom so the icon sits above its map point.
const TYPE_ICON: Record<SingaporeOohType, { url: string; width: number; height: number; anchorX: number; anchorY: number; mask: boolean }> = {
  'billboard':    { url: svgUrl(billboardSvg),   width: 1500, height: 1500, anchorX: 750, anchorY: 1220, mask: true },
  'bus-shelter':  { url: svgUrl(busShelterSvg),  width: 1500, height: 1500, anchorX: 750, anchorY: 1460, mask: true },
  'bus-stop':     { url: svgUrl(busStopSvg),     width: 1500, height: 1500, anchorX: 750, anchorY: 1480, mask: true },
  'mrt-station':  { url: svgUrl(mrtSvg),         width: 1500, height: 1500, anchorX: 750, anchorY: 1460, mask: true },
  'lrt-station':  { url: svgUrl(lrtSvg),         width: 1500, height: 1500, anchorX: 750, anchorY: 1460, mask: true },
  'transit-ad':   { url: svgUrl(transitAdSvg),   width: 1500, height: 1500, anchorX: 750, anchorY: 1460, mask: true },
  'column':       { url: svgUrl(columnSvg),      width: 1500, height: 1500, anchorX: 750, anchorY: 1460, mask: true },
  'screen':       { url: svgUrl(screenSvg),      width: 1500, height: 1500, anchorX: 750, anchorY: 1460, mask: true },
  'other':        { url: svgUrl(otherSvg),       width: 1500, height: 1500, anchorX: 750, anchorY: 1460, mask: true },
}

// Color per type — RGBA used for the mask fill and text
export const TYPE_COLOR: Record<SingaporeOohType, [number, number, number, number]> = {
  'billboard':    [255, 160,  40, 230],
  'bus-shelter':  [ 40, 180, 255, 220],
  'bus-stop':     [ 80, 200, 255, 200],
  'mrt-station':  [220,  50, 100, 240],
  'lrt-station':  [180,  60, 220, 240],
  'transit-ad':   [100, 220, 140, 210],
  'column':       [255, 210,  60, 220],
  'screen':       [ 60, 220, 180, 220],
  'other':        [160, 160, 160, 180],
}

// Base visibility score per type (MRT/LRT highest due to foot traffic)
const TYPE_BASE_SCORE: Record<SingaporeOohType, number> = {
  'mrt-station':  9.0,
  'screen':       8.5,
  'lrt-station':  8.0,
  'billboard':    7.8,
  'transit-ad':   7.0,
  'bus-shelter':  6.5,
  'column':       6.0,
  'bus-stop':     5.5,
  'other':        5.0,
}

// Icon render size per type (pixels on screen)
const TYPE_SIZE: Record<SingaporeOohType, number> = {
  'mrt-station':  48,
  'lrt-station':  44,
  'billboard':    46,
  'screen':       42,
  'bus-shelter':  40,
  'transit-ad':   38,
  'column':       38,
  'bus-stop':     36,
  'other':        34,
}

export const SG_OOH_TYPE_LABELS: Record<SingaporeOohType, string> = {
  'billboard':    'Billboard',
  'bus-shelter':  'Bus Shelter',
  'bus-stop':     'Bus Stop',
  'mrt-station':  'MRT Station',
  'lrt-station':  'LRT Station',
  'transit-ad':   'Transit Ad',
  'column':       'Ad Column',
  'screen':       'Digital Screen',
  'other':        'Other',
}

// Deterministic score per asset: base + small variation from ID hash
function assetScore(asset: SingaporeOohAsset): number {
  const base = TYPE_BASE_SCORE[asset.type]
  // Simple hash: sum char codes of id, mod 10, gives 0-9 variation → map to 0.0–0.9
  let h = 0
  for (let i = 0; i < asset.id.length; i++) h = (h * 31 + asset.id.charCodeAt(i)) >>> 0
  const variance = (h % 10) / 10  // 0.0 – 0.9
  return Math.min(10, +(base + variance - 0.45).toFixed(1))
}

// Score text pixel offset so label sits just below the icon
const SCORE_TEXT_OFFSET: [number, number] = [0, 10]

export function makeSingaporeOohLayers(
  assets: SingaporeOohAsset[],
  selectedId: string | null,
  onSelect: (id: string) => void,
) {
  return [
    new IconLayer<SingaporeOohAsset>({
      id: 'sg-ooh-icons',
      data: assets,
      billboard: true,
      sizeUnits: 'pixels',
      alphaCutoff: 0.02,
      getPosition: (a) => [a.position.lng, a.position.lat, selectedId === a.id ? 4 : 2],
      getIcon: (a) => TYPE_ICON[a.type],
      getSize: (a) => {
        const base = TYPE_SIZE[a.type]
        return selectedId === a.id ? Math.round(base * 1.4) : base
      },
      getColor: (a) => {
        if (selectedId === a.id) return [255, 255, 255, 255]
        return TYPE_COLOR[a.type]
      },
      pickable: true,
      onClick: (info) => {
        if (info.object) onSelect(info.object.id)
      },
      updateTriggers: {
        getSize: [selectedId],
        getColor: [selectedId],
        getPosition: [selectedId],
      },
    }),
    new TextLayer<SingaporeOohAsset>({
      id: 'sg-ooh-scores',
      data: assets,
      getPosition: (a) => [a.position.lng, a.position.lat, selectedId === a.id ? 4 : 2],
      getText: (a) => assetScore(a).toFixed(1),
      getPixelOffset: SCORE_TEXT_OFFSET,
      getColor: (a) => {
        const [r, g, b] = TYPE_COLOR[a.type]
        return selectedId === a.id ? [255, 255, 255, 255] : [r, g, b, 230]
      },
      getSize: (a) => selectedId === a.id ? 13 : 11,
      sizeUnits: 'pixels',
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'top',
      fontWeight: 900,
      background: true,
      getBackgroundColor: (a) => selectedId === a.id
        ? [...TYPE_COLOR[a.type].slice(0, 3) as [number, number, number], 220]
        : [8, 10, 18, 200],
      backgroundPadding: [3, 1, 3, 1],
      pickable: false,
      updateTriggers: {
        getSize: [selectedId],
        getColor: [selectedId],
        getPosition: [selectedId],
        getBackgroundColor: [selectedId],
      },
    }),
  ]
}
