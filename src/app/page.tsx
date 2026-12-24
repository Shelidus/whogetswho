import { ArrowRight, Gift, ShieldCheck, Users } from 'lucide-react';
import Link from 'next/link';

export default function HomePage() {
  return (
    <div className="app-page home-page">
      <header className="app-header">
        <div className="app-header-inner">
          <Link className="app-brand" href="/" aria-label="MerryMeet home">
            <span className="app-brand-mark" aria-hidden="true">
              <Gift size={20} strokeWidth={2.2} />
            </span>
            <span className="app-brand-name">
              Merry<span>Meet</span>
            </span>
          </Link>
          <div className="app-header-right">
            <Link className="app-header-link" href="/sign-in">
              Sign in
            </Link>
            <Link className="app-button app-button-primary app-button-sm" href="/create">
              Create a celebration
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="app-main home-main">
        <section className="home-hero">
          <span className="app-kicker">Secret Santa Planner</span>
          <h1>Secret Santa Planner</h1>
          <p className="home-lead">
            Organise gift exchanges, keep exclusions fair, and run a private draw without ever
            exposing who drew whom.
          </p>
          <div className="home-actions">
            <Link className="app-button app-button-primary" href="/create">
              Create a celebration <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link className="app-button app-button-secondary" href="/sign-in">
              Sign in to your dashboard
            </Link>
          </div>
        </section>

        <section className="home-feature-grid" aria-label="How MerryMeet works">
          <article className="home-feature-card">
            <span className="home-feature-icon" aria-hidden="true">
              <Users size={20} />
            </span>
            <h2>Bring everyone together</h2>
            <p>
              Add participants, share private invitation links, and manage your group from one
              console.
            </p>
          </article>
          <article className="home-feature-card">
            <span className="home-feature-icon" aria-hidden="true">
              <ShieldCheck size={20} />
            </span>
            <h2>Keep the draw private</h2>
            <p>
              Set fair exclusions and run a draw where organiser screens never show secret
              assignments.
            </p>
          </article>
          <article className="home-feature-card">
            <span className="home-feature-icon" aria-hidden="true">
              <Gift size={20} />
            </span>
            <h2>Share the invitation</h2>
            <p>
              Rotate a link or email it directly. Old links stop working the moment a new one is
              issued.
            </p>
          </article>
        </section>
      </main>
    </div>
  );
}
