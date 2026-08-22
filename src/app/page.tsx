import { Badge } from "@mantine/core";

import { BeatFlightCommands } from "@/components/beat-flight-commands";
import { BeatFlightGame } from "@/components/beat-flight-game";

export default function Home() {
  return (
    <main className="home-shell flex items-center justify-center px-5">
      <section className="home-layout flex w-full max-w-5xl flex-col items-center gap-7 lg:flex-row lg:justify-center lg:gap-14">
        <div className="max-w-md text-center lg:text-left">
          <Badge color="grape" radius="xl" size="lg" variant="light">
            Four worlds · one pulse
          </Badge>
          <h1 className="game-title mt-5">Beat Flight</h1>
          <p className="mt-5 text-base leading-7 text-slate-700 sm:text-lg">
            Beat Flight is a web-based rhythm game that builds on the one-button
            flight concepts popularized by games like Flappy Bird, then gives
            players a new way to experience their own music. Every track shapes
            the timing, visuals, and challenge of each run.
          </p>
          <BeatFlightCommands />
        </div>

        <BeatFlightGame />
      </section>
    </main>
  );
}
