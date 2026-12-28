import React from 'react';

/** Shown when a page's own file can't be fetched, also not after loading the site again. */
export default function Missing() {
  return (
    <main className="ws">
      <div className="route-loading" role="alert">
        This page can’t be loaded right now.
        <button type="button" className="ws-ghost" onClick={() => window.location.reload()}>Try again</button>
      </div>
    </main>
  );
}
