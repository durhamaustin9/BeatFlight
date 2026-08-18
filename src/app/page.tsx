import { Badge } from "@mantine/core";

import { GlowflightGame } from "@/components/glowflight-game";

export default function Home() {
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-10">
      <section className="flex w-full max-w-5xl flex-col items-center gap-7 lg:flex-row lg:justify-center lg:gap-14">
        <div className="max-w-md text-center lg:text-left">
          <Badge color="grape" radius="xl" size="lg" variant="light">
            Original arcade flight
          </Badge>
          <h1 className="game-title mt-5">Glowflight</h1>
          <p className="mt-5 text-base leading-7 text-slate-700 sm:text-lg">
            Guide Lumi through the crystal gates and chase your best score. Tap
            or click to lift; on a keyboard, use Space, the up arrow, or W.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2 lg:justify-start">
            {["Tap or click", "Space / ↑ / W", "Phone + desktop", "Local best"].map((item) => (
              <span className="stack-chip" key={item}>
                {item}
              </span>
            ))}
          </div>
        </div>

        <GlowflightGame />
      </section>
    </main>
  );
}
