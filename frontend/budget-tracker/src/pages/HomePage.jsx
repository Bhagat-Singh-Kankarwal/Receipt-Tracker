function HomePage({ handleUpload, file, setFile, activeUpload, queuedUploadCount }) {
    return (
        <section className="mt-6 space-y-6">
            <article className="animate-enter rounded-[1.6rem] border border-line/90 bg-panel p-5 shadow-card sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                        {/* <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">New Capture</p> */}
                        <h2 className="mt-2 font-headline text-3xl leading-tight text-ink sm:text-4xl">
                            Upload a Fresh Receipt
                        </h2>
                    </div>
                </div>

                <form onSubmit={handleUpload} className="mt-5 space-y-4">
                    <label className="group flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-primary/40 bg-paper px-4 py-10 text-center transition duration-300 hover:-translate-y-0.5 hover:border-primary hover:bg-primary/5">
                        <span className="text-base font-semibold text-ink">
                            {file ? file.name : 'Tap to choose a receipt image'}
                        </span>
                        <span className="mt-2 max-w-md text-xs text-muted">
                            PNG, JPG, and WEBP are supported.
                        </span>
                        <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(event) => {
                                const selectedFile = event.target.files?.[0] || null
                                setFile(selectedFile)
                                event.target.value = ''
                            }}
                        />
                    </label>

                    <button
                        type="submit"
                        disabled={!file}
                        className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold tracking-wide text-[#fff8ee] shadow-lift transition duration-300 hover:bg-primary-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight/50 disabled:cursor-not-allowed disabled:bg-primary/60"
                    >
                        Upload and extract data
                    </button>

                    {activeUpload ? (
                        <div className="flex items-center justify-between rounded-xl border border-line bg-paper px-3 py-2 text-sm text-ink">
                            <span className="truncate pr-3">Sending: {activeUpload.fileName}</span>
                            <svg
                                xmlns="http://www.w3.org/2000/svg"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="h-4 w-4 animate-spin text-primary"
                                aria-hidden="true"
                            >
                                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                            </svg>
                        </div>
                    ) : null}

                    {queuedUploadCount > 0 ? (
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                            {queuedUploadCount} queued
                        </p>
                    ) : null}
                </form>
            </article>
        </section>
    )
}

export default HomePage
