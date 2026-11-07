import Link from "next/link";
export default function NotFound() {
  return (
    <main className="error-page">
      <h1>This page wandered off.</h1>
      <p>Your expenses are still where you left them.</p>
      <Link className="button" href="/">
        Back to Splitzy
      </Link>
    </main>
  );
}
