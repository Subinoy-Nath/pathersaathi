'use client'

import React, { useEffect, useRef, useState } from 'react'

const MAX_BYTES = 2 * 1024 * 1024 // 2 MB
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

interface VehiclePhotoUploadFieldProps {
  existingImageUrl?: string | null
  altText?: string
  disabled?: boolean
  onFileChange: (file: File | null, error: string | null) => void
  onRemoveChange?: (removed: boolean) => void
}

export default function VehiclePhotoUploadField({
  existingImageUrl = null,
  altText = 'Bus preview',
  disabled = false,
  onFileChange,
  onRemoveChange,
}: VehiclePhotoUploadFieldProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(existingImageUrl)
  const [photoMeta, setPhotoMeta] = useState<{
    width: number
    height: number
    sizeKb: number
    warning?: string
  } | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
      }
    }
  }, [])

  const handleFileChange = (file: File | null) => {
    setPhotoError(null)
    setPhotoMeta(null)
    if (!file) return

    if (!ALLOWED_TYPES.has(file.type)) {
      const msg = 'Unsupported format. Please choose a JPG, PNG, or WebP image.'
      setPhotoError(msg)
      onFileChange(null, msg)
      return
    }
    if (file.size > MAX_BYTES) {
      const msg = `File is ${(file.size / (1024 * 1024)).toFixed(2)} MB. Maximum allowed size is 2 MB.`
      setPhotoError(msg)
      onFileChange(null, msg)
      return
    }

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
    }
    const localUrl = URL.createObjectURL(file)
    objectUrlRef.current = localUrl

    const img = new window.Image()
    img.onload = () => {
      const ratio = img.width / img.height
      let warning: string | undefined
      if (img.width < 600 || img.height < 400) {
        warning = `Image is small (${img.width}×${img.height} px). For crisp display, use 1200×800 px or larger.`
      } else if (ratio < 1.15 || ratio > 2.0) {
        warning = `Aspect ratio is ${img.width}×${img.height} px. A 3:2 landscape photo (1200×800 px) fits the bus card best.`
      }
      setPhotoMeta({
        width: img.width,
        height: img.height,
        sizeKb: Math.round(file.size / 1024),
        warning,
      })
    }
    img.onerror = () => {
      const msg = 'Could not read this image file. Please try another photo.'
      setPhotoError(msg)
      setPreviewUrl(existingImageUrl)
      onFileChange(null, msg)
    }
    img.src = localUrl

    setPreviewUrl(localUrl)
    onFileChange(file, null)
    onRemoveChange?.(false)
  }

  const handleRemovePhoto = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setPreviewUrl(null)
    setPhotoMeta(null)
    setPhotoError(null)
    onFileChange(null, null)
    onRemoveChange?.(true)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-[#bfc9c4]/40 p-4 space-y-3 shadow-xs">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-sm font-bold text-[#00342b] flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[18px] text-[#006493]">
              photo_camera
            </span>
            Bus Photo
          </h3>
          <p className="text-[11px] text-[#3f4945] mt-0.5">
            Upload a photo matching the card frame below so it adjusts cleanly without cropping.
          </p>
        </div>
        <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-[#e2f1ec] text-[#004d40] uppercase tracking-wider shrink-0">
          3:2 Frame Preview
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
          <div className="text-[#3f4945] font-medium">Max File Size</div>
          <div className="font-extrabold text-[#00342b]">2 MB</div>
          <div className="text-[10px] text-[#3f4945]">3:2 landscape</div>
        </div>
      </div>

      {/* Exact 3:2 aspect ratio preview matching homepage & fleet cards */}
      <div className="w-full max-w-md mx-auto aspect-[3/2] rounded-xl bg-gray-100 border-2 border-dashed border-[#004d40]/25 overflow-hidden flex items-center justify-center relative">
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt={altText}
            className="w-full h-full object-contain p-2"
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-gray-400 gap-1.5">
            <span className="material-symbols-outlined text-5xl">directions_bus</span>
            <span className="text-xs font-semibold">No bus photo selected</span>
          </div>
        )}
      </div>

      {photoMeta && (
        <div
          className={`text-[11px] font-semibold px-3 py-2 rounded-xl flex items-start gap-2 ${
            photoMeta.warning
              ? 'bg-amber-50 text-amber-900 border border-amber-200'
              : 'bg-green-50 text-green-800 border border-green-200'
          }`}
        >
          <span className="material-symbols-outlined text-[15px] shrink-0 mt-0.5">
            {photoMeta.warning ? 'warning' : 'check_circle'}
          </span>
          <span>
            {photoMeta.warning
              ? photoMeta.warning
              : `Great fit! ${photoMeta.width}×${photoMeta.height} px • ${photoMeta.sizeKb} KB`}
          </span>
        </div>
      )}

      {photoError && (
        <div
          role="alert"
          className="text-[11px] font-bold px-3 py-2 rounded-xl bg-red-50 text-red-800 border border-red-200 flex items-center gap-2"
        >
          <span className="material-symbols-outlined text-[15px] shrink-0">error</span>
          <span>{photoError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
          className="px-4 py-2 rounded-xl bg-[#004d40] hover:bg-[#00382d] text-white text-xs font-bold transition flex items-center gap-1.5 disabled:opacity-60"
        >
          <span className="material-symbols-outlined text-[16px]">upload</span>
          {previewUrl ? 'Upload New Photo' : 'Upload Photo'}
        </button>
        {previewUrl && (
          <button
            type="button"
            disabled={disabled}
            onClick={handleRemovePhoto}
            className="px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold transition flex items-center gap-1 disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-[16px]">delete</span>
            Remove
          </button>
        )}
      </div>
    </div>
  )
}
