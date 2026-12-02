import {
  onAuthStateChanged,
  reload,
  signOut,
  type User,
} from "firebase/auth";

import {
  collection,
  getDocsFromServer,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import { auth, db } from "@/firebase/firebase";
import { isAdminRole, type AdminRole } from "@/lib/adminRole";

interface AuthContextType {
  user: User | null;
  role: AdminRole | null;
  loading: boolean;
}

const AuthContext = createContext<
  AuthContextType | undefined
>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({
  children,
}: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<AdminRole | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let authStateVersion = 0;
    let unsubscribeEmployee: (() => void) | null = null;

    const unsubscribe = onAuthStateChanged(
      auth,
      async (firebaseUser) => {
        const currentVersion = ++authStateVersion;
        unsubscribeEmployee?.();
        unsubscribeEmployee = null;
        setLoading(true);

        try {
          if (!firebaseUser) {
            setUser(null);
            setRole(null);
            return;
          }

          await reload(firebaseUser);

          if (
            currentVersion !== authStateVersion ||
            auth.currentUser?.uid !== firebaseUser.uid
          ) {
            return;
          }

          const currentUser = auth.currentUser;

          if (!currentUser) {
            setUser(null);
            setRole(null);
            return;
          }

          if (!currentUser.emailVerified) {
            setUser(null);
            setRole(null);
            return;
          }

          const employeeQuery = query(
            collection(db, "adminEmployees"),
            where("uid", "==", currentUser.uid)
          );

          const employeeSnapshot =
            await getDocsFromServer(employeeQuery);

          if (
            currentVersion !== authStateVersion ||
            auth.currentUser?.uid !== currentUser.uid
          ) {
            return;
          }

          const getActiveRole = (snapshot: typeof employeeSnapshot) => {
            const employee = snapshot.docs.find(
              (document) =>
                isAdminRole(document.data().role) &&
                document.data().account_status === "active"
            );
            const employeeRole = employee?.data().role;
            return isAdminRole(employeeRole) ? employeeRole : null;
          };

          const employeeRole = getActiveRole(employeeSnapshot);

          if (!employeeRole) {
            await signOut(auth);
            return;
          }

          setUser(currentUser);
          setRole(employeeRole);

          unsubscribeEmployee = onSnapshot(
            employeeQuery,
            { includeMetadataChanges: true },
            (snapshot) => {
              if (
                currentVersion !== authStateVersion ||
                auth.currentUser?.uid !== currentUser.uid ||
                snapshot.metadata.fromCache
              ) {
                return;
              }

              const activeRole = getActiveRole(snapshot);
              if (!activeRole) {
                setUser(null);
                setRole(null);
                void signOut(auth).catch((signOutError) => {
                  console.error(
                    "Unable to sign out after admin access was revoked:",
                    signOutError
                  );
                });
                return;
              }

              setUser(currentUser);
              setRole(activeRole);
            },
            (error) => {
              if (
                currentVersion !== authStateVersion ||
                auth.currentUser?.uid !== currentUser.uid
              ) {
                return;
              }

              console.error("Admin authorization listener failed:", error);
              setUser(null);
              setRole(null);
              void signOut(auth).catch((signOutError) => {
                console.error(
                  "Unable to sign out after admin authorization failed:",
                  signOutError
                );
              });
            }
          );
        } catch (error) {
          if (currentVersion !== authStateVersion) {
            return;
          }

          console.error("Authentication error:", error);
          setUser(null);
          setRole(null);

          if (
            firebaseUser &&
            auth.currentUser?.uid === firebaseUser.uid
          ) {
            try {
              await signOut(auth);
            } catch (signOutError) {
              console.error(
                "Unable to sign out after authentication failed:",
                signOutError
              );
            }
          }
        } finally {
          if (currentVersion === authStateVersion) {
            setLoading(false);
          }
        }
      }
    );

    return () => {
      authStateVersion += 1;
      unsubscribeEmployee?.();
      unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        role,
        loading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error(
      "useAuth must be used inside an AuthProvider"
    );
  }

  return context;
}