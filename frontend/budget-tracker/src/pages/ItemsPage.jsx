import { useCallback, useEffect, useRef, useState } from 'react'
import { formatMoney, normalizeCurrency, parseAmount } from '../utils/receiptHelpers'
import { offlineDb } from '../utils/offlineDb'
import { fetchApi } from '../utils/fetchApi'
import { itemsCache, itemsMonthsCache, itemsStoresCache } from '../utils/itemsCache'

const ITEMS_PAGE_SIZE = 20

function ItemsPage({ apiBaseUrl }) {
    const [query, setQuery] = useState('')
    const [selectedMonth, setSelectedMonth] = useState('')
    const [selectedStore, setSelectedStore] = useState('')
    const [availableMonths, setAvailableMonths] = useState(() => itemsMonthsCache.current || [])
    const [availableStores, setAvailableStores] = useState(() => itemsStoresCache.current || [])
    const abortControllerRef = useRef(null)

    const cacheKey = `${query.trim().toLowerCase()}:${selectedStore.trim().toLowerCase()}:${selectedMonth}`
    const cachedEntry = itemsCache.get(cacheKey)

    const [itemsData, setItemsData] = useState(() => cachedEntry?.items || [])
    const [summaryStats, setSummaryStats] = useState(() => cachedEntry?.stats || { totalRecords: 0, totalUnique: 0, totalSpend: 0 })
    const [isLoading, setIsLoading] = useState(!cachedEntry)
    const [isLoadingMoreItems, setIsLoadingMoreItems] = useState(false)
    const [hasMoreItems, setHasMoreItems] = useState(false)
    const [nextItemsOffset, setNextItemsOffset] = useState(0)
    const [error, setError] = useState('')
    const [expandedItemName, setExpandedItemName] = useState(null)

    const fetchAvailableMonths = useCallback(async () => {
        try {
            if (!navigator.onLine) throw new Error('offline')
            const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/items/months`)
            if (response.ok) {
                const data = await response.json()
                const months = data.months || []
                itemsMonthsCache.current = months
                setAvailableMonths(months)
                return
            }
        } catch {
            // fall through to offline fallback
        }
        // Offline fallback: compute months from locally-cached receipts
        try {
            const localReceipts = await offlineDb.getReceipts()
            if (localReceipts && localReceipts.length > 0) {
                const monthsSet = new Set()
                localReceipts.forEach((r) => {
                    const d = r.receipt_date || r.data?.date || r.created_at || ''
                    const m = String(d).slice(0, 7)
                    if (/^\d{4}-\d{2}$/.test(m)) monthsSet.add(m)
                })
                const months = Array.from(monthsSet).sort().reverse()
                itemsMonthsCache.current = months
                setAvailableMonths(months)
            }
        } catch {
            // Non-critical, ignore
        }
    }, [apiBaseUrl])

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
            // fall through to offline fallback
        }
        // Offline fallback: compute stores from locally-cached receipts
        try {
            const localReceipts = await offlineDb.getReceipts()
            if (localReceipts && localReceipts.length > 0) {
                const storesSet = new Set()
                localReceipts.forEach((r) => {
                    const s = (r.supermarket_name || r.data?.supermarket_name || '').trim()
                    if (s) storesSet.add(s)
                })
                const stores = Array.from(storesSet).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
                itemsStoresCache.current = stores
                setAvailableStores(stores)
            }
        } catch {
            // Non-critical, ignore
        }
    }, [apiBaseUrl])

    const searchItems = useCallback(async ({ append = false, offset = 0, isSilent = false } = {}) => {
        if (!isSilent) {
            if (append) {
                setIsLoadingMoreItems(true)
            } else {
                setIsLoading(true)
            }
        }
        setError('')

        // Cancel previous pending search query to prevent race conditions
        if (!append) {
            if (abortControllerRef.current) {
                abortControllerRef.current.abort()
            }
            abortControllerRef.current = new AbortController()
        }
        const signal = abortControllerRef.current?.signal

        try {
            if (!navigator.onLine) throw new Error('offline')
            const params = new URLSearchParams()
            const trimmed = query.trim()
            if (trimmed) params.set('q', trimmed)
            if (selectedMonth) params.set('month', selectedMonth)
            if (selectedStore) params.set('store', selectedStore)
            params.set('limit', String(ITEMS_PAGE_SIZE))
            params.set('offset', String(offset))

            const response = await fetchApi(
                apiBaseUrl,
                `${apiBaseUrl}/api/items/search?${params.toString()}`,
                { signal }
            )

            const payload = await response.json()
            if (!response.ok) {
                throw new Error(payload?.error || 'Failed to search items')
            }

            const nextItems = payload.items || []
            const nextStats = {
                totalRecords: payload.total_records || 0,
                totalUnique: payload.total_unique_items || 0,
                totalSpend: payload.total_spend || 0,
            }
            const resolvedHasMore = Boolean(payload.has_more)
            const resolvedNextOffset = typeof payload.next_offset === 'number' ? payload.next_offset : offset + nextItems.length

            if (append) {
                setItemsData((currentValue) => [...currentValue, ...nextItems])
            } else {
                // Save initial page in multi-key in-memory cache
                const key = `${trimmed.normalize('NFC').toLowerCase()}:${selectedStore.trim().normalize('NFC').toLowerCase()}:${selectedMonth}`
                itemsCache.set(key, { items: nextItems, stats: nextStats })
                setItemsData(nextItems)

                // Persist default (unfiltered) view to IndexedDB for instant offline loading
                if (!trimmed && !selectedMonth && !selectedStore) {
                    void offlineDb.saveItemsSummary({
                        items: nextItems,
                        stats: nextStats,
                        hasMore: resolvedHasMore,
                        nextOffset: resolvedNextOffset,
                    })
                }
            }

            setSummaryStats(nextStats)
            setHasMoreItems(resolvedHasMore)
            setNextItemsOffset(resolvedNextOffset)
        } catch (err) {
            if (err.name === 'AbortError' || signal?.aborted) {
                return
            }

            const trimmed = query.trim().normalize('NFC').toLowerCase()
            const trimmedStore = selectedStore.trim().normalize('NFC').toLowerCase()

            // 1. If viewing default view offline, try loading saved items summary from IndexedDB first
            if (!trimmed && !selectedMonth && !selectedStore && !append) {
                try {
                    const cachedSaved = await offlineDb.getItemsSummary()
                    if (cachedSaved && Array.isArray(cachedSaved.items) && cachedSaved.items.length > 0) {
                        setItemsData(cachedSaved.items)
                        setSummaryStats(cachedSaved.stats || { totalRecords: 0, totalUnique: 0, totalSpend: 0 })
                        setHasMoreItems(Boolean(cachedSaved.hasMore))
                        setNextItemsOffset(cachedSaved.nextOffset || cachedSaved.items.length)
                        setError('')
                        return
                    }
                } catch {
                    // Fall through to dynamic recalculation
                }
            }

            // 2. Offline dynamic calculation: aggregate item summary from locally-cached receipts
            const localReceipts = await offlineDb.getReceipts()
            if (localReceipts && localReceipts.length > 0) {
                // Map keyed by item name; values match the API item shape
                const aggregated = new Map()

                localReceipts.forEach((r) => {
                    const rDate = r.receipt_date || r.data?.date || r.created_at || ''
                    const rMonth = String(rDate).slice(0, 7)
                    if (selectedMonth && rMonth !== selectedMonth) return

                    const store = (r.supermarket_name || r.data?.supermarket_name || 'Unknown').trim().normalize('NFC').toLowerCase()
                    if (trimmedStore && store !== trimmedStore) return

                    // Check both normalized r.items (from ReceiptItem DB rows) and raw r.data.items
                    const items = Array.isArray(r.items) && r.items.length > 0
                        ? r.items
                        : (Array.isArray(r.data?.items) ? r.data.items : [])

                    const currency = normalizeCurrency(r.currency || r.data?.currency || 'EUR')

                    items.forEach((it) => {
                        const itemName = String(it.item_name || it.item || '').trim()
                        if (!itemName) return
                        if (trimmed && !itemName.toLowerCase().includes(trimmed)) return

                        // Parse price
                        let priceNum = typeof it.price_amount === 'number' && Number.isFinite(it.price_amount)
                            ? it.price_amount
                            : parseAmount(it.price ?? it.price_raw)

                        if (!Number.isFinite(priceNum)) {
                            priceNum = null
                        }

                        if (!aggregated.has(itemName)) {
                            aggregated.set(itemName, {
                                item_name: itemName,
                                count: 0,
                                total_spent: 0,
                                currency,
                                prices: [],
                                instances: [],
                            })
                        }

                        const entry = aggregated.get(itemName)
                        entry.count += 1
                        if (priceNum !== null) {
                            entry.total_spent += priceNum
                            entry.prices.push(priceNum)
                        }
                        entry.instances.push({
                            id: `local-${r.id}-${entry.count}`,
                            receipt_id: r.id,
                            supermarket: store,
                            currency,
                            price_raw: it.price_raw || it.price || null,
                            price_amount: priceNum,
                            date: String(rDate).slice(0, 10) || null,
                        })
                    })
                })

                // Produce API-shaped output sorted by total_spent desc
                const itemsList = Array.from(aggregated.values())
                    .map((entry) => {
                        const prices = entry.prices
                        return {
                            item_name: entry.item_name,
                            count: entry.count,
                            total_spent: Math.round(entry.total_spent * 100) / 100,
                            currency: entry.currency,
                            min_price: prices.length ? Math.min(...prices) : null,
                            max_price: prices.length ? Math.max(...prices) : null,
                            avg_price: prices.length ? Math.round((entry.total_spent / prices.length) * 100) / 100 : null,
                            instances: entry.instances,
                        }
                    })
                    .sort((a, b) => b.total_spent - a.total_spent)

                // Calculate total spend: when unfiltered by name, match receipt total_amount sum exactly
                let totalSpend = 0
                if (!trimmed && !selectedMonth && !selectedStore) {
                    totalSpend = Math.round(
                        localReceipts.reduce((acc, r) => {
                            const val = typeof r.total_amount === 'number' && !Number.isNaN(r.total_amount)
                                ? r.total_amount
                                : parseAmount(r?.data?.total) || 0
                            return acc + val
                        }, 0) * 100
                    ) / 100
                } else if (!trimmed && selectedStore) {
                    // Match receipts for this specific store (and month if set)
                    totalSpend = Math.round(
                        localReceipts
                            .filter((r) => {
                                const store = (r.supermarket_name || r.data?.supermarket_name || '').trim().normalize('NFC').toLowerCase()
                                const rMonth = String(r.receipt_date || r.data?.date || r.created_at || '').slice(0, 7)
                                if (selectedMonth && rMonth !== selectedMonth) return false
                                return store === trimmedStore
                            })
                            .reduce((acc, r) => {
                                const val = typeof r.total_amount === 'number' && !Number.isNaN(r.total_amount)
                                    ? r.total_amount
                                    : parseAmount(r?.data?.total) || 0
                                return acc + val
                            }, 0) * 100
                    ) / 100
                } else {
                    totalSpend = Math.round(itemsList.reduce((acc, curr) => acc + curr.total_spent, 0) * 100) / 100
                }

                const totalRecords = itemsList.reduce((acc, curr) => acc + curr.count, 0)

                const localStats = {
                    totalRecords,
                    totalUnique: itemsList.length,
                    totalSpend,
                }

                const paginated = itemsList.slice(offset, offset + ITEMS_PAGE_SIZE)
                if (append) {
                    setItemsData((prev) => [...prev, ...paginated])
                } else {
                    setItemsData(paginated)
                }

                setSummaryStats(localStats)
                setHasMoreItems(offset + ITEMS_PAGE_SIZE < itemsList.length)
                setNextItemsOffset(offset + paginated.length)
                setError('')
            } else {
                setError(err.message || 'Unable to fetch item insights')
            }
        } finally {
            if (append) {
                setIsLoadingMoreItems(false)
            } else {
                setIsLoading(false)
            }
        }
    }, [apiBaseUrl, query, selectedStore, selectedMonth])

    const loadMoreItems = useCallback(async () => {
        if (isLoading || isLoadingMoreItems || !hasMoreItems) {
            return
        }
        await searchItems({ append: true, offset: nextItemsOffset, isSilent: false })
    }, [hasMoreItems, isLoading, isLoadingMoreItems, nextItemsOffset, searchItems])

    useEffect(() => {
        void fetchAvailableMonths()
        void fetchAvailableStores()
    }, [fetchAvailableMonths, fetchAvailableStores])

    useEffect(() => {
        const key = `${query.trim().toLowerCase()}:${selectedStore.trim().toLowerCase()}:${selectedMonth}`
        const hasCache = itemsCache.has(key)

        if (hasCache) {
            const entry = itemsCache.get(key)
            setItemsData(entry.items)
            setSummaryStats(entry.stats)
            setIsLoading(false)
            // Background refresh without showing skeleton
            void searchItems({ isSilent: true })
            return
        }

        const timer = setTimeout(() => {
            void searchItems({ isSilent: false })
        }, 250)

        return () => {
            clearTimeout(timer)
            if (abortControllerRef.current) {
                abortControllerRef.current.abort()
            }
        }
    }, [searchItems, query, selectedStore, selectedMonth])

    return (
        <section className="mt-6 space-y-6">
            {/* Header & Filter Controls */}
            <article className="animate-enter rounded-[1.6rem] border border-line/90 bg-panel p-5 shadow-card sm:p-6">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Item Level Analytics</p>
                        <h2 className="mt-1 font-headline text-3xl leading-tight text-ink sm:text-4xl">
                            Search & Compare Items
                        </h2>
                    </div>
                </div>

                <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_13rem_11rem]">
                    <div className="relative">
                        <input
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Filter by item name (e.g. Milk, Bread, Cheese)..."
                            className="w-full rounded-xl border border-line bg-paper px-4 py-3 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                        />
                        {query ? (
                            <button
                                type="button"
                                onClick={() => setQuery('')}
                                className="absolute right-3 top-3 text-xs font-bold text-muted hover:text-ink"
                            >
                                Clear
                            </button>
                        ) : null}
                    </div>

                    <select
                        value={selectedStore}
                        onChange={(e) => setSelectedStore(e.target.value)}
                        className="rounded-xl border border-line bg-paper px-3 py-3 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                    >
                        <option value="">All Stores</option>
                        {availableStores.map((s) => (
                            <option key={s} value={s}>
                                {s}
                            </option>
                        ))}
                    </select>

                    <select
                        value={selectedMonth}
                        onChange={(e) => setSelectedMonth(e.target.value)}
                        className="rounded-xl border border-line bg-paper px-3 py-3 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35"
                    >
                        <option value="">All Months</option>
                        {availableMonths.map((m) => (
                            <option key={m} value={m}>
                                {m}
                            </option>
                        ))}
                    </select>
                </div>

                {/* Active Filter Pills */}
                {(query || selectedStore || selectedMonth) ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2 pt-1 border-t border-line/50">
                        <span className="text-xs font-semibold text-muted">Active filters:</span>
                        {selectedStore ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary">
                                Store: {selectedStore}
                                <button
                                    type="button"
                                    onClick={() => setSelectedStore('')}
                                    className="cursor-pointer hover:opacity-70 text-sm leading-none"
                                    aria-label="Remove store filter"
                                >
                                    ×
                                </button>
                            </span>
                        ) : null}
                        {selectedMonth ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary">
                                Month: {selectedMonth}
                                <button
                                    type="button"
                                    onClick={() => setSelectedMonth('')}
                                    className="cursor-pointer hover:opacity-70 text-sm leading-none"
                                    aria-label="Remove month filter"
                                >
                                    ×
                                </button>
                            </span>
                        ) : null}
                        {query ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary">
                                Search: "{query}"
                                <button
                                    type="button"
                                    onClick={() => setQuery('')}
                                    className="cursor-pointer hover:opacity-70 text-sm leading-none"
                                    aria-label="Remove search filter"
                                >
                                    ×
                                </button>
                            </span>
                        ) : null}
                        <button
                            type="button"
                            onClick={() => {
                                setQuery('')
                                setSelectedStore('')
                                setSelectedMonth('')
                            }}
                            className="cursor-pointer text-xs font-bold text-muted underline hover:text-ink transition ml-1"
                        >
                            Reset all
                        </button>
                    </div>
                ) : null}

                {/* Summary Strip */}
                <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-line/70 bg-surface/80 p-3 text-center sm:gap-4">
                    <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Unique Items</p>
                        <p className="mt-0.5 text-lg font-bold text-ink">{summaryStats.totalUnique}</p>
                    </div>
                    <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Total Entries</p>
                        <p className="mt-0.5 text-lg font-bold text-ink">{summaryStats.totalRecords}</p>
                    </div>
                    <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Total Spend</p>
                        <p className="mt-0.5 text-lg font-bold text-primary">
                            {formatMoney(summaryStats.totalSpend, 'EUR')}
                        </p>
                    </div>
                </div>
            </article>

            {/* Error Message */}
            {error ? (
                <div className="rounded-xl border border-rose-300 bg-rose-100/80 px-4 py-3 text-sm font-semibold text-rose-800">
                    {error}
                </div>
            ) : null}

            {/* Loading Skeleton */}
            {isLoading && itemsData.length === 0 ? (
                <div className="space-y-3">
                    {[1, 2, 3].map((i) => (
                        <div key={i} className="h-28 animate-pulse rounded-2xl border border-line bg-paper/60" />
                    ))}
                </div>
            ) : null}

            {/* Empty State */}
            {!isLoading && itemsData.length === 0 ? (
                <div className="animate-enter rounded-[1.5rem] border border-dashed border-line bg-paper/80 p-10 text-center text-muted shadow-card">
                    No items matched your search filter. Try searching for a different product name or select "All Months".
                </div>
            ) : null}

            {/* Items List */}
            {itemsData.length > 0 ? (
                <div className="space-y-3">
                    {itemsData.map((item, index) => {
                        const isExpanded = expandedItemName === item.item_name
                        const currency = normalizeCurrency(item.currency)

                        return (
                            <article
                                key={item.item_name}
                                className="animate-enter rounded-[1.4rem] border border-line/80 bg-paper/90 p-4 shadow-card transition hover:border-primary/40 sm:p-5"
                                style={{ animationDelay: `${Math.min(index * 50, 300)}ms` }}
                            >
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                    <div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="text-lg font-bold leading-snug text-ink">{item.item_name}</h3>
                                            <span className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs font-semibold text-muted">
                                                {item.count} {item.count === 1 ? 'purchase' : 'purchases'}
                                            </span>
                                        </div>
                                        <p className="mt-1 text-xs text-muted">
                                            Avg price:{' '}
                                            <span className="font-semibold text-ink">
                                                {item.avg_price !== null ? formatMoney(item.avg_price, currency) : 'N/A'}
                                            </span>
                                            {item.min_price !== null && item.max_price !== null && item.min_price !== item.max_price ? (
                                                <span className="ml-2">
                                                    (Range: {formatMoney(item.min_price, currency)} - {formatMoney(item.max_price, currency)})
                                                </span>
                                            ) : null}
                                        </p>
                                    </div>

                                    <div className="flex items-center justify-between gap-3 sm:justify-end">
                                        <div className="text-right">
                                            <p className="text-[10px] uppercase tracking-wider text-muted">Total Spent</p>
                                            <p className="text-xl font-bold text-primary">
                                                {formatMoney(item.total_spent, currency)}
                                            </p>
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => setExpandedItemName(isExpanded ? null : item.item_name)}
                                            className="rounded-xl border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:border-primary/40 hover:bg-primary/10"
                                        >
                                            {isExpanded ? 'Hide history' : 'View history'}
                                        </button>
                                    </div>
                                </div>

                                {/* Expanded Instances */}
                                {isExpanded ? (
                                    <div className="mt-4 border-t border-line/70 pt-3">
                                        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
                                            Receipt Instances ({item.instances.length})
                                        </p>
                                        <div className="space-y-2">
                                            {item.instances.map((inst, idx) => (
                                                <div
                                                    key={`${inst.id}-${idx}`}
                                                    className="flex flex-wrap items-center justify-between rounded-lg border border-line/60 bg-surface px-3 py-2 text-xs"
                                                >
                                                    <div>
                                                        <span className="font-semibold text-ink">{inst.supermarket}</span>
                                                        <span className="ml-2 text-muted">
                                                            Receipt #{inst.receipt_id} • {inst.date || 'Unknown date'}
                                                        </span>
                                                    </div>
                                                    <div className="font-bold text-ink">
                                                        {inst.price_amount !== null
                                                            ? formatMoney(inst.price_amount, inst.currency)
                                                            : inst.price_raw || '-'}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ) : null}
                            </article>
                        )
                    })}
                </div>
            ) : null}

            {/* Load More Button */}
            {hasMoreItems && itemsData.length > 0 ? (
                <div className="pt-2 text-center">
                    <button
                        type="button"
                        onClick={loadMoreItems}
                        disabled={isLoadingMoreItems}
                        className="inline-flex items-center gap-2 rounded-xl border border-line bg-paper px-5 py-3 text-xs font-bold text-ink shadow-sm transition hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        {isLoadingMoreItems ? (
                            <>
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 animate-spin text-primary">
                                    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                                </svg>
                                <span>Loading more items...</span>
                            </>
                        ) : (
                            <span>Load More Items ({itemsData.length} of {summaryStats.totalUnique})</span>
                        )}
                    </button>
                </div>
            ) : null}
        </section>
    )
}

export default ItemsPage
