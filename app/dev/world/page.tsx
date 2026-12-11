import Preview from "./Preview";
import { Suspense } from "react";

export default function Page() {
  return <Suspense fallback={null}><Preview/></Suspense>;
}
