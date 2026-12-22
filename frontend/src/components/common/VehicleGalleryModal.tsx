'use client'

import React, { useEffect, useState } from 'react'
import Image from 'next/image'
import { resolveStaticImage } from '@/lib/staticAssets'

export interface VehicleGalleryModalProps {
  name: string
  registrationNumber?: string | null
  seats?: number | null
  features?: string | null
  images: string[]
  initialIndex?: number
  onClose: () => void
}

export default function VehicleGalleryModal({
  name,
  registrationNumber,
  seats,
  features,
  images,
  initialIndex = 0,
  onClose,
}: VehicleGalleryModalProps) {
  const safeInitial =
    initialIndex >= 0 && initialIndex < images.length ? initialIndex : 0
  const [activeIndex, setActiveIndex] = useState(safeInitial)

  const total = images.length
  const hasMultiple = total > 1

  const goPrev = () => {
    setActiveIndex((prev) => (prev - 1 + total) % total)
  }
  const goNext = () => {
    setActiveIndex((prev) => (prev + 1) % total)
  }

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      } else if (e.key === 'ArrowLeft' && total > 1) {
        setActiveIndex((prev) => (prev - 1 + total) % total)
      } else if (e.key === 'ArrowRight' && total > 1) {
        setActiveIndex((prev) => (prev + 1) % total)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, total])

  if (total === 0) return null

  const activeUrl = images[activeIndex] || images[0]
  const resolvedActive = resolveStaticImage(activeUrl) || activeUrl

  return (
    <div
      className="fixed inset-0 z-[150] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`${name} photo gallery`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="bg-[#0b1f1b] text-white rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-white/15">
        {/* Header */}
        <div className="px-5 py-3.5 flex items-center justify-between gap-4 border-b border-white/10 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold truncate flex items-center gap-2">
              <span className="material-symbols-outlined text-[#00affe] text-[20px]">
                photo_library
              </span>
              {name}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/75 mt-0.5">
              {registrationNumber && (
                <span className="font-mono bg-white/10 px-2 py-0.5 rounded">
                  {registrationNumber}
                </span>
              )}
              {seats ? <span>{seats} Seats</span> : null}
              {features ? <span className="truncate max-w-xs">{features}</span> : null}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-bold bg-white/10 px-2.5 py-1 rounded-full">
              {activeIndex + 1} / {total}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close photo gallery"
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
        </div>

        {/* Main Image Stage */}
        <div className="relative flex-1 min-h-[260px] sm:min-h-[420px] bg-black/60 flex items-center justify-center overflow-hidden">
          <Image
            key={activeUrl}
            src={resolvedActive}
            alt={`${name} photo ${activeIndex + 1} of ${total}`}
            fill
            sizes="(max-width: 1024px) 95vw, 900px"
            className="object-contain p-2 sm:p-4"
            priority
          />

          {hasMultiple && (
            <>
              <button
                type="button"
                onClick={goPrev}
                aria-label="Previous photo"
                className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/20 flex items-center justify-center transition shadow-lg"
              >
                <span className="material-symbols-outlined text-[24px]">chevron_left</span>
              </button>
              <button
                type="button"
                onClick={goNext}
                aria-label="Next photo"
                className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/20 flex items-center justify-center transition shadow-lg"
              >
                <span className="material-symbols-outlined text-[24px]">chevron_right</span>
              </button>
            </>
          )}
        </div>

        {/* Thumbnail Strip */}
        {hasMultiple && (
          <div className="px-4 py-3 bg-black/40 border-t border-white/10 flex items-center gap-2 overflow-x-auto shrink-0">
            {images.map((url, idx) => {
              const resolvedThumb = resolveStaticImage(url) || url
              const isActive = idx === activeIndex
              return (
                <button
                  key={`${url}-${idx}`}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={`View photo ${idx + 1}`}
                  className={`relative w-20 h-14 rounded-lg overflow-hidden shrink-0 border-2 transition ${
                    isActive
                      ? 'border-[#00affe] ring-2 ring-[#00affe]/40 opacity-100'
                      : 'border-white/15 opacity-60 hover:opacity-100'
                  }`}
                >
                  <Image
                    src={resolvedThumb}
                    alt={`${name} thumbnail ${idx + 1}`}
                    fill
                    sizes="80px"
                    className="object-cover"
                  />
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
