import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import AppHeader from './components/AppHeader'
import Navbar from './components/Navbar'
import DashboardPage from './pages/DashboardPage'
import HomePage from './pages/HomePage'
import ReceiptsPage from './pages/ReceiptsPage'
import { cleanBaseUrl, monthLabel, normalizeCurrency, parseAmount, parseReceiptDate } from './utils/receiptHelpers'
import { Toaster, toast } from 'sonner'

const DEFAULT_BASE_URL = 'https://receipt-flask.indiamv.com'
const RECEIPT_PAGE_SIZE = 20
const PASSWORD_STORAGE_KEY = 'receipt_tracker_api_password'

function getStoredApiPassword() {
    if (typeof window === 'undefined') {
        return ''
    }

    return window.sessionStorage.getItem(PASSWORD_STORAGE_KEY) || ''
}

function App() {
    const [health, setHealth] = useState({ status: 'idle', text: 'Not checked yet' })
    const [passwordInput, setPasswordInput] = useState('')
    const [apiPassword, setApiPassword] = useState(() => getStoredApiPassword())
    const [isAuthenticating, setIsAuthenticating] = useState(false)
    const [authError, setAuthError] = useState('')
    const [isAuthorized, setIsAuthorized] = useState(false)
    const [isRestoringSession, setIsRestoringSession] = useState(true)
    const [file, setFile] = useState(null)
    const [uploadQueue, setUploadQueue] = useState([])
    const [activeUpload, setActiveUpload] = useState(null)
    const [error, setError] = useState('')
    const [receipts, setReceipts] = useState([])
    const [isLoadingReceipts, setIsLoadingReceipts] = useState(false)
    const [isLoadingMoreReceipts, setIsLoadingMoreReceipts] = useState(false)
    const [hasMoreReceipts, setHasMoreReceipts] = useState(false)
    const [nextReceiptsOffset, setNextReceiptsOffset] = useState(0)
    const [selectedReceiptId, setSelectedReceiptId] = useState(null)

    const apiBaseUrl = useMemo(() => cleanBaseUrl(DEFAULT_BASE_URL), [])
    const apiHeaders = useMemo(() => {
        if (!apiPassword) {
            return {}
        }
        return { 'X-App-Password': apiPassword }
    }, [apiPassword])

    useEffect(() => {
        if (typeof window === 'undefined') {
            return
        }

        if (apiPassword) {
            window.sessionStorage.setItem(PASSWORD_STORAGE_KEY, apiPassword)
            return
        }

        window.sessionStorage.removeItem(PASSWORD_STORAGE_KEY)
    }, [apiPassword])

    useEffect(() => {
        let isActive = true

        async function restoreSession() {
            const storedPassword = getStoredApiPassword()

            try {
                const response = await fetch(`${apiBaseUrl}/api/auth/validate`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({ password: storedPassword }),
                })

                const payload = await response.json()

                if (!isActive) {
                    return
                }

                if (!response.ok || !payload?.success) {
                    setApiPassword('')
                    setIsAuthorized(false)
                    return
                }

                if (payload.password_required && !storedPassword) {
                    setApiPassword('')
                    setIsAuthorized(false)
                    return
                }

                setApiPassword(storedPassword)
                setIsAuthorized(true)
                setAuthError('')
            } catch {
                if (!isActive) {
                    return
                }

                if (storedPassword) {
                    setApiPassword(storedPassword)
                    setIsAuthorized(true)
                }
            } finally {
                if (isActive) {
                    setIsRestoringSession(false)
                }
            }
        }

        void restoreSession()

        return () => {
            isActive = false
        }
    }, [apiBaseUrl])

    const dashboard = useMemo(() => {
        const monthlyTotals = new Map()
        const storeTotals = new Map()

        let totalSpend = 0

        receipts.forEach((receipt) => {
            const data = receipt.data || {}
            const amount = parseAmount(data.total)
            const store = (data.supermarket_name || 'Unknown supermarket').trim() || 'Unknown supermarket'
            const dateSource = data.date || receipt.created_at
            const parsedDate = parseReceiptDate(dateSource)
            const monthKey = !parsedDate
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

        const allMonthlyData = Array.from(monthlyTotals.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .filter(([month]) => /^\d{4}-\d{2}$/.test(month))

        const monthlyData = allMonthlyData
            .slice(-6)
            .map(([month, value]) => ({
                month,
                label: monthLabel(month),
                value,
            }))

        const monthlySpendByMonth = Object.fromEntries(allMonthlyData)

        return {
            currency,
            totalSpend,
            averageSpend,
            totalReceipts: receipts.length,
            topStores,
            monthlyData,
            monthlySpendByMonth,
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
            const response = await fetch(`${apiBaseUrl}/api/receipts?limit=${RECEIPT_PAGE_SIZE}&offset=${offset}`, {
                headers: apiHeaders,
            })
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
    }, [apiBaseUrl, apiHeaders])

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

    const handleReceiptDeleted = useCallback((deletedReceiptId) => {
        if (!deletedReceiptId) {
            return
        }

        setReceipts((currentValue) => currentValue.filter((entry) => entry.id !== deletedReceiptId))
        setSelectedReceiptId((currentValue) => (currentValue === deletedReceiptId ? null : currentValue))
    }, [])

    useEffect(() => {
        if (!isAuthorized) {
            return
        }
        void checkHealth()
        void refreshReceipts()
    }, [checkHealth, isAuthorized, refreshReceipts])

    const processUpload = useCallback(async (queuedUpload) => {
        setActiveUpload({ id: queuedUpload.id, fileName: queuedUpload.file.name })

        try {
            const formData = new FormData()
            formData.append('file', queuedUpload.file)

            const response = await fetch(`${apiBaseUrl}/api/receipts/extract`, {
                method: 'POST',
                headers: apiHeaders,
                body: formData,
            })

            const payload = await response.json()

            if (!response.ok) {
                throw new Error(payload?.error || 'Receipt upload failed')
            }

            toast.success(`Processed ${queuedUpload.file.name}`, {
                style: {
                    background: '#FBF5EA',
                    color: '#2E2218',
                    border: '1px solid #D6C3AE',
                },
            })

            await refreshReceipts()
        } catch (requestError) {
            const message = requestError.message || `Upload failed for ${queuedUpload.file.name}`
            setError(message)
            toast.error(message, {
                style: {
                    background: '#FFF1F2',
                    color: '#881337',
                    border: '1px solid #FDA4AF',
                },
            })
        } finally {
            setActiveUpload(null)
        }
    }, [apiBaseUrl, apiHeaders, refreshReceipts])

    useEffect(() => {
        if (!isAuthorized) {
            return
        }

        if (activeUpload || uploadQueue.length === 0) {
            return
        }

        const [nextUpload, ...remainingUploads] = uploadQueue
        setUploadQueue(remainingUploads)
        void processUpload(nextUpload)
    }, [activeUpload, isAuthorized, processUpload, uploadQueue])

    function handleUpload(event) {
        event.preventDefault()

        if (!file) {
            const message = 'Please choose an image file before uploading.'
            setError(message)
            toast.error(message, {
                style: {
                    background: '#FFF1F2',
                    color: '#881337',
                    border: '1px solid #FDA4AF',
                },
            })
            return
        }

        setError('')
        const queuedUpload = {
            id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            file,
        }

        setUploadQueue((currentValue) => [...currentValue, queuedUpload])
        setFile(null)
        toast.message(`Queued ${queuedUpload.file.name}`, {
            style: {
                background: '#F6EBD8',
                color: '#2E2218',
                border: '1px solid #D6C3AE',
            },
        })
    }

    async function handleValidatePassword(event) {
        event.preventDefault()
        setAuthError('')
        setIsAuthenticating(true)

        try {
            const response = await fetch(`${apiBaseUrl}/api/auth/validate`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ password: passwordInput }),
            })

            const payload = await response.json()
            if (!response.ok || !payload?.success) {
                throw new Error(payload?.error || 'Invalid password')
            }

            setApiPassword(passwordInput)
            setIsAuthorized(true)
            setPasswordInput('')

            toast.success('Access granted', {
                style: {
                    background: '#FBF5EA',
                    color: '#2E2218',
                    border: '1px solid #D6C3AE',
                },
            })
        } catch (requestError) {
            const message = requestError.message || 'Unable to validate password'
            setAuthError(message)
            toast.error(message, {
                style: {
                    background: '#FFF1F2',
                    color: '#881337',
                    border: '1px solid #FDA4AF',
                },
            })
        } finally {
            setIsAuthenticating(false)
        }
    }

    if (isRestoringSession) {
        return (
            <div>
                <Toaster richColors />
                <main className="relative min-h-screen overflow-x-hidden bg-surface font-body text-ink">
                    <div className="pointer-events-none absolute inset-x-0 top-[-280px] h-[520px] bg-[radial-gradient(circle_at_22%_45%,rgba(155,94,61,0.2),transparent_55%),radial-gradient(circle_at_82%_25%,rgba(95,110,87,0.18),transparent_48%)]" />
                    <div className="relative mx-auto flex min-h-screen max-w-lg items-center px-4 py-8 sm:px-6">
                        <section className="w-full rounded-[1.6rem] border border-line/90 bg-panel p-6 text-center shadow-card sm:p-7">
                            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Protected Workspace</p>
                            <h1 className="mt-2 font-headline text-4xl leading-tight text-ink">Restoring Session</h1>
                            <p className="mt-2 text-sm text-muted">Checking your access settings...</p>
                        </section>
                    </div>
                </main>
            </div>
        )
    }

    if (!isAuthorized) {
        return (
            <div>
                <Toaster richColors />
                <main className="relative min-h-screen overflow-x-hidden bg-surface font-body text-ink">
                    <div className="pointer-events-none absolute inset-x-0 top-[-280px] h-[520px] bg-[radial-gradient(circle_at_22%_45%,rgba(155,94,61,0.2),transparent_55%),radial-gradient(circle_at_82%_25%,rgba(95,110,87,0.18),transparent_48%)]" />
                    <div className="relative mx-auto flex min-h-screen max-w-lg items-center px-4 py-8 sm:px-6">
                        <section className="w-full rounded-[1.6rem] border border-line/90 bg-panel p-6 shadow-card sm:p-7">
                            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Protected Workspace</p>
                            <h1 className="mt-2 font-headline text-4xl leading-tight text-ink">Enter Password</h1>
                            <p className="mt-2 text-sm text-muted">Access is restricted. Enter the app password to continue.</p>

                            <form onSubmit={handleValidatePassword} className="mt-5 space-y-3">
                                <input
                                    type="password"
                                    value={passwordInput}
                                    onChange={(event) => setPasswordInput(event.target.value)}
                                    placeholder="Password"
                                    className="w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                                    autoFocus
                                />
                                <button
                                    type="submit"
                                    disabled={isAuthenticating || !passwordInput}
                                    className="w-full rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold tracking-wide text-[#fff8ee] shadow-lift transition duration-300 hover:bg-primary-deep disabled:cursor-not-allowed disabled:bg-primary/60"
                                >
                                    {isAuthenticating ? 'Validating...' : 'Unlock'}
                                </button>
                            </form>

                            {authError ? (
                                <p className="mt-3 text-sm font-semibold text-rose-700">{authError}</p>
                            ) : null}
                        </section>
                    </div>
                </main>
            </div>
        )
    }

    return (
        <div>

            <Toaster richColors />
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
                                    file={file}
                                    setFile={setFile}
                                    activeUpload={activeUpload}
                                    queuedUploadCount={uploadQueue.length}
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
                                    apiPassword={apiPassword}
                                    onReceiptUpdated={handleReceiptUpdated}
                                    onReceiptDeleted={handleReceiptDeleted}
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

        </div>
    )
}

export default App
