'use client'

import React, { useEffect, useId, useMemo, useRef, useState } from 'react'

export interface LocationOption {
  id: string
  name: string
}

interface SearchableLocationSelectProps {
  id: string
  name: string
  label: string
  placeholder: string
  icon: string
  options: LocationOption[]
  value: string
  onChange: (locationId: string) => void
  excludedId?: string
  required?: boolean
  error?: boolean
}

function renderHighlightedName(name: string, query: string) {
  const q = query.trim()
  if (!q) return name

  const lowerName = name.toLowerCase()
  const lowerQ = q.toLowerCase()
  const idx = lowerName.indexOf(lowerQ)
  if (idx === -1) return name

  return (
    <>
      {name.slice(0, idx)}
      <mark className="bg-[#00affe]/20 text-[#00342b] font-extrabold rounded px-0.5">
        {name.slice(idx, idx + q.length)}
      </mark>
      {name.slice(idx + q.length)}
    </>
  )
}

export default function SearchableLocationSelect({
  id,
  name,
  label,
  placeholder,
  icon,
  options,
  value,
  onChange,
  excludedId,
  required = false,
  error = false,
}: SearchableLocationSelectProps) {
  const listboxId = useId()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const selectedOption = useMemo(
    () => options.find((opt) => opt.id === value) || null,
    [options, value]
  )

  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const displayValue = isOpen ? query : selectedOption?.name || ''

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = options.filter((opt) => opt.name.toLowerCase().includes(q))

    if (!q) {
      return [...base].sort((a, b) => a.name.localeCompare(b.name))
    }

    return [...base].sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(q)
      const bStarts = b.name.toLowerCase().startsWith(q)
      if (aStarts && !bStarts) return -1
      if (!aStarts && bStarts) return 1
      return a.name.localeCompare(b.name)
    })
  }, [options, query])

  const closeAndResetQuery = () => {
    setIsOpen(false)
    setQuery('')
    setActiveIndex(0)
  }

  useEffect(() => {
    if (!isOpen) return
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        closeAndResetQuery()
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [isOpen])

  const selectOption = (opt: LocationOption) => {
    if (excludedId && opt.id === excludedId) return
    onChange(opt.id)
    closeAndResetQuery()
    inputRef.current?.blur()
  }

  const handleOpen = () => {
    if (!isOpen) {
      setIsOpen(true)
      setQuery('')
      setActiveIndex(0)
    }
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange('')
    setQuery('')
    setActiveIndex(0)
    setIsOpen(true)
    inputRef.current?.focus()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!isOpen) {
        setIsOpen(true)
        setActiveIndex(0)
        return
      }
      if (filteredOptions.length === 0) return
      setActiveIndex((prev) => (prev + 1) % filteredOptions.length)
      return
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (!isOpen || filteredOptions.length === 0) return
      setActiveIndex((prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length)
      return
    }

    if (e.key === 'Enter' && isOpen) {
      e.preventDefault()
      const candidate = filteredOptions[activeIndex]
      if (candidate && candidate.id !== excludedId) {
        selectOption(candidate)
      }
      return
    }

    if (e.key === 'Escape' && isOpen) {
      e.preventDefault()
      closeAndResetQuery()
      inputRef.current?.blur()
    }
  }

  return (
    <div ref={containerRef} className="space-y-2 relative">
      <label htmlFor={id} className="text-sm font-semibold text-[#3f4945] ml-1">
        {label}
      </label>

      {/* Hidden field preserves native FormData submission with validated UUID */}
      <input type="hidden" name={name} value={value} required={required} />

      <div
        onClick={() => inputRef.current?.focus()}
        className={`flex items-center gap-2.5 bg-white border rounded-xl px-4 py-3 focus-within:ring-2 focus-within:ring-[#00affe] transition-all cursor-text ${
          error ? 'border-red-400 ring-1 ring-red-200' : 'border-[#bfc9c4]'
        }`}
      >
        <span className="material-symbols-outlined text-[#006493] shrink-0">{icon}</span>
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            isOpen && filteredOptions[activeIndex]
              ? `${listboxId}-opt-${filteredOptions[activeIndex].id}`
              : undefined
          }
          value={displayValue}
          placeholder={selectedOption && isOpen ? selectedOption.name : placeholder}
          onFocus={handleOpen}
          onClick={handleOpen}
          onChange={(e) => {
            if (!isOpen) setIsOpen(true)
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={handleKeyDown}
          className="bg-transparent border-none p-0 focus:ring-0 text-base w-full text-[#00342b] font-semibold placeholder:text-[#3f4945]/60 placeholder:font-medium outline-none min-w-0"
        />

        {value || (isOpen && query) ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label={`Clear ${label}`}
            className="text-[#3f4945]/60 hover:text-[#00342b] p-0.5 rounded-full hover:bg-gray-100 transition shrink-0"
          >
            <span className="material-symbols-outlined text-[18px] block">close</span>
          </button>
        ) : (
          <span
            aria-hidden="true"
            className={`material-symbols-outlined text-[18px] text-[#3f4945]/60 transition-transform shrink-0 ${
              isOpen ? 'rotate-180' : ''
            }`}
          >
            expand_more
          </span>
        )}
      </div>

      {isOpen && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-60 overflow-y-auto bg-white border border-[#bfc9c4]/60 rounded-2xl shadow-xl py-1.5"
        >
          {filteredOptions.length === 0 ? (
            <li className="px-4 py-3 text-sm text-[#3f4945]/80 text-center">
              No locations found matching &ldquo;{query}&rdquo;
            </li>
          ) : (
            filteredOptions.map((opt, idx) => {
              const isSelected = opt.id === value
              const isExcluded = Boolean(excludedId && opt.id === excludedId)
              const isActive = idx === activeIndex

              return (
                <li
                  key={opt.id}
                  id={`${listboxId}-opt-${opt.id}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={isExcluded}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    // Prevent input blur before selection runs
                    e.preventDefault()
                    selectOption(opt)
                  }}
                  className={`px-4 py-2.5 text-sm flex items-center justify-between gap-2 transition-colors ${
                    isExcluded
                      ? 'text-gray-400 cursor-not-allowed bg-gray-50/70'
                      : isSelected
                      ? 'bg-[#004d40]/10 text-[#00342b] font-bold cursor-pointer'
                      : isActive
                      ? 'bg-[#00affe]/10 text-[#00342b] font-semibold cursor-pointer'
                      : 'text-[#00342b] font-medium hover:bg-[#f2f4f5] cursor-pointer'
                  }`}
                >
                  <span className="truncate">{renderHighlightedName(opt.name, query)}</span>
                  {isExcluded ? (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 shrink-0">
                      Chosen
                    </span>
                  ) : isSelected ? (
                    <span className="material-symbols-outlined text-[16px] text-[#004d40] shrink-0">
                      check
                    </span>
                  ) : null}
                </li>
              )
            })
          )}
        </ul>
      )}
    </div>
  )
}
