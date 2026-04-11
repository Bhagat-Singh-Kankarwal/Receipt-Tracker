import { useEffect, useMemo, useRef } from 'react'
import Chart from 'chart.js/auto'
import { formatMoney } from '../utils/receiptHelpers'

const CHART_COLORS = ['#9B5E3D', '#C1885F', '#5F6E57', '#B97E4F', '#7C432B', '#8D9D83']

function DashboardPage({ dashboard }) {
    const monthlyChartCanvasRef = useRef(null)
    const storesChartCanvasRef = useRef(null)

    const monthlyChartInstanceRef = useRef(null)
    const storesChartInstanceRef = useRef(null)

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

                    <article className="rounded-xl border border-line/85 bg-paper p-3.5">
                        <p className="text-xs uppercase tracking-[0.18em] text-muted">Receipts Logged</p>
                        <p className="mt-1 text-xl font-bold text-ink">{dashboard.totalReceipts}</p>
                    </article>
                </div>
            </div>

            <article
                className="animate-enter rounded-[1.5rem] border border-line/90 bg-paper p-5 shadow-card"
                style={{ animationDelay: '180ms' }}
            >
                <h3 className="font-headline text-2xl text-ink">Monthly Spend Trend</h3>
                {/* <p className="text-sm text-muted">Line chart for the last six months from available receipt dates.</p> */}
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

            <div className="grid gap-3 lg:grid-cols-2">
                <article
                    className="animate-enter rounded-[1.5rem] border border-line/90 bg-paper p-5 shadow-card"
                    style={{ animationDelay: '240ms' }}
                >
                    <h3 className="font-headline text-2xl text-ink">Top Stores</h3>
                    {/* <p className="text-sm text-muted">Distribution of spend by your highest-cost stores.</p> */}
                    <div className="mt-3">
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
        </section>
    )
}

export default DashboardPage
