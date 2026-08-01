import { useEffect, useRef, useState } from 'react'

function ImageCropperModal({ file, onConfirm, onCancel }) {
    const canvasRef = useRef(null)
    const [imageObj, setImageObj] = useState(null)
    const [rotation, setRotation] = useState(0) // 0, 90, 180, 270
    const [brightness, setBrightness] = useState(100) // %
    const [contrast, setContrast] = useState(100) // %
    const [cropPercent, setCropPercent] = useState({ top: 0, bottom: 0, left: 0, right: 0 })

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
        ctx.filter = `brightness(${brightness}%) contrast(${contrast}%)`

        ctx.translate(canvas.width / 2, canvas.height / 2)
        ctx.rotate((rotation * Math.PI) / 180)
        ctx.drawImage(imageObj, -rawW / 2, -rawH / 2)
        ctx.restore()
    }, [imageObj, rotation, brightness, contrast])

    function handleRotate() {
        setRotation((prev) => (prev + 90) % 360)
    }

    function handleApply() {
        if (!canvasRef.current) return

        const sourceCanvas = canvasRef.current
        const cropL = (cropPercent.left / 100) * sourceCanvas.width
        const cropT = (cropPercent.top / 100) * sourceCanvas.height
        const cropW = Math.max(10, sourceCanvas.width * (1 - (cropPercent.left + cropPercent.right) / 100))
        const cropH = Math.max(10, sourceCanvas.height * (1 - (cropPercent.top + cropPercent.bottom) / 100))

        const croppedCanvas = document.createElement('canvas')
        croppedCanvas.width = cropW
        croppedCanvas.height = cropH

        const ctx = croppedCanvas.getContext('2d')
        ctx.drawImage(sourceCanvas, cropL, cropT, cropW, cropH, 0, 0, cropW, cropH)

        croppedCanvas.toBlob(
            (blob) => {
                if (!blob) {
                    onConfirm(file)
                    return
                }
                const nameStem = file.name.replace(/\.[^/.]+$/, '')
                const processedFile = new File([blob], `${nameStem}-cropped.jpg`, {
                    type: 'image/jpeg',
                })
                onConfirm(processedFile)
            },
            'image/jpeg',
            0.92
        )
    }

    if (!file) return null

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="relative w-full max-w-2xl overflow-hidden rounded-3xl border border-line bg-panel p-6 shadow-2xl animate-enter">
                <div className="flex items-center justify-between border-b border-line pb-4">
                    <div>
                        <h3 className="font-headline text-2xl font-bold text-ink">Pre-process Receipt Image</h3>
                        <p className="text-xs text-muted">Rotate, adjust brightness/contrast, or crop unneeded background before parsing.</p>
                    </div>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="rounded-full p-1.5 text-muted hover:bg-paper hover:text-ink"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    </button>
                </div>

                {/* Canvas Preview */}
                <div className="relative my-4 flex max-h-[360px] min-h-[220px] items-center justify-center overflow-hidden rounded-2xl border border-line/80 bg-black/80 p-2">
                    <canvas ref={canvasRef} className="max-h-[340px] max-w-full object-contain" />
                </div>

                {/* Controls */}
                <div className="space-y-4 rounded-2xl border border-line/60 bg-paper/60 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <button
                            type="button"
                            onClick={handleRotate}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-paper px-3 py-2 font-bold text-ink hover:border-primary hover:text-primary active:scale-95"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" />
                            </svg>
                            Rotate 90° ({rotation}°)
                        </button>

                        <div className="flex items-center gap-4">
                            <label className="flex items-center gap-2">
                                <span className="font-semibold text-muted">Brightness:</span>
                                <input
                                    type="range"
                                    min="50"
                                    max="180"
                                    value={brightness}
                                    onChange={(e) => setBrightness(Number(e.target.value))}
                                    className="h-1.5 w-24 accent-primary"
                                />
                            </label>

                            <label className="flex items-center gap-2">
                                <span className="font-semibold text-muted">Contrast:</span>
                                <input
                                    type="range"
                                    min="50"
                                    max="200"
                                    value={contrast}
                                    onChange={(e) => setContrast(Number(e.target.value))}
                                    className="h-1.5 w-24 accent-primary"
                                />
                            </label>
                        </div>
                    </div>

                    {/* Edge Cropping Sliders */}
                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-line/40 text-[11px]">
                        <div>
                            <label className="flex items-center justify-between">
                                <span className="text-muted">Crop Top Margin:</span>
                                <span className="font-bold text-ink">{cropPercent.top}%</span>
                            </label>
                            <input
                                type="range"
                                min="0"
                                max="40"
                                value={cropPercent.top}
                                onChange={(e) => setCropPercent((p) => ({ ...p, top: Number(e.target.value) }))}
                                className="h-1.5 w-full accent-primary"
                            />
                        </div>
                        <div>
                            <label className="flex items-center justify-between">
                                <span className="text-muted">Crop Bottom Margin:</span>
                                <span className="font-bold text-ink">{cropPercent.bottom}%</span>
                            </label>
                            <input
                                type="range"
                                min="0"
                                max="40"
                                value={cropPercent.bottom}
                                onChange={(e) => setCropPercent((p) => ({ ...p, bottom: Number(e.target.value) }))}
                                className="h-1.5 w-full accent-primary"
                            />
                        </div>
                    </div>
                </div>

                {/* Footer Buttons */}
                <div className="mt-5 flex items-center justify-end gap-3 border-t border-line pt-4">
                    <button
                        type="button"
                        onClick={() => onConfirm(file)}
                        className="rounded-xl border border-line bg-paper px-4 py-2.5 text-xs font-bold text-muted hover:text-ink"
                    >
                        Use Original File
                    </button>
                    <button
                        type="button"
                        onClick={handleApply}
                        className="rounded-xl bg-primary px-5 py-2.5 text-xs font-bold text-[#fff8ee] shadow-lift transition hover:bg-primary-deep"
                    >
                        Apply & Extract Receipt
                    </button>
                </div>
            </div>
        </div>
    )
}

export default ImageCropperModal
