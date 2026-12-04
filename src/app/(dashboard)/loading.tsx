export default function DashboardLoading() {
  return (
    // 雪景图背景 + 深色遮罩替代原纯黑，保证白色骨架块可读
    <div
      className="relative min-h-[100dvh] flex flex-col overflow-hidden pt-20 bg-cover bg-center bg-no-repeat"
      style={{ backgroundImage: "url('/backgrounds/snow/snow-02.webp')" }}
    >
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(10,30,50,0.6),rgba(6,22,40,0.78))]" />
      <div className="product-page relative px-4 sm:px-6 lg:px-10">
        <div className="space-y-6">
          <div className="space-y-2">
            <div className="h-3 w-24 bg-white/10 rounded animate-pulse" />
            <div className="h-3 w-16 bg-white/[0.06] rounded animate-pulse" />
          </div>
          <div className="h-9 w-52 bg-white/10 rounded animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-28 bg-white/7 rounded-md animate-pulse"
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
