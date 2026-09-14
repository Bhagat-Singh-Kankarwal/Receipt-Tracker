// Local database layer for Offline-First capability using IndexedDB with localStorage fallback
import { normalizeCurrency, parseAmount } from './receiptHelpers'

const DB_NAME = 'ReceiptTrackerOfflineDB'
const DB_VERSION = 3
const STORES = {
    AUTH: 'auth_session',
    RECEIPTS: 'cached_receipts',
    TOP_ITEMS: 'top_items_cache',
    DASHBOARD_SUMMARY: 'dashboard_summary_cache',
    ITEMS_SUMMARY: 'items_summary_cache',
    SYNC_QUEUE: 'pending_sync_actions',
    IMAGES: 'cached_receipt_images',
}

let cachedDbPromise = null

function openDB() {
    if (typeof indexedDB === 'undefined') {
        return Promise.resolve(null)
    }

    if (!cachedDbPromise) {
        cachedDbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION)

            request.onupgradeneeded = (event) => {
                const db = event.target.result

                if (!db.objectStoreNames.contains(STORES.AUTH)) {
                    db.createObjectStore(STORES.AUTH, { keyPath: 'key' })
                }
                if (!db.objectStoreNames.contains(STORES.RECEIPTS)) {
                    db.createObjectStore(STORES.RECEIPTS, { keyPath: 'id' })
                }
                if (!db.objectStoreNames.contains(STORES.TOP_ITEMS)) {
                    db.createObjectStore(STORES.TOP_ITEMS, { keyPath: 'key' })
                }
                if (!db.objectStoreNames.contains(STORES.DASHBOARD_SUMMARY)) {
                    db.createObjectStore(STORES.DASHBOARD_SUMMARY, { keyPath: 'key' })
                }
                if (!db.objectStoreNames.contains(STORES.ITEMS_SUMMARY)) {
                    db.createObjectStore(STORES.ITEMS_SUMMARY, { keyPath: 'key' })
                }
                if (!db.objectStoreNames.contains(STORES.SYNC_QUEUE)) {
                    db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'id' })
                }
                if (!db.objectStoreNames.contains(STORES.IMAGES)) {
                    db.createObjectStore(STORES.IMAGES, { keyPath: 'id' })
                }
            }

            request.onsuccess = () => {
                const db = request.result
                db.onversionchange = () => {
                    db.close()
                    cachedDbPromise = null
                }
                resolve(db)
            }

            request.onerror = () => {
                cachedDbPromise = null
                reject(request.error)
            }
        })
    }

    return cachedDbPromise
}

// Fallback helpers using localStorage if IndexedDB is blocked
const LOCAL_STORAGE_KEYS = {
    AUTH: 'rt_offline_auth',
    RECEIPTS: 'rt_offline_receipts',
    TOP_ITEMS: 'rt_offline_top_items',
    DASHBOARD_SUMMARY: 'rt_offline_dashboard_summary',
    ITEMS_SUMMARY: 'rt_offline_items_summary',
    SYNC_QUEUE: 'rt_offline_sync_queue',
}

