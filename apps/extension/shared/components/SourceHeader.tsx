import type { ReactNode } from 'react';

/** What the panel is reading, in the same place on every tab of a webpage or a video. */
export function SourceHeader({ origin, title, image, children }: {
  origin: string;
  title: string;
  /** A video's thumbnail; webpages have none. */
  image?: { src: string; onError: () => void };
  /** The status line and anything that belongs with it. */
  children?: ReactNode;
}) {
  return (
    <section className={`source-head${image ? ' has-image' : ''}`}>
      {image && <img className="source-head-image" src={image.src} onError={image.onError} alt="" />}
      <div className="source-head-text">
        <span className="source-head-origin">{origin}</span>
        <h1 dir="auto" title={title}>{title}</h1>
      </div>
      {children}
    </section>
  );
}
