'use client'

import { useState } from 'react'
import { toast } from 'sonner'

export interface ExportableBookingRow {
  reference: string
  type: 'Ticket' | 'Whole Bus'
  customerName: string
  phone: string
  tripDetails: string
  date: string
  occasion: string
  seats: string
  status: string
}

interface ExportBookingsButtonsProps {
  rows: ExportableBookingRow[]
  operatorName?: string
  label?: string
  reportTitle?: string
  reportSubtitle?: string
  filenameBase?: string
}

function buildPdfFilename(filenameBase?: string): string {
  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const base = (filenameBase || `pathersaathi-bookings-${todayIst}`)
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${base || 'pathersaathi-bookings'}.pdf`
}

export default function ExportBookingsButtons({
  rows,
  operatorName = 'Operator',
  label = 'Export PDF',
  reportTitle = 'Pather Saathi - Bookings Report',
  reportSubtitle,
  filenameBase,
}: ExportBookingsButtonsProps) {
  const [exporting, setExporting] = useState(false)

  const handleExportPdf = async () => {
    if (exporting) return
    if (rows.length === 0) {
      toast.info('No bookings available to export.')
      return
    }
    setExporting(true)
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ])

      const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
      const generatedAt = new Date().toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      })

      // Brand header bar
      doc.setFillColor(0, 52, 43) // #00342b
      doc.rect(0, 0, doc.internal.pageSize.getWidth(), 64, 'F')

      doc.setTextColor(255, 255, 255)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(18)
      doc.text(reportTitle.replace(/[^\x20-\x7E]/g, '-'), 40, 32)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(10)
      doc.setTextColor(210, 235, 230)
      const subtitle =
        reportSubtitle ||
        `Operator: ${operatorName}  |  Generated: ${generatedAt} IST  |  Total Bookings: ${rows.length}`
      doc.text(subtitle.replace(/[^\x20-\x7E]/g, ' '), 40, 49)

      const pdfSafe = (value: string) =>
        value
          .replace(/\u2192/g, '->')
          .replace(/\u2022/g, '|')
          .replace(/[^\x20-\x7E]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()

      autoTable(doc, {
        startY: 84,
        head: [
          ['Reference', 'Type', 'Customer', 'Phone', 'Trip / Vehicles', 'Date', 'Seats', 'Status'],
        ],
        body: rows.map((r) => [
          pdfSafe(r.reference),
          pdfSafe(r.type),
          pdfSafe(r.customerName),
          pdfSafe(r.phone),
          pdfSafe(r.occasion ? `${r.tripDetails} (${r.occasion})` : r.tripDetails),
          pdfSafe(r.date),
          pdfSafe(r.seats),
          pdfSafe(r.status.toUpperCase()),
        ]),
        theme: 'grid',
        styles: {
          fontSize: 8.5,
          cellPadding: 6,
          textColor: [25, 28, 29],
          lineColor: [215, 224, 220],
          lineWidth: 0.5,
          valign: 'middle',
        },
        headStyles: {
          fillColor: [0, 77, 64], // #004d40
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 8.5,
        },
        alternateRowStyles: {
          fillColor: [244, 248, 247],
        },
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 96 },
          1: { cellWidth: 62 },
          3: { cellWidth: 88 },
          5: { cellWidth: 74 },
          6: { cellWidth: 66, halign: 'center' },
          7: { cellWidth: 68, halign: 'center', fontStyle: 'bold' },
        },
        margin: { left: 40, right: 40, bottom: 36 },
        didDrawPage: (data) => {
          const pageSize = doc.internal.pageSize
          const pageHeight = pageSize.getHeight()
          doc.setFontSize(8)
          doc.setTextColor(120, 130, 126)
          doc.text(
            `Pather Saathi Transit Technologies  |  Page ${data.pageNumber}`,
            40,
            pageHeight - 16
          )
        },
      })

      doc.save(buildPdfFilename(filenameBase))
      toast.success(`Exported ${rows.length} booking${rows.length === 1 ? '' : 's'} to PDF.`)
    } catch (err) {
      console.error('[ExportBookingsButtons] PDF export failed:', err)
      toast.error('Could not generate PDF. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleExportPdf}
      disabled={exporting || rows.length === 0}
      className="bg-[#00342b] hover:bg-[#065043] text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold hover:-translate-y-0.5 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 inline-flex items-center gap-1.5 shadow-sm whitespace-nowrap"
      title={`Export ${rows.length} booking${rows.length === 1 ? '' : 's'} as a PDF report`}
    >
      {exporting ? (
        <>
          <span className="material-symbols-outlined animate-spin text-[15px]">progress_activity</span>
          Generating PDF...
        </>
      ) : (
        <>
          <span className="material-symbols-outlined text-[15px]">picture_as_pdf</span>
          {label}
        </>
      )}
    </button>
  )
}
