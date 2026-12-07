import { Suspense } from "react";
import { ChainApp } from "@/components/chain-app";

export default function Home() {
  // The app reads the URL and this browser's key, so it renders on the client.
  return (
    <Suspense fallback={<p className="p-4 text-muted-foreground">Loading…</p>}>
      <ChainApp />
    </Suspense>
  );
}
