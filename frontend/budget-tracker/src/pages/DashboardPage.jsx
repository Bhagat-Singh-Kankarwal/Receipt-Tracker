import { useEffect, useMemo, useRef, useState } from 'react'
import Chart from 'chart.js/auto'
import { formatMoney } from '../utils/receiptHelpers'
import { offlineDb } from '../utils/offlineDb'


const CHART_COLORS = ['#9B5E3D', '#C1885F', '#5F6E57', '#B97E4F', '#7C432B', '#8D9D83']

function formatMonthKey(key) {
    if (!/^\d{4}-\d{2}$/.test(key)) return key
    const [year, month] = key.split('-')
    const d = new Date(parseInt(year, 10), parseInt(month, 10) - 1, 1)
    if (Number.isNaN(d.getTime())) return key
    return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(d)
}

function DashboardPage({ dashboard: fallbackDashboard, apiBaseUrl }) {
    const monthlyChartCanvasRef = useRef(null)
    const storesChartCanvasRef = useRef(null)

    const monthlyChartInstanceRef = useRef(null)
    const storesChartInstanceRef = useRef(null)

    const [summaryData, setSummaryData] = useState(null)
    const [topItems, setTopItems] = useState([])
    const [isLoadingTopItems, setIsLoadingTopItems] = useState(true)

    // Fetch Full Dashboard Summary from Backend
    useEffect(() => {
        let isActive = true
        async function fetchSummary() {
            try {
                if (!navigator.onLine) throw new Error('offline')
                const res = await fetch(`${apiBaseUrl}/api/dashboard/summary`, { credentials: 'include' })
                if (res.ok) {
                    const data = await res.json()
                    if (isActive) setSummaryData(data)
                }
            } catch {
                // Ignore and use fallbackDashboard
            }
        }
        void fetchSummary()
        return () => { isActive = false }
    }, [apiBaseUrl])

    const dashboard = useMemo(() => {
        if (!summaryData) return fallbackDashboard
        return {
            currency: summaryData.currency || fallbackDashboard.currency,
            totalSpend: summaryData.total_spend ?? fallbackDashboard.totalSpend,
            averageSpend: summaryData.average_spend ?? fallbackDashboard.averageSpend,
            totalReceipts: summaryData.total_receipts ?? fallbackDashboard.totalReceipts,
            topStores: summaryData.top_stores || fallbackDashboard.topStores,
            monthlyData: (summaryData.monthly_data || []).map((entry) => ({
                month: entry.month,
                label: formatMonthKey(entry.month),
                value: entry.value,
            })),
            monthlySpendByMonth: summaryData.monthly_spend_by_month || fallbackDashboard.monthlySpendByMonth,
        }
    }, [fallbackDashboard, summaryData])

    const availableMonthKeys = useMemo(() => {
        const keys = Object.keys(dashboard.monthlySpendByMonth || {}).filter((k) => /^\d{4}-\d{2}$/.test(k))
        keys.sort((a, b) => b.localeCompare(a))

        const now = new Date()
        const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

        if (keys.length === 0) {
            return [currentKey]
        }
        if (!keys.includes(currentKey)) {
            return [currentKey, ...keys]
        }
        return keys
    }, [dashboard.monthlySpendByMonth])

    const defaultMonthKey = availableMonthKeys[0]
    const [selectedMonthKey, setSelectedMonthKey] = useState(defaultMonthKey)

    // Update selectedMonthKey if available keys change and selected is invalid
    useEffect(() => {
        if (!availableMonthKeys.includes(selectedMonthKey)) {
            setSelectedMonthKey(availableMonthKeys[0])
        }
    }, [availableMonthKeys, selectedMonthKey])

    // Fetch Top 5 Most Purchased Items from backend DB
    useEffect(() => {
        let isActive = true
        setIsLoadingTopItems(true)

        async function fetchTopItems() {
            try {
                if (!navigator.onLine) throw new Error('offline')
                const response = await fetch(`${apiBaseUrl}/api/dashboard/top-items`, {
                    credentials: 'include',
                })
                if (response.ok) {
                    const data = await response.json()
                    const items = data.top_items || []
                    if (isActive) {
                        setTopItems(items)
                        void offlineDb.saveTopItems(items)
                    }
                } else {
                    throw new Error('Failed to fetch online top items')
                }
            } catch {
                // Offline fallback: load cached top items
                const cachedItems = await offlineDb.getTopItems()
                if (isActive && cachedItems && cachedItems.length > 0) {
                    setTopItems(cachedItems)
                }
            } finally {
                if (isActive) {
                    setIsLoadingTopItems(false)
                }
            }
        }

        void fetchTopItems()

        return () => {
            isActive = false
        }
    }, [apiBaseUrl])

    const compactCurrencyFormatter = useMemo(() => {
        try {
            return new Intl.NumberFormat('en-GB', {
                style: 'currency',
                currency: dashboard.currency,
                notation: 'compact',
                maximumFractionDigits: 1,
            })
        } catch {
            return new Intl.NumberFormat('en-GB', {
                notation: 'compact',
                maximumFractionDigits: 1,
            })
        }
    }, [dashboard.currency])

    const selectedMonth = useMemo(() => {
        const label = formatMonthKey(selectedMonthKey)
        const value = dashboard.monthlySpendByMonth?.[selectedMonthKey] || 0
        return { label, value }
    }, [dashboard.monthlySpendByMonth, selectedMonthKey])

    useEffect(() => {
        if (monthlyChartInstanceRef.current) {
            monthlyChartInstanceRef.current.destroy()
            monthlyChartInstanceRef.current = null
        }

        if (!monthlyChartCanvasRef.current || dashboard.monthlyData.length === 0) {
            return
        }

        monthlyChartInstanceRef.current = new Chart(monthlyChartCanvasRef.current, {
            type: 'line',
            data: {
                labels: dashboard.monthlyData.map((entry) => entry.label),
                datasets: [
                    {
                        label: 'Monthly spend',
                        data: dashboard.monthlyData.map((entry) => entry.value),
                        borderColor: '#9B5E3D',
                        backgroundColor: 'rgba(155, 94, 61, 0.18)',
                        fill: true,
                        tension: 0.35,
                        pointRadius: 4,
                        pointHoverRadius: 6,
                        pointBackgroundColor: '#7C432B',
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: '#2E2218',
                        titleColor: '#FBF5EA',
                        bodyColor: '#FBF5EA',
                        callbacks: {
                            label: (context) => ` ${formatMoney(context.parsed.y, dashboard.currency)}`,
                        },
                    },
                },
                scales: {
                    x: {
                        grid: { display: false },
                        ticks: {
                            color: '#6F5D4D',
                            font: { family: 'Manrope, sans-serif', size: 11 },
                        },
                    },
                    y: {
                        beginAtZero: true,
                        grid: { color: 'rgba(214, 195, 174, 0.55)' },
                        ticks: {
                            color: '#6F5D4D',
                            callback: (value) => compactCurrencyFormatter.format(Number(value)),
                            font: { family: 'Manrope, sans-serif', size: 11 },
                        },
                    },
                },
            },
        })

        return () => {
            if (monthlyChartInstanceRef.current) {
                monthlyChartInstanceRef.current.destroy()
                monthlyChartInstanceRef.current = null
            }
        }
    }, [compactCurrencyFormatter, dashboard.currency, dashboard.monthlyData])

    useEffect(() => {
        if (storesChartInstanceRef.current) {
            storesChartInstanceRef.current.destroy()
            storesChartInstanceRef.current = null
        }

        if (!storesChartCanvasRef.current || dashboard.topStores.length === 0) {
            return
        }

        storesChartInstanceRef.current = new Chart(storesChartCanvasRef.current, {
            type: 'doughnut',
            data: {
                labels: dashboard.topStores.map((store) => store.name),
                datasets: [
                    {
                        data: dashboard.topStores.map((store) => store.value),
                        backgroundColor: CHART_COLORS.slice(0, dashboard.topStores.length),
                        borderColor: '#FBF5EA',
                        borderWidth: 2,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: {
                            color: '#6F5D4D',
                            boxWidth: 12,
                            boxHeight: 12,
                            font: { family: 'Manrope, sans-serif', size: 11 },
                        },
                    },
                    tooltip: {
                        backgroundColor: '#2E2218',
                        titleColor: '#FBF5EA',
                        bodyColor: '#FBF5EA',
                        callbacks: {
                            label: (context) => {
                                const label = context.label || 'Store'
                                return `${label}: ${formatMoney(context.parsed, dashboard.currency)}`
                            },
                        },
                    },
                },
            },
        })

        return () => {
            if (storesChartInstanceRef.current) {
                storesChartInstanceRef.current.destroy()
                storesChartInstanceRef.current = null
            }
        }
    }, [dashboard.currency, dashboard.topStores])

    const maxPurchaseCount = useMemo(() => {
        if (topItems.length === 0) return 1
        return Math.max(...topItems.map((item) => item.purchase_count || 1))
    }, [topItems])

    return (
        <section className="mt-6 space-y-5">
            <div className="animate-enter rounded-[1.6rem] border border-line/90 bg-panel p-5 shadow-card">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Analytics</p>
                <h2 className="mt-1 font-headline text-3xl leading-tight text-ink sm:text-4xl">Spending Dashboard</h2>

                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    <article className="rounded-xl border border-line/85 bg-paper p-3.5">
                        <p className="text-xs uppercase tracking-[0.18em] text-muted">Total Spend</p>
                        <p className="mt-1 text-xl font-bold text-ink">
                            {formatMoney(dashboard.totalSpend, dashboard.currency)}
                        </p>
                    </article>

                    <article className="rounded-xl border border-line/85 bg-surface p-3.5">
                        <p className="text-xs uppercase tracking-[0.18em] text-muted">Average / Receipt</p>
                        <p className="mt-1 text-xl font-bold text-ink">
                            {formatMoney(dashboard.averageSpend, dashboard.currency)}
                        </p>
                    </article>

                    {/* Improved Month Spend Card with Select Dropdown */}
                    <article className="rounded-xl border border-line/85 bg-paper p-3.5">
                        <div className="flex items-center justify-between gap-2">
                            <p className="text-xs uppercase tracking-[0.18em] text-muted">Month Spend</p>
                            <select
                                value={selectedMonthKey}
                                onChange={(event) => setSelectedMonthKey(event.target.value)}
                                className="max-w-[140px] truncate rounded-lg border border-line bg-surface px-2 py-1 text-xs font-semibold text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-highlight/35 cursor-pointer"
                                aria-label="Select month for spend"
                            >
                                {availableMonthKeys.map((key) => (
                                    <option key={key} value={key}>
                                        {formatMonthKey(key)}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <p className="mt-1 text-xl font-bold text-ink">
                            {formatMoney(selectedMonth.value, dashboard.currency)}
                        </p>
                        <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                            {selectedMonth.label}
                        </p>
                    </article>
                </div>
            </div>

            {/* Monthly Trend & Top Stores Grid */}
            <div className="grid gap-5 lg:grid-cols-2">
                <article
                    className="animate-enter rounded-[1.5rem] border border-line/90 bg-paper p-5 shadow-card"
                    style={{ animationDelay: '180ms' }}
                >
                    <h3 className="font-headline text-2xl text-ink">Monthly Spend Trend</h3>
                    <div className="mt-4">
                        {dashboard.monthlyData.length === 0 ? (
                            <p className="text-sm text-muted">Not enough data for monthly trend yet.</p>
                        ) : (
                            <div className="h-72 rounded-xl border border-line/80 bg-surface/70 p-3">
                                <canvas ref={monthlyChartCanvasRef} aria-label="Monthly spend trend chart" role="img" />
                            </div>
                        )}
                    </div>
                </article>

                <article
                    className="animate-enter rounded-[1.5rem] border border-line/90 bg-paper p-5 shadow-card"
                    style={{ animationDelay: '240ms' }}
                >
                    <h3 className="font-headline text-2xl text-ink">Top Stores</h3>
                    <div className="mt-4">
                        {dashboard.topStores.length === 0 ? (
                            <p className="text-sm text-muted">No store data yet.</p>
                        ) : (
                            <div className="h-72 rounded-xl border border-line/80 bg-surface/70 p-3">
                                <canvas ref={storesChartCanvasRef} aria-label="Top stores doughnut chart" role="img" />
                            </div>
                        )}
                    </div>
                </article>
            </div>

            {/* New Top 5 Most Purchased Items Card */}
            <article
                className="animate-enter rounded-[1.5rem] border border-line/90 bg-paper p-5 shadow-card"
                style={{ animationDelay: '300ms' }}
            >
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <h3 className="font-headline text-2xl text-ink">Top 5 Most Purchased Items</h3>
                        <p className="text-xs text-muted">Your most frequently bought products across all receipts.</p>
                    </div>
                </div>

                <div className="mt-4">
                    {isLoadingTopItems ? (
                        <div className="space-y-2">
                            {[1, 2, 3].map((i) => (
                                <div key={i} className="h-12 animate-pulse rounded-xl border border-line bg-surface/60" />
                            ))}
                        </div>
                    ) : topItems.length === 0 ? (
                        <p className="py-4 text-center text-sm text-muted">No item purchase data available yet.</p>
                    ) : (
                        <div className="space-y-2.5">
                            {topItems.map((item, index) => {
                                const fillPercentage = Math.min(100, Math.round((item.purchase_count / maxPurchaseCount) * 100))
                                return (
                                    <div
                                        key={item.item_name}
                                        className="relative overflow-hidden rounded-xl border border-line/75 bg-surface/90 p-3 transition hover:border-primary/40"
                                    >
                                        {/* Background Progress Bar */}
                                        <div
                                            className="absolute inset-y-0 left-0 bg-primary/10 transition-all duration-500"
                                            style={{ width: `${fillPercentage}%` }}
                                        />

                                        <div className="relative z-10 flex items-center justify-between gap-3">
                                            <div className="flex items-center gap-3 min-w-0">
                                                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/20 text-xs font-bold text-primary">
                                                    #{index + 1}
                                                </span>
                                                <span className="truncate text-sm font-bold text-ink">{item.item_name}</span>
                                            </div>

                                            <div className="flex items-center gap-4 shrink-0 text-right">
                                                <span className="rounded-full border border-line bg-paper px-2.5 py-0.5 text-xs font-semibold text-muted">
                                                    {item.purchase_count} {item.purchase_count === 1 ? 'time' : 'times'}
                                                </span>
                                                <span className="text-sm font-bold text-primary min-w-[70px]">
                                                    {formatMoney(item.total_spent, dashboard.currency)}
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </div>
            </article>
        </section>
    )
}

export default DashboardPage
