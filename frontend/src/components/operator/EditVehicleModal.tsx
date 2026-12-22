'use client'

import React, { useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  cleanupUploadedVehiclePhotos,
  updateVehicleDetails,
  uploadVehicleGalleryPhoto,
} from '@/app/operator/fleet/actions'
import { getVehicleImages } from '@/lib/vehicleImages'
import VehiclePhotoUploadField, { type VehiclePhotoItem } from './VehiclePhotoUploadField'

interface EditVehicleModalProps {
  vehicle: {
    id: string
    name: string
    registration_number?: string | null
    features?: string | null
    image_url?: string | null
    image_urls?: string[] | null
    is_active?: boolean | null
  }
  onClose: () => void
  onSaved: () => void
}

const FEATURE_PRESETS = ['AC', 'Non-AC', 'Luxury', 'Charging', 'Pushback Seats', 'WiFi']

export default function EditVehicleModal({
  vehicle,
  onClose,
  onSaved,
}: EditVehicleModalProps) {
  const [name, setName] = useState(vehicle.name || '')
  const [regNumber, setRegNumber] = useState(vehicle.registration_number || '')
  const [features, setFeatures] = useState(vehicle.features || '')
  const [isActive, setIsActive] = useState(vehicle.is_active !== false)

  const initialImageUrls = getVehicleImages(vehicle)
  const [photoItems, setPhotoItems] = useState<VehiclePhotoItem[]>(() =>
    initialImageUrls.map((url, idx) => ({
      id: `existing-${idx}-${url}`,
      previewUrl: url,
      kind: 'existing',
      remoteUrl: url,
    }))
  )
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [uploadProgress, setUploadProgress] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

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
    const newlyUploadedUrls: string[] = []
    try {
      const newItemsCount = photoItems.filter((item) => item.kind === 'new' && item.file).length
      let uploadedCount = 0
      const finalImageUrls: string[] = []

      for (const item of photoItems) {
        if (item.kind === 'existing' && item.remoteUrl) {
          finalImageUrls.push(item.remoteUrl)
        } else if (item.kind === 'new' && item.file) {
          uploadedCount += 1
          setUploadProgress(`Uploading photo ${uploadedCount}/${newItemsCount}...`)
          const uploadData = new FormData()
          uploadData.set('vehicle_id', vehicle.id)
          uploadData.set('photo', item.file)
          const uploadRes = await uploadVehicleGalleryPhoto(uploadData)
          if (!uploadRes.success || !uploadRes.publicUrl) {
            if (newlyUploadedUrls.length > 0) {
              await cleanupUploadedVehiclePhotos(newlyUploadedUrls)
            }
            toast.error(uploadRes.error || `Failed to upload "${item.file.name}".`)
            return
          }
          newlyUploadedUrls.push(uploadRes.publicUrl)
          finalImageUrls.push(uploadRes.publicUrl)
        }
      }

      setUploadProgress(null)
      const formData = new FormData()
      formData.set('vehicle_id', vehicle.id)
      formData.set('name', name.trim())
      formData.set('registration_number', regNumber.trim())
      formData.set('features', features.trim())
      formData.set('is_active', String(isActive))
      formData.set('image_urls', JSON.stringify(finalImageUrls))

      const res = await updateVehicleDetails(formData)
      if (res.success) {
        toast.success(`Updated details for ${name.trim()}.`)
        onSaved()
      } else {
        if (newlyUploadedUrls.length > 0) {
          await cleanupUploadedVehiclePhotos(newlyUploadedUrls)
        }
        toast.error(res.error || 'Failed to update bus details.')
      }
    } catch {
      if (newlyUploadedUrls.length > 0) {
        await cleanupUploadedVehiclePhotos(newlyUploadedUrls).catch(() => {})
      }
      toast.error('Unexpected error while saving bus details.')
    } finally {
      setUploadProgress(null)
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
          {/* Multi-Photo Upload + Exact 3:2 Cover Frame Preview */}
          <VehiclePhotoUploadField
            existingImageUrls={initialImageUrls}
            altText={name || 'Bus preview'}
            disabled={saving}
            onItemsChange={(items, error) => {
              setPhotoItems(items)
              setPhotoError(error)
            }}
          />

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
                {uploadProgress || 'Processing...'}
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
