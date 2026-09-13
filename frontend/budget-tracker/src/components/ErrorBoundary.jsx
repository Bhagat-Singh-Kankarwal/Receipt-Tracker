import { Component } from 'react'

class ErrorBoundary extends Component {
    constructor(props) {
        super(props)
        this.state = { hasError: false, error: null }
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, error }
    }

    componentDidCatch(error, errorInfo) {
        console.error('Uncaught error in React render tree:', error, errorInfo)
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="flex min-h-screen items-center justify-center bg-surface p-6 font-body text-ink">
                    <div className="w-full max-w-md rounded-3xl border border-rose-300 bg-panel p-6 shadow-2xl text-center">
                        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6">
                                <circle cx="12" cy="12" r="10" />
                                <line x1="12" y1="8" x2="12" y2="12" />
                                <line x1="12" y1="16" x2="12.01" y2="16" />
                            </svg>
                        </div>
                        <h2 className="font-headline text-2xl font-bold text-ink">Something went wrong</h2>
                        <p className="mt-2 text-xs text-muted">
                            An unexpected error occurred while rendering the page.
                        </p>
                        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                            <button
                                type="button"
                                onClick={() => {
                                    this.setState({ hasError: false, error: null })
                                }}
                                className="w-full rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-[#fff8ee] shadow-lift hover:bg-primary-deep"
                            >
                                Try Again
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    this.setState({ hasError: false, error: null })
                                    window.location.reload()
                                }}
                                className="w-full rounded-xl border border-line bg-paper px-4 py-2.5 text-xs font-semibold text-muted hover:bg-surface hover:text-ink"
                            >
                                Reload App
                            </button>
                        </div>
                    </div>
                </div>
            )
        }

        return this.props.children
    }
}

export default ErrorBoundary
