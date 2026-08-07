/**
 * Reads the CSRF access token from the non-httpOnly cookie set by Flask-JWT-Extended.
 * Fallback to localStorage if cross-subdomain document.cookie isolation blocks JS cookie access.
 */
export function getCsrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)csrf_access_token=([^;]*)/)
    if (match && match[1]) {
        return decodeURIComponent(match[1])
    }
    return localStorage.getItem('csrf_token') || ''
}

export function setCsrfToken(token) {
    if (token) {
        localStorage.setItem('csrf_token', token)
    }
}

export function clearCsrfToken() {
    localStorage.removeItem('csrf_token')
}

/**
 * Drop-in replacement for `fetch()` that:
 * 1. Always sends credentials (cookies) for JWT auth.
 * 2. Injects the X-CSRF-TOKEN header on mutating requests (POST/PATCH/PUT/DELETE).
 * 3. On a 401, transparently calls /api/auth/refresh and retries the original request once.
 *
 * @param {string} apiBaseUrl - The base URL for the API (e.g. 'https://receipt-flask.indiamv.com')
 * @param {string} url - The full URL to fetch.
 * @param {RequestInit & { _retried?: boolean }} [options] - Standard fetch options.
 * @returns {Promise<Response>}
 */
export async function fetchApi(apiBaseUrl, url, options = {}) {
    const method = (options.method || 'GET').toUpperCase()
    const headers = { ...(options.headers || {}) }

    // Attach CSRF token on state-mutating requests
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
        const token = getCsrfToken()
        if (token) {
            headers['X-CSRF-TOKEN'] = token
        }
    }

    const response = await fetch(url, {
        ...options,
        headers,
        credentials: 'include',
    })

    // Silently refresh on 401 and retry once
    if (response.status === 401 && !options._retried) {
        const csrfToken = getCsrfToken()
        const refreshRes = await fetch(`${apiBaseUrl}/api/auth/refresh`, {
            method: 'POST',
            credentials: 'include',
            headers: csrfToken ? { 'X-CSRF-TOKEN': csrfToken } : {},
        })
        if (refreshRes.ok) {
            const refreshPayload = await refreshRes.json().catch(() => ({}))
            if (refreshPayload?.csrf_token) {
                setCsrfToken(refreshPayload.csrf_token)
            }
            // New access token cookie is now set — retry the original request
            return fetchApi(apiBaseUrl, url, { ...options, _retried: true })
        }
    }

    return response
}
