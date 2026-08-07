import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import AppHeader from './components/AppHeader'
import Navbar from './components/Navbar'
import DashboardPage from './pages/DashboardPage'
import HomePage from './pages/HomePage'
import ItemsPage, { clearItemsCache } from './pages/ItemsPage'
import ReceiptsPage from './pages/ReceiptsPage'
import { cleanBaseUrl, monthLabel, normalizeCurrency, parseAmount, parseReceiptDate } from './utils/receiptHelpers'
import { useOnlineStatus } from './utils/useOnlineStatus'
import { offlineDb } from './utils/offlineDb'
import { flushSyncQueue, subscribeToSyncQueue } from './utils/syncQueue'
import SyncQueueModal from './components/SyncQueueModal'
import SyncQueueWidget from './components/SyncQueueWidget'
import { Toaster, toast } from 'sonner'
import { clearCsrfToken, fetchApi, setCsrfToken } from './utils/fetchApi'


const DEFAULT_BASE_URL =
    import.meta.env.VITE_API_BASE_URL ||
    (import.meta.env.DEV ? '' : 'https://receipt-flask.indiamv.com')
const RECEIPT_PAGE_SIZE = 20

function App() {
    const isOnline = useOnlineStatus()
    const [health, setHealth] = useState({ status: 'idle', text: 'Not checked yet' })
    const [isAuthenticating, setIsAuthenticating] = useState(false)
    const [authError, setAuthError] = useState('')
    const [isAuthorized, setIsAuthorized] = useState(false)
    const [isRestoringSession, setIsRestoringSession] = useState(true)

    // Login vs Register state
    const [authMode, setAuthMode] = useState('login') // 'login' | 'register'
    const [regEmail, setRegEmail] = useState('')
    const [regPassword, setRegPassword] = useState('')
    const [currentUser, setCurrentUser] = useState(null)

    const [file, setFile] = useState(null)
    const [uploadQueue, setUploadQueue] = useState([])
    const [activeUpload, setActiveUpload] = useState(null)
    const [error, setError] = useState('')

    const [pendingQueueCount, setPendingQueueCount] = useState(0)
    const [isQueueModalOpen, setIsQueueModalOpen] = useState(false)

    // Receipts state
    const [receipts, setReceipts] = useState([])
    const [totalReceiptsCount, setTotalReceiptsCount] = useState(0)
    const [sortBy, setSortBy] = useState('date_desc')
    const [isLoadingReceipts, setIsLoadingReceipts] = useState(false)
    const [isLoadingMoreReceipts, setIsLoadingMoreReceipts] = useState(false)
    const [hasMoreReceipts, setHasMoreReceipts] = useState(false)
    const [nextReceiptsOffset, setNextReceiptsOffset] = useState(0)
    const [selectedReceiptId, setSelectedReceiptId] = useState(null)

    const apiBaseUrl = useMemo(() => cleanBaseUrl(DEFAULT_BASE_URL), [])

    useEffect(() => {
        let isActive = true

        async function restoreSession() {
            try {
                const meRes = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/auth/me`)

                if (meRes.ok) {
                    const meData = await meRes.json().catch(() => ({}))
                    if (meData.authenticated && isActive) {
                        if (meData.csrf_token) {
                            setCsrfToken(meData.csrf_token)
                        }
                        setIsAuthorized(true)
                        setCurrentUser(meData.user || null)
                        setAuthError('')
                        if (meData.user) {
                            void offlineDb.saveAuthSession(meData.user)
                        }
                        return
                    }
                }

                if (isActive) {
                    setIsAuthorized(false)
                    setCurrentUser(null)
                }
            } catch {
                // Offline fallback: try reading cached user session from IndexedDB/LocalStorage
                const cachedUser = await offlineDb.getAuthSession()
                if (cachedUser && isActive) {
                    setIsAuthorized(true)
                    setCurrentUser(cachedUser)
                    setAuthError('')
                    toast.info('Restored cached offline session.')
                    return
                }
                if (isActive) {
                    setIsAuthorized(false)
                    setCurrentUser(null)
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
            const dateSource = receipt.receipt_date || data.date || receipt.created_at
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
            if (!navigator.onLine) throw new Error('offline')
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
            if (!navigator.onLine) throw new Error('offline')
            const response = await fetchApi(
                apiBaseUrl,
                `${apiBaseUrl}/api/receipts?limit=${RECEIPT_PAGE_SIZE}&offset=${offset}&sort=${sortBy}`,
            )
            const payload = await response.json().catch(() => ({}))

            if (!response.ok) {
                if (response.status === 429) {
                    throw new Error(payload?.error || 'Too many requests. Please wait a moment.')
                }
                throw new Error(payload?.error || 'Unable to load receipts')
            }

            const nextReceipts = payload.receipts || []
            const resolvedNextOffset =
                typeof payload.next_offset === 'number' ? payload.next_offset : offset + nextReceipts.length
            const resolvedHasMore = Boolean(payload.has_more)
            if (typeof payload.total === 'number') {
                setTotalReceiptsCount(payload.total)
            }

            if (append) {
                setReceipts((currentValue) => {
                    const existingIds = new Set(currentValue.map((entry) => entry.id))
                    const uniqueNewReceipts = nextReceipts.filter((entry) => !existingIds.has(entry.id))
                    const updated = [...currentValue, ...uniqueNewReceipts]
                    void offlineDb.saveReceipts(updated)
                    return updated
                })
            } else {
                setReceipts(nextReceipts)
                void offlineDb.saveReceipts(nextReceipts)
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
            // Offline fallback: load cached receipts from IndexedDB/LocalStorage
            const cached = await offlineDb.getReceipts()
            if (cached && cached.length > 0) {
                setReceipts(cached)
                setError('')
            } else {
                setError(requestError.message || 'Unable to load receipts')
            }
        } finally {
            if (append) {
                setIsLoadingMoreReceipts(false)
            } else {
                setIsLoadingReceipts(false)
            }
        }
    }, [apiBaseUrl, sortBy])

    const refreshReceipts = useCallback(async () => {
        await loadReceipts({ append: false, offset: 0 })
    }, [loadReceipts])

    const loadMoreReceipts = useCallback(async () => {
        if (isLoadingReceipts || isLoadingMoreReceipts || !hasMoreReceipts) {
            return
        }

        await loadReceipts({ append: true, offset: nextReceiptsOffset })
    }, [hasMoreReceipts, isLoadingMoreReceipts, isLoadingReceipts, loadReceipts, nextReceiptsOffset])

    const handleReceiptUpdated = useCallback(async (updatedReceipt) => {
        if (!updatedReceipt?.id) {
            return
        }

        setReceipts((currentValue) =>
            currentValue.map((entry) => (entry.id === updatedReceipt.id ? updatedReceipt : entry)),
        )
        await offlineDb.saveSingleReceipt(updatedReceipt)
    }, [])

    const handleReceiptDeleted = useCallback(async (deletedReceiptId) => {
        if (!deletedReceiptId) {
            return
        }

        setReceipts((currentValue) => currentValue.filter((entry) => entry.id !== deletedReceiptId))
        setSelectedReceiptId((currentValue) => (currentValue === deletedReceiptId ? null : currentValue))
        await offlineDb.deleteSingleReceipt(deletedReceiptId)
    }, [])

    useEffect(() => {
        if (!isAuthorized) {
            return
        }
        void checkHealth()
        void refreshReceipts()
    }, [checkHealth, isAuthorized, refreshReceipts, sortBy])

    const [duplicatePrompt, setDuplicatePrompt] = useState(null)

    const processUpload = useCallback(async (queuedUpload, force = false) => {
        setActiveUpload({ id: queuedUpload.id, fileName: queuedUpload.file.name })

        try {
            if (!navigator.onLine) throw new Error('offline')

            const formData = new FormData()
            formData.append('file', queuedUpload.file)

            const url = force
                ? `${apiBaseUrl}/api/receipts/extract?force=true`
                : `${apiBaseUrl}/api/receipts/extract`

            const response = await fetchApi(apiBaseUrl, url, {
                method: 'POST',
                body: formData,
            })

            const payload = await response.json().catch(() => ({}))

            if (response.status === 409 && payload.is_duplicate) {
                setDuplicatePrompt({
                    queuedUpload,
                    message: payload.error,
                    store: payload.data?.supermarket_name || 'Store',
                    total: payload.data?.total || '',
                })
                return
            }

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
            // Check if network error and queue offline
            if (!navigator.onLine || requestError.message === 'Failed to fetch') {
                const reader = new FileReader()
                reader.readAsDataURL(queuedUpload.file)
                reader.onload = async () => {
                    await offlineDb.enqueueAction({
                        type: 'UPLOAD_RECEIPT',
                        payload: {
                            fileName: queuedUpload.file.name,
                            fileType: queuedUpload.file.type,
                            fileData: reader.result,
                        },
                    })
                    toast.info(`Connection lost. Saved "${queuedUpload.file.name}" to offline queue.`)
                }
            } else {
                const message = requestError.message || `Upload failed for ${queuedUpload.file.name}`
                setError(message)
                toast.error(message, {
                    style: {
                        background: '#FFF1F2',
                        color: '#881337',
                        border: '1px solid #FDA4AF',
                    },
                })
            }
        } finally {
            setActiveUpload(null)
        }
    }, [apiBaseUrl, refreshReceipts])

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

        if (!isOnline) {
            const selectedFile = file
            const reader = new FileReader()
            reader.readAsDataURL(selectedFile)
            reader.onload = async () => {
                await offlineDb.enqueueAction({
                    type: 'UPLOAD_RECEIPT',
                    payload: {
                        fileName: selectedFile.name,
                        fileType: selectedFile.type,
                        fileData: reader.result,
                    },
                })
                toast.info(`Working offline: Saved "${selectedFile.name}" to sync queue!`)
            }
            setFile(null)
            return
        }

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

    async function handleRegister(event) {
        event.preventDefault()
        setAuthError('')
        setIsAuthenticating(true)

        try {
            const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/auth/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: regEmail, password: regPassword }),
            })

            const payload = await response.json().catch(() => ({}))
            if (!response.ok || !payload?.success) {
                if (response.status === 429) {
                    throw new Error(payload?.error || 'Too many registration attempts. Please try again later.')
                }
                throw new Error(payload?.error || 'Registration failed')
            }

            if (payload?.csrf_token) {
                setCsrfToken(payload.csrf_token)
            }
            setIsAuthorized(true)
            setCurrentUser(payload.user)
            if (payload.user) {
                void offlineDb.saveAuthSession(payload.user)
            }
            toast.success('Account created successfully!')
        } catch (err) {
            setAuthError(err.message || 'Registration failed')
        } finally {
            setIsAuthenticating(false)
        }
    }

    async function handleUserLogin(event) {
        event.preventDefault()
        setAuthError('')
        setIsAuthenticating(true)

        try {
            const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: regEmail, password: regPassword }),
            })

            const payload = await response.json().catch(() => ({}))
            if (!response.ok || !payload?.success) {
                if (response.status === 429) {
                    throw new Error(payload?.error || 'Too many login attempts. Please wait a minute and try again.')
                }
                throw new Error(payload?.error || 'Invalid login details')
            }

            if (payload?.csrf_token) {
                setCsrfToken(payload.csrf_token)
            }
            setIsAuthorized(true)
            setCurrentUser(payload.user)
            if (payload.user) {
                void offlineDb.saveAuthSession(payload.user)
            }
            toast.success('Welcome back!')
        } catch (err) {
            setAuthError(err.message || 'Login failed')
        } finally {
            setIsAuthenticating(false)
        }
    }

    async function handleLogout() {
        try {
            await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/auth/logout`, {
                method: 'POST',
            })
        } catch {
            // ignore
        }
        clearItemsCache()
        clearCsrfToken()
        await offlineDb.clearAuthSession()
        setIsAuthorized(false)
        setCurrentUser(null)
    }

    const updateQueueCount = useCallback(async () => {
        const actions = await offlineDb.getPendingActions()
        setPendingQueueCount(actions ? actions.length : 0)
    }, [])

    useEffect(() => {
        void updateQueueCount()
        const unsubscribe = subscribeToSyncQueue(updateQueueCount)
        return () => unsubscribe()
    }, [updateQueueCount])

    useEffect(() => {
        if (isOnline && isAuthorized) {
            void flushSyncQueue(apiBaseUrl).then(() => {
                void refreshReceipts()
            })
        }

        function handleOnlineEvent() {
            if (isAuthorized) {
                toast.info('Network connection restored. Auto-syncing pending actions...')
                void flushSyncQueue(apiBaseUrl).then(() => {
                    void refreshReceipts()
                })
            }
        }

        window.addEventListener('online', handleOnlineEvent)
        return () => window.removeEventListener('online', handleOnlineEvent)
    }, [apiBaseUrl, isAuthorized, isOnline, refreshReceipts])

    // Background auto-sync polling whenever items are queued and device is online
    useEffect(() => {
        if (!isOnline || !isAuthorized || pendingQueueCount === 0) return

        const timer = setInterval(() => {
            void flushSyncQueue(apiBaseUrl).then(() => {
                void refreshReceipts()
            })
        }, 5000)

        return () => clearInterval(timer)
    }, [apiBaseUrl, isAuthorized, isOnline, pendingQueueCount, refreshReceipts])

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
                            <p className="mt-2 text-sm text-muted">Checking your user account...</p>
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
                            <div className="mb-5 flex justify-center gap-6 border-b border-line pb-3">
                                <button
                                    type="button"
                                    onClick={() => setAuthMode('login')}
                                    className={`text-base font-bold tracking-wide transition ${authMode === 'login' ? 'border-b-2 border-primary text-primary pb-1' : 'text-muted hover:text-ink'}`}
                                >
                                    Log In
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setAuthMode('register')}
                                    className={`text-base font-bold tracking-wide transition ${authMode === 'register' ? 'border-b-2 border-primary text-primary pb-1' : 'text-muted hover:text-ink'}`}
                                >
                                    Register
                                </button>
                            </div>

                            {authMode === 'register' ? (
                                <>
                                    <h1 className="mt-1 font-headline text-3xl leading-tight text-ink">Create Account</h1>
                                    <p className="mt-1 text-sm text-muted">Register a personal account to track your receipts.</p>

                                    <form onSubmit={handleRegister} className="mt-5 space-y-3">
                                        <input
                                            type="email"
                                            value={regEmail}
                                            onChange={(event) => setRegEmail(event.target.value)}
                                            placeholder="Email address"
                                            className="w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                                            required
                                        />
                                        <input
                                            type="password"
                                            value={regPassword}
                                            onChange={(event) => setRegPassword(event.target.value)}
                                            placeholder="Password"
                                            className="w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                                            required
                                        />
                                        <button
                                            type="submit"
                                            disabled={isAuthenticating || !regEmail || !regPassword}
                                            className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold tracking-wide text-[#fff8ee] shadow-lift transition duration-300 hover:bg-primary-deep disabled:cursor-not-allowed disabled:bg-primary/60"
                                        >
                                            {isAuthenticating ? 'Registering...' : 'Register'}
                                        </button>
                                    </form>
                                </>
                            ) : (
                                <>
                                    <h1 className="mt-1 font-headline text-3xl leading-tight text-ink">Welcome Back</h1>
                                    <p className="mt-1 text-sm text-muted">Log in to access your saved receipt ledger.</p>

                                    <form onSubmit={handleUserLogin} className="mt-5 space-y-3">
                                        <input
                                            type="email"
                                            value={regEmail}
                                            onChange={(event) => setRegEmail(event.target.value)}
                                            placeholder="Email address"
                                            className="w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                                            required
                                        />
                                        <input
                                            type="password"
                                            value={regPassword}
                                            onChange={(event) => setRegPassword(event.target.value)}
                                            placeholder="Password"
                                            className="w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                                            required
                                        />
                                        <button
                                            type="submit"
                                            disabled={isAuthenticating || !regEmail || !regPassword}
                                            className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold tracking-wide text-[#fff8ee] shadow-lift transition duration-300 hover:bg-primary-deep disabled:cursor-not-allowed disabled:bg-primary/60"
                                        >
                                            {isAuthenticating ? 'Logging in...' : 'Log In'}
                                        </button>
                                    </form>
                                </>
                            )}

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
                    <AppHeader
                        health={health}
                        currentUser={currentUser}
                        onLogout={handleLogout}
                        isOnline={isOnline}
                        pendingQueueCount={pendingQueueCount}
                        onOpenQueueModal={() => setIsQueueModalOpen(true)}
                    />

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
                                    totalReceiptsCount={totalReceiptsCount}
                                    isLoadingReceipts={isLoadingReceipts}
                                    isLoadingMoreReceipts={isLoadingMoreReceipts}
                                    hasMoreReceipts={hasMoreReceipts}
                                    loadReceipts={refreshReceipts}
                                    loadMoreReceipts={loadMoreReceipts}
                                    selectedReceiptId={selectedReceiptId}
                                    setSelectedReceiptId={setSelectedReceiptId}
                                    apiBaseUrl={apiBaseUrl}
                                    onReceiptUpdated={handleReceiptUpdated}
                                    onReceiptDeleted={handleReceiptDeleted}
                                    sortBy={sortBy}
                                    setSortBy={setSortBy}
                                />
                            }
                        />
                        <Route
                            path="/items"
                            element={
                                <ItemsPage
                                    apiBaseUrl={apiBaseUrl}
                                />
                            }
                        />
                        <Route
                            path="/dashboard"
                            element={
                                <DashboardPage
                                    dashboard={dashboard}
                                    apiBaseUrl={apiBaseUrl}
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

            {duplicatePrompt ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="w-full max-w-md rounded-3xl border border-line bg-panel p-6 shadow-card animate-enter text-center">
                        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 text-amber-600">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
                                <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                                <line x1="12" y1="9" x2="12" y2="13" />
                                <line x1="12" y1="17" x2="12.01" y2="17" />
                            </svg>
                        </div>
                        <h3 className="font-headline text-2xl font-bold text-ink">Duplicate Receipt Detected</h3>
                        <p className="mt-2 text-sm text-muted">
                            {duplicatePrompt.message || 'A receipt with matching store, date, and total amount already exists in your ledger.'}
                        </p>
                        <div className="mt-6 flex items-center justify-end gap-3">
                            <button
                                type="button"
                                onClick={() => setDuplicatePrompt(null)}
                                className="w-full rounded-xl border border-line bg-paper px-4 py-2.5 text-xs font-bold text-ink hover:bg-surface"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    const item = duplicatePrompt.queuedUpload
                                    setDuplicatePrompt(null)
                                    void processUpload(item, true)
                                }}
                                className="w-full rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-[#fff8ee] shadow-lift hover:bg-primary-deep"
                            >
                                Save Duplicate Anyway
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            <SyncQueueWidget
                pendingQueueCount={pendingQueueCount}
                onClick={() => setIsQueueModalOpen(true)}
            />

            <SyncQueueModal
                isOpen={isQueueModalOpen}
                onClose={() => setIsQueueModalOpen(false)}
                apiBaseUrl={apiBaseUrl}
                onSyncSuccess={refreshReceipts}
            />
        </div>
    )
}

export default App
