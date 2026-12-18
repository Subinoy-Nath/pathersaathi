import type { StaticImageData } from 'next/image'

import navLogoImg from '../../public/images/navlogo.png'
import logoImg from '../../public/images/logo.jpeg'
import bus1Img from '../../public/images/bus1.jpg'
import bus2Img from '../../public/images/bus2.jpg'
import bus3Img from '../../public/images/bus3.jpg'
import bus4Img from '../../public/images/bus4.jpg'
import bus5Img from '../../public/images/bus5.jpg'
import bus6Img from '../../public/images/bus6.jpg'
import bus7Img from '../../public/images/bus7.jpg'
import bus8Img from '../../public/images/bus8.jpg'
import bus9Img from '../../public/images/bus9.jpg'
import bus10Img from '../../public/images/bus10.jpg'

export const NAV_LOGO_IMAGE = navLogoImg
export const LOGO_IMAGE = logoImg

const STATIC_IMAGE_MAP: Record<string, StaticImageData> = {
  '/images/navlogo.png': navLogoImg,
  '/images/logo.jpeg': logoImg,
  '/images/bus1.jpg': bus1Img,
  '/images/bus2.jpg': bus2Img,
  '/images/bus3.jpg': bus3Img,
  '/images/bus4.jpg': bus4Img,
  '/images/bus5.jpg': bus5Img,
  '/images/bus6.jpg': bus6Img,
  '/images/bus7.jpg': bus7Img,
  '/images/bus8.jpg': bus8Img,
  '/images/bus9.jpg': bus9Img,
  '/images/bus10.jpg': bus10Img,
}

/**
 * Resolves known local /images/* paths to statically bundled StaticImageData
 * so Next.js serves optimized WebP/AVIF thumbnails with built-in blur placeholders.
 */
export function resolveStaticImage(
  imageUrl: string | null | undefined
): StaticImageData | string | null {
  if (!imageUrl) return null
  return STATIC_IMAGE_MAP[imageUrl] || imageUrl
}
