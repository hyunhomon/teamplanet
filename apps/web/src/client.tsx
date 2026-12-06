import { StartClient } from "@tanstack/react-start/client";
import { startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

startTransition(() => {
  // Existing controllers dispose in effect cleanup, including clearing student link tokens.
  hydrateRoot(document, <StartClient />);
});
