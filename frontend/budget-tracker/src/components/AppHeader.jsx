import { useEffect, useState } from 'react'

function AppHeader({ health, currentUser, onLogout, isOnline = true }) {
    const [isDark, setIsDark] = useState(() => {
        if (typeof window !== 'undefined') {
            return localStorage.getItem('theme') === 'dark' || document.documentElement.classList.contains('dark')
        }
        return false
    })

    useEffect(() => {
        if (isDark) {
            document.documentElement.classList.add('dark')
            localStorage.setItem('theme', 'dark')
        } else {
            document.documentElement.classList.remove('dark')
            localStorage.setItem('theme', 'light')
        }
    }, [isDark])

    const toggleTheme = () => setIsDark((prev) => !prev)

    const healthDotClass = !isOnline
        ? 'bg-amber-500'
        : health.status === 'online'
            ? 'bg-emerald-500'
            : 'bg-rose-500'

    return (
        <header className="relative overflow-hidden rounded-[2rem] border border-line/90 bg-panel/95 p-5 shadow-card sm:p-7">
            <div className="pointer-events-none absolute -left-16 top-0 h-48 w-48 rounded-full bg-primary/15 blur-3xl" />
            <div className="pointer-events-none absolute -right-16 bottom-0 h-56 w-56 rounded-full bg-accent/20 blur-3xl" />

            <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <div className="flex flex-wrap justify-between items-center gap-2">
                        <p className="inline-flex items-center gap-2 rounded-full border border-line bg-paper/80 px-3.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                            <span className={`h-2 w-2 rounded-full ${healthDotClass}`} title={isOnline ? health.text : 'Network offline'} />
                            Receipt Tracker Studio
                        </p>
                        {!isOnline ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-[11px] font-bold text-amber-800 shadow-sm animate-pulse">
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5 text-amber-600">
                                    <line x1="1" y1="1" x2="23" y2="23" />
                                    <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
                                    <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
                                    <path d="M10.71 5.05A16 16 0 0 1 22.58 9" />
                                    <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
                                    <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                                    <line x1="12" y1="20" x2="12.01" y2="20" />
                                </svg>
                                Working Offline (Local Mode)
                            </span>
                        ) : null}
                        <button
                            type="button"
                            onClick={toggleTheme}
                            title={isDark ? 'Switch to Warm Parchment Mode' : 'Switch to Espresso Dark Mode'}
                            aria-label={isDark ? 'Switch to Warm Parchment Mode' : 'Switch to Espresso Dark Mode'}
                            className="inline-flex items-center justify-center rounded-full border border-line bg-paper/90 p-1.5 text-ink shadow-sm transition hover:border-primary hover:text-primary active:scale-95"
                        >
                            {isDark ? (
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 text-amber-400">
                                    <circle cx="12" cy="12" r="4" />
                                    <path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" />
                                </svg>
                            ) : (
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 text-primary">
                                    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                                </svg>
                            )}
                        </button>
                    </div>
                    <h1 className="mt-3 font-headline text-3xl leading-[0.98] text-ink sm:text-4xl lg:text-5xl">
                        Your Grocery Ledger, Reimagined
                    </h1>
                </div>

                {currentUser ? (
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-line/80 bg-paper/80 p-2.5 shadow-sm sm:flex-col sm:items-end sm:justify-center sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
                        <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/10 text-xs font-bold text-primary">
                                {currentUser.email.charAt(0).toUpperCase()}
                            </div>
                            <span
                                className="max-w-[160px] truncate text-xs font-bold text-ink sm:max-w-[200px]"
                                title={currentUser.email}
                            >
                                {currentUser.email}
                            </span>
                        </div>

                        <button
                            type="button"
                            onClick={onLogout}
                            title="Log out of account"
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-line bg-paper/80 px-3 py-1.5 text-xs font-semibold text-muted shadow-sm transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 active:scale-95"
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
                            >
                                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                                <polyline points="16 17 21 12 16 7" />
                                <line x1="21" y1="12" x2="9" y2="12" />
                            </svg>
                            <span>Log out</span>
                        </button>
                    </div>
                ) : null}
            </div>
        </header>
    )
}

export default AppHeader
