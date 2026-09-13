import { useCallback, useEffect, useState } from 'react'
import { offlineDb } from '../utils/offlineDb'
import { flushSyncQueue, notifyQueueChanged, subscribeToSyncQueue } from '../utils/syncQueue'
import { toast } from 'sonner'

export default function SyncQueueModal({ isOpen, onClose, apiBaseUrl, onSyncSuccess }) {
    const [pendingActions, setPendingActions] = useState([])
    const [isSyncing, setIsSyncing] = useState(false)

    const loadActions = useCallback(async () => {
        const actions = await offlineDb.getPendingActions()
        setPendingActions(actions || [])
    }, [])

    useEffect(() => {
        if (!isOpen) return
        void loadActions()
        const unsubscribe = subscribeToSyncQueue(loadActions)
        return () => unsubscribe()
    }, [isOpen, loadActions])

    if (!isOpen) return null

    async function handleSyncNow() {
        if (!navigator.onLine) {
            toast.error('You are currently offline. Reconnect to internet to sync.')
            return
        }
        setIsSyncing(true)
        try {
            await flushSyncQueue(apiBaseUrl)
            await loadActions()
            if (typeof onSyncSuccess === 'function') {
                onSyncSuccess()
            }
        } finally {
            setIsSyncing(false)
        }
    }

    async function handleDiscard(actionId) {
        await offlineDb.removePendingAction(actionId)
        notifyQueueChanged()
        await loadActions()
        toast.info('Discarded offline action.')
    }

    async function handleClearAll() {
        if (!window.confirm('Clear all pending offline actions? This action cannot be undone.')) return
        await offlineDb.clearPendingActions()
        notifyQueueChanged()
        await loadActions()
        toast.info('Cleared all pending offline actions.')
    }

    function formatTime(timestamp) {
        if (!timestamp) return ''
        const date = new Date(timestamp)
        return isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-enter">
            <div className="w-full max-w-xl rounded-3xl border border-line bg-paper p-6 shadow-2xl transition-all sm:p-7">
                {/* Modal Header */}
                <div className="flex items-start justify-between">
                    <div>
                        <div className="flex items-center gap-2">
                            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-amber-500 animate-pulse" />
                            <p className="text-xs font-bold uppercase tracking-wider text-muted">Offline Outbox</p>
                        </div>
                        <h3 className="mt-1 font-headline text-2xl font-bold text-ink">
                            Pending Sync Queue ({pendingActions.length})
                        </h3>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-full p-2 text-muted hover:bg-surface hover:text-ink transition"
                    >
                        ✕
                    </button>
                </div>


                {/* Queue Items List */}
                <div className="mt-5 max-h-[22rem] space-y-3 overflow-y-auto pr-1">
                    {pendingActions.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-line bg-surface p-8 text-center text-xs font-medium text-muted">
                            No pending actions!
                        </div>
                    ) : (
                        pendingActions.filter(Boolean).map((action) => {
                            const isUpload = action.type === 'UPLOAD_RECEIPT'
                            const isPatch = action.type === 'PATCH_RECEIPT'
                            const isDelete = action.type === 'DELETE_RECEIPT'

                            return (
                                <div
                                    key={action.id}
                                    className="flex flex-col gap-3 rounded-2xl border border-line/80 bg-surface p-4 text-xs shadow-sm sm:flex-row sm:items-center sm:justify-between"
                                >
                                    <div className="space-y-1">
                                        <div className="flex items-center gap-2">
                                            <span className="rounded-md border border-line bg-paper px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                                                {isUpload ? 'Upload' : isPatch ? 'Edit' : 'Delete'}
                                            </span>
                                            <span className="text-[10px] font-semibold text-muted">
                                                {formatTime(action.timestamp)}
                                            </span>
                                        </div>

                                        <p className="font-semibold text-ink">
                                            {isUpload && `File: ${action.payload?.fileName || 'Receipt image'}`}
                                            {isPatch && `Receipt #${action.payload?.receiptId} (${action.payload?.data?.supermarket_name || 'Edits'})`}
                                            {isDelete && `Delete Receipt #${action.payload?.receiptId}`}
                                        </p>

                                        {action.retryCount > 0 ? (
                                            <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                                                Retry attempts: {action.retryCount}
                                            </p>
                                        ) : null}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => handleDiscard(action.id)}
                                        className="self-start rounded-xl border border-line bg-paper px-3 py-1.5 text-[11px] font-semibold text-muted transition hover:border-line/80 hover:bg-surface hover:text-ink active:scale-95 sm:self-center"
                                    >
                                        Discard
                                    </button>
                                </div>
                            )
                        })
                    )}
                </div>

                {/* Footer Controls */}
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-4">
                    {pendingActions.length > 0 ? (
                        <button
                            type="button"
                            onClick={handleClearAll}
                            className="text-xs font-semibold text-muted transition hover:text-ink"
                        >
                            Clear All
                        </button>
                    ) : <div />}

                    <div className="flex items-center gap-3">
                        <button
                            type="button"
                            onClick={handleSyncNow}
                            disabled={isSyncing || pendingActions.length === 0}
                            className="inline-flex items-center gap-2 rounded-xl border border-primary bg-primary px-5 py-2.5 text-xs font-bold text-white shadow-md transition hover:bg-primary-deep disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {isSyncing ? (
                                <span>Syncing...</span>
                            ) : (
                                <span>Sync Now</span>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    )
}
