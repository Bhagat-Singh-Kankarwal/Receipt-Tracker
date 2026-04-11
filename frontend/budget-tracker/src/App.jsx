import { useMemo, useState } from 'react'

const DEFAULT_BASE_URL = 'http://localhost:5000'

function cleanBaseUrl(url) {
    return (url || '').trim().replace(/\/+$/, '')
}

function App() {
    const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URL)
    const [health, setHealth] = useState('Not checked')
    const [file, setFile] = useState(null)
    const [isUploading, setIsUploading] = useState(false)
    const [uploadResult, setUploadResult] = useState(null)
    const [error, setError] = useState('')
    const [receipts, setReceipts] = useState([])
    const [isLoadingReceipts, setIsLoadingReceipts] = useState(false)
    const [selectedReceipt, setSelectedReceipt] = useState(null)

    const apiBaseUrl = useMemo(() => cleanBaseUrl(baseUrl), [baseUrl])

    async function checkHealth() {
        setError('')
        try {
            const res = await fetch(`${apiBaseUrl}/health`)
            const data = await res.json()
            if (!res.ok) {
                throw new Error(data?.error || 'Health check failed')
            }
            console.log('Health check response:', res.status, data)
            setHealth(`OK: ${data.status}`)
        } catch (err) {
            setHealth('Failed')
            setError(err.message || 'Health check failed')
        }
    }

    async function loadReceipts() {
        setError('')
        setIsLoadingReceipts(true)
        try {
            const res = await fetch(`${apiBaseUrl}/api/receipts?limit=20`)
            const data = await res.json()
            if (!res.ok) {
                throw new Error(data?.error || 'Unable to load receipts')
            }
            setReceipts(data.receipts || [])
        } catch (err) {
            setError(err.message || 'Unable to load receipts')
        } finally {
            setIsLoadingReceipts(false)
        }
    }

    async function openReceipt(id) {
        setError('')
        try {
            const res = await fetch(`${apiBaseUrl}/api/receipts/${id}`)
            const data = await res.json()
            if (!res.ok) {
                throw new Error(data?.error || 'Unable to load receipt detail')
            }
            setSelectedReceipt(data)
        } catch (err) {
            setError(err.message || 'Unable to load receipt detail')
        }
    }

    async function handleUpload(event) {
        event.preventDefault()
        if (!file) {
            setError('Choose an image before uploading.')
            return
        }

        setError('')
        setIsUploading(true)
        setUploadResult(null)

        try {
            const formData = new FormData()
            formData.append('file', file)

            const res = await fetch(`${apiBaseUrl}/api/receipts/extract`, {
                method: 'POST',
                body: formData,
            })
            const data = await res.json()

            if (!res.ok) {
                throw new Error(data?.error || 'Upload failed')
            }

            setUploadResult(data)
            await loadReceipts()
            if (data.receipt_id) {
                await openReceipt(data.receipt_id)
            }
        } catch (err) {
            setError(err.message || 'Upload failed')
        } finally {
            setIsUploading(false)
        }
    }

    return (
        <main className="app-shell">
            <header className="hero">
                <p className="eyebrow">Receipt Tracker</p>
                <h1>API Playground</h1>
                <p>Upload a receipt, run extraction, and inspect stored results.</p>
            </header>

            <section className="panel">
                <h2>Connection</h2>
                <div className="row">
                    <input
                        className="input"
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        placeholder="http://localhost:5000"
                    />
                    <button className="button" onClick={checkHealth} type="button">
                        Check Health
                    </button>
                    <button className="button button-light" onClick={loadReceipts} type="button">
                        Refresh Receipts
                    </button>
                </div>
                <p className="status">Health: {health}</p>
            </section>

            <section className="panel">
                <h2>Upload and Extract</h2>
                <form className="row" onSubmit={handleUpload}>
                    <input
                        className="input"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => setFile(e.target.files?.[0] || null)}
                    />
                    <button className="button" type="submit" disabled={isUploading}>
                        {isUploading ? 'Uploading...' : 'Upload Receipt'}
                    </button>
                </form>
                {uploadResult ? (
                    <pre className="code">{JSON.stringify(uploadResult.data, null, 2)}</pre>
                ) : null}
            </section>

            <section className="panel two-col">
                <div>
                    <h2>Saved Receipts</h2>
                    {isLoadingReceipts ? <p>Loading...</p> : null}
                    <ul className="list">
                        {receipts.map((receipt) => (
                            <li key={receipt.id}>
                                <button className="linkish" type="button" onClick={() => openReceipt(receipt.id)}>
                                    #{receipt.id} {receipt.filename} ({receipt.model})
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>

                <div>
                    <h2>Receipt Detail</h2>
                    {selectedReceipt ? (
                        <>
                            <img
                                className="preview"
                                src={`${apiBaseUrl}/api/receipts/${selectedReceipt.id}/image`}
                                alt={selectedReceipt.filename}
                            />
                            <pre className="code">{JSON.stringify(selectedReceipt.data, null, 2)}</pre>
                        </>
                    ) : (
                        <p>Select a receipt to view details.</p>
                    )}
                </div>
            </section>

            {error ? <p className="error">{error}</p> : null}
        </main>
    )
}

export default App
