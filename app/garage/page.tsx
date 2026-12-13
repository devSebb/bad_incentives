import type { Metadata } from "next";
import { Suspense } from "react";
import Garage from "../../components/garage/Garage";
import Sheet from "../../components/garage/bay/Sheet";

const title = "Robot Garage — Goal Diggers";
const description = "Inspect both fleets, try on liveries and check the service records and medals earned in this browser.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, url: "/garage", type: "website" },
};

export default function GaragePage() {
  return (
    <Suspense fallback={<Sheet />}>
      <Garage />
    </Suspense>
  );
}
