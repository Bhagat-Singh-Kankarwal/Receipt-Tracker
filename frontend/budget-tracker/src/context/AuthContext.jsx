import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { clearCsrfToken, fetchApi, setCsrfToken } from '../utils/fetchApi'
import { offlineDb } from '../utils/offlineDb'
import { clearItemsCache } from '../utils/itemsCache'
import { toast } from 'sonner'

const AuthContext = createContext(null)

export function AuthProvider({ children, apiBaseUrl }) {
    const [currentUser, setCurrentUser] = useState(null)
    const [isAuthorized, setIsAuthorized] = useState(false)
    const [isRestoringSession, setIsRestoringSession] = useState(true)
    const [isAuthenticating, setIsAuthenticating] = useState(false)
    const [authError, setAuthError] = useState('')

    // Restore session on initial mount
    useEffect(() => {
        let isActive = true

        async function restoreSession() {
            try {
                const meRes = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/auth/me`)

                if (meRes.ok) {
                    const meData = await meRes.json().catch(() => ({}))
                    if (meData.authenticated && isActive) {
                        if (meData.csrf_token) {
                            setCsrfToken(meData.csrf_token)
                        }
                        setIsAuthorized(true)
                        setCurrentUser(meData.user || null)
                        setAuthError('')
                        if (meData.user) {
                            void offlineDb.saveAuthSession(meData.user)
                        }
                        return
                    }
                }

                if (isActive) {
                    setIsAuthorized(false)
                    setCurrentUser(null)
                }
            } catch {
                // Offline fallback: try reading cached user session from IndexedDB/LocalStorage
                const cachedUser = await offlineDb.getAuthSession()
                if (cachedUser && isActive) {
                    setIsAuthorized(true)
                    setCurrentUser(cachedUser)
                    setAuthError('')
                    toast.info('Restored cached offline session.')
                    return
                }
                if (isActive) {
                    setIsAuthorized(false)
                    setCurrentUser(null)
                }
            } finally {
                if (isActive) {
                    setIsRestoringSession(false)
                }
            }
        }

        void restoreSession()

        return () => {
            isActive = false
        }
    }, [apiBaseUrl])

    const register = useCallback(async (email, password) => {
        setAuthError('')
        setIsAuthenticating(true)

        try {
            const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/auth/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }),
            })

            const payload = await response.json().catch(() => ({}))
            if (!response.ok || !payload?.success) {
                if (response.status === 429) {
                    throw new Error(payload?.error || 'Too many registration attempts. Please try again later.')
                }
                throw new Error(payload?.error || 'Registration failed')
            }

            if (payload?.csrf_token) {
                setCsrfToken(payload.csrf_token)
            }
            setIsAuthorized(true)
            setCurrentUser(payload.user)
            if (payload.user) {
                void offlineDb.saveAuthSession(payload.user)
            }
            toast.success('Account created successfully!')
            return true
        } catch (err) {
            setAuthError(err.message || 'Registration failed')
            return false
        } finally {
            setIsAuthenticating(false)
        }
    }, [apiBaseUrl])

    const login = useCallback(async (email, password) => {
        setAuthError('')
        setIsAuthenticating(true)

        try {
            const response = await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }),
            })

            const payload = await response.json().catch(() => ({}))
            if (!response.ok || !payload?.success) {
                if (response.status === 429) {
                    throw new Error(payload?.error || 'Too many login attempts. Please wait a minute and try again.')
                }
                throw new Error(payload?.error || 'Invalid login details')
            }

            if (payload?.csrf_token) {
                setCsrfToken(payload.csrf_token)
            }
            setIsAuthorized(true)
            setCurrentUser(payload.user)
            if (payload.user) {
                void offlineDb.saveAuthSession(payload.user)
            }
            toast.success('Welcome back!')
            return true
        } catch (err) {
            setAuthError(err.message || 'Login failed')
            return false
        } finally {
            setIsAuthenticating(false)
        }
    }, [apiBaseUrl])

    const logout = useCallback(async () => {
        try {
            await fetchApi(apiBaseUrl, `${apiBaseUrl}/api/auth/logout`, {
                method: 'POST',
            })
        } catch {
            // ignore
        }
        clearItemsCache()
        clearCsrfToken()
        await offlineDb.clearAuthSession()
        setIsAuthorized(false)
        setCurrentUser(null)
    }, [apiBaseUrl])

    const value = {
        currentUser,
        isAuthorized,
        isRestoringSession,
        isAuthenticating,
        authError,
        setAuthError,
        login,
        register,
        logout,
    }

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
    const context = useContext(AuthContext)
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider')
    }
    return context
}
