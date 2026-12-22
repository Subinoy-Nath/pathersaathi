'use client'

import React, { useEffect, useRef, useState } from 'react'
import { resolveStaticImage } from '@/lib/staticAssets'
import { MAX_VEHICLE_IMAGE_BYTES, MAX_VEHICLE_IMAGES } from '@/lib/vehicleImages'

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type VehiclePhotoItem = {
  id: string
  previewUrl: string
  kind: 'existing' | 'new'
  remoteUrl?: string
  file?: File
  width?: number
  height?: number
  sizeKb?: number
  warning?: string
}

interface VehiclePhotoUploadFieldProps {
  existingImageUrls?: string[]
  altText?: string
  disabled?: boolean
  onItemsChange: (items: VehiclePhotoItem[], error: string | null) => void
}

function getPreviewSrc(url: string): string {
  const resolved = resolveStaticImage(url)
  if (!resolved) return url
  return typeof resolved === 'string' ? resolved : resolved.src
}

function createInitialItems(existingImageUrls: string[]): VehiclePhotoItem[] {
  return existingImageUrls.map((url, idx) => ({
    id: `existing-${idx}-${url}`,
    previewUrl: getPreviewSrc(url),
    kind: 'existing',
    remoteUrl: url,
  }))
}

export default function VehiclePhotoUploadField({
  existingImageUrls = [],
  altText = 'Bus preview',
  disabled = false,
  onItemsChange,
}: VehiclePhotoUploadFieldProps) {
  const [items, setItems] = useState<VehiclePhotoItem[]>(() =>
    createInitialItems(existingImageUrls)
  )
  const [previewIdx, setPreviewIdx] = useState(0)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const objectUrlsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const urls = objectUrlsRef.current
    return () => {
      mountedRef.current = false
      urls.forEach((url) => URL.revokeObjectURL(url))
      urls.clear()
    }
  }, [])

  const commitItems = (next: VehiclePhotoItem[], err: string | null = null) => {
    setItems(next)
    setPreviewIdx((prev) => (next.length === 0 ? 0 : Math.min(prev, next.length - 1)))
    setPhotoError(err)
    onItemsChange(next, err)
  }

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return

    const files = Array.from(fileList)
    const remainingSlots = MAX_VEHICLE_IMAGES - items.length

    if (remainingSlots <= 0) {
      setPhotoError(`Maximum of ${MAX_VEHICLE_IMAGES} photos reached. Remove one to add another.`)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    const errors: string[] = []
    const added: VehiclePhotoItem[] = []

    const toProcess = files.slice(0, remainingSlots)
    if (files.length > remainingSlots) {
      errors.push(
        `Only ${remainingSlots} more photo${remainingSlots === 1 ? '' : 's'} allowed (max ${MAX_VEHICLE_IMAGES} per bus).`
      )
    }

    for (const file of toProcess) {
      if (!ALLOWED_TYPES.has(file.type)) {
        errors.push(`"${file.name}": unsupported format. Use JPG, PNG, or WebP.`)
        continue
      }
      if (file.size > MAX_VEHICLE_IMAGE_BYTES) {
        errors.push(
          `"${file.name}": ${(file.size / (1024 * 1024)).toFixed(2)} MB exceeds the 2 MB limit.`
        )
        continue
      }

      const localUrl = URL.createObjectURL(file)
      objectUrlsRef.current.add(localUrl)
      const id = `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      added.push({
        id,
        previewUrl: localUrl,
        kind: 'new',
        file,
        sizeKb: Math.round(file.size / 1024),
      })

      // Read image dimensions asynchronously to surface quality/aspect warnings
      const img = new window.Image()
      img.onload = () => {
        if (!mountedRef.current) return
        const ratio = img.width / img.height
        let warning: string | undefined
        if (img.width < 600 || img.height < 400) {
          warning = `Small (${img.width}×${img.height} px)`
        } else if (ratio < 1.15 || ratio > 2.0) {
          warning = `Ratio ${img.width}×${img.height} px`
        }
        setItems((prev) =>
          prev.map((item) =>
            item.id === id
              ? { ...item, width: img.width, height: img.height, warning }
              : item
          )
        )
      }
      img.onerror = () => {
        if (!mountedRef.current) return
        URL.revokeObjectURL(localUrl)
        objectUrlsRef.current.delete(localUrl)
        setItems((prev) => {
          const next = prev.filter((item) => item.id !== id)
          onItemsChange(next, `Could not read "${file.name}". Please choose another image.`)
          return next
        })
        setPhotoError(`Could not read "${file.name}". Please choose another image.`)
      }
      img.src = localUrl
    }

    const nextItems = [...items, ...added]
    const errMsg = errors.length > 0 ? errors.join(' ') : null
    commitItems(nextItems, errMsg)

    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleRemove = (id: string) => {
    const target = items.find((item) => item.id === id)
    if (target?.kind === 'new') {
      URL.revokeObjectURL(target.previewUrl)
      objectUrlsRef.current.delete(target.previewUrl)
    }
    const next = items.filter((item) => item.id !== id)
    commitItems(next, null)
  }

  const handleSetCover = (id: string) => {
    const idx = items.findIndex((item) => item.id === id)
    if (idx <= 0) return
    const next = [items[idx], ...items.slice(0, idx), ...items.slice(idx + 1)]
    setPreviewIdx(0)
    commitItems(next, null)
  }

  const handleClearAll = () => {
    items.forEach((item) => {
      if (item.kind === 'new') {
        URL.revokeObjectURL(item.previewUrl)
        objectUrlsRef.current.delete(item.previewUrl)
      }
    })
    commitItems([], null)
  }

  const safePreviewIdx = items.length > 0 ? previewIdx % items.length : 0
  const previewItem = items[safePreviewIdx] || null
  const hasMultiplePreview = items.length > 1

  return (
    <div className="bg-white rounded-2xl border border-[#bfc9c4]/40 p-4 space-y-3 shadow-xs">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-sm font-bold text-[#00342b] flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[18px] text-[#006493]">
              photo_library
            </span>
            Bus Photos ({items.length}/{MAX_VEHICLE_IMAGES})
          </h3>
          <p className="text-[11px] text-[#3f4945] mt-0.5">
            Upload multiple photos (exterior, interior, seats). The first photo is used as the cover card image.
          </p>
        </div>
        <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-[#e2f1ec] text-[#004d40] uppercase tracking-wider shrink-0">
          Up to {MAX_VEHICLE_IMAGES} Photos
        </span>
      </div>

      {/* Recommended Format & Size Box */}
      <div className="grid grid-cols-3 gap-2 text-center bg-[#f0f9f6] border border-[#004d40]/15 rounded-xl p-2.5 text-[11px]">
        <div>
          <div className="text-[#3f4945] font-medium">Format</div>
          <div className="font-extrabold text-[#00342b]">JPG / PNG / WebP</div>
        </div>
        <div className="border-x border-[#004d40]/15 px-1">
          <div className="text-[#3f4945] font-medium">Best Size</div>
          <div className="font-extrabold text-[#00342b]">1200 × 800 px</div>
          <div className="text-[10px] text-[#3f4945]">(min 600 × 400 px)</div>
        </div>
        <div>
          <div className="text-[#3f4945] font-medium">Max Per Photo</div>
          <div className="font-extrabold text-[#00342b]">2 MB</div>
          <div className="text-[10px] text-[#3f4945]">3:2 landscape</div>
        </div>
      </div>

      {/* 3:2 Frame Preview with Left/Right Arrows */}
      <div className="w-full max-w-md mx-auto aspect-[3/2] rounded-xl bg-gray-100 border-2 border-dashed border-[#004d40]/25 overflow-hidden flex items-center justify-center relative">
        {previewItem ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewItem.previewUrl}
              alt={`${altText}${hasMultiplePreview ? ` ${safePreviewIdx + 1} of ${items.length}` : ''}`}
              className="w-full h-full object-contain p-2"
            />
            <span className="absolute top-2 left-2 px-2.5 py-0.5 rounded-full bg-[#00342b]/85 text-white text-[10px] font-bold uppercase tracking-wider">
              {safePreviewIdx === 0 ? 'Cover Photo' : `Photo ${safePreviewIdx + 1} / ${items.length}`}
            </span>
            {hasMultiplePreview && (
              <>
                <button
                  type="button"
                  onClick={() => setPreviewIdx((prev) => (prev - 1 + items.length) % items.length)}
                  aria-label="Previous photo preview"
                  className="absolute left-2 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-black/60 hover:bg-black/85 text-white flex items-center justify-center shadow-md transition"
                >
                  <span className="material-symbols-outlined text-[20px]">chevron_left</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewIdx((prev) => (prev + 1) % items.length)}
                  aria-label="Next photo preview"
                  className="absolute right-2 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-black/60 hover:bg-black/85 text-white flex items-center justify-center shadow-md transition"
                >
                  <span className="material-symbols-outlined text-[20px]">chevron_right</span>
                </button>
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5">
                  {items.map((_, dotIdx) => (
                    <button
                      key={dotIdx}
                      type="button"
                      aria-label={`Preview photo ${dotIdx + 1}`}
                      onClick={() => setPreviewIdx(dotIdx)}
                      className={`h-1.5 rounded-full transition-all ${
                        dotIdx === safePreviewIdx
                          ? 'w-4 bg-[#00342b]'
                          : 'w-1.5 bg-[#00342b]/35 hover:bg-[#00342b]/65'
                      }`}
                    />
                  ))}
                </div>
              </>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center text-gray-400 gap-1.5">
            <span className="material-symbols-outlined text-5xl">directions_bus</span>
            <span className="text-xs font-semibold">No bus photos selected</span>
          </div>
        )}
      </div>

      {/* Multi-photo thumbnail grid */}
      {items.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {items.map((item, idx) => {
            const isCover = idx === 0
            return (
              <div
                key={item.id}
                className={`rounded-xl border overflow-hidden bg-[#f8fafb] flex flex-col ${
                  isCover ? 'border-[#004d40] ring-1 ring-[#004d40]/30' : 'border-[#bfc9c4]/50'
                }`}
              >
                <div className="relative aspect-[3/2] bg-gray-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.previewUrl}
                    alt={`${altText} ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                  {isCover ? (
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#00342b]/90 text-white text-[9px] font-bold uppercase">
                      Cover
                    </span>
                  ) : (
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/60 text-white text-[9px] font-bold">
                      #{idx + 1}
                    </span>
                  )}
                  {item.kind === 'new' && (
                    <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-[#00affe]/90 text-white text-[9px] font-bold uppercase">
                      New
                    </span>
                  )}
                </div>

                <div className="p-1.5 flex items-center justify-between gap-1 bg-white">
                  {!isCover ? (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => handleSetCover(item.id)}
                      className="text-[10px] font-bold text-[#006493] hover:bg-[#cae6ff]/50 px-1.5 py-1 rounded-md transition disabled:opacity-50"
                      title="Set as cover photo"
                    >
                      Set Cover
                    </button>
                  ) : (
                    <span className="text-[10px] font-semibold text-[#3f4945] px-1 truncate">
                      {item.warning ? item.warning : item.sizeKb ? `${item.sizeKb} KB` : 'Main'}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleRemove(item.id)}
                    aria-label={`Remove photo ${idx + 1}`}
                    className="p-1 rounded-md text-red-600 hover:bg-red-50 transition disabled:opacity-50 shrink-0"
                    title="Remove photo"
                  >
                    <span className="material-symbols-outlined text-[15px]">delete</span>
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {photoError && (
        <div
          role="alert"
          className="text-[11px] font-bold px-3 py-2 rounded-xl bg-red-50 text-red-800 border border-red-200 flex items-start gap-2"
        >
          <span className="material-symbols-outlined text-[15px] shrink-0 mt-0.5">error</span>
          <span>{photoError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => handleFilesSelected(e.target.files)}
        />
        <button
          type="button"
          disabled={disabled || items.length >= MAX_VEHICLE_IMAGES}
          onClick={() => fileInputRef.current?.click()}
          className="px-4 py-2 rounded-xl bg-[#004d40] hover:bg-[#00382d] text-white text-xs font-bold transition flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <span className="material-symbols-outlined text-[16px]">add_photo_alternate</span>
          {items.length > 0 ? 'Add More Photos' : 'Upload Photos'}
        </button>
        {items.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={handleClearAll}
            className="px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold transition flex items-center gap-1 disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-[16px]">delete_sweep</span>
            Remove All
          </button>
        )}
      </div>
    </div>
  )
}
