import { receiptNarrative } from '../utils/receiptHelpers'

function HomePage({ handleUpload, isUploading, file, setFile, uploadResult }) {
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
                            onChange={(event) => setFile(event.target.files?.[0] || null)}
                        />
                    </label>

                    <button
                        type="submit"
                        disabled={isUploading}
                        className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold tracking-wide text-[#fff8ee] shadow-lift transition duration-300 hover:bg-primary-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight/50 disabled:cursor-not-allowed disabled:bg-primary/60"
                    >
                        {isUploading ? 'Uploading and extracting...' : 'Upload and extract data'}
                    </button>
                </form>
            </article>

            {uploadResult?.data ? (
                <article
                    className="animate-enter rounded-[1.6rem] border border-accent/45 bg-accent-soft/55 p-5 shadow-card sm:p-6"
                    style={{ animationDelay: '90ms' }}
                >
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <h3 className="font-headline text-3xl leading-tight text-ink">Latest Extraction</h3>
                        <span className="inline-flex h-fit rounded-full border border-accent/40 bg-paper px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-accent">
                            Ready
                        </span>
                    </div>
                    <p className="mt-2 text-sm text-[#31412d]">
                        {receiptNarrative({ data: uploadResult.data, created_at: uploadResult?.created_at })}
                    </p>
                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                        {(uploadResult.data.items || []).map((item, index) => (
                            <div
                                key={`${item?.item || 'item'}-${index}`}
                                className="rounded-xl border border-accent/35 bg-paper px-3 py-2 text-sm shadow-sm"
                            >
                                <p className="font-semibold text-ink">{item?.item || 'Unnamed item'}</p>
                                <p className="text-muted">{item?.price || 'No price found'}</p>
                            </div>
                        ))}
                    </div>
                </article>
            ) : null}
        </section>
    )
}

export default HomePage
