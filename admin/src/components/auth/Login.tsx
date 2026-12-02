import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import {
  collection,
  getDocs,
  query,
  where,
} from "firebase/firestore";

import { cn } from "cn";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

import { isAdminRole } from "@/lib/adminRole";
import { auth, db } from "@/firebase/firebase";
import { validateAdminLoginForm, validateEmail } from "@/utils/validators";
import { ensureEmailVerified } from "../../../../shared/auth/loginVerification.mjs";
import { getLoginErrorMessage } from "../../../../shared/auth/loginErrors.mjs";

// Served from admin/public/images/white-brackground.jpg
const BACKGROUND_IMAGE = "/images/white-brackground.jpg";

type LoginFormProps = React.ComponentProps<"div">;

function LoginForm({ className, ...props }: LoginFormProps) {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [unauthorizedOpen, setUnauthorizedOpen] = useState(false);
  const emailValidationError =
    emailTouched || submitted ? validateEmail(email) : "";
  const passwordValidationError =
    passwordTouched || submitted
      ? password
        ? ""
        : "Password is required."
      : "";

  const handleSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    setError("");
    setSubmitted(true);

    const validationError = validateAdminLoginForm({
      email,
      password,
    });
    if (validationError) {
      return;
    }

    setLoading(true);

    try {
      const userCredential = await signInWithEmailAndPassword(
        auth,
        email.trim().toLowerCase(),
        password
      );

      const user = userCredential.user;

      const employeeSnapshot = await getDocs(
        query(
          collection(db, "adminEmployees"),
          where("uid", "==", user.uid)
        )
      );
      const isAuthorized = employeeSnapshot.docs.some((document) =>
        isAdminRole(document.data().role) &&
        document.data().account_status === "active"
      );

      if (!isAuthorized) {
        try {
          await signOut(auth);
        } catch (signOutError) {
          console.error(
            "Unable to sign out an unauthorized account:",
            signOutError
          );
        }

        setUnauthorizedOpen(true);
        return;
      }

      // Only authorized admin accounts may continue past this point.
      await reload(user);

      const currentUser = auth.currentUser;

      if (!currentUser) {
        setError("Unable to sign in. Please try again.");
        return;
      }

      if (!currentUser.emailVerified) {
        const verification = await ensureEmailVerified(
          user,
          sendEmailVerification,
          () => signOut(auth),
        );
        if (verification.verificationError) {
          console.error(
            "Unable to send admin email verification:",
            verification.verificationError,
          );
        }

        setError(
          verification.verificationSent
            ? "A verification email has been sent. Verify your email, then sign in again."
            : "Your email is not verified, and a verification email could not be sent. Please try again or contact support."
        );

        return;
      }

      // Login successful — go to the dashboard.
      navigate("/", { replace: true });
    } catch (error: unknown) {
      console.error("Login error:", error);

      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error
      ) {
        const errorCode = (error as { code: string }).code;
        setError(
          errorCode === "auth/user-disabled"
            ? "This account has been disabled."
            : getLoginErrorMessage(
                errorCode,
                "Unable to sign in. Please check your credentials and try again.",
              )
        );
      } else {
        setError(
          "Unable to sign in. Please try again."
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const glassInput =
    "h-10 border-black/10 bg-white/50 text-neutral-900 placeholder:text-neutral-500 " +
    "dark:bg-white/50 focus-visible:border-neutral-900/40 focus-visible:ring-neutral-900/10";

  return (
    <div
      className={cn(
        "relative flex min-h-screen items-center justify-center overflow-hidden bg-white bg-cover bg-center bg-no-repeat p-6",
        className
      )}
      style={{ backgroundImage: `url("${BACKGROUND_IMAGE}")` }}
      {...props}
    >
      {/* Light wash so the card and text stay readable on any part of the image */}
      <div className="pointer-events-none absolute inset-0 bg-white/20" aria-hidden="true" />

      <div className="relative z-10 w-full max-w-sm">
        <Card
          className={cn(
            "rounded-2xl border border-white/70 bg-white/40 text-neutral-900 ring-0",
            "shadow-[0_8px_32px_rgba(0,0,0,0.12),inset_0_1px_0_rgba(255,255,255,0.9)]",
            "backdrop-blur-xl backdrop-saturate-150"
          )}
        >
          <CardHeader>
            <CardTitle className="text-neutral-900">Admin Login</CardTitle>

            <CardDescription className="text-neutral-600">
              Sign in to access the Espasyo admin dashboard.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleSubmit} noValidate>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="email" className="text-neutral-800">
                    Email
                  </FieldLabel>

                  <Input
                    id="email"
                    type="email"
                    placeholder="admin@example.com"
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      setEmailTouched(true);
                      setError("");
                    }}
                    onBlur={() => setEmailTouched(true)}
                    disabled={loading}
                    autoComplete="email"
                    aria-invalid={Boolean(emailValidationError)}
                    aria-describedby={emailValidationError ? "admin-login-email-error" : undefined}
                    className={`${glassInput} ${!emailValidationError && (emailTouched || submitted) && email.trim()
                      ? "border-emerald-600 focus-visible:border-emerald-600 focus-visible:ring-emerald-600/30"
                      : ""}`}
                  />
                  <FieldDescription id="admin-login-email-error" className="min-h-5 text-red-600">
                    {emailValidationError}
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="password" className="text-neutral-800">
                    Password
                  </FieldLabel>

                  <Input
                    id="password"
                    type="password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setPasswordTouched(true);
                      setError("");
                    }}
                    onBlur={() => setPasswordTouched(true)}
                    disabled={loading}
                    autoComplete="current-password"
                    aria-invalid={Boolean(passwordValidationError)}
                    aria-describedby={passwordValidationError ? "admin-login-password-error" : undefined}
                    className={`${glassInput} ${!passwordValidationError && (passwordTouched || submitted) && password
                      ? "border-emerald-600 focus-visible:border-emerald-600 focus-visible:ring-emerald-600/30"
                      : ""}`}
                  />
                  <FieldDescription id="admin-login-password-error" className="min-h-5 text-red-600">
                    {passwordValidationError}
                  </FieldDescription>
                </Field>

                {error && (
                  <FieldDescription className="text-red-600">
                    {error}
                  </FieldDescription>
                )}

                <Field>
                  <Button
                    type="submit"
                    className="w-full bg-neutral-900 font-semibold text-white shadow-lg shadow-black/20 hover:bg-neutral-800"
                    disabled={loading}
                  >
                    {loading ? "Signing in..." : "Sign in"}
                  </Button>
                </Field>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      </div>

      <AlertDialog
        open={unauthorizedOpen}
        onOpenChange={setUnauthorizedOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Access denied</AlertDialogTitle>
            <AlertDialogDescription>
              This Firebase account is not linked to an active admin employee profile.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default LoginForm;