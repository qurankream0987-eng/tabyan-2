import { memo, type ReactNode } from "react";

/** The paper's place and shadow; its printed border is drawn by MushafPage. Height follows the paper (short pages stay short). */
function MushafPageFrame({ width, mode, children }: {
  width: number;
  /** Full printed-page height; the paper inside may be shorter (short-page composition). */
  height: number;
  mode: "aspect" | "fill";
  children: ReactNode;
}) {
  return (
    <article className="tby-page-frame" data-frame={mode} style={{ width }}>
      {children}
    </article>
  );
}

export default memo(MushafPageFrame);
