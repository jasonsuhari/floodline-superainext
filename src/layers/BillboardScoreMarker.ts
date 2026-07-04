import type { StaticImageData } from 'next/image'
import billboardIcon from '../../custom_icons/billboard.svg'

const billboardIconSrc = typeof billboardIcon === 'string'
  ? billboardIcon
  : (billboardIcon as StaticImageData).src

export const BILLBOARD_SCORE_ICON = {
  url: billboardIconSrc,
  width: 1500,
  height: 1500,
  anchorX: 750,
  anchorY: 1220,
  mask: true,
}

export const BILLBOARD_SCORE_TEXT_OFFSET: [number, number] = [0, -17]
