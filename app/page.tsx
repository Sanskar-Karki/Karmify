import { redirect } from "next/navigation";

// The app has no public landing page: it opens on the POS, which routes
// signed-out visitors to sign-in on its own.
export default function Home() {
  redirect("/sales");
}