function normalizeReceiptForCache(receipt) {
    if (!receipt) return null
    let target = receipt
    if (typeof target === 'string') {
        try {
            target = JSON.parse(target)
        } catch {
            return null
        }
    }
    if (!target || typeof target !== 'object' || target.id == null) return null

    const clean = { ...target }

    // Ensure data is parsed object, safely handling nested/double-encoded JSON strings
    let parsedData = clean.data
    while (typeof parsedData === 'string') {
        try {
            const next = JSON.parse(parsedData)
            parsedData = next
        } catch {
            break
        }
    }
    if (!parsedData || typeof parsedData !== 'object' || Array.isArray(parsedData)) {
        parsedData = {}
    }
    clean.data = { ...parsedData }

    // 1. Supermarket Name: bidirectional sync
    const storeName = (clean.supermarket_name || clean.data.supermarket_name || '').trim() || null
    clean.supermarket_name = storeName
    clean.data.supermarket_name = storeName || ''

    // 2. Total Amount: bidirectional sync
    let numericTotal = null
    if (typeof clean.total_amount === 'number' && Number.isFinite(clean.total_amount)) {
        numericTotal = clean.total_amount
    } else if (clean.data.total != null) {
        const parsed = parseAmount(clean.data.total)
        numericTotal = Number.isFinite(parsed) ? parsed : null
    }
    clean.total_amount = numericTotal
    if (clean.data.total == null || clean.data.total === '') {
        clean.data.total = numericTotal != null ? numericTotal.toFixed(2) : ''
    }

    // 3. Currency: bidirectional sync
    const safeCurrency = normalizeCurrency(clean.currency || clean.data.currency)
    clean.currency = safeCurrency
    clean.data.currency = safeCurrency

    // 4. Date: bidirectional sync
    const safeDate = clean.receipt_date || clean.data.date || (clean.created_at ? String(clean.created_at).slice(0, 10) : null)
    clean.receipt_date = safeDate
    clean.data.date = clean.data.date || safeDate || ''

    // 5. Items: ensure clean.data.items is an array and properly synchronized with clean.items
    let itemsArr = []
    if (typeof clean.data.items === 'string') {
        try {
            const parsedItems = JSON.parse(clean.data.items)
            if (Array.isArray(parsedItems)) itemsArr = parsedItems
        } catch {
            itemsArr = []
        }
    } else if (Array.isArray(clean.data.items)) {
        itemsArr = clean.data.items
    }

    if (itemsArr.length === 0 && Array.isArray(clean.items) && clean.items.length > 0) {
        itemsArr = clean.items.map((it) => ({
            item: it.item_name || it.item || 'Unnamed item',
            price: it.price_raw || (it.price_amount != null ? String(it.price_amount) : '') || it.price || '',
        }))
    }

    clean.data.items = itemsArr.map((it) => ({
        item: String(it?.item || it?.item_name || '').trim() || 'Unnamed item',
        price: String(it?.price != null ? it.price : (it?.price_raw != null ? it.price_raw : (it?.price_amount != null ? it.price_amount : ''))).trim(),
    }))

    return clean
}

function sortReceiptsList(list, sortBy = 'date_desc') {
    return [...list].sort((a, b) => {
        if (sortBy === 'date_asc') {
            const dateA = new Date(a.receipt_date || a.data?.date || a.created_at || 0).getTime()
            const dateB = new Date(b.receipt_date || b.data?.date || b.created_at || 0).getTime()
            return dateA !== dateB ? dateA - dateB : (a.id || 0) - (b.id || 0)
        }
        if (sortBy === 'uploaded') {
            const timeA = new Date(a.created_at || 0).getTime()
            const timeB = new Date(b.created_at || 0).getTime()
            return timeA !== timeB ? timeB - timeA : (b.id || 0) - (a.id || 0)
        }
        // Default: date_desc (matches backend: receipt_date.desc().nullslast(), id.desc())
        const dateA = new Date(a.receipt_date || a.data?.date || a.created_at || 0).getTime()
        const dateB = new Date(b.receipt_date || b.data?.date || b.created_at || 0).getTime()
        return dateA !== dateB ? dateB - dateA : (b.id || 0) - (a.id || 0)
    })
}

