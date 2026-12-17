import type { ReactNode } from "react";
import BrandLink from "./BrandLink";

export default function PublicMasthead({ children }: { children?: ReactNode }) {
  return <header className="public-masthead">
    <div className="public-frame public-masthead-inner">
      <BrandLink />
      {children}
    </div>
  </header>;
}
