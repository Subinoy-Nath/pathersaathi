'use client'

import React, { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { updateVehicleDetails } from '@/app/operator/fleet/actions'
import { resolveStaticImage } from '@/lib/staticAssets'

interface EditVehicleModalProps {
  vehicle: {
    id: string
    name: string
    registration_number?: string | null
    features?: string | null
    image_url?: string | null
    is_active?: boolean | null
  }
  onClose: () => void
  onSaved: () => void
}

const MAX_BYTES = 2 * 1024 * 1024 // 2 MB
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const FEATURE_PRESETS = ['AC', 'Non-AC', 'Luxury', 'Charging', 'Pushback Seats', 'WiFi']

function getExistingImageSrc(url: string | null | undefined): string | null {
  if (!url) return null
  const resolved = resolveStaticImage(url)
  if (!resolved) return null
  return typeof resolved === 'string' ? resolved : resolved.src
}

export default function EditVehicleModal({
  vehicle,
  onClose,
  onSaved,
}: EditVehicleModalProps) {
  const [name, setName] = useState(vehicle.name || '')
  const [regNumber, setRegNumber] = useState(vehicle.registration_number || '')
  const [features, setFeatures] = useState(vehicle.features || '')
  const [isActive, setIsActive] = useState(vehicle.is_active !== false)

  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(() =>
    getExistingImageSrc(vehicle.image_url)
  )
  const [removePhoto, setRemovePhoto] = useState(false)
  const [photoMeta, setPhotoMeta] = useState<{
    width: number
    height: number
    sizeKb: number
    warning?: string
  } | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
      }
    }
  }, [])

  const toggleFeaturePreset = (preset: string) => {
    const parts = features
      .split(/[•,]/)
      .map((s) => s.trim())
      .filter(Boolean)

    const exists = parts.some((p) => p.toLowerCase() === preset.toLowerCase())
    let next: string[]
    if (exists) {
      next = parts.filter((p) => p.toLowerCase() !== preset.toLowerCase())
    } else {
      // Keep AC and Non-AC mutually exclusive
      if (preset === 'AC') {
        next = parts.filter((p) => p.toLowerCase() !== 'non-ac')
      } else if (preset === 'Non-AC') {
        next = parts.filter((p) => p.toLowerCase() !== 'ac')
      } else {
        next = [...parts]
      }
      next.push(preset)
    }
    setFeatures(next.join(' • '))
  }

  const handleFileChange = (file: File | null) => {
    setPhotoError(null)
    setPhotoMeta(null)
    if (!file) return

    if (!ALLOWED_TYPES.has(file.type)) {
      setPhotoError('Unsupported format. Please choose a JPG, PNG, or WebP image.')
      return
    }
    if (file.size > MAX_BYTES) {
      setPhotoError(
        `File is ${(file.size / (1024 * 1024)).toFixed(2)} MB. Maximum allowed size is 2 MB.`
      )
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
      setPhotoError('Could not read this image file. Please try another photo.')
      setSelectedFile(null)
      setPreviewUrl(getExistingImageSrc(vehicle.image_url))
    }
    img.src = localUrl

    setSelectedFile(file)
    setPreviewUrl(localUrl)
    setRemovePhoto(false)
  }

  const handleRemovePhoto = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setSelectedFile(null)
    setPreviewUrl(null)
    setPhotoMeta(null)
    setPhotoError(null)
    setRemovePhoto(true)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingRef.current) return

    if (name.trim().length < 2) {
      toast.error('Bus name must be at least 2 characters.')
      return
    }
    if (photoError) {
      toast.error(photoError)
      return
    }

    savingRef.current = true
    setSaving(true)
    try {
      const formData = new FormData()
      formData.set('vehicle_id', vehicle.id)
      formData.set('name', name.trim())
      formData.set('registration_number', regNumber.trim())
      formData.set('features', features.trim())
      formData.set('is_active', String(isActive))
      formData.set('remove_photo', String(removePhoto))
      if (selectedFile) {
        formData.set('photo', selectedFile)
      }

      const res = await updateVehicleDetails(formData)
      if (res.success) {
        toast.success(`Updated details for ${name.trim()}.`)
        onSaved()
      } else {
        toast.error(res.error || 'Failed to update bus details.')
      }
    } catch {
      toast.error('Unexpected error while saving bus details.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[130] bg-[#001712]/65 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-vehicle-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-3xl shadow-2xl border border-white/60 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#00342b] to-[#004d40] text-white flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 id="edit-vehicle-title" className="text-lg font-extrabold truncate flex items-center gap-2">
              <span className="material-symbols-outlined text-[#00affe]">edit</span>
              Edit Bus Details
            </h2>
            <p className="text-xs text-white/80 truncate mt-0.5">{vehicle.name}</p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close edit bus modal"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition shrink-0 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 bg-[#f8fafb]">
          {/* Photo Upload + Exact 3:2 Frame Preview */}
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
                  Upload a new photo matching the card frame below so it adjusts cleanly without cropping.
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
                  alt={name || 'Bus preview'}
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
                disabled={saving}
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-xl bg-[#004d40] hover:bg-[#00382d] text-white text-xs font-bold transition flex items-center gap-1.5 disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[16px]">upload</span>
                {previewUrl ? 'Upload New Photo' : 'Upload Photo'}
              </button>
              {previewUrl && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleRemovePhoto}
                  className="px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold transition flex items-center gap-1 disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[16px]">delete</span>
                  Remove
                </button>
              )}
            </div>
          </div>

          {/* Name, Number & Status */}
          <div className="bg-white rounded-2xl border border-[#bfc9c4]/40 p-4 space-y-4 shadow-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="edit-bus-name" className="text-xs font-bold text-[#3f4945]">
                  Bus Name *
                </label>
                <input
                  id="edit-bus-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="E.g., Shibam Coach 01"
                  className="w-full rounded-xl border border-[#bfc9c4] bg-[#f8fafb] px-3.5 py-2.5 text-sm font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="edit-bus-reg" className="text-xs font-bold text-[#3f4945]">
                  Bus Number (Registration)
                </label>
                <input
                  id="edit-bus-reg"
                  type="text"
                  maxLength={40}
                  value={regNumber}
                  onChange={(e) => setRegNumber(e.target.value.toUpperCase())}
                  placeholder="E.g., AS10D5047"
                  className="w-full rounded-xl border border-[#bfc9c4] bg-[#f8fafb] px-3.5 py-2.5 text-sm font-mono font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                />
              </div>
            </div>

            {/* Features + quick toggle presets */}
            <div className="space-y-2">
              <label htmlFor="edit-bus-features" className="text-xs font-bold text-[#3f4945]">
                Features
              </label>
              <input
                id="edit-bus-features"
                type="text"
                maxLength={160}
                value={features}
                onChange={(e) => setFeatures(e.target.value)}
                placeholder="AC • Luxury • Charging"
                className="w-full rounded-xl border border-[#bfc9c4] bg-[#f8fafb] px-3.5 py-2.5 text-sm font-medium text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
              />
              <div className="flex flex-wrap gap-1.5">
                {FEATURE_PRESETS.map((preset) => {
                  const active = features
                    .split(/[•,]/)
                    .some((p) => p.trim().toLowerCase() === preset.toLowerCase())
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => toggleFeaturePreset(preset)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                        active
                          ? 'bg-[#004d40] text-white border-[#004d40]'
                          : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-gray-50'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {preset}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Active toggle */}
            <label className="flex items-center justify-between pt-2 border-t border-[#bfc9c4]/20 cursor-pointer">
              <span className="text-xs font-bold text-[#00342b]">
                Bus is Active (visible for booking)
              </span>
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 accent-[#004d40] rounded"
              />
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-white border-t border-[#bfc9c4]/30 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-[#bfc9c4]/60 text-[#3f4945] text-sm font-bold hover:bg-gray-50 transition disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="bg-[#00342b] hover:bg-[#065043] text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {saving ? (
              <>
                <span className="material-symbols-outlined animate-spin text-[18px]">
                  progress_activity
                </span>
                Processing...
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[18px]">save</span>
                Save Bus Details
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  )
}
