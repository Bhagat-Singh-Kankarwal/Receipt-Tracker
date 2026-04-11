import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import AppHeader from './components/AppHeader'
import Navbar from './components/Navbar'
import DashboardPage from './pages/DashboardPage'
import HomePage from './pages/HomePage'
import ReceiptsPage from './pages/ReceiptsPage'
import { cleanBaseUrl, monthLabel, normalizeCurrency, parseAmount } from './utils/receiptHelpers'

const DEFAULT_BASE_URL = 'http://localhost:5000'
const RECEIPT_PAGE_SIZE = 20

function App() {
    const [health, setHealth] = useState({ status: 'idle', text: 'Not checked yet' })
    const [file, setFile] = useState(null)
    const [isUploading, setIsUploading] = useState(false)
    const [uploadResult, setUploadResult] = useState(null)
    const [error, setError] = useState('')
    const [receipts, setReceipts] = useState([])
    const [isLoadingReceipts, setIsLoadingReceipts] = useState(false)
    const [isLoadingMoreReceipts, setIsLoadingMoreReceipts] = useState(false)
    const [hasMoreReceipts, setHasMoreReceipts] = useState(false)
    const [nextReceiptsOffset, setNextReceiptsOffset] = useState(0)
    const [selectedReceiptId, setSelectedReceiptId] = useState(null)

    const apiBaseUrl = useMemo(() => cleanBaseUrl(DEFAULT_BASE_URL), [])

    const dashboard = useMemo(() => {
        const monthlyTotals = new Map()
        const storeTotals = new Map()

        let totalSpend = 0

        receipts.forEach((receipt) => {
            const data = receipt.data || {}
            const amount = parseAmount(data.total)
            const store = (data.supermarket_name || 'Unknown supermarket').trim() || 'Unknown supermarket'
            const dateSource = data.date || receipt.created_at
            const parsedDate = new Date(dateSource)
            const monthKey = Number.isNaN(parsedDate.getTime())
                ? 'Unknown'
                : `${parsedDate.getFullYear()}-${String(parsedDate.getMonth() + 1).padStart(2, '0')}`

            if (!Number.isFinite(amount)) {
                return
            }

            totalSpend += amount
            monthlyTotals.set(monthKey, (monthlyTotals.get(monthKey) || 0) + amount)
            storeTotals.set(store, (storeTotals.get(store) || 0) + amount)
        })

        const currency = normalizeCurrency(receipts.find((entry) => entry?.data?.currency)?.data?.currency)
        const averageSpend = receipts.length > 0 ? totalSpend / receipts.length : 0
        const topStores = Array.from(storeTotals.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([name, value]) => ({ name, value }))

        const monthlyData = Array.from(monthlyTotals.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .slice(-6)
            .map(([month, value]) => ({
                month,
                label: monthLabel(month),
                value,
            }))

        return {
            currency,
            totalSpend,
            averageSpend,
            totalReceipts: receipts.length,
            topStores,
            monthlyData,
        }
    }, [receipts])

    const checkHealth = useCallback(async () => {
        try {
            const response = await fetch(`${apiBaseUrl}/health`)
            const payload = await response.json()

            if (!response.ok) {
                throw new Error(payload?.error || 'Health check failed')
            }

            setHealth({ status: 'online', text: `API: ${payload?.status || 'OK'}` })
        } catch (requestError) {
            setHealth({ status: 'offline', text: requestError.message || 'Connection failed' })
        }
    }, [apiBaseUrl])

    const loadReceipts = useCallback(async ({ append = false, offset = 0 } = {}) => {
        setError('')
        if (append) {
            setIsLoadingMoreReceipts(true)
        } else {
            setIsLoadingReceipts(true)
        }

        try {
            const response = await fetch(`${apiBaseUrl}/api/receipts?limit=${RECEIPT_PAGE_SIZE}&offset=${offset}`)
            const payload = await response.json()

            if (!response.ok) {
                throw new Error(payload?.error || 'Unable to load receipts')
            }

            const nextReceipts = payload.receipts || []
            const resolvedNextOffset =
                typeof payload.next_offset === 'number' ? payload.next_offset : offset + nextReceipts.length
            const resolvedHasMore = Boolean(payload.has_more)

            if (append) {
                setReceipts((currentValue) => {
                    const existingIds = new Set(currentValue.map((entry) => entry.id))
                    const uniqueNewReceipts = nextReceipts.filter((entry) => !existingIds.has(entry.id))
                    return [...currentValue, ...uniqueNewReceipts]
                })
            } else {
                setReceipts(nextReceipts)
                setSelectedReceiptId((currentValue) => {
                    if (currentValue && nextReceipts.some((entry) => entry.id === currentValue)) {
                        return currentValue
                    }
                    return null
                })
            }

            setHasMoreReceipts(resolvedHasMore)
            setNextReceiptsOffset(resolvedNextOffset)
        } catch (requestError) {
            setError(requestError.message || 'Unable to load receipts')
        } finally {
            if (append) {
                setIsLoadingMoreReceipts(false)
            } else {
                setIsLoadingReceipts(false)
            }
        }
    }, [apiBaseUrl])

    const refreshReceipts = useCallback(async () => {
        await loadReceipts({ append: false, offset: 0 })
    }, [loadReceipts])

    const loadMoreReceipts = useCallback(async () => {
        if (isLoadingReceipts || isLoadingMoreReceipts || !hasMoreReceipts) {
            return
        }

        await loadReceipts({ append: true, offset: nextReceiptsOffset })
    }, [hasMoreReceipts, isLoadingMoreReceipts, isLoadingReceipts, loadReceipts, nextReceiptsOffset])

    const handleReceiptUpdated = useCallback((updatedReceipt) => {
        if (!updatedReceipt?.id) {
            return
        }

        setReceipts((currentValue) =>
            currentValue.map((entry) => (entry.id === updatedReceipt.id ? updatedReceipt : entry)),
        )
    }, [])

    useEffect(() => {
        void checkHealth()
        void refreshReceipts()
    }, [checkHealth, refreshReceipts])

    async function handleUpload(event) {
        event.preventDefault()

        if (!file) {
            setError('Please choose an image file before uploading.')
            return
        }

        setError('')
        setIsUploading(true)
        setUploadResult(null)

        try {
            const formData = new FormData()
            formData.append('file', file)

            const response = await fetch(`${apiBaseUrl}/api/receipts/extract`, {
                method: 'POST',
                body: formData,
            })

            const payload = await response.json()

            if (!response.ok) {
                throw new Error(payload?.error || 'Receipt upload failed')
            }

            setUploadResult(payload)
            setFile(null)
            await refreshReceipts()
        } catch (requestError) {
            setError(requestError.message || 'Receipt upload failed')
        } finally {
            setIsUploading(false)
        }
    }

    return (
        <main className="relative min-h-screen overflow-x-hidden bg-surface font-body text-ink">
            <div className="pointer-events-none absolute inset-x-0 top-[-280px] h-[520px] bg-[radial-gradient(circle_at_22%_45%,rgba(155,94,61,0.2),transparent_55%),radial-gradient(circle_at_82%_25%,rgba(95,110,87,0.18),transparent_48%)]" />
            <div className="pointer-events-none absolute -left-24 top-72 h-72 w-72 rounded-full bg-primary/10 blur-3xl" />
            <div className="pointer-events-none absolute -right-20 top-[28rem] h-72 w-72 rounded-full bg-accent/10 blur-3xl" />

            <div className="relative mx-auto max-w-6xl px-4 pb-20 pt-8 sm:px-6 lg:px-8">
                <AppHeader health={health} />
                <Navbar />

                <Routes>
                    <Route path="/" element={<Navigate to="/home" replace />} />
                    <Route
                        path="/home"
                        element={
                            <HomePage
                                handleUpload={handleUpload}
                                isUploading={isUploading}
                                file={file}
                                setFile={setFile}
                                uploadResult={uploadResult}
                            />
                        }
                    />
                    <Route
                        path="/receipts"
                        element={
                            <ReceiptsPage
                                receipts={receipts}
                                isLoadingReceipts={isLoadingReceipts}
                                isLoadingMoreReceipts={isLoadingMoreReceipts}
                                hasMoreReceipts={hasMoreReceipts}
                                loadReceipts={refreshReceipts}
                                loadMoreReceipts={loadMoreReceipts}
                                selectedReceiptId={selectedReceiptId}
                                setSelectedReceiptId={setSelectedReceiptId}
                                apiBaseUrl={apiBaseUrl}
                                onReceiptUpdated={handleReceiptUpdated}
                            />
                        }
                    />
                    <Route
                        path="/dashboard"
                        element={
                            <DashboardPage
                                dashboard={dashboard}
                            />
                        }
                    />
                    <Route path="*" element={<Navigate to="/home" replace />} />
                </Routes>

                {error ? (
                    <p className="mt-6 rounded-2xl border border-rose-300/70 bg-rose-100/80 px-4 py-3 text-sm font-semibold text-rose-900 shadow-card">
                        {error}
                    </p>
                ) : null}
            </div>
        </main>
    )
}

export default App
