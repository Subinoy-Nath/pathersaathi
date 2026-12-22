'use client'

import React, { useState } from 'react'
import Image from 'next/image'
import { resolveStaticImage } from '@/lib/staticAssets'
import VehicleGalleryModal from '@/components/common/VehicleGalleryModal'

interface OperatorVehicleImageSliderProps {
  name: string
  registrationNumber?: string | null
  seats?: number | null
  features?: string | null
  images: string[]
  heightClassName?: string
  sizes?: string
}

export default function OperatorVehicleImageSlider({
  name,
  registrationNumber,
  seats,
  features,
  images,
  heightClassName = 'h-32',
  sizes = '(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 25vw',
}: OperatorVehicleImageSliderProps) {
  const [activeIdx, setActiveIdx] = useState(0)
  const [galleryOpen, setGalleryOpen] = useState(false)

  const total = images.length
  const hasMultiple = total > 1
  const safeIdx = total > 0 ? activeIdx % total : 0
  const activeUrl = images[safeIdx] || null

  const showPrev = (e: React.MouseEvent) => {
    e.stopPropagation()
    setActiveIdx((prev) => (prev - 1 + total) % total)
  }

  const showNext = (e: React.MouseEvent) => {
    e.stopPropagation()
    setActiveIdx((prev) => (prev + 1) % total)
  }

  return (
    <>
      <div
        role={total > 0 ? 'button' : undefined}
        tabIndex={total > 0 ? 0 : undefined}
        onClick={() => {
          if (total > 0) setGalleryOpen(true)
        }}
        onKeyDown={(e) => {
          if (total > 0 && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            setGalleryOpen(true)
          }
        }}
        className={`w-full ${heightClassName} rounded-lg bg-[#e6e8e9] overflow-hidden relative flex items-center justify-center text-[#3f4945] ${total > 0 ? 'cursor-pointer' : ''}`}
      >
        {activeUrl ? (
          <Image
            key={activeUrl}
            src={resolveStaticImage(activeUrl) || activeUrl}
            alt={`${name}${hasMultiple ? ` photo ${safeIdx + 1} of ${total}` : ''}`}
            fill
            sizes={sizes}
            className="object-contain p-2 group-hover:scale-105 transition-transform duration-500"
          />
        ) : (
          <span className="material-symbols-outlined text-4xl">directions_bus</span>
        )}

        {hasMultiple && (
          <>
            <button
              type="button"
              onClick={showPrev}
              aria-label={`Previous photo of ${name}`}
              className="absolute left-1.5 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-black/60 hover:bg-black/85 text-white flex items-center justify-center shadow-md transition"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_left</span>
            </button>
            <button
              type="button"
              onClick={showNext}
              aria-label={`Next photo of ${name}`}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-black/60 hover:bg-black/85 text-white flex items-center justify-center shadow-md transition"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_right</span>
            </button>
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1">
              {images.map((_, dotIdx) => (
                <button
                  key={dotIdx}
                  type="button"
                  aria-label={`Show photo ${dotIdx + 1} of ${name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    setActiveIdx(dotIdx)
                  }}
                  className={`h-1.5 rounded-full transition-all ${
                    dotIdx === safeIdx ? 'w-3.5 bg-[#00342b]' : 'w-1.5 bg-[#00342b]/35 hover:bg-[#00342b]/65'
                  }`}
                />
              ))}
            </div>
          </>
        )}

        {total > 0 && (
          <span className="absolute top-2 right-2 z-10 bg-[#00342b]/85 text-white px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 shadow-sm">
            <span className="material-symbols-outlined text-[12px]">photo_library</span>
            {hasMultiple ? `${safeIdx + 1}/${total}` : '1'}
          </span>
        )}
      </div>

      {galleryOpen && (
        <VehicleGalleryModal
          name={name}
          registrationNumber={registrationNumber}
          seats={seats}
          features={features}
          images={images}
          initialIndex={safeIdx}
          onClose={() => setGalleryOpen(false)}
        />
      )}
    </>
  )
}
