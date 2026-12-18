export default function DriverLoading() {
  return (
    <div className="min-h-screen bg-[#001712] text-white flex flex-col p-4 sm:p-6 max-w-xl mx-auto w-full space-y-5">
      <div className="flex items-center justify-between pb-4 border-b border-[#004d40]/40">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#002B22] animate-pulse" />
          <div className="space-y-2">
            <div className="h-3 w-28 bg-[#002B22] rounded animate-pulse" />
            <div className="h-4 w-36 bg-[#002B22] rounded animate-pulse" />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-11 rounded-xl bg-[#002B22] animate-pulse" />
        ))}
      </div>
      <div className="h-72 rounded-3xl bg-[#002B22] border border-[#004D40]/40 animate-pulse" />
      <div className="h-20 rounded-3xl bg-[#002B22] animate-pulse mt-auto" />
    </div>
  )
}
