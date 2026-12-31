import { redirect } from "next/navigation";

// Root has no content of its own: post-login landing is the dashboard, and the
// dashboard sends unauthenticated visitors to /login.
export default function Home() {
  redirect("/dashboard");
}
