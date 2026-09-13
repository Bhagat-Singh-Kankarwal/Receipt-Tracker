import * as pdfjsLib from 'pdfjs-dist'
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs'

// Pre-load PDF worker directly into global memory so PDF rendering functions 100% offline
// without making any dynamic HTTP fetches to worker scripts or external CDNs.
if (typeof window !== 'undefined') {
    window.pdfjsWorker = pdfjsWorker
}

/**
 * Renders the first page of a PDF receipt file to a high-resolution JPEG File in-browser.
 * Strictly adheres to processing ONLY the first page, ignoring any subsequent pages.
 * Fully compatible with offline mode.
 *
 * @param {File} pdfFile - The user-selected or dropped PDF file.
 * @param {Object} [options]
 * @param {number} [options.scale=2.0] - High-resolution viewport scaling for OCR sharpness.
 * @param {number} [options.quality=0.92] - JPEG compression quality.
 * @returns {Promise<File>} - Resolves to an image/jpeg File ready for preview and extraction.
 */
export async function renderPdfToImageFile(pdfFile, options = {}) {
    if (!pdfFile) {
        throw new Error('No PDF file provided.')
    }

    const scale = options.scale ?? 2.0
    const quality = options.quality ?? 0.92

    // Read the File as an ArrayBuffer
    const arrayBuffer = await pdfFile.arrayBuffer()

    // Load PDF document in browser without external network dependencies
    const loadingTask = pdfjsLib.getDocument({
        data: arrayBuffer,
    })

    const pdfDoc = await loadingTask.promise

    if (!pdfDoc || pdfDoc.numPages < 1) {
        throw new Error('The uploaded PDF contains no readable pages.')
    }

    // Constraint: Only take the first page, no need to even look or process the second page
    const firstPage = await pdfDoc.getPage(1)

    // Calculate viewport scaled up for sharp text legibility (e.g. 2.0x scale)
    const viewport = firstPage.getViewport({ scale })

    // Create offscreen canvas for rendering
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)

    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) {
        throw new Error('Canvas 2D context is not supported in this browser.')
    }

    // Fill canvas with white background (PDFs default to transparent backgrounds)
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    // Render the page onto the canvas
    const renderContext = {
        canvasContext: ctx,
        viewport,
    }

    await firstPage.render(renderContext).promise

    // Convert canvas to a standard JPEG Blob
    const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
            (resultBlob) => {
                if (resultBlob) {
                    resolve(resultBlob)
                } else {
                    reject(new Error('Failed to generate image from PDF canvas.'))
                }
            },
            'image/jpeg',
            quality
        )
    })

    // Clean up canvas
    canvas.width = 0
    canvas.height = 0

    // Clean up worker memory
    try {
        await pdfDoc.destroy()
    } catch {
        // Ignore cleanup errors
    }

    // Create a new File object with .jpg extension
    const originalName = pdfFile.name || 'receipt.pdf'
    const nameStem = originalName.replace(/\.pdf$/i, '')
    const outputFileName = `${nameStem}-page1.jpg`

    return new File([blob], outputFileName, {
        type: 'image/jpeg',
        lastModified: Date.now(),
    })
}
