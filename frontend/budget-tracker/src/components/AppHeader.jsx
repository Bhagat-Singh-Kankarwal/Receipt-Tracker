function AppHeader({ health }) {
    const healthDotClass = health.status === 'online' ? 'bg-emerald-500' : 'bg-rose-500'

    return (
        <header className="relative overflow-hidden rounded-[2rem] border border-line/90 bg-panel/95 p-6 shadow-card sm:p-8">
            <div className="pointer-events-none absolute -left-16 top-0 h-48 w-48 rounded-full bg-primary/15 blur-3xl" />
            <div className="pointer-events-none absolute -right-16 bottom-0 h-56 w-56 rounded-full bg-accent/20 blur-3xl" />
            <span
                className="absolute right-5 top-5 h-3.5 w-3.5 rounded-full ring-2 ring-paper"
                title={health.text}
                aria-label={health.text}
            >
                <span className={`block h-full w-full rounded-full ${healthDotClass}`} />
            </span>

            <div className="relative z-10">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="max-w-2xl">
                        <p className="inline-flex rounded-full border border-line bg-paper/80 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">
                            Receipt Tracker Studio
                        </p>
                        <h1 className="mt-4 font-headline text-4xl leading-[0.95] text-ink sm:text-5xl">
                            Your Grocery Ledger, Reimagined
                        </h1>
                    </div>
                </div>

            </div>
        </header>
    )
}

export default AppHeader
