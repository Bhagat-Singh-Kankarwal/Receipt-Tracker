import { useCallback, useEffect, useState } from 'react'
import { formatMoney, normalizeCurrency } from '../utils/receiptHelpers'

// In-memory cache across tab switches for instant tab loading
const itemsCache = new Map()
let cachedMonths = null

function ItemsPage({ apiBaseUrl }) {
    const [query, setQuery] = useState('')
    const [selectedMonth, setSelectedMonth] = useState('')
    const [availableMonths, setAvailableMonths] = useState(() => cachedMonths || [])

    const cacheKey = `${query.trim().toLowerCase()}:${selectedMonth}`
    const cachedEntry = itemsCache.get(cacheKey)

    const [itemsData, setItemsData] = useState(() => cachedEntry?.items || [])
    const [summaryStats, setSummaryStats] = useState(() => cachedEntry?.stats || { totalRecords: 0, totalUnique: 0, totalSpend: 0 })
    const [isLoading, setIsLoading] = useState(!cachedEntry)
    const [error, setError] = useState('')
    const [expandedItemName, setExpandedItemName] = useState(null)

    const fetchAvailableMonths = useCallback(async () => {
        try {
            const response = await fetch(`${apiBaseUrl}/api/items/months`, {
                credentials: 'include',
            })
            if (response.ok) {
                const data = await response.json()
                const months = data.months || []
                cachedMonths = months
                setAvailableMonths(months)
            }
        } catch {
            // Non-critical, ignore
        }
    }, [apiBaseUrl])

    const searchItems = useCallback(async (isSilent = false) => {
        if (!isSilent) {
            setIsLoading(true)
        }
        setError('')

        try {
            const params = new URLSearchParams()
            const trimmed = query.trim()
            if (trimmed) params.set('q', trimmed)
            if (selectedMonth) params.set('month', selectedMonth)

            const response = await fetch(`${apiBaseUrl}/api/items/search?${params.toString()}`, {
                credentials: 'include',
            })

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

            // Save in cache
            const key = `${trimmed.toLowerCase()}:${selectedMonth}`
            itemsCache.set(key, { items: nextItems, stats: nextStats })

            setItemsData(nextItems)
            setSummaryStats(nextStats)
        } catch (err) {
            setError(err.message || 'Unable to fetch item insights')
        } finally {
            setIsLoading(false)
        }
    }, [apiBaseUrl, query, selectedMonth])

    useEffect(() => {
        void fetchAvailableMonths()
    }, [fetchAvailableMonths])

    useEffect(() => {
        const key = `${query.trim().toLowerCase()}:${selectedMonth}`
        const hasCache = itemsCache.has(key)

        if (hasCache) {
            const entry = itemsCache.get(key)
            setItemsData(entry.items)
            setSummaryStats(entry.stats)
            setIsLoading(false)
            // Background refresh without showing skeleton
            void searchItems(true)
            return
        }

        const timer = setTimeout(() => {
            void searchItems(false)
        }, 150)

        return () => clearTimeout(timer)
    }, [searchItems, query, selectedMonth])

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

                <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_14rem]">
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
                                        <div className="flex items-center gap-2">
                                            <h3 className="text-lg font-bold text-ink">{item.item_name}</h3>
                                            <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs font-semibold text-muted">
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
        </section>
    )
}

export default ItemsPage
