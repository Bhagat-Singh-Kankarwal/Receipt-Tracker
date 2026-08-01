import { offlineDb } from './offlineDb'
import { toast } from 'sonner'

let isSyncing = false

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function flushSyncQueue(apiBaseUrl) {
    if (isSyncing) return
    isSyncing = true

    try {
        const pending = await offlineDb.getPendingActions()
        if (!pending || pending.length === 0) {
            isSyncing = false
            return
        }

        let successCount = 0
        const MAX_RETRIES = 5

        for (const action of pending) {
            const currentRetry = action.retryCount || 0

            // If an action has failed 5 times continuously, remove it to unblock queue
            if (currentRetry >= MAX_RETRIES) {
                await offlineDb.removePendingAction(action.id)
                toast.error(`Removed "${action.payload?.fileName || 'item'}" from queue after ${MAX_RETRIES} failed attempts.`)
                continue
            }

            try {
                if (action.type === 'UPLOAD_RECEIPT') {
                    const res = await fetch(action.payload.fileData)
                    const blob = await res.blob()
                    const file = new File([blob], action.payload.fileName, { type: action.payload.fileType || 'image/jpeg' })

                    const formData = new FormData()
                    formData.append('file', file)

                    const response = await fetch(`${apiBaseUrl}/api/receipts/extract`, {
                        method: 'POST',
                        credentials: 'include',
                        body: formData,
                    })

                    const payload = await response.json().catch(() => ({}))

                    if (response.status === 429) {
                        // Rate limit exceeded! Pause queue processing
                        const coolDownSeconds = payload.retry_after || 6
                        const nextRetry = currentRetry + 1
                        await offlineDb.updateActionRetry(action.id, nextRetry)

                        toast.warning(
                            `Groq rate limit reached. Pausing queue for ${coolDownSeconds}s (Attempt ${nextRetry}/${MAX_RETRIES})...`,
                            { duration: 5000 }
                        )

                        await sleep(coolDownSeconds * 1000)
                        break // Break loop to stop pounding server and allow cool down
                    }

                    if (response.ok) {
                        await offlineDb.removePendingAction(action.id)
                        successCount++
                        toast.success(`Processed queued receipt: ${action.payload.fileName}`)
                        // Inter-request stagger delay to prevent bursting Groq API
                        await sleep(1500)
                    } else if (response.status >= 400 && response.status < 500) {
                        // Client error (e.g. invalid file, bad request) -> drop from queue
                        await offlineDb.removePendingAction(action.id)
                        toast.error(`Could not process "${action.payload.fileName}": ${payload.error || 'Invalid file format'}`)
                    } else {
                        // Server error 5xx -> increment retry and continue
                        await offlineDb.updateActionRetry(action.id, currentRetry + 1)
                        await sleep(2000)
                    }
                } else if (action.type === 'PATCH_RECEIPT') {
                    const response = await fetch(`${apiBaseUrl}/api/receipts/${action.payload.receiptId}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'include',
                        body: JSON.stringify(action.payload.data),
                    })
                    if (response.ok) {
                        await offlineDb.removePendingAction(action.id)
                        successCount++
                    } else {
                        await offlineDb.updateActionRetry(action.id, currentRetry + 1)
                    }
                } else if (action.type === 'DELETE_RECEIPT') {
                    const response = await fetch(`${apiBaseUrl}/api/receipts/${action.payload.receiptId}`, {
                        method: 'DELETE',
                        credentials: 'include',
                    })
                    if (response.ok || response.status === 404) {
                        await offlineDb.removePendingAction(action.id)
                        successCount++
                    } else {
                        await offlineDb.updateActionRetry(action.id, currentRetry + 1)
                    }
                }
            } catch (e) {
                console.error('Error executing sync action:', action, e)
                await offlineDb.updateActionRetry(action.id, currentRetry + 1)
            }
        }

        if (successCount > 0) {
            toast.success(`Synced ${successCount} queued item(s) with server!`)
        }
    } finally {
        isSyncing = false
    }
}
