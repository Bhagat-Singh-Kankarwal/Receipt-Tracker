function AppHeader({ health, currentUser, onLogout }) {
    const healthDotClass = health.status === 'online' ? 'bg-emerald-500' : 'bg-rose-500'

    return (
        <header className="relative overflow-hidden rounded-[2rem] border border-line/90 bg-panel/95 p-5 shadow-card sm:p-7">
            <div className="pointer-events-none absolute -left-16 top-0 h-48 w-48 rounded-full bg-primary/15 blur-3xl" />
            <div className="pointer-events-none absolute -right-16 bottom-0 h-56 w-56 rounded-full bg-accent/20 blur-3xl" />

            <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <p className="inline-flex items-center gap-2 rounded-full border border-line bg-paper/80 px-3.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                        <span className={`h-2 w-2 rounded-full ${healthDotClass}`} title={health.text} />
                        Receipt Tracker Studio
                    </p>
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
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-rose-300/80 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 shadow-sm transition hover:border-rose-400 hover:bg-rose-100 hover:text-rose-900 active:scale-95"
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
