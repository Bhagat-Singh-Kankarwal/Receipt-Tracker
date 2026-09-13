// Service Worker for Receipt Tracker Offline PWA Shell
const CACHE_NAME = 'receipt-tracker-v2'
const STATIC_ASSETS = [
    '/',
    '/index.html',
    '/favicon.ico',
    '/manifest.json',
    '/icon.svg',
]

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(STATIC_ASSETS)
        }).then(() => self.skipWaiting())
    )
})

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            return Promise.all(
                keys.map((key) => {
                    if (key !== CACHE_NAME) {
                        return caches.delete(key)
                    }
                })
            )
        }).then(() => self.clients.claim())
    )
})

self.addEventListener('fetch', (event) => {
    // Only handle GET requests
    if (event.request.method !== 'GET') return

    const url = new URL(event.request.url)

    // Bypass API requests and health checks so frontend fetch handlers handle them explicitly
    if (url.pathname.startsWith('/api') || url.pathname.startsWith('/health')) {
        return
    }

    // Cache-first strategy for hashed static assets (/assets/*)
    if (url.pathname.startsWith('/assets/')) {
        event.respondWith(
            caches.match(event.request).then((cachedResponse) => {
                if (cachedResponse) {
                    return cachedResponse
                }
                return fetch(event.request).then((networkResponse) => {
                    if (networkResponse && networkResponse.status === 200) {
                        const responseClone = networkResponse.clone()
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone))
                    }
                    return networkResponse
                })
            })
        )
        return
    }

    // Network-first with cache fallback for HTML pages and shell resources
    event.respondWith(
        fetch(event.request)
            .then((networkResponse) => {
                if (networkResponse && networkResponse.status === 200) {
                    const responseClone = networkResponse.clone()
                    caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone))
                }
                return networkResponse
            })
            .catch(() => {
                return caches.match(event.request).then((cachedResponse) => {
                    if (cachedResponse) {
                        return cachedResponse
                    }
                    if (event.request.mode === 'navigate') {
                        return caches.match('/index.html')
                    }
                })
            })
    )
})
