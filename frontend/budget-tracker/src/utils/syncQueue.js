import { offlineDb } from './offlineDb'
import { toast } from 'sonner'

const listeners = new Set()

export function subscribeToSyncQueue(callback) {
    listeners.add(callback)
    return () => listeners.delete(callback)
}

export function notifyQueueChanged() {
    listeners.forEach((fn) => {
        try {
            fn()
        } catch (e) {
            console.error('Error in queue listener', e)
        }
    })
}

if (typeof window !== 'undefined') {
    window.addEventListener('offline_queue_changed', notifyQueueChanged)
}

let isSyncing = false

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

function dataURLtoBlob(dataurl) {
    if (!dataurl || typeof dataurl !== 'string') return null
    try {
        const arr = dataurl.split(',')
        const mimeMatch = arr[0].match(/:(.*?);/)
        const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg'
        const bstr = atob(arr[1])
        let n = bstr.length
        const u8arr = new Uint8Array(n)
        while (n--) {
            u8arr[n] = bstr.charCodeAt(n)
        }
        return new Blob([u8arr], { type: mime })
    } catch {
        return null
    }
}

export async function flushSyncQueue(apiBaseUrl) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    if (isSyncing) return
    isSyncing = true

    try {
        const pending = await offlineDb.getPendingActions()
        if (!pending || pending.length === 0) {
            isSyncing = false
            notifyQueueChanged()
            return
        }

        let successCount = 0
        const MAX_RETRIES = 5

        for (const action of pending) {
            if (typeof navigator !== 'undefined' && !navigator.onLine) break

            const currentRetry = action.retryCount || 0

            // If an action has failed 5 times continuously on server errors, remove it
            if (currentRetry >= MAX_RETRIES) {
                await offlineDb.removePendingAction(action.id)
                notifyQueueChanged()
                toast.error(`Removed "${action.payload?.fileName || 'item'}" from queue after ${MAX_RETRIES} server failures.`)
                continue
            }

            try {
                if (action.type === 'UPLOAD_RECEIPT') {
                    const blob = dataURLtoBlob(action.payload.fileData)
                    if (!blob) {
                        // Corrupted data URL -> drop item from queue
                        await offlineDb.removePendingAction(action.id)
                        notifyQueueChanged()
                        toast.error(`Invalid image data for "${action.payload?.fileName || 'receipt'}". Removed from queue.`)
                        continue
                    }

                    const file = new File([blob], action.payload.fileName || 'receipt.jpg', {
                        type: action.payload.fileType || blob.type || 'image/jpeg',
                    })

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
                        notifyQueueChanged()

                        toast.warning(
                            `Groq rate limit reached. Pausing queue for ${coolDownSeconds}s (Attempt ${nextRetry}/${MAX_RETRIES})...`,
                            { duration: 5000 }
                        )

                        await sleep(coolDownSeconds * 1000)
                        break // Break loop to stop pounding server and allow cool down
                    }

                    if (response.ok) {
                        await offlineDb.removePendingAction(action.id)
                        notifyQueueChanged()
                        successCount++
                        toast.success(`Processed queued receipt: ${action.payload.fileName}`)
                        // Inter-request stagger delay to prevent bursting Groq API
                        await sleep(1500)
                    } else if (response.status >= 400 && response.status < 500) {
                        // Client error (4xx) -> drop from queue
                        await offlineDb.removePendingAction(action.id)
                        notifyQueueChanged()
                        toast.error(`Could not process "${action.payload.fileName}": ${payload.error || 'Invalid format'}`)
                    } else {
                        // Server error (5xx) -> increment retry and pause
                        await offlineDb.updateActionRetry(action.id, currentRetry + 1)
                        notifyQueueChanged()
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
                        notifyQueueChanged()
                        successCount++
                    } else if (response.status >= 400 && response.status < 500) {
                        await offlineDb.removePendingAction(action.id)
                        notifyQueueChanged()
                    } else {
                        await offlineDb.updateActionRetry(action.id, currentRetry + 1)
                        notifyQueueChanged()
                    }
                } else if (action.type === 'DELETE_RECEIPT') {
                    const response = await fetch(`${apiBaseUrl}/api/receipts/${action.payload.receiptId}`, {
                        method: 'DELETE',
                        credentials: 'include',
                    })
                    if (response.ok || response.status === 404) {
                        await offlineDb.removePendingAction(action.id)
                        notifyQueueChanged()
                        successCount++
                    } else {
                        await offlineDb.updateActionRetry(action.id, currentRetry + 1)
                        notifyQueueChanged()
                    }
                }
            } catch (e) {
                // If it's a network disconnect error, stop processing queue without burning retry count!
                if (typeof navigator !== 'undefined' && !navigator.onLine) {
                    break
                }
                console.error('Error executing sync action:', action, e)
                await offlineDb.updateActionRetry(action.id, currentRetry + 1)
                notifyQueueChanged()
            }
        }

        if (successCount > 0) {
            toast.success(`Synced ${successCount} queued item(s) with server!`)
        }
    } finally {
        isSyncing = false
        notifyQueueChanged()
    }
}
