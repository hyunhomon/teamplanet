import { Link } from "@tanstack/react-router";

export default function BrandLink() {
  return <Link to="/" className="brand-lockup" aria-label="TeamPlanet 홈">
    <img src="/teamplanet-wordmark.svg" alt="" width="257" height="40" />
  </Link>;
}
