import type { Metadata } from "next";
import Account from "../../components/account/Account";

const title = "Player Account — Goal Diggers";
const description = "An optional account for your private shift log, medals and saved robot looks. Both worlds play without one.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, url: "/account", type: "website" },
};

/** A static shell. Who is signed in is only ever asked by the browser, so nothing private is prerendered or cached. */
export default function AccountRoute() {
  return <Account />;
}