export const offlineDb = {
    // --- AUTH PERSISTENCE ---
    async saveAuthSession(user) {
        try {
            const db = await openDB()
            const authRecord = { key: 'current_user', user, timestamp: Date.now() }
            if (db) {
                const tx = db.transaction(STORES.AUTH, 'readwrite')
                tx.objectStore(STORES.AUTH).put(authRecord)
            } else {
                localStorage.setItem(LOCAL_STORAGE_KEYS.AUTH, JSON.stringify(authRecord))
            }
        } catch (e) {
            console.error('Failed to save auth session locally', e)
        }
    },

    async getAuthSession() {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.AUTH, 'readonly')
                const req = tx.objectStore(STORES.AUTH).get('current_user')
                const res = await new Promise((resolve) => {
                    req.onsuccess = () => resolve(req.result)
                    req.onerror = () => resolve(null)
                })
                if (res?.user) return res.user
            } else {
                const fallback = localStorage.getItem(LOCAL_STORAGE_KEYS.AUTH)
                if (fallback) {
                    const parsed = JSON.parse(fallback)
                    return parsed?.user || null
                }
            }
        } catch (e) {
            console.error('Failed to read local auth session', e)
        }
        return null
    },

    async clearAuthSession() {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.AUTH, 'readwrite')
                tx.objectStore(STORES.AUTH).delete('current_user')
            } else {
                localStorage.removeItem(LOCAL_STORAGE_KEYS.AUTH)
            }
        } catch (e) {
            console.error('Failed to clear auth session', e)
        }
    },

    // --- RECEIPTS CACHING ---
    async saveReceipts(receiptsList) {
        if (!Array.isArray(receiptsList)) return
        try {
            const normalizedList = receiptsList.map(normalizeReceiptForCache).filter(Boolean)
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.RECEIPTS, 'readwrite')
                const store = tx.objectStore(STORES.RECEIPTS)
                normalizedList.forEach((item) => {
                    store.put(item)
                })
            } else {
                // Fallback: merge with existing localStorage
                const existingFallback = JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEYS.RECEIPTS) || '[]')
                const map = new Map(existingFallback.map((r) => [String(r.id), r]))
                normalizedList.forEach((r) => map.set(String(r.id), r))
                localStorage.setItem(LOCAL_STORAGE_KEYS.RECEIPTS, JSON.stringify(Array.from(map.values())))
            }
        } catch (e) {
            console.error('Failed to save receipts to offline DB', e)
        }
    },

    async getReceipts(sortBy = 'date_desc') {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.RECEIPTS, 'readonly')
                const req = tx.objectStore(STORES.RECEIPTS).getAll()
                const res = await new Promise((resolve) => {
                    req.onsuccess = () => resolve(req.result)
                    req.onerror = () => resolve(null)
                })
                if (Array.isArray(res) && res.length > 0) {
                    const normalized = res.map(normalizeReceiptForCache).filter(Boolean)
                    return sortReceiptsList(normalized, sortBy)
                }
            }
            const fallback = localStorage.getItem(LOCAL_STORAGE_KEYS.RECEIPTS)
            if (fallback) {
                try {
                    const parsed = JSON.parse(fallback)
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        const normalized = parsed.map(normalizeReceiptForCache).filter(Boolean)
                        return sortReceiptsList(normalized, sortBy)
                    }
                } catch {
                    // Ignore JSON parse error on fallback
                }
            }
        } catch (e) {
            console.error('Failed to get receipts from offline DB', e)
        }
        return []
    },

    async saveSingleReceipt(receipt) {
        if (!receipt || receipt.id == null) return
        const normalized = normalizeReceiptForCache(receipt)
        if (!normalized) return

        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.RECEIPTS, 'readwrite')
                tx.objectStore(STORES.RECEIPTS).put(normalized)
            } else {
                const fallback = localStorage.getItem(LOCAL_STORAGE_KEYS.RECEIPTS)
                const list = fallback ? JSON.parse(fallback) : []
                const existingIdx = list.findIndex((r) => String(r.id) === String(normalized.id))
                if (existingIdx >= 0) {
                    list[existingIdx] = normalized
                } else {
                    list.unshift(normalized)
                }
                localStorage.setItem(LOCAL_STORAGE_KEYS.RECEIPTS, JSON.stringify(list))
            }
        } catch (e) {
            console.error('Failed to save single receipt offline', e)
        }
    },

    async deleteSingleReceipt(receiptId) {
        if (receiptId == null) return
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.RECEIPTS, 'readwrite')
                const store = tx.objectStore(STORES.RECEIPTS)
                const numId = Number(receiptId)
                if (!Number.isNaN(numId)) {
                    store.delete(numId)
                }
                store.delete(String(receiptId))
            } else {
                const fallback = localStorage.getItem(LOCAL_STORAGE_KEYS.RECEIPTS)
                if (fallback) {
                    const list = JSON.parse(fallback)
                    const filtered = list.filter((r) => String(r.id) !== String(receiptId))
                    localStorage.setItem(LOCAL_STORAGE_KEYS.RECEIPTS, JSON.stringify(filtered))
                }
            }
        } catch (e) {
            console.error('Failed to delete receipt offline', e)
        }
    },

    // --- DASHBOARD SUMMARY CACHING ---
    async saveDashboardSummary(summary) {
        if (!summary) return
        try {
            const db = await openDB()
            const record = { key: 'dashboard_summary', data: summary, timestamp: Date.now() }
            if (db) {
                const tx = db.transaction(STORES.DASHBOARD_SUMMARY, 'readwrite')
                tx.objectStore(STORES.DASHBOARD_SUMMARY).put(record)
            } else {
                localStorage.setItem(LOCAL_STORAGE_KEYS.DASHBOARD_SUMMARY, JSON.stringify(record))
            }
        } catch (e) {
            console.error('Failed to save dashboard summary offline', e)
        }
    },

    async getDashboardSummary() {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.DASHBOARD_SUMMARY, 'readonly')
                const req = tx.objectStore(STORES.DASHBOARD_SUMMARY).get('dashboard_summary')
                const res = await new Promise((resolve) => {
                    req.onsuccess = () => resolve(req.result)
                    req.onerror = () => resolve(null)
                })
                if (res?.data) return res.data
            }
            const fallback = localStorage.getItem(LOCAL_STORAGE_KEYS.DASHBOARD_SUMMARY)
            if (fallback) {
                const parsed = JSON.parse(fallback)
                return parsed?.data || null
            }
        } catch (e) {
            console.error('Failed to get dashboard summary offline', e)
        }
        return null
    },

    // --- ITEMS SUMMARY CACHING ---
    async saveItemsSummary(summary) {
        if (!summary) return
        try {
            const db = await openDB()
            const record = { key: 'items_summary', data: summary, timestamp: Date.now() }
            if (db) {
                const tx = db.transaction(STORES.ITEMS_SUMMARY, 'readwrite')
                tx.objectStore(STORES.ITEMS_SUMMARY).put(record)
            } else {
                localStorage.setItem(LOCAL_STORAGE_KEYS.ITEMS_SUMMARY, JSON.stringify(record))
            }
        } catch (e) {
            console.error('Failed to save items summary offline', e)
        }
    },

    async getItemsSummary() {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.ITEMS_SUMMARY, 'readonly')
                const req = tx.objectStore(STORES.ITEMS_SUMMARY).get('items_summary')
                const res = await new Promise((resolve) => {
                    req.onsuccess = () => resolve(req.result)
                    req.onerror = () => resolve(null)
                })
                if (res?.data) return res.data
            }
            const fallback = localStorage.getItem(LOCAL_STORAGE_KEYS.ITEMS_SUMMARY)
            if (fallback) {
                const parsed = JSON.parse(fallback)
                return parsed?.data || null
            }
        } catch (e) {
            console.error('Failed to get items summary offline', e)
        }
        return null
    },

    // --- TOP ITEMS ANALYTICS CACHING ---
    async saveTopItems(topItems) {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.TOP_ITEMS, 'readwrite')
                const record = { key: 'top_items', data: topItems, timestamp: Date.now() }
                tx.objectStore(STORES.TOP_ITEMS).put(record)
            } else {
                localStorage.setItem(LOCAL_STORAGE_KEYS.TOP_ITEMS, JSON.stringify(topItems))
            }
        } catch (e) {
            console.error('Failed to save top items offline', e)
        }
    },

    async getTopItems() {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.TOP_ITEMS, 'readonly')
                const req = tx.objectStore(STORES.TOP_ITEMS).get('top_items')
                const res = await new Promise((resolve) => {
                    req.onsuccess = () => resolve(req.result)
                    req.onerror = () => resolve(null)
                })
                if (res?.data) return res.data
            }
            const fallback = localStorage.getItem(LOCAL_STORAGE_KEYS.TOP_ITEMS)
            if (fallback) return JSON.parse(fallback)
        } catch (e) {
            console.error('Failed to get top items offline', e)
        }
        return []
    },

    // --- OUTBOX / PENDING SYNC ACTION QUEUE ---
    async enqueueAction(action) {
        // action format: { id?, type: 'PATCH_RECEIPT' | 'DELETE_RECEIPT' | 'UPLOAD_RECEIPT', payload, retryCount?: 0, timestamp: Date.now() }
        try {
            const id = action.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
            const item = { ...action, id, retryCount: action.retryCount || 0, timestamp: Date.now() }
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.SYNC_QUEUE, 'readwrite')
                tx.objectStore(STORES.SYNC_QUEUE).put(item)
            } else {
                // Fallback to localStorage only if IndexedDB is not supported/accessible
                try {
                    const currentQueue = JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEYS.SYNC_QUEUE) || '[]')
                    const idx = currentQueue.findIndex((i) => i.id === id)
                    if (idx >= 0) {
                        currentQueue[idx] = item
                    } else {
                        currentQueue.push(item)
                    }
                    localStorage.setItem(LOCAL_STORAGE_KEYS.SYNC_QUEUE, JSON.stringify(currentQueue))
                } catch (quotaErr) {
                    console.warn('localStorage quota reached for sync queue fallback', quotaErr)
                }
            }
            if (typeof window !== 'undefined' && window.dispatchEvent) {
                window.dispatchEvent(new CustomEvent('offline_queue_changed'))
            }
            return item
        } catch (e) {
            console.error('Failed to enqueue sync action', e)
        }
        return null
    },

    async getPendingActions() {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.SYNC_QUEUE, 'readonly')
                const req = tx.objectStore(STORES.SYNC_QUEUE).getAll()
                const res = await new Promise((resolve) => {
                    req.onsuccess = () => resolve(req.result)
                    req.onerror = () => resolve(null)
                })
                if (res && res.length > 0) return res
            }
            const fallback = localStorage.getItem(LOCAL_STORAGE_KEYS.SYNC_QUEUE)
            if (fallback) return JSON.parse(fallback)
        } catch (e) {
            console.error('Failed to get pending sync actions', e)
        }
        return []
    },

    async removePendingAction(actionId) {
        if (!actionId) return
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.SYNC_QUEUE, 'readwrite')
                tx.objectStore(STORES.SYNC_QUEUE).delete(actionId)
            } else {
                const currentQueue = await this.getPendingActions()
                const filtered = currentQueue.filter((item) => item.id !== actionId)
                localStorage.setItem(LOCAL_STORAGE_KEYS.SYNC_QUEUE, JSON.stringify(filtered))
            }
            if (typeof window !== 'undefined' && window.dispatchEvent) {
                window.dispatchEvent(new CustomEvent('offline_queue_changed'))
            }
        } catch (e) {
            console.error('Failed to remove pending action', e)
        }
    },

    async updateActionRetry(actionId, retryCount) {
        if (!actionId) return
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.SYNC_QUEUE, 'readwrite')
                const store = tx.objectStore(STORES.SYNC_QUEUE)
                const req = store.get(actionId)
                req.onsuccess = () => {
                    if (req.result) {
                        const updated = { ...req.result, retryCount }
                        store.put(updated)
                    }
                }
            } else {
                const currentQueue = await this.getPendingActions()
                const item = currentQueue.find((i) => i.id === actionId)
                if (item) {
                    item.retryCount = retryCount
                    localStorage.setItem(LOCAL_STORAGE_KEYS.SYNC_QUEUE, JSON.stringify(currentQueue))
                }
            }
        } catch (e) {
            console.error('Failed to update action retry count', e)
        }
    },

    async clearPendingActions() {
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.SYNC_QUEUE, 'readwrite')
                tx.objectStore(STORES.SYNC_QUEUE).clear()
            } else {
                localStorage.removeItem(LOCAL_STORAGE_KEYS.SYNC_QUEUE)
            }
            if (typeof window !== 'undefined' && window.dispatchEvent) {
                window.dispatchEvent(new CustomEvent('offline_queue_changed'))
            }
        } catch (e) {
            console.error('Failed to clear pending actions', e)
        }
    },

    // --- RECEIPT IMAGES CACHING ---
    async saveReceiptImage(receiptId, blob) {
        if (receiptId == null || !blob) return
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.IMAGES, 'readwrite')
                const numId = Number(receiptId)
                const recordId = !Number.isNaN(numId) ? numId : receiptId
                tx.objectStore(STORES.IMAGES).put({ id: recordId, blob, timestamp: Date.now() })
            }
        } catch (e) {
            console.error('Failed to save receipt image offline', e)
        }
    },

    async getReceiptImage(receiptId) {
        if (receiptId == null) return null
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.IMAGES, 'readonly')
                const store = tx.objectStore(STORES.IMAGES)
                const numId = Number(receiptId)
                const key = !Number.isNaN(numId) ? numId : receiptId
                let req = store.get(key)
                let res = await new Promise((resolve) => {
                    req.onsuccess = () => resolve(req.result)
                    req.onerror = () => resolve(null)
                })
                if (!res?.blob && !Number.isNaN(numId)) {
                    // Try fallback with string representation
                    const reqStr = store.get(String(receiptId))
                    res = await new Promise((resolve) => {
                        reqStr.onsuccess = () => resolve(reqStr.result)
                        reqStr.onerror = () => resolve(null)
                    })
                }
                if (res?.blob) return res.blob
            }
        } catch (e) {
            console.error('Failed to get offline receipt image', e)
        }
        return null
    },

    async deleteReceiptImage(receiptId) {
        if (receiptId == null) return
        try {
            const db = await openDB()
            if (db) {
                const tx = db.transaction(STORES.IMAGES, 'readwrite')
                const store = tx.objectStore(STORES.IMAGES)
                const numId = Number(receiptId)
                if (!Number.isNaN(numId)) {
                    store.delete(numId)
                }
                store.delete(String(receiptId))
            }
        } catch (e) {
            console.error('Failed to delete offline receipt image', e)
        }
    },
}
