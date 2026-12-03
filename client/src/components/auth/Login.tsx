import { useCallback, useEffect, useRef, useState } from "react";
import {
  confirmPasswordReset,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
  verifyPasswordResetCode,
} from "firebase/auth";
import { useLocation, useNavigate } from "react-router-dom";

import { cn } from "cn";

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
import PasswordField from "@/components/auth/PasswordField";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import { auth } from "@/firebase/firebase";
import {
  resendVerificationEmail,
} from "@/firebase/auth";
import { useAuth } from "@/context/AuthContext";
import { getUserProfileByAuthUid } from "@/firebase/user";
import LoadingScreen from "@/scene/LoadingScreen";
import {
  getPasswordRequirements,
  validateEmail,
  validateLoginForm,
  validatePassword,
} from "@/utils/validators";
import { ensureEmailVerified } from "../../../../shared/auth/loginVerification.mjs";
import { getLoginErrorMessage } from "../../../../shared/auth/loginErrors.mjs";
import LegalModal from "@/components/legal/LegalModal";
import type { LegalDocument } from "@/components/legal/LegalDocumentContent";
import {
  saveLegalAcceptance,
} from "@/services/legalAcceptance";
import { LEGAL_DOCUMENT_VERSIONS } from "../../../../shared/legalDocumentVersions.mjs";
import {
  LEGAL_ACCEPTANCE_UNAVAILABLE_MESSAGE,
  runLegalAcceptanceCheck,
  writeLegalAcceptanceCache,
} from "@/services/legalAcceptanceFlow.mjs";

