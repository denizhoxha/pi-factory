import type { ReactNode } from 'react';

/** The frame of every page: one main region with one heading. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  );
}
