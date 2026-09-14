import { useCallback, useEffect, useRef, useState } from 'react'
import {
    classNames,
    formatDate,
    formatMoney,
    normalizeCurrency,
    parseAmount,
    receiptNarrative,
} from '../utils/receiptHelpers'
import { offlineDb } from '../utils/offlineDb'
import { toast } from 'sonner'
import { fetchApi } from '../utils/fetchApi'
import { itemsStoresCache } from '../utils/itemsCache'


function AuthenticatedReceiptImage({ receipt, apiBaseUrl }) {
    const [imageUrl, setImageUrl] = useState('')
    const [isLoadingImage, setIsLoadingImage] = useState(true)
    const [imageError, setImageError] = useState('')
    const objectUrlRef = useRef('')

    useEffect(() => {
        let isActive = true
        const abortController = new AbortController()

        async function loadImage() {
            setIsLoadingImage(true)
            setImageError('')

            if (objectUrlRef.current) {
                URL.revokeObjectURL(objectUrlRef.current)
                objectUrlRef.current = ''
            }
            setImageUrl('')

            // 1. Try loading cached image Blob from local IndexedDB first
            try {
                const cachedBlob = await offlineDb.getReceiptImage(receipt.id)
                if (cachedBlob && isActive) {
                    const safeBlob = cachedBlob instanceof Blob
                        ? cachedBlob
                        : new Blob([cachedBlob], { type: receipt.mime_type || 'image/jpeg' })
                    const cachedObjectUrl = URL.createObjectURL(safeBlob)
                    objectUrlRef.current = cachedObjectUrl
                    setImageUrl(cachedObjectUrl)
                    setIsLoadingImage(false)

                    // If online, silently refresh cache in background
                    if (navigator.onLine) {
                        try {
                            const res = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/receipts/${receipt.id}/image`, {
                                signal: abortController.signal,
                            })
                            if (res.ok) {
                                const newBlob = await res.blob()
                                void offlineDb.saveReceiptImage(receipt.id, newBlob)
                            }
                        } catch {
                            // Non-critical background refresh catch
                        }
                    }
                    return
                }
            } catch {
                // Ignore local cache read error and fall through
            }

            // 2. Not cached locally — check online status before attempting fetch
            if (!navigator.onLine) {
                if (isActive) {
                    setImageError('Receipt image not cached for offline access.')
                    setIsLoadingImage(false)
                }
                return
            }

            // 3. Online & not cached — fetch from network
            try {
                const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/receipts/${receipt.id}/image`, {
                    signal: abortController.signal,
                })

                if (!response.ok) {
                    const message = response.status === 401
                        ? 'Unauthorized image request. Please log in again.'
                        : 'Unable to load receipt image.'
                    throw new Error(message)
                }

                const imageBlob = await response.blob()
                if (!isActive) {
                    return
                }

                // Save to local IndexedDB store for future offline viewing
                void offlineDb.saveReceiptImage(receipt.id, imageBlob)

                const nextObjectUrl = URL.createObjectURL(imageBlob)
                objectUrlRef.current = nextObjectUrl
                setImageUrl(nextObjectUrl)
            } catch (requestError) {
                if (!isActive || abortController.signal.aborted) {
                    return
                }

                setImageError(requestError.message || 'Unable to load receipt image.')
            } finally {
                if (isActive) {
                    setIsLoadingImage(false)
                }
            }
        }

        void loadImage()

        return () => {
            isActive = false
            abortController.abort()
            if (objectUrlRef.current) {
                URL.revokeObjectURL(objectUrlRef.current)
                objectUrlRef.current = ''
            }
        }
    }, [apiBaseUrl, receipt.id])

    if (isLoadingImage) {
        return (
            <div className="flex h-[24rem] items-center justify-center bg-paper text-sm font-semibold text-muted">
                Loading image...
            </div>
        )
    }

    if (imageError) {
        return (
            <div className="flex h-[24rem] items-center justify-center bg-paper px-4 text-center text-sm font-semibold text-rose-700">
                {imageError}
            </div>
        )
    }

    return (
        <img
            src={imageUrl}
            alt={receipt.filename}
            className="h-full max-h-[24rem] w-full object-contain bg-paper"
        />
    )
}

function ReceiptsPage({
    receipts,
    totalReceiptsCount,
    isLoadingReceipts,
    isLoadingMoreReceipts,
    hasMoreReceipts,
    loadReceipts,
    loadMoreReceipts,
    selectedReceiptId,
    setSelectedReceiptId,
    apiBaseUrl,
    onReceiptUpdated,
    onReceiptDeleted,
    sortBy,
    setSortBy,
    storeFilter,
    setStoreFilter,
}) {
    const [editingReceiptId, setEditingReceiptId] = useState(null)
    const [draftSupermarketName, setDraftSupermarketName] = useState('')
    const [draftItems, setDraftItems] = useState([])
    const [isSavingEdit, setIsSavingEdit] = useState(false)
    const [editError, setEditError] = useState('')
    const [deletingReceiptId, setDeletingReceiptId] = useState(null)
    const [deleteError, setDeleteError] = useState('')
    const [deleteErrorReceiptId, setDeleteErrorReceiptId] = useState(null)
    const [availableStores, setAvailableStores] = useState(() => itemsStoresCache.current || [])
    const prefetchedIdsRef = useRef(new Set())

    const fetchAvailableStores = useCallback(async () => {
        try {
            if (!navigator.onLine) throw new Error('offline')
            const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/items/stores`)
            if (response.ok) {
                const data = await response.json()
                const stores = data.stores || []
                itemsStoresCache.current = stores
                setAvailableStores(stores)
                return
            }
        } catch {
            // offline fallback
        }
        try {
            const localReceipts = await offlineDb.getReceipts()
            const sourceList = localReceipts && localReceipts.length > 0 ? localReceipts : receipts
            if (sourceList && sourceList.length > 0) {
                const storesSet = new Set()
                sourceList.forEach((r) => {
                    const s = (r.supermarket_name || r.data?.supermarket_name || '').trim()
                    if (s) storesSet.add(s)
                })
                const stores = Array.from(storesSet).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
                itemsStoresCache.current = stores
                setAvailableStores(stores)
            }
        } catch {
            // Ignore
        }
    }, [apiBaseUrl, receipts])

    useEffect(() => {
        void fetchAvailableStores()
    }, [fetchAvailableStores])

    // Keep store list responsive when receipts change offline
    useEffect(() => {
        if (!Array.isArray(receipts) || receipts.length === 0) return
        const set = new Set(availableStores)
        let changed = false
        receipts.forEach((r) => {
            const s = (r.supermarket_name || r.data?.supermarket_name || '').trim()
            if (s && !set.has(s)) {
                set.add(s)
                changed = true
            }
        })
        if (changed) {
            const updated = Array.from(set).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
            itemsStoresCache.current = updated
            setAvailableStores(updated)
        }
    }, [receipts, availableStores])

    function startEditing(receipt) {
        const rawItems = Array.isArray(receipt?.data?.items) && receipt.data.items.length > 0
            ? receipt.data.items
            : Array.isArray(receipt?.items)
            ? receipt.items
            : []

        const initialItems =
            rawItems.length > 0
                ? rawItems.map((item) => ({
                    item: String(item?.item || item?.item_name || ''),
                    price: String(item?.price != null ? item.price : (item?.price_raw != null ? item.price_raw : (item?.price_amount != null ? item.price_amount : ''))),
                }))
                : [{ item: '', price: '' }]

        setDraftSupermarketName(String(receipt?.supermarket_name || receipt?.data?.supermarket_name || ''))
        setDraftItems(initialItems)
        setEditError('')
        setEditingReceiptId(receipt.id)
    }

    function cancelEditing() {
        setEditingReceiptId(null)
        setDraftSupermarketName('')
        setDraftItems([])
        setEditError('')
    }

    function updateDraftItem(index, key, value) {
        setDraftItems((currentValue) =>
            currentValue.map((entry, entryIndex) =>
                entryIndex === index ? { ...entry, [key]: value } : entry,
            ),
        )
    }

    function addDraftItem() {
        setDraftItems((currentValue) => [...currentValue, { item: '', price: '' }])
    }

    function removeDraftItem(index) {
        setDraftItems((currentValue) => currentValue.filter((_, entryIndex) => entryIndex !== index))
    }

    async function saveReceiptEdits(receiptId) {
        setEditError('')
        setIsSavingEdit(true)

        const normalizedSupermarketName = String(draftSupermarketName || '').trim() || null
        const normalizedItems = draftItems
            .map((entry) => ({
                item: String(entry.item || '').trim(),
                price: String(entry.price || '').trim(),
            }))
            .filter((entry) => entry.item || entry.price)

        // console.group(`[Receipt Tracker] Calculating Receipt Total (Receipt ID: ${receiptId})`)
        // console.log('Raw Draft Items:', draftItems)
        // console.log('Normalized Items:', normalizedItems)

        const computedTotalAmount = normalizedItems.reduce((acc, curr, index) => {
            const val = parseAmount(curr.price)
            const numericVal = Number.isFinite(val) ? val : 0
            const newAcc = acc + numericVal
            console.log(
                `Item #${index + 1}: "${curr.item}" | Raw price: "${curr.price}" => Parsed numeric: ${val} (used: ${numericVal}) | Running total: ${newAcc.toFixed(2)}`,
            )
            return newAcc
        }, 0)

        const computedTotalStr = computedTotalAmount.toFixed(2)
        // console.log(`Final Calculated Total Amount: ${computedTotalAmount} => String: "${computedTotalStr}"`)
        // console.groupEnd()

        try {
            if (!navigator.onLine) throw new Error('offline')

            const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/receipts/${receiptId}`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    supermarket_name: normalizedSupermarketName,
                    items: normalizedItems,
                    total: computedTotalStr,
                }),
            })

            const payload = await response.json()
            if (!response.ok) {
                throw new Error(payload?.error || 'Unable to save receipt edits')
            }

            if (payload?.receipt) {
                onReceiptUpdated(payload.receipt)
            }

            cancelEditing()
        } catch (requestError) {
            // Offline fallback: enqueue edit action and update local state
            const targetReceipt = receipts.find((r) => r.id === receiptId)
            if (targetReceipt) {
                const updatedReceipt = {
                    ...targetReceipt,
                    supermarket_name: normalizedSupermarketName,
                    total_amount: computedTotalAmount,
                    data: {
                        ...(targetReceipt.data || {}),
                        supermarket_name: normalizedSupermarketName,
                        items: normalizedItems,
                        total: computedTotalStr,
                    },
                }
                await offlineDb.enqueueAction({
                    type: 'PATCH_RECEIPT',
                    payload: {
                        receiptId,
                        data: {
                            supermarket_name: normalizedSupermarketName,
                            items: normalizedItems,
                            total: computedTotalStr,
                        },
                    },
                })
                onReceiptUpdated(updatedReceipt)
                cancelEditing()
                toast.info('Saved edits locally. Will sync when online.')
            } else {
                setEditError(requestError.message || 'Unable to save receipt edits')
            }
        } finally {
            setIsSavingEdit(false)
        }
    }

    async function handleDeleteReceipt(receipt) {
        const shouldDelete = window.confirm(
            `Delete receipt #${receipt.id}? This cannot be undone.`,
        )

        if (!shouldDelete) {
            return
        }

        setDeleteError('')
        setDeleteErrorReceiptId(null)
        setDeletingReceiptId(receipt.id)

        try {
            if (!navigator.onLine) throw new Error('offline')

            const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/receipts/${receipt.id}`, {
                method: 'DELETE',
            })

            const payload = await response.json()
            if (!response.ok) {
                throw new Error(payload?.error || 'Unable to delete receipt')
            }

            if (editingReceiptId === receipt.id) {
                cancelEditing()
            }

            void offlineDb.deleteReceiptImage(receipt.id)
            onReceiptDeleted(receipt.id)
        } catch {
            // Offline fallback: enqueue delete action and update local state
            await offlineDb.enqueueAction({
                type: 'DELETE_RECEIPT',
                payload: { receiptId: receipt.id },
            })
            if (editingReceiptId === receipt.id) {
                cancelEditing()
            }
            void offlineDb.deleteReceiptImage(receipt.id)
            onReceiptDeleted(receipt.id)
            toast.info('Deleted receipt locally. Will sync when online.')
        } finally {
            setDeletingReceiptId(null)
        }
    }

    // Background image pre-caching for top receipts when online (deduplicated)
    useEffect(() => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) return
        if (!Array.isArray(receipts) || receipts.length === 0) return

        const abortController = new AbortController()
        const topReceipts = receipts.slice(0, 15)

        for (const r of topReceipts) {
            if (!r?.id || prefetchedIdsRef.current.has(r.id)) continue
            prefetchedIdsRef.current.add(r.id)

            void (async () => {
                try {
                    const existing = await offlineDb.getReceiptImage(r.id)
                    if (!existing && !abortController.signal.aborted) {
                        const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/receipts/${r.id}/image`, {
                            signal: abortController.signal,
                        })
                        if (response.ok && !abortController.signal.aborted) {
                            const blob = await response.blob()
                            void offlineDb.saveReceiptImage(r.id, blob)
                        }
                    }
                } catch {
                    // Non-critical background prefetch catch
                }
            })()
        }

        return () => {
            abortController.abort()
        }
    }, [apiBaseUrl, receipts])

    return (
        <section className="mt-6 space-y-5">
            {/* Header & Controls bar */}
            <article className="animate-enter rounded-[1.6rem] border border-line/90 bg-panel p-4 shadow-card sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Receipt Ledger</p>
                        <h2 className="mt-0.5 font-headline text-2xl leading-tight text-ink sm:text-3xl">
                            {storeFilter ? `Receipts for ${storeFilter}` : 'All Receipts'} ({totalReceiptsCount || receipts.length})
                        </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        <div className="flex items-center gap-1.5">
                            <label htmlFor="store-filter" className="text-xs font-semibold uppercase tracking-wider text-muted">
                                Store:
                            </label>
                            <select
                                id="store-filter"
                                value={storeFilter}
                                onChange={(e) => setStoreFilter(e.target.value)}
                                className="rounded-xl border border-line bg-paper px-3 py-2 text-xs font-bold text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                            >
                                <option value="">All Stores</option>
                                {availableStores.map((s) => (
                                    <option key={s} value={s}>
                                        {s}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <label htmlFor="sort-select" className="text-xs font-semibold uppercase tracking-wider text-muted">
                                Order by:
                            </label>
                            <select
                                id="sort-select"
                                value={sortBy}
                                onChange={(e) => setSortBy(e.target.value)}
                                className="rounded-xl border border-line bg-paper px-3 py-2 text-xs font-bold text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                            >
                                <option value="date_desc">Date (Newest first)</option>
                                <option value="date_asc">Date (Oldest first)</option>
                                <option value="uploaded">Upload Date (Recent)</option>
                            </select>
                        </div>

                        <button
                            type="button"
                            onClick={loadReceipts}
                            disabled={isLoadingReceipts || isLoadingMoreReceipts}
                            aria-label="Refresh receipt list"
                            title={isLoadingReceipts ? 'Refreshing list...' : 'Refresh list'}
                            className={classNames(
                                'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary/50 bg-primary text-[#fff8ee] shadow-lift transition duration-300 hover:bg-primary-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight/50',
                                isLoadingReceipts || isLoadingMoreReceipts ? 'cursor-wait opacity-75' : '',
                            )}
                        >
                            <svg
                                xmlns="http://www.w3.org/2000/svg"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className={classNames('h-4 w-4', isLoadingReceipts ? 'animate-spin' : '')}
                                aria-hidden="true"
                            >
                                <path d="M21 2v6h-6" />
                                <path d="M3 12a9 9 0 0 1 15.5-6.36L21 8" />
                                <path d="M3 22v-6h6" />
                                <path d="M21 12a9 9 0 0 1-15.5 6.36L3 16" />
                            </svg>
                        </button>
                    </div>
                </div>

                {/* Active Store Filter Pill */}
                {storeFilter ? (
                    <div className="mt-3 flex items-center gap-2 border-t border-line/40 pt-2.5 text-xs">
                        <span className="font-semibold text-muted">Active filter:</span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 font-bold text-primary">
                            Store: {storeFilter}
                            <button
                                type="button"
                                onClick={() => setStoreFilter('')}
                                className="cursor-pointer hover:opacity-70 text-sm leading-none"
                                aria-label="Remove store filter"
                            >
                                ×
                            </button>
                        </span>
                        <button
                            type="button"
                            onClick={() => setStoreFilter('')}
                            className="cursor-pointer font-bold text-muted underline hover:text-ink transition ml-1"
                        >
                            Clear filter
                        </button>
                    </div>
                ) : null}
            </article>

            {/* Empty State */}
            {receipts.length === 0 && !isLoadingReceipts ? (
                storeFilter ? (
                    <div className="animate-enter rounded-[1.5rem] border border-dashed border-line bg-paper/80 p-10 text-center text-muted shadow-card">
                        <p className="font-semibold text-ink text-base">No receipts found for "{storeFilter}".</p>
                        <p className="mt-1 text-xs">Try selecting another store or clearing the filter.</p>
                        <button
                            type="button"
                            onClick={() => setStoreFilter('')}
                            className="mt-4 inline-flex items-center rounded-xl bg-primary px-4 py-2 text-xs font-bold text-[#fff8ee] shadow-lift transition hover:bg-primary-deep"
                        >
                            Show All Receipts
                        </button>
                    </div>
                ) : (
                    <div className="animate-enter rounded-[1.5rem] border border-dashed border-line bg-paper/80 p-10 text-center text-muted shadow-card">
                        No receipts found yet. Upload your first receipt from the Home page.
                    </div>
                )
            ) : null}

            {/* Receipts List */}
            <div className="space-y-3">
                {receipts.map((receipt, index) => {
                    const isSelected = selectedReceiptId === receipt.id
                    const isEditing = editingReceiptId === receipt.id
                    const rawItems = Array.isArray(receipt?.data?.items) && receipt.data.items.length > 0
                        ? receipt.data.items
                        : Array.isArray(receipt?.items)
                        ? receipt.items
                        : []
                    const items = rawItems.map((it) => ({
                        item: it?.item || it?.item_name || 'Unnamed item',
                        price: it?.price != null ? String(it.price) : (it?.price_raw != null ? String(it.price_raw) : (it?.price_amount != null ? String(it.price_amount) : '-')),
                    }))

                    return (
                        <article
                            key={receipt.id}
                            className={classNames(
                                'animate-enter relative rounded-[1.4rem] border p-4 shadow-card transition duration-300 sm:p-5',
                                isSelected
                                    ? 'border-primary/60 bg-paper'
                                    : 'border-line/80 bg-paper/90 hover:border-primary/40',
                            )}
                            style={{ animationDelay: `${Math.min(index * 60, 300)}ms` }}
                        >
                            <button
                                type="button"
                                aria-label={`Delete receipt ${receipt.id}`}
                                title="Delete receipt"
                                onClick={() => handleDeleteReceipt(receipt)}
                                disabled={deletingReceiptId === receipt.id}
                                className={classNames(
                                    'absolute right-3 top-3 inline-flex h-7 w-7 items-center justify-center rounded-full border border-line bg-paper text-muted transition hover:border-rose-300 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/60',
                                    deletingReceiptId === receipt.id ? 'cursor-wait opacity-70' : '',
                                )}
                            >
                                <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                >
                                    <path d="M18 6 6 18" />
                                    <path d="m6 6 12 12" />
                                </svg>
                            </button>

                            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                                            Receipt #{receipt.id}
                                        </p>
                                        {(receipt.receipt_date || receipt.data?.date) ? (
                                            <span className="rounded-full border border-line/70 bg-surface px-2 py-0.5 text-[10px] font-semibold text-muted">
                                                {formatDate(receipt.receipt_date || receipt.data?.date)}
                                            </span>
                                        ) : null}
                                    </div>
                                    <h3 className="mt-1 text-base font-bold text-ink sm:text-lg">
                                        {receipt.supermarket_name || receipt.data?.supermarket_name || 'Unknown supermarket'}
                                    </h3>
                                    <p className="mt-1 text-sm text-muted">{receiptNarrative(receipt)}</p>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => {
                                        if (isSelected) {
                                            setSelectedReceiptId(null)
                                            if (isEditing) {
                                                cancelEditing()
                                            }
                                            return
                                        }

                                        setSelectedReceiptId(receipt.id)
                                    }}
                                    className={classNames(
                                        'rounded-xl px-3 py-2 text-sm font-semibold tracking-wide transition duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight/50',
                                        isSelected
                                            ? 'border border-primary-deep bg-primary-deep text-[#fff8ee] hover:brightness-105'
                                            : 'border border-line bg-surface text-ink hover:border-primary/45 hover:bg-primary/10',
                                    )}
                                >
                                    {isSelected ? 'Hide details' : 'View details'}
                                </button>
                            </div>

                            {deleteErrorReceiptId === receipt.id ? (
                                <p className="mt-2 text-xs font-semibold text-rose-700">{deleteError}</p>
                            ) : null}

                            {isSelected ? (
                                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                                    <div className="overflow-hidden rounded-xl border border-line bg-surface">
                                        <AuthenticatedReceiptImage
                                            receipt={receipt}
                                            apiBaseUrl={apiBaseUrl}
                                        />
                                    </div>

                                    <div className="rounded-xl border border-line bg-panel p-3.5">
                                        <p className="text-sm text-muted">
                                            Date:{' '}
                                            <span className="font-semibold text-ink">
                                                {formatDate(receipt.receipt_date || receipt.data?.date || receipt.created_at)}
                                            </span>
                                        </p>
                                        <p className="mt-1 text-sm text-muted">
                                            Total:{' '}
                                            <span className="font-semibold text-ink">
                                                {formatMoney(
                                                    typeof receipt.total_amount === 'number' && Number.isFinite(receipt.total_amount)
                                                        ? receipt.total_amount
                                                        : parseAmount(receipt.data?.total),
                                                    normalizeCurrency(receipt.currency || receipt.data?.currency),
                                                )}
                                            </span>
                                        </p>

                                        <div className="mt-3 space-y-2">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <p className="text-xs font-semibold uppercase tracking-[0.15em] text-muted">
                                                    Receipt entries
                                                </p>
                                                {isEditing ? (
                                                    <div className="flex gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={cancelEditing}
                                                            className="rounded-lg border border-line bg-paper px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-primary/45"
                                                        >
                                                            Cancel
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => saveReceiptEdits(receipt.id)}
                                                            disabled={isSavingEdit}
                                                            className="rounded-lg border border-primary/45 bg-primary px-2.5 py-1.5 text-xs font-semibold text-[#fff8ee] transition hover:bg-primary-deep disabled:cursor-wait disabled:opacity-70"
                                                        >
                                                            {isSavingEdit ? 'Saving...' : 'Save'}
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => startEditing(receipt)}
                                                        className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-primary/45 hover:bg-primary/10"
                                                    >
                                                        Edit receipt
                                                    </button>
                                                )}
                                            </div>

                                            {isEditing ? (
                                                <>
                                                    <div className="rounded-lg border border-line/80 bg-paper px-3 py-2">
                                                        <label className="text-xs font-semibold uppercase tracking-[0.15em] text-muted">
                                                             Supermarket name
                                                        </label>
                                                        <input
                                                            type="text"
                                                            value={draftSupermarketName}
                                                            onChange={(event) => setDraftSupermarketName(event.target.value)}
                                                            placeholder="Supermarket"
                                                            className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-2 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-highlight/35"
                                                        />
                                                    </div>

                                                    {draftItems.map((entry, entryIndex) => (
                                                        <div
                                                            key={`edit-${receipt.id}-${entryIndex}`}
                                                            className="grid gap-2 rounded-lg border border-line/80 bg-paper px-3 py-2 sm:grid-cols-[1fr_10rem_auto]"
                                                        >
                                                            <input
                                                                type="text"
                                                                value={entry.item}
                                                                onChange={(event) =>
                                                                    updateDraftItem(entryIndex, 'item', event.target.value)
                                                                }
                                                                placeholder="Item name"
                                                                className="rounded-md border border-line bg-surface px-2.5 py-2 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-highlight/35"
                                                            />
                                                            <input
                                                                type="text"
                                                                value={entry.price}
                                                                onChange={(event) =>
                                                                    updateDraftItem(entryIndex, 'price', event.target.value)
                                                                }
                                                                placeholder="Price"
                                                                className="rounded-md border border-line bg-surface px-2.5 py-2 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-highlight/35"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => removeDraftItem(entryIndex)}
                                                                className="rounded-md border border-line bg-surface px-2 py-2 text-xs font-semibold text-muted transition hover:border-rose-300 hover:text-rose-700"
                                                            >
                                                                Remove
                                                            </button>
                                                        </div>
                                                    ))}

                                                    <div className="flex items-center justify-between gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={addDraftItem}
                                                            className="rounded-lg border border-dashed border-line bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:border-primary/45 hover:bg-primary/10"
                                                        >
                                                            + Add entry
                                                        </button>
                                                        <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs">
                                                            <span className="font-medium text-muted">New Total:</span>
                                                            <span className="font-bold text-ink">
                                                                {formatMoney(
                                                                    draftItems.reduce((acc, curr) => {
                                                                        const val = parseAmount(curr.price)
                                                                        return acc + (Number.isFinite(val) ? val : 0)
                                                                    }, 0),
                                                                    normalizeCurrency(receipt.currency || receipt.data?.currency),
                                                                )}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    {editError ? (
                                                        <p className="text-xs font-semibold text-rose-700">{editError}</p>
                                                    ) : null}
                                                </>
                                            ) : (
                                                <>
                                                    {items.length === 0 ? (
                                                        <p className="text-sm text-muted">No item lines extracted.</p>
                                                    ) : (
                                                        items.map((item, itemIndex) => (
                                                            <div
                                                                key={`${item?.item || 'line'}-${itemIndex}`}
                                                                className="flex items-center justify-between rounded-lg border border-line/80 bg-paper px-3 py-2"
                                                            >
                                                                <span className="text-sm text-ink">
                                                                    {item?.item || 'Unnamed item'}
                                                                </span>
                                                                <span className="text-sm font-semibold text-ink">
                                                                    {item?.price || '-'}
                                                                </span>
                                                            </div>
                                                        ))
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            ) : null}
                        </article>
                    )
                })}
            </div>

            {receipts.length > 0 ? (
                <div className="animate-enter flex justify-center" style={{ animationDelay: '120ms' }}>
                    {hasMoreReceipts ? (
                        <button
                            type="button"
                            onClick={loadMoreReceipts}
                            disabled={isLoadingMoreReceipts || isLoadingReceipts}
                            className="rounded-xl border border-line bg-paper px-4 py-2 text-sm font-semibold text-ink transition hover:border-primary/45 hover:bg-primary/10 disabled:cursor-wait disabled:opacity-70"
                        >
                            {isLoadingMoreReceipts ? 'Loading more...' : 'Load more receipts'}
                        </button>
                    ) : (
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">All receipts loaded</p>
                    )}
                </div>
            ) : null}
        </section>
    )
}

export default ReceiptsPage
