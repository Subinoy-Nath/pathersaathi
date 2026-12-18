export default function ServerLoading() {
  return (
    <div className="bg-[#f8fafb] min-h-screen pt-20">
      <div className="flex min-h-[calc(100vh-80px)]">
        <aside className="hidden md:flex flex-col w-80 bg-white p-4 space-y-4 border-r border-[#bfc9c4]/20">
          <div className="h-20 bg-[#f2f4f5] rounded-xl animate-pulse" />
          <div className="h-12 bg-[#e6e8e9] rounded-lg animate-pulse" />
          <div className="h-12 bg-[#e6e8e9] rounded-lg animate-pulse" />
        </aside>
        <main className="flex-1 p-6 md:p-8 space-y-8">
          <div className="flex justify-between items-end">
            <div className="space-y-3">
              <div className="h-10 w-72 bg-[#e6e8e9] rounded-xl animate-pulse" />
              <div className="h-5 w-48 bg-[#e6e8e9] rounded-md animate-pulse" />
            </div>
            <div className="h-11 w-40 bg-[#e6e8e9] rounded-xl animate-pulse" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="glass-card p-5 rounded-xl border border-white/40 h-28 animate-pulse bg-white/70"
              />
            ))}
          </div>
          <div className="glass-card rounded-2xl border border-white/40 h-96 animate-pulse bg-white/70" />
        </main>
      </div>
    </div>
  )
}
