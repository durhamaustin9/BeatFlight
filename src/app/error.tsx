"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-10">
      <section className="release-message" aria-labelledby="error-title">
        <p className="release-message-kicker">Beat Flight</p>
        <h1 id="error-title">Something dimmed the lights.</h1>
        <p>
          The game hit an unexpected problem. Your best score remains stored in
          this browser.
        </p>
        <button className="game-tool-button game-tool-button-primary" onClick={reset} type="button">
          Try again
        </button>
      </section>
    </main>
  );
}
