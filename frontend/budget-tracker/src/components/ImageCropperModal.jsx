import { useEffect, useRef, useState } from 'react'

function ImageCropperModal({ file, onConfirm, onCancel }) {
    const canvasRef = useRef(null)
    const [imageObj, setImageObj] = useState(null)
    const [rotation, setRotation] = useState(0) // 0, 90, 180, 270

    useEffect(() => {
        if (!file) return
        const url = URL.createObjectURL(file)
        const img = new Image()
        img.onload = () => {
            setImageObj(img)
        }
        img.src = url

        return () => {
            URL.revokeObjectURL(url)
        }
    }, [file])

    useEffect(() => {
        if (!imageObj || !canvasRef.current) return
        const canvas = canvasRef.current
        const ctx = canvas.getContext('2d')

        const isRotated = rotation === 90 || rotation === 270
        const rawW = imageObj.naturalWidth || imageObj.width
        const rawH = imageObj.naturalHeight || imageObj.height

        const srcW = isRotated ? rawH : rawW
        const srcH = isRotated ? rawW : rawH

        canvas.width = srcW
        canvas.height = srcH

        ctx.save()
        ctx.translate(canvas.width / 2, canvas.height / 2)
        ctx.rotate((rotation * Math.PI) / 180)
        ctx.drawImage(imageObj, -rawW / 2, -rawH / 2)
        ctx.restore()
    }, [imageObj, rotation])

    function handleRotate() {
        setRotation((prev) => (prev + 90) % 360)
    }

    function handleApply() {
        // If untouched (rotation is 0), preserve original file without re-compression
        if (rotation === 0 || !canvasRef.current) {
            onConfirm(file)
            return
        }

        const canvas = canvasRef.current
        const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
        const quality = mimeType === 'image/png' ? undefined : 0.95

        canvas.toBlob(
            (blob) => {
                if (!blob) {
                    onConfirm(file)
                    return
                }
                const ext = mimeType === 'image/png' ? 'png' : 'jpg'
                const nameStem = file.name.replace(/\.[^/.]+$/, '')
                const processedFile = new File([blob], `${nameStem}-rotated.${ext}`, {
                    type: mimeType,
                })
                onConfirm(processedFile)
            },
            mimeType,
            quality
        )
    }

    if (!file) return null

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="relative w-full max-w-2xl overflow-hidden rounded-3xl border border-line bg-panel p-6 shadow-2xl animate-enter">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-line pb-4">
                    <div>
                        <h3 className="font-headline text-2xl font-bold text-ink">Pre-process Receipt Image</h3>
                        <p className="text-xs text-muted">Rotate the image if needed to ensure the receipt is upright before extraction.</p>
                    </div>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="rounded-full p-1.5 text-muted hover:bg-paper hover:text-ink transition"
                        aria-label="Close"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    </button>
                </div>

                {/* Canvas Preview */}
                <div className="relative my-4 flex max-h-[420px] min-h-[260px] items-center justify-center overflow-hidden rounded-2xl border border-line/80 bg-black/85 p-3">
                    <canvas ref={canvasRef} className="max-h-[400px] max-w-full object-contain" />

                    {/* Square Rotate Button positioned in bottom-right corner */}
                    <button
                        type="button"
                        onClick={handleRotate}
                        title="Rotate 90°"
                        aria-label="Rotate image 90 degrees"
                        className="absolute bottom-3 right-3 z-10 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel/95 text-ink shadow-md backdrop-blur-sm transition-colors hover:border-primary hover:bg-paper hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                        <svg
                            xmlns="http://www.w3.org/2000/svg"
                            className="h-5 w-5 text-primary"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                            <path d="M21 3v5h-5" />
                        </svg>
                    </button>
                </div>

                {/* Footer Buttons */}
                <div className="mt-4 flex items-center justify-end gap-3 border-t border-line pt-4">
                    <button
                        type="button"
                        onClick={() => onConfirm(file)}
                        className="rounded-xl border border-line bg-paper px-4 py-2.5 text-xs font-bold text-muted hover:text-ink transition"
                    >
                        Use Original File
                    </button>
                    <button
                        type="button"
                        onClick={handleApply}
                        className="rounded-xl bg-primary px-5 py-2.5 text-xs font-bold text-[#fff8ee] shadow-lift transition hover:bg-primary-deep"
                    >
                        {rotation === 0 ? 'Use This Image' : 'Apply & Extract Receipt'}
                    </button>
                </div>
            </div>
        </div>
    )
}

export default ImageCropperModal
