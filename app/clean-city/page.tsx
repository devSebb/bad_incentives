import type { Metadata } from "next";
import CityClient from "../../components/worlds/clean-city/CityClient";

export const metadata: Metadata = {
  title: "Clean City — Goal Diggers",
  description: "Pay sweepers to clear their street and the litter turns up on the next one. Set their incentives, never their orders.",
  openGraph: {
    title: "Clean City — Goal Diggers",
    description: "Pay sweepers to clear their street and the litter turns up on the next one. Keep a whole city clean for one shift, by incentive, not by order.",
    url: "/clean-city",
    type: "website",
  },
};

export default function CleanCityPage() {
  return <CityClient />;
}
