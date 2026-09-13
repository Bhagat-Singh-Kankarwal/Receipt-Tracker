import { useState } from 'react'
import { toast } from 'sonner'
import ImageCropperModal from '../components/ImageCropperModal'
import { renderPdfToImageFile } from '../utils/pdfRenderer'

function HomePage({ handleUpload, file, setFile, activeUpload, queuedUploadCount }) {
    const [isDragging, setIsDragging] = useState(false)
    const [croppingFile, setCroppingFile] = useState(null)
    const [isProcessingPdf, setIsProcessingPdf] = useState(false)

    function handleDragOver(e) {
        e.preventDefault()
        e.stopPropagation()
        setIsDragging(true)
    }

    function handleDragLeave(e) {
        e.preventDefault()
        e.stopPropagation()
        setIsDragging(false)
    }

    async function processCandidateFile(candidate) {
        if (!candidate) return

        const isPdf = candidate.type === 'application/pdf' || candidate.name.toLowerCase().endsWith('.pdf')
        const isImage = ['image/png', 'image/jpeg', 'image/webp'].includes(candidate.type)

        if (!isPdf && !isImage) {
            toast.error('Unsupported file format. Please upload a PNG, JPG, WEBP image or a PDF receipt.', {
                style: {
                    background: '#FFF1F2',
                    color: '#881337',
                    border: '1px solid #FDA4AF',
                },
            })
            return
        }

        if (isPdf) {
            setIsProcessingPdf(true)
            try {
                toast.info('Rendering PDF receipt (Page 1)...', {
                    style: {
                        background: '#F6EBD8',
                        color: '#2E2218',
                        border: '1px solid #D6C3AE',
                    },
                })
                const renderedImageFile = await renderPdfToImageFile(candidate)
                setCroppingFile(renderedImageFile)
            } catch (err) {
                console.error('Failed to process PDF:', err)
                toast.error(err.message || 'Failed to render PDF receipt.', {
                    style: {
                        background: '#FFF1F2',
                        color: '#881337',
                        border: '1px solid #FDA4AF',
                    },
                })
            } finally {
                setIsProcessingPdf(false)
            }
        } else {
            setCroppingFile(candidate)
        }
    }

    function handleDrop(e) {
        e.preventDefault()
        e.stopPropagation()
        setIsDragging(false)

        const droppedFiles = e.dataTransfer?.files
        if (droppedFiles && droppedFiles.length > 0) {
            void processCandidateFile(droppedFiles[0])
        }
    }

    function handleCropperConfirm(processedFile) {
        setFile(processedFile)
        setCroppingFile(null)
    }

    return (
        <section className="mt-6 space-y-6">
            <article className="animate-enter rounded-[1.6rem] border border-line/90 bg-panel p-5 shadow-card sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Receipt OCR & Extraction</p>
                        <h2 className="mt-1 font-headline text-3xl leading-tight text-ink sm:text-4xl">
                            Upload a Fresh Receipt
                        </h2>
                    </div>
                </div>

                <form onSubmit={handleUpload} className="mt-5 space-y-4">
                    <label
                        onDragOver={handleDragOver}
                        onDragLeave={handleDragLeave}
                        onDrop={handleDrop}
                        className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-12 text-center transition duration-300 ${
                            isProcessingPdf
                                ? 'border-primary/60 bg-primary/5 cursor-wait'
                                : isDragging
                                ? 'border-primary bg-primary/10 scale-[1.01]'
                                : 'border-primary/40 bg-paper hover:-translate-y-0.5 hover:border-primary hover:bg-primary/5'
                        }`}
                    >
                        <div className="mb-3 rounded-full border border-line bg-surface p-3 text-primary shadow-sm">
                            {isProcessingPdf ? (
                                <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    className="h-6 w-6 animate-spin"
                                >
                                    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                                </svg>
                            ) : (
                                <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    className="h-6 w-6"
                                >
                                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                    <polyline points="17 8 12 3 7 8" />
                                    <line x1="12" y1="3" x2="12" y2="15" />
                                </svg>
                            )}
                        </div>
                        <span className="text-base font-bold text-ink">
                            {isProcessingPdf
                                ? 'Rendering PDF receipt (Page 1)...'
                                : file
                                ? file.name
                                : isDragging
                                ? 'Drop receipt image or PDF here...'
                                : 'Tap or drag receipt image or PDF here'}
                        </span>
                        <span className="mt-2 max-w-md text-xs text-muted">
                            PNG, JPG, WEBP, and PDF (Page 1) supported.
                        </span>
                        <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,application/pdf"
                            className="hidden"
                            disabled={isProcessingPdf}
                            onChange={(event) => {
                                const selectedFile = event.target.files?.[0] || null
                                if (selectedFile) {
                                    void processCandidateFile(selectedFile)
                                }
                                event.target.value = ''
                            }}
                        />
                    </label>

                    <button
                        type="submit"
                        disabled={!file || isProcessingPdf}
                        className="w-full rounded-xl bg-primary px-4 py-3.5 text-sm font-bold tracking-wide text-[#fff8ee] shadow-lift transition duration-300 hover:bg-primary-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight/50 disabled:cursor-not-allowed disabled:bg-primary/60"
                    >
                        Upload and extract data
                    </button>

                    {activeUpload ? (
                        <div className="flex items-center justify-between rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm text-ink shadow-sm">
                            <span className="truncate pr-3 font-semibold">Processing & extracting: {activeUpload.fileName}</span>
                            <svg
                                xmlns="http://www.w3.org/2000/svg"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="h-4 w-4 animate-spin text-primary"
                                aria-hidden="true"
                            >
                                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                            </svg>
                        </div>
                    ) : null}

                    {queuedUploadCount > 0 ? (
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                            {queuedUploadCount} receipt(s) in upload queue
                        </p>
                    ) : null}
                </form>
            </article>

            {croppingFile ? (
                <ImageCropperModal
                    file={croppingFile}
                    onConfirm={handleCropperConfirm}
                    onCancel={() => setCroppingFile(null)}
                />
            ) : null}
        </section>
    )
}

export default HomePage
