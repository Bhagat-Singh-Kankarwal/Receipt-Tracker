import { useOnlineStatus } from '../utils/useOnlineStatus'

export default function SyncQueueWidget({ pendingQueueCount = 0, onClick }) {
    const isOnline = useOnlineStatus()

    // Show widget if user is offline OR has pending offline items
    if (isOnline && pendingQueueCount === 0) {
        return null
    }

    return (
        <div className="fixed bottom-6 right-6 z-40 animate-enter">
            <button
                type="button"
                onClick={onClick}
                title={
                    !isOnline
                        ? 'Offline Mode — Click to inspect outbox'
                        : `${pendingQueueCount} pending offline action(s) — Click to view`
                }
                className="group relative flex h-14 w-14 items-center justify-center rounded-full border-2 border-line bg-panel text-ink shadow-2xl transition-all duration-300 hover:scale-105 hover:border-primary active:scale-95"
            >
                {/* Glow ring */}
                <span className="absolute -inset-1 -z-10 rounded-full bg-gradient-to-r from-amber-500/30 via-primary/30 to-accent/30 blur-md transition group-hover:from-amber-500/50 group-hover:to-primary/50" />

                {/* Main Icon */}
                <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-6 w-6 text-primary transition-transform duration-300 group-hover:rotate-12"
                >
                    <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
                </svg>

                {/* Count Badge */}
                {pendingQueueCount > 0 ? (
                    <span className="absolute -right-1 -top-1 flex h-6 min-w-[1.5rem] items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-black text-white shadow-lg animate-bounce">
                        {pendingQueueCount}
                    </span>
                ) : (
                    <span className="absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-panel bg-amber-500 shadow-sm" />
                )}
            </button>
        </div>
    )
}
