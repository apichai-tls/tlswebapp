"use client";

import { useAuth } from "@/providers/auth-provider";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";

export function ProtectedRoute({
  children,
  allowedRole,
}: {
  children: React.ReactNode;
  allowedRole?: string | string[];
}) {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const hasRedirectedRef = useRef(false);

  const isRoleAllowed = (targetUser?: typeof user) => {
    if (!allowedRole || !targetUser?.role) return true;
    const role = targetUser.role;
    const roles = Array.isArray(allowedRole) ? allowedRole : [allowedRole];
    if (roles.includes(role)) return true;
    if (roles.includes("non-rider") || roles.includes("staff") || roles.includes("admin")) {
      // Allow non-riders, plus riders explicitly granted Auto-Assign Live access
      if (role !== "rider") return true;
      const perms = Array.isArray((targetUser as any).permissions) ? (targetUser as any).permissions : [];
      return perms.includes("auto-assign-live") || perms.includes("auto-assign-manage");
    }
    return false;
  };

  useEffect(() => {
    hasRedirectedRef.current = false;
  }, [pathname]);

  useEffect(() => {
    if (isLoading || hasRedirectedRef.current) return;

    const navigateTo = (url: string) => {
      if (hasRedirectedRef.current) return;
      hasRedirectedRef.current = true;
      import("@capacitor/core")
        .then(({ Capacitor }) => {
          if (Capacitor.isNativePlatform()) {
            router.replace(url);
          } else {
            window.location.replace(url);
          }
        })
        .catch(() => {
          window.location.replace(url);
        });
    };

    if (!user) {
      // Redirect to login and save the attempted URL
      navigateTo(`/login?redirect=${encodeURIComponent(pathname)}`);
      return;
    }

    // Check if running in a native platform (BILL / ITEM-CHECK APK context)
    import("@capacitor/core")
      .then(({ Capacitor }) => {
        if (Capacitor.isNativePlatform() && user.role !== "rider") {
          // Allow /billing and /item-check standalone APK pages
          if (pathname !== "/billing" && !pathname.startsWith("/item-check")) {
            const preferredApkRoute =
              typeof window !== "undefined"
                ? localStorage.getItem("tls_apk_default_route") || "/billing"
                : "/billing";
            router.replace(preferredApkRoute);
          }
        } else if (allowedRole && !isRoleAllowed(user)) {
          // Role mismatch, send them to their proper dashboard (never loop onto same pathname)
          const fallback = user.role === "rider" ? "/rider" : "/admin";
          if (fallback !== pathname) {
            navigateTo(fallback);
          }
        }
      })
      .catch(() => {
        if (allowedRole && !isRoleAllowed(user)) {
          const fallback = user.role === "rider" ? "/rider" : "/admin";
          if (fallback !== pathname) {
            navigateTo(fallback);
          }
        }
      });
  }, [user, isLoading, router, pathname, allowedRole]);

  // While checking auth status, show a minimal loading spinner
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <Loader2 className="animate-spin text-slate-300" size={32} />
      </div>
    );
  }

  // If not logged in, or role mismatch, render nothing while redirect happens
  if (!user) return null;
  if (allowedRole && !isRoleAllowed(user)) return null;

  return <>{children}</>;
}
