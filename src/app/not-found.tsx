import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-10">
      <section className="release-message" aria-labelledby="not-found-title">
        <p className="release-message-kicker">404</p>
        <h1 id="not-found-title">This flight path does not exist.</h1>
        <p>The page may have moved, but Beat Flight is waiting at the launch point.</p>
        <Link className="game-tool-button game-tool-button-primary" href="/">
          Return to Beat Flight
        </Link>
      </section>
    </main>
  );
}