type LoginMode = "login" | "forgot" | "reset";
type LegalModalPurpose = "reading" | "acceptance";

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const navigate = useNavigate();
  const {
    user: authenticatedUser,
    loading: authLoading,
    verifyAgreement,
  } = useAuth();
  const location = useLocation();
  const locationState = location.state as {
    from?: unknown;
    accessError?: unknown;
  } | null;
  const from = locationState?.from;
  const fromPath = typeof from === "string"
    ? from
    : from && typeof from === "object" && "pathname" in from
      ? `${typeof from.pathname === "string" ? from.pathname : ""}${
          "search" in from && typeof from.search === "string" ? from.search : ""
        }${
          "hash" in from && typeof from.hash === "string" ? from.hash : ""
        }`
      : "";
  const requestedPath = fromPath.startsWith("/") && !fromPath.startsWith("//")
    ? fromPath
    : "/home";
  const initialResetParams = new URLSearchParams(location.search);
  const initialResetMode = initialResetParams.get("mode") === "resetPassword";
  const [mode, setMode] = useState<LoginMode>(() => {
    return initialResetMode ? "reset" : "login";
  });
  const [resetCode, setResetCode] = useState<string | null>(() => {
    return initialResetMode ? initialResetParams.get("oobCode") : null;
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [resetEmailTouched, setResetEmailTouched] = useState(false);
  const [newPasswordTouched, setNewPasswordTouched] = useState(false);
  const [confirmPasswordTouched, setConfirmPasswordTouched] = useState(false);
  const [loginSubmitted, setLoginSubmitted] = useState(false);
  const [resetSubmitted, setResetSubmitted] = useState(false);

  const [error, setError] = useState(
    typeof locationState?.accessError === "string"
      ? locationState.accessError
      : initialResetMode && !initialResetParams.get("oobCode")
        ? "This reset link is invalid or has expired."
        : "",
  );
  const [statusMessage, setStatusMessage] = useState("");
  const [showResendVerification, setShowResendVerification] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [sendingPasswordReset, setSendingPasswordReset] = useState(false);
  const [resetCooldownSeconds, setResetCooldownSeconds] = useState(0);
  const resetCooldownUntil = useRef(0);
  const [resetLoading, setResetLoading] = useState(() => mode === "reset" && Boolean(resetCode));
  const [resetSaving, setResetSaving] = useState(false);
  const [resetLinkInvalid, setResetLinkInvalid] = useState(
    () => mode === "reset" && !resetCode,
  );
  const [loading, setLoading] = useState(false);
  const [showSuspendedDialog, setShowSuspendedDialog] = useState(false);
  const [activeLegalDocument, setActiveLegalDocument] = useState<LegalDocument>("terms");
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalPurpose, setLegalModalPurpose] = useState<LegalModalPurpose>("reading");
  const [termsRead, setTermsRead] = useState(false);
  const [privacyPolicyRead, setPrivacyPolicyRead] = useState(false);
  const [legalProgress, setLegalProgress] = useState(0);
  const [agreedToPolicies, setAgreedToPolicies] = useState(false);
  const [pendingAcceptanceUser, setPendingAcceptanceUser] = useState<User | null>(null);
  const [acceptanceSaveError, setAcceptanceSaveError] = useState("");
  const [savingAcceptance, setSavingAcceptance] = useState(false);
  const [acceptanceNeedsReview, setAcceptanceNeedsReview] = useState(false);
  const emailValidationError =
    emailTouched || loginSubmitted ? validateEmail(email) : "";
  const loginPasswordValidationError =
    passwordTouched || loginSubmitted
      ? password
        ? ""
        : "Password is required."
      : "";
  const resetEmailValidationError =
    resetEmailTouched ? validateEmail(resetEmail) : "";
  const newPasswordValidationError =
    newPasswordTouched || resetSubmitted ? validatePassword(newPassword) : "";
  const confirmPasswordValidationError =
    confirmPasswordTouched || resetSubmitted
      ? !confirmNewPassword
        ? "Please confirm your password."
        : confirmNewPassword !== newPassword
          ? "Passwords do not match."
          : ""
      : "";
  const newPasswordRequirements = getPasswordRequirements(newPassword);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef<Record<LegalDocument, number>>({
    terms: 0,
    privacy: 0,
    "project-participation": 0,
    "project-adjustment": 0,
  });
  const acceptanceChoice = useRef({ email: "" });
  const acceptanceSaveInFlight = useRef(false);
  const authenticationInFlight = useRef(false);
  const canSubmit = !loading && !resendingVerification && !pendingAcceptanceUser;

  useEffect(() => {
    if (mode !== "reset") return;
    let cancelled = false;
    if (!resetCode) return;
    void verifyPasswordResetCode(auth, resetCode)
      .then(verifiedEmail => {
        if (!cancelled) {
          setResetEmail(verifiedEmail);
          setResetLinkInvalid(false);
          setError("");
        }
      })
      .catch(error => {
        if (cancelled) return;
        const code = typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;
        if (code === "auth/expired-action-code" || code === "auth/invalid-action-code") {
          setResetLinkInvalid(true);
          setError("This reset link is invalid or has expired.");
        } else {
          console.error("Unable to verify the password reset link:", error);
          setError("Unable to verify this reset link. Please try again.");
        }
      })
      .finally(() => {
        if (!cancelled) setResetLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mode, resetCode]);

  useEffect(() => {
    if (mode !== "forgot" || resetCooldownSeconds <= 0) return;
    const timeout = window.setTimeout(() => {
      const remaining = Math.max(
        0,
        Math.ceil((resetCooldownUntil.current - Date.now()) / 1000),
      );
      setResetCooldownSeconds(remaining);
    }, 1000);
    return () => window.clearTimeout(timeout);
  }, [mode, resetCooldownSeconds]);

  function openLegalDocument(
    document: LegalDocument,
    purpose: LegalModalPurpose = "reading",
  ) {
    if (scrollAreaRef.current) {
      scrollPositions.current[activeLegalDocument] = scrollAreaRef.current.scrollTop;
    }
    setActiveLegalDocument(document);
    setLegalModalPurpose(purpose);
    setLegalModalOpen(true);
  }

  function switchLegalDocument(document: LegalDocument) {
    if (scrollAreaRef.current) {
      scrollPositions.current[activeLegalDocument] = scrollAreaRef.current.scrollTop;
    }
    setActiveLegalDocument(document);
  }

  useEffect(() => {
    if (!legalModalOpen) return;
    const scrollArea = scrollAreaRef.current;
    const content = contentRef.current;
    if (!scrollArea || !content) return;

    scrollArea.scrollTop = scrollPositions.current[activeLegalDocument];
    const markDocumentReadAtEnd = () => {
      scrollPositions.current[activeLegalDocument] = scrollArea.scrollTop;
      const maxScroll = scrollArea.scrollHeight - scrollArea.clientHeight;
      setLegalProgress(maxScroll <= 0 ? 1 : scrollArea.scrollTop / maxScroll);
      if (scrollArea.scrollTop + scrollArea.clientHeight >= scrollArea.scrollHeight - 4) {
        if (activeLegalDocument === "terms") {
          setTermsRead(true);
        } else {
          setPrivacyPolicyRead(true);
        }
      }
    };

    scrollArea.addEventListener("scroll", markDocumentReadAtEnd, { passive: true });
    const resizeObserver = new ResizeObserver(markDocumentReadAtEnd);
    resizeObserver.observe(scrollArea);
    resizeObserver.observe(content);
    markDocumentReadAtEnd();
    return () => {
      scrollArea.removeEventListener("scroll", markDocumentReadAtEnd);
      resizeObserver.disconnect();
    };
  }, [activeLegalDocument, legalModalOpen]);

  const continueToRequestedPath = useCallback(() => {
    setTermsRead(true);
    setPrivacyPolicyRead(true);
    setAgreedToPolicies(true);
    const acceptedEmail = auth.currentUser?.email?.trim().toLowerCase();
    if (acceptedEmail) {
      try {
        writeLegalAcceptanceCache(
          window.localStorage,
          acceptedEmail,
          LEGAL_DOCUMENT_VERSIONS,
        );
      } catch (error) {
        console.warn("Unable to cache legal acceptance:", error);
      }
    }
    acceptanceChoice.current.email = acceptedEmail ?? "";
    setPendingAcceptanceUser(null);
    setAcceptanceNeedsReview(false);
    setAcceptanceSaveError("");
    navigate(requestedPath, { replace: true });
    return true;
  }, [navigate, requestedPath]);

  const checkAuthenticatedClient = useCallback(async (
    user: User,
    isCancelled: () => boolean = () => false,
  ): Promise<boolean> => {
    try {
      await reload(user);
    } catch (reloadError) {
      if (auth.currentUser?.uid === user.uid) await signOut(auth);
      if (!isCancelled()) {
        console.error("Unable to refresh client authentication:", reloadError);
        setError("We could not verify your account. Please sign in again.");
      }
      return false;
    }
    if (isCancelled() || auth.currentUser?.uid !== user.uid) return false;

    if (!user.emailVerified) {
      const verification = await ensureEmailVerified(
        user,
        sendEmailVerification,
        () => auth.currentUser?.uid === user.uid
          ? signOut(auth)
          : Promise.resolve(),
      );
      if (verification.verificationError) {
        console.error(
          "Unable to send client email verification:",
          verification.verificationError,
        );
      }
      if (!isCancelled()) {
        setShowResendVerification(true);
        const verificationCode =
          typeof verification.verificationError === "object" &&
            verification.verificationError !== null &&
            "code" in verification.verificationError &&
            typeof verification.verificationError.code === "string"
            ? verification.verificationError.code
            : undefined;
        setError(verification.verificationSent
          ? `A verification email has been sent to ${user.email ?? "your email"}. Verify it, then sign in again.`
          : verificationCode === "auth/too-many-requests"
            ? "Too many verification emails were requested. Please wait before trying again."
            : "Your email is not verified, and a verification email could not be sent. Try again later or contact support.");
      }
      return false;
    }

    let profile: Awaited<ReturnType<typeof getUserProfileByAuthUid>>;
    try {
      profile = await getUserProfileByAuthUid(user.uid);
    } catch (profileError) {
      if (auth.currentUser?.uid === user.uid) await signOut(auth);
      if (!isCancelled()) {
        console.error("Unable to load the client profile:", profileError);
        setError("We could not verify your client profile. Please sign in again or contact support.");
      }
      return false;
    }
    if (isCancelled() || auth.currentUser?.uid !== user.uid) return false;
    const profileIsActive = profile?.isActive === true ||
      (profile?.isActive === undefined && profile?.account_status === "active");
    if (!profile || !profileIsActive) {
      if (auth.currentUser?.uid === user.uid) {
        await signOut(auth);
      }
      if (!isCancelled()) {
        setError(
          "We could not find an active client profile linked to this login. Contact support for help.",
        );
      }
      return false;
    }

    const outcome = await runLegalAcceptanceCheck(
      () => verifyAgreement(user),
      {
        onAccepted: () => {
          if (isCancelled() || auth.currentUser?.uid !== user.uid) return;
          continueToRequestedPath();
        },
        onNotAccepted: () => {
          if (isCancelled() || auth.currentUser?.uid !== user.uid) return;
          setPendingAcceptanceUser(user);
          setAcceptanceNeedsReview(true);
          setAcceptanceSaveError("");
          setActiveLegalDocument("terms");
          setLegalModalPurpose("acceptance");
          setLegalModalOpen(true);
        },
        onUnavailable: verificationError => {
          if (isCancelled() || auth.currentUser?.uid !== user.uid) return;
          console.error("Unable to verify client agreement acceptance:", verificationError);
          setPendingAcceptanceUser(user);
          setAcceptanceNeedsReview(false);
          setAcceptanceSaveError(LEGAL_ACCEPTANCE_UNAVAILABLE_MESSAGE);
        },
        onUnauthorized: async verificationError => {
          if (isCancelled() || auth.currentUser?.uid !== user.uid) return;
          console.error("Unable to verify client agreement acceptance:", verificationError);
          await signOut(auth);
          setPendingAcceptanceUser(null);
          setAcceptanceNeedsReview(false);
          setError("We could not verify your agreement. Please sign in again and retry.");
        },
      },
    );
    return outcome.status === "accepted" &&
      !isCancelled() &&
      auth.currentUser?.uid === user.uid;
  }, [continueToRequestedPath, verifyAgreement]);

  useEffect(() => {
    if (authLoading || !authenticatedUser || authenticationInFlight.current) return;

    let cancelled = false;
    void checkAuthenticatedClient(authenticatedUser, () => cancelled).catch(error => {
      console.error("Unable to verify the signed-in client account:", error);
      if (!cancelled) {
        setError("We could not verify your account. Please retry.");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [authenticatedUser, authLoading, checkAuthenticatedClient]);

  async function retryAcceptanceSave() {
    if (!pendingAcceptanceUser || acceptanceSaveInFlight.current) return;
    acceptanceSaveInFlight.current = true;
    setSavingAcceptance(true);
    setAcceptanceSaveError("");
    try {
      let accepted = await verifyAgreement(pendingAcceptanceUser, true);
      if (auth.currentUser?.uid !== pendingAcceptanceUser.uid) {
        throw new Error("Your session changed. Please sign in again.");
      }

      if (!accepted) {
        if (!termsRead || !privacyPolicyRead || !agreedToPolicies) {
          setAcceptanceNeedsReview(true);
          return;
        }
        await saveLegalAcceptance(pendingAcceptanceUser);
        accepted = await verifyAgreement(pendingAcceptanceUser, true);
      }
      if (!accepted) {
        throw new Error("We could not verify your agreement. Please retry.");
      }
      continueToRequestedPath();
    } catch (saveError) {
      console.error("Unable to save client agreement acceptance:", saveError);
      setAcceptanceSaveError(
        saveError instanceof Error
          ? saveError.message
          : "We could not save your agreement. Please retry.",
      );
    } finally {
      setSavingAcceptance(false);
      acceptanceSaveInFlight.current = false;
    }
  }

  async function retryAgreementVerification() {
    if (!pendingAcceptanceUser || acceptanceSaveInFlight.current) return;
    acceptanceSaveInFlight.current = true;
    setSavingAcceptance(true);
    setAcceptanceSaveError("");
    const user = pendingAcceptanceUser;

    try {
      await runLegalAcceptanceCheck(
        () => verifyAgreement(user, true),
        {
          onAccepted: () => {
            if (auth.currentUser?.uid === user.uid) continueToRequestedPath();
          },
          onNotAccepted: () => {
            if (auth.currentUser?.uid !== user.uid) return;
            setAcceptanceNeedsReview(true);
            setAcceptanceSaveError("");
            setActiveLegalDocument("terms");
            setLegalModalPurpose("acceptance");
            setLegalModalOpen(true);
          },
          onUnavailable: verificationError => {
            if (auth.currentUser?.uid !== user.uid) return;
            console.error("Unable to verify client agreement acceptance:", verificationError);
            setAcceptanceSaveError(LEGAL_ACCEPTANCE_UNAVAILABLE_MESSAGE);
          },
          onUnauthorized: async verificationError => {
            if (auth.currentUser?.uid !== user.uid) return;
            console.error("Unable to verify client agreement acceptance:", verificationError);
            await signOut(auth);
            setPendingAcceptanceUser(null);
            setAcceptanceNeedsReview(false);
            setError("We could not verify your agreement. Please sign in again and retry.");
          },
        },
      );
    } catch (verificationError) {
      console.error("Unable to retry client agreement verification:", verificationError);
      setAcceptanceSaveError(
        verificationError instanceof Error
          ? verificationError.message
          : "We could not verify your agreement. Please retry.",
      );
    } finally {
      setSavingAcceptance(false);
      acceptanceSaveInFlight.current = false;
    }
  }

  async function signOutPendingAcceptance() {
    try {
      await signOut(auth);
      setPendingAcceptanceUser(null);
      setAcceptanceNeedsReview(false);
      setAcceptanceSaveError("");
      setError("");
    } catch (signOutError) {
      console.error("Unable to sign out after agreement verification:", signOutError);
      setAcceptanceSaveError("Unable to sign out. Please try again.");
    }
  }

  async function handleResendVerification() {
    if (resendingVerification || !email.trim() || !password) {
      setError("Enter your email and password to resend the verification email.");
      return;
    }

    setResendingVerification(true);
    setError("");
    setStatusMessage("");
    try {
      const alreadyVerified = await resendVerificationEmail(email, password);
      setShowResendVerification(!alreadyVerified);
      setStatusMessage(alreadyVerified
        ? "Your email is already verified. You can sign in now."
        : `A verification email has been sent to ${email.trim()}.`);
    } catch (resendError) {
      console.error("Unable to resend the client verification email:", resendError);
      const errorCode = typeof resendError === "object" && resendError !== null &&
          "code" in resendError && typeof resendError.code === "string"
        ? resendError.code
        : undefined;
      setError(errorCode === "auth/too-many-requests"
        ? "Too many verification attempts. Please wait a while before trying again."
        : getLoginErrorMessage(errorCode, "Unable to resend the verification email. Please try again."));
      setShowResendVerification(true);
    } finally {
      setResendingVerification(false);
    }
  }

  function showForgotPassword() {
    setResetEmail(email);
    setMode("forgot");
    setError("");
    setStatusMessage("");
  }

  function returnToLogin() {
    setMode("login");
    setError("");
    setStatusMessage("");
  }

  async function handleForgotPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sendingPasswordReset || resetCooldownSeconds > 0) return;
    setResetEmailTouched(true);
    const emailError = validateEmail(resetEmail);
    if (emailError) {
      return;
    }

    setSendingPasswordReset(true);
    setError("");
    setStatusMessage("");
    try {
      await sendPasswordResetEmail(auth, resetEmail.trim().toLowerCase(), {
        url: new URL(location.pathname, window.location.origin).toString(),
        handleCodeInApp: true,
      });
      setStatusMessage("If an account exists for that email, a password reset email has been sent.");
    } catch (resetError) {
      console.error("Unable to send a password reset email:", resetError);
      const errorCode = typeof resetError === "object" && resetError !== null &&
          "code" in resetError && typeof resetError.code === "string"
        ? resetError.code
        : undefined;
      if (errorCode === "auth/too-many-requests") {
        setError("Too many reset emails were requested. Please wait before trying again.");
      } else if (errorCode === "auth/network-request-failed") {
        setError("Network error. Please check your connection and try again.");
      } else {
        setStatusMessage("If an account exists for that email, a password reset email has been sent.");
      }
    } finally {
      setSendingPasswordReset(false);
      resetCooldownUntil.current = Date.now() + 30_000;
      setResetCooldownSeconds(30);
    }
  }

  async function handleResetPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setStatusMessage("");
    setResetSubmitted(true);
    setNewPasswordTouched(true);
    setConfirmPasswordTouched(true);
    const passwordError = validatePassword(newPassword);
    if (passwordError) {
      return;
    }
    if (newPassword !== confirmNewPassword) {
      return;
    }
    if (!resetCode) {
      setResetLinkInvalid(true);
      setError("This reset link is invalid or has expired.");
      return;
    }

    setResetSaving(true);
    try {
      await confirmPasswordReset(auth, resetCode, newPassword);
      window.history.replaceState(
        window.history.state,
        document.title,
        window.location.pathname,
      );
      setResetCode(null);
      setMode("login");
      setEmail(resetEmail);
      setPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setResetLinkInvalid(false);
      setStatusMessage("Password updated. You can now log in.");
    } catch (resetError) {
      console.error("Unable to update the client password:", resetError);
      const errorCode = typeof resetError === "object" && resetError !== null &&
          "code" in resetError && typeof resetError.code === "string"
        ? resetError.code
        : undefined;
      if (errorCode === "auth/expired-action-code" || errorCode === "auth/invalid-action-code") {
        setResetLinkInvalid(true);
        setError("This reset link is invalid or has expired.");
      } else if (errorCode === "auth/weak-password") {
        setError("Your password must be at least 8 characters.");
      } else if (errorCode === "auth/network-request-failed") {
        setError("Network error. Please check your connection and try again.");
      } else {
        setError(getLoginErrorMessage(errorCode, "Unable to update your password. Please try again."));
      }
    } finally {
      setResetSaving(false);
    }
  }

  async function handleLogin() {
    if (authenticationInFlight.current || !canSubmit) return;

    const validationError = validateLoginForm({
      email,
      password,
    });
    if (validationError) {
      setLegalModalOpen(false);
      setError(validationError);
      return;
    }

    setLegalModalOpen(false);
    setError("");
    setStatusMessage("");
    setShowResendVerification(false);
    setLoading(true);
    authenticationInFlight.current = true;

    let navigatingToHome = false;
    try {
      const userCredential = await signInWithEmailAndPassword(
        auth,
        email.trim().toLowerCase(),
        password
      );

      navigatingToHome = await checkAuthenticatedClient(userCredential.user);
    } catch (error: unknown) {
      console.error("Login error:", error);
      const errorCode = typeof error === "object" && error !== null &&
          "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
      if (errorCode === "auth/user-disabled") {
        setShowSuspendedDialog(true);
      } else {
        setError(getLoginErrorMessage(errorCode));
      }
    } finally {
      if (!navigatingToHome) {
        setLoading(false);
        authenticationInFlight.current = false;
      }
    }
  }

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (authenticationInFlight.current || !canSubmit) return;
    setLoginSubmitted(true);
    setEmailTouched(true);
    setPasswordTouched(true);

    const validationError = validateLoginForm({ email, password });
    if (validationError) {
      return;
    }

    setError("");
    setStatusMessage("");
    setShowResendVerification(false);
    void handleLogin();
  };

  if (loading) {
    return (
      <div className="fixed inset-0 z-[100]">
        <LoadingScreen label="Signing in" />
      </div>
    );
  }

  return (
    <div
      className={cn("flex flex-col gap-6", className)}
      {...props}
    >
      <Card>
        <CardHeader className="text-center">
          <CardTitle className="text-xl">
            {mode === "login"
              ? "Welcome back"
              : mode === "forgot"
                ? "Forgot password"
                : "Reset your password"}
          </CardTitle>
          <CardDescription>
            {mode === "login"
              ? "Sign in with your email and password."
              : mode === "forgot"
                ? "Enter your email and we’ll send you a password reset link."
                : resetEmail
                  ? `Resetting password for ${resetEmail}`
                  : "Verifying your password reset link."}
          </CardDescription>
        </CardHeader>

        <CardContent>
          {mode === "login" && (
            <form onSubmit={handleSubmit} noValidate>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="email">Email</FieldLabel>
                  <Input
                    id="email"
                    type="email"
                    placeholder="m@example.com"
                    value={email}
                    onChange={event => {
                      const nextEmail = event.target.value;
                      setEmail(nextEmail);
                      setEmailTouched(true);
                      setStatusMessage("");
                      setShowResendVerification(false);
                      if (nextEmail.trim().toLowerCase() !== acceptanceChoice.current.email) {
                        setAgreedToPolicies(false);
                      }
                      setError("");
                    }}
                    onBlur={() => setEmailTouched(true)}
                    autoComplete="email"
                    required
                    aria-invalid={Boolean(emailValidationError)}
                    aria-describedby={emailValidationError ? "login-email-error" : undefined}
                    className={!emailValidationError && (emailTouched || loginSubmitted) && email.trim()
                      ? "border-emerald-600 focus-visible:border-emerald-600 focus-visible:ring-emerald-600/30"
                      : ""}
                  />
                  <FieldDescription id="login-email-error" className="min-h-5 text-destructive">
                    {emailValidationError}
                  </FieldDescription>
                </Field>

                <Field>
                  <div className="flex items-center">
                    <FieldLabel htmlFor="password">Password</FieldLabel>
                    <Button
                      type="button"
                      variant="link"
                      className="ml-auto h-auto px-0 py-0 text-xs"
                      disabled={loading}
                      onClick={showForgotPassword}
                    >
                      Forgot password?
                    </Button>
                  </div>
                  <Input
                    id="password"
                    type="password"
                    value={password}
                    onChange={event => {
                      setPassword(event.target.value);
                      setPasswordTouched(true);
                      setError("");
                      setStatusMessage("");
                    }}
                    onBlur={() => setPasswordTouched(true)}
                    autoComplete="current-password"
                    required
                    aria-invalid={Boolean(loginPasswordValidationError)}
                    aria-describedby={loginPasswordValidationError ? "login-password-error" : undefined}
                    className={!loginPasswordValidationError && (passwordTouched || loginSubmitted) && password
                      ? "border-emerald-600 focus-visible:border-emerald-600 focus-visible:ring-emerald-600/30"
                      : ""}
                  />
                  <FieldDescription id="login-password-error" className="min-h-5 text-destructive">
                    {loginPasswordValidationError}
                  </FieldDescription>
                </Field>

                {error && <FieldDescription className="text-destructive">{error}</FieldDescription>}
                {statusMessage && <FieldDescription role="status">{statusMessage}</FieldDescription>}
                {showResendVerification && (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={resendingVerification || loading}
                    onClick={() => void handleResendVerification()}
                  >
                    {resendingVerification ? "Sending verification email..." : "Resend verification email"}
                  </Button>
                )}
                <Button type="submit" className="w-full" disabled={!canSubmit}>
                  {loading ? "Signing in..." : "Login"}
                </Button>
              </FieldGroup>
            </form>
          )}

          {mode === "forgot" && (
            <form onSubmit={handleForgotPassword} noValidate>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="reset-email">Email</FieldLabel>
                  <Input
                    id="reset-email"
                    type="email"
                    value={resetEmail}
                    onChange={event => {
                      setResetEmail(event.target.value);
                      setResetEmailTouched(true);
                      setError("");
                      setStatusMessage("");
                    }}
                    onBlur={() => setResetEmailTouched(true)}
                    autoComplete="email"
                    required
                    aria-invalid={Boolean(resetEmailValidationError)}
                    aria-describedby={resetEmailValidationError ? "reset-email-error" : undefined}
                    className={!resetEmailValidationError && resetEmailTouched && resetEmail.trim()
                      ? "border-emerald-600 focus-visible:border-emerald-600 focus-visible:ring-emerald-600/30"
                      : ""}
                  />
                  <FieldDescription id="reset-email-error" className="min-h-5 text-destructive">
                    {resetEmailValidationError}
                  </FieldDescription>
                </Field>
                {error && <FieldDescription className="text-destructive" role="alert">{error}</FieldDescription>}
                {statusMessage && <FieldDescription role="status">{statusMessage}</FieldDescription>}
                <Button
                  type="submit"
                  className="w-full"
                  disabled={sendingPasswordReset || resetCooldownSeconds > 0}
                >
                  {sendingPasswordReset
                    ? "Sending..."
                    : resetCooldownSeconds > 0
                      ? `Resend in ${resetCooldownSeconds}s`
                      : "Send reset link"}
                </Button>
                <Button type="button" variant="link" className="w-full" onClick={returnToLogin}>
                  Back to login
                </Button>
              </FieldGroup>
            </form>
          )}

          {mode === "reset" && (
            <form onSubmit={handleResetPassword} noValidate>
              <FieldGroup>
                {resetLoading ? (
                  <FieldDescription role="status">Verifying reset link...</FieldDescription>
                ) : resetLinkInvalid ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={() => {
                      setResetEmail(email);
                      setMode("forgot");
                      setError("");
                    }}
                  >
                    Request a new reset link
                  </Button>
                ) : (
                  <>
                    <FieldDescription>Resetting password for {resetEmail}</FieldDescription>
                    <PasswordField
                      id="reset-new-password"
                      label="New password"
                      value={newPassword}
                      onChange={value => {
                        setNewPassword(value);
                        setNewPasswordTouched(true);
                        setError("");
                      }}
                      onBlur={() => setNewPasswordTouched(true)}
                      autoComplete="new-password"
                      minLength={8}
                      ariaInvalid={Boolean(newPasswordValidationError)}
                      ariaDescribedBy={newPasswordTouched || resetSubmitted
                        ? "reset-password-requirements reset-password-error"
                        : undefined}
                      inputClassName={!newPasswordValidationError && (newPasswordTouched || resetSubmitted) && newPassword
                        ? "border-emerald-600 focus-visible:border-emerald-600 focus-visible:ring-emerald-600/30"
                        : ""}
                      description={(newPasswordTouched || resetSubmitted) ? (
                        <>
                          <ul id="reset-password-requirements" className="space-y-1 text-xs" aria-live="polite">
                            {newPasswordRequirements.map(requirement => (
                              <li
                                key={requirement.id}
                                className={requirement.satisfied ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}
                              >
                                <span aria-hidden="true">{requirement.satisfied ? "✓" : "○"} </span>
                                {requirement.label}
                              </li>
                            ))}
                          </ul>
                          <p id="reset-password-error" className="min-h-5 text-xs text-destructive" aria-live="polite">
                            {newPasswordValidationError}
                          </p>
                        </>
                      ) : undefined}
                    />
                    <PasswordField
                      id="reset-confirm-password"
                      label="Confirm password"
                      value={confirmNewPassword}
                      onChange={value => {
                        setConfirmNewPassword(value);
                        setConfirmPasswordTouched(true);
                        setError("");
                      }}
                      onBlur={() => setConfirmPasswordTouched(true)}
                      autoComplete="new-password"
                      minLength={8}
                      ariaInvalid={Boolean(confirmPasswordValidationError)}
                      ariaDescribedBy={confirmPasswordValidationError ? "reset-confirm-password-error" : undefined}
                      inputClassName={!confirmPasswordValidationError && confirmPasswordTouched && confirmNewPassword
                        ? "border-emerald-600 focus-visible:border-emerald-600 focus-visible:ring-emerald-600/30"
                        : ""}
                      description={confirmPasswordTouched || resetSubmitted ? (
                        <p id="reset-confirm-password-error" className="min-h-5 text-xs text-destructive" aria-live="polite">
                          {confirmPasswordValidationError}
                        </p>
                      ) : undefined}
                    />
                    <Button type="submit" className="w-full" disabled={resetSaving}>
                      {resetSaving ? "Updating password..." : "Update password"}
                    </Button>
                  </>
                )}
                {error && <FieldDescription className="text-destructive" role="alert">{error}</FieldDescription>}
              </FieldGroup>
            </form>
          )}
        </CardContent>
      </Card>

      {mode === "login" && !pendingAcceptanceUser && (
        <p className="px-6 text-center text-sm text-muted-foreground">
          Review our{" "}
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={() => openLegalDocument("terms")}
          >
            Terms of Service
          </button>
          {" and "}
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={() => openLegalDocument("privacy")}
          >
            Privacy Policy
          </button>
          .
        </p>
      )}

      {pendingAcceptanceUser && (
        <div className="space-y-3 px-6" role="status">
          {acceptanceNeedsReview ? (
            <>
              <p className="text-sm">
                Read both documents and confirm your agreement to continue.
              </p>
              <FieldDescription>
                <button
                  type="button"
                  className="underline underline-offset-4"
                  onClick={() => openLegalDocument("terms", "acceptance")}
                >
                  Terms of Service
                </button>
                {" and "}
                <button
                  type="button"
                  className="underline underline-offset-4"
                  onClick={() => openLegalDocument("privacy", "acceptance")}
                >
                  Privacy Policy
                </button>
              </FieldDescription>
              <label className={`flex items-start gap-3 text-left text-sm leading-relaxed ${
                termsRead && privacyPolicyRead
                  ? "cursor-pointer"
                  : "cursor-not-allowed opacity-60"
              }`}>
                <input
                  type="checkbox"
                  checked={agreedToPolicies}
                  disabled={!termsRead || !privacyPolicyRead || savingAcceptance}
                  onChange={event => {
                    const checked = event.target.checked;
                    setAgreedToPolicies(checked);
                    acceptanceChoice.current.email = email.trim().toLowerCase();
                  }}
                  className="mt-1 size-4 accent-primary"
                />
                <span>I have read and agree to the Terms of Service and Privacy Policy.</span>
              </label>
            </>
          ) : (
            <p className="text-sm text-destructive">
              Your login succeeded, but we could not verify your agreement. Protected areas remain unavailable until verification succeeds.
            </p>
          )}
          {acceptanceSaveError && (
            <p className="text-sm text-destructive" role="alert">{acceptanceSaveError}</p>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              disabled={savingAcceptance || (
                acceptanceNeedsReview &&
                (!termsRead || !privacyPolicyRead || !agreedToPolicies)
              )}
              onClick={() => void (
                acceptanceNeedsReview
                  ? retryAcceptanceSave()
                  : retryAgreementVerification()
              )}
            >
              {savingAcceptance
                ? "Verifying..."
                : acceptanceNeedsReview
                  ? acceptanceSaveError
                    ? "Retry saving agreement"
                    : "Agree and continue"
                  : "Retry verification"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={savingAcceptance}
              onClick={() => void signOutPendingAcceptance()}
            >
              Sign out
            </Button>
          </div>
        </div>
      )}

      <LegalModal
        open={legalModalOpen}
        documents={["terms", "privacy"]}
        activeDocument={activeLegalDocument}
        onSwitchDocument={switchLegalDocument}
        onClose={() => setLegalModalOpen(false)}
        termsRead={termsRead}
        privacyRead={privacyPolicyRead}
        progress={legalProgress}
        scrollAreaRef={scrollAreaRef}
        contentRef={contentRef}
        agreed={agreedToPolicies}
        onAgreedChange={checked => {
          setAgreedToPolicies(checked);
          acceptanceChoice.current.email = email.trim().toLowerCase();
        }}
        primaryLabel={
          legalModalPurpose === "reading"
            ? "Done"
            : "Agree and continue"
        }
        onPrimary={() => {
          if (legalModalPurpose === "reading") {
            setLegalModalOpen(false);
          } else {
            void retryAcceptanceSave();
          }
        }}
        primaryDisabled={
          legalModalPurpose !== "reading" &&
          (!termsRead || !privacyPolicyRead || !agreedToPolicies || savingAcceptance)
        }
        showAgreement={legalModalPurpose !== "reading"}
        error={acceptanceSaveError}
      />

      <AlertDialog
        open={showSuspendedDialog}
        onOpenChange={setShowSuspendedDialog}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Account suspended</AlertDialogTitle>
            <AlertDialogDescription>
              This account has been suspended by an administrator. Contact
              support if you believe this is a mistake.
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