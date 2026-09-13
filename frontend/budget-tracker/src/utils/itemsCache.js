// In-memory cache across tab switches for instant tab loading
export const itemsCache = new Map()
export const itemsMonthsCache = { current: null }

export function clearItemsCache() {
    itemsCache.clear()
    itemsMonthsCache.current = null
}
