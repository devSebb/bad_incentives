import type { Metadata } from "next";
import { notFound } from "next/navigation";
import StreetDemo from "../../../components/worlds/clean-city/street/StreetDemo";
import { streetPreviewAllowed } from "../../../components/worlds/clean-city/street/preview";

// A local, unranked experiment: never indexed, never linked from the release routes.
export const metadata: Metadata = {
  title: "Clean City street test — Goal Diggers",
  robots: { index: false, follow: false },
};

/**
 * Opens only on a local build or dev server started with CITY_STREET_PREVIEW=1,
 * and never on Vercel. Anywhere else, including a default build, it is a 404.
 */
export default function CleanCityStreetPage() {
  if (!streetPreviewAllowed(process.env)) notFound();
  return <StreetDemo />;
}
