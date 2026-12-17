import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      {/* Opens on the POS after signing in, unless a link asked for another page. */}
      <SignIn fallbackRedirectUrl="/sales" />
    </div>
  );
}
