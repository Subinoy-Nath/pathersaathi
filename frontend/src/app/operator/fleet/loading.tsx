export default function FleetLoading() {
  return (
    <div className="bg-[#f8fafb] min-h-screen pt-20">
      <div className="flex min-h-[calc(100vh-80px)]">
        <aside className="hidden md:flex flex-col w-64 lg:w-72 shrink-0 bg-white p-4 space-y-4 border-r border-[#bfc9c4]/20">
          <div className="h-20 bg-[#f2f4f5] rounded-xl animate-pulse" />
          <div className="h-12 bg-[#e6e8e9] rounded-lg animate-pulse" />
          <div className="h-12 bg-[#e6e8e9] rounded-lg animate-pulse" />
        </aside>
        <main className="flex-1 min-w-0 p-6 md:p-8 space-y-6">
          <div className="space-y-3">
            <div className="h-10 w-64 bg-[#e6e8e9] rounded-xl animate-pulse" />
            <div className="h-5 w-80 bg-[#e6e8e9] rounded-md animate-pulse" />
          </div>
          <div className="h-12 w-72 bg-[#e6e8e9] rounded-xl animate-pulse" />
          <div className="glass-card rounded-2xl border border-white/40 h-96 animate-pulse bg-white/70" />
        </main>
      </div>
    </div>
  )
}
