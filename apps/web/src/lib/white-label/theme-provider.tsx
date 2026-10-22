"use client";

import { createContext, useContext, useEffect, useMemo } from "react";
import type { CSSProperties, ReactNode } from "react";

import type { LocalePreference, TenantCustomization } from "./tenant-customization";

/**
 * White-label theme surface (Req 7.1, 7.2, 7.6).
 *
 * The provider turns a tenant customization row into the visual identity of the
 * platform: the platform name, the logo, the two brand colors and the locale
 * preference. The colors are published as CSS variables so every interface
 * picks them up without knowing about the tenant model.
 */

export const DEFAULT_PLATFORM_NAME = "Validation Copilot";
export const DEFAULT_PRIMARY_COLOR = "#0F172A";
export const DEFAULT_SECONDARY_COLOR = "#3B82F6";
export const DEFAULT_BASE_DOMAIN = "platform.app";

export const TENANT_PRIMARY_COLOR_VAR = "--tenant-primary";
export const TENANT_SECONDARY_COLOR_VAR = "--tenant-secondary";

export interface TenantTheme {
  workspaceId: string | null;
  platformName: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  localePreference: LocalePreference;
  subdomain: string | null;
  cssVars: Record<string, string>;
}

export const DEFAULT_TENANT_THEME: TenantTheme = {
  workspaceId: null,
  platformName: DEFAULT_PLATFORM_NAME,
  logoUrl: null,
  primaryColor: DEFAULT_PRIMARY_COLOR,
  secondaryColor: DEFAULT_SECONDARY_COLOR,
  localePreference: "both",
  subdomain: null,
  cssVars: {
    [TENANT_PRIMARY_COLOR_VAR]: DEFAULT_PRIMARY_COLOR,
    [TENANT_SECONDARY_COLOR_VAR]: DEFAULT_SECONDARY_COLOR,
  },
};

/** Builds the theme of a tenant. A null customization yields the default theme. */
export function buildTenantTheme(
  customization: TenantCustomization | null
): TenantTheme {
  if (!customization) {
    return DEFAULT_TENANT_THEME;
  }
  const primaryColor = customization.primaryColor || DEFAULT_PRIMARY_COLOR;
  const secondaryColor = customization.secondaryColor || DEFAULT_SECONDARY_COLOR;
  return {
    workspaceId: customization.workspaceId,
    platformName: customization.platformName || DEFAULT_PLATFORM_NAME,
    logoUrl: customization.logoUrl ?? null,
    primaryColor,
    secondaryColor,
    localePreference: customization.localePreference,
    subdomain: customization.subdomain ?? null,
    cssVars: {
      [TENANT_PRIMARY_COLOR_VAR]: primaryColor,
      [TENANT_SECONDARY_COLOR_VAR]: secondaryColor,
    },
  };
}

/**
 * Extracts the tenant subdomain of a request host.
 *
 * The helper lives in the pure core so that the server adapter can resolve a
 * tenant from a host header without importing this client module.
 */
export { resolveTenantSubdomain } from "./tenant-customization";

const TenantThemeContext = createContext<TenantTheme>(DEFAULT_TENANT_THEME);

export interface TenantThemeProviderProps {
  customization: TenantCustomization | null;
  children: ReactNode;
}

export function TenantThemeProvider({
  customization,
  children,
}: TenantThemeProviderProps) {
  const theme = useMemo(
    () => buildTenantTheme(customization),
    [customization]
  );

  useEffect(() => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(theme.cssVars)) {
      root.style.setProperty(name, value);
    }
    return () => {
      for (const name of Object.keys(theme.cssVars)) {
        root.style.removeProperty(name);
      }
    };
  }, [theme]);

  return (
    <TenantThemeContext.Provider value={theme}>
      {children}
    </TenantThemeContext.Provider>
  );
}

export function useTenantTheme(): TenantTheme {
  return useContext(TenantThemeContext);
}

/** The inline style of the tenant variables, for surfaces that cannot use the root element. */
export function tenantThemeStyle(theme: TenantTheme): CSSProperties {
  return theme.cssVars as CSSProperties;
}
