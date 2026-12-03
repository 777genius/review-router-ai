import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { AppToaster } from "../src/features/dashboard-mutations/interface/components/app-toaster";
import { AuthSignInProvider } from "../src/features/auth/interface/components/auth-sign-in-context";
import { loadHeaderProfile } from "../src/features/site-chrome/adapters/server/header-profile";
import { themeInitScript } from "../src/features/site-chrome/application/theme-init-script";
import { SiteFooter } from "../src/features/site-chrome/interface/components/site-footer";
import { SiteHeader } from "../src/features/site-chrome/interface/components/site-header";
import { QueryProvider } from "../src/features/site-chrome/interface/components/query-provider";
import { NavigationFeedbackProvider } from "../src/features/site-chrome/interface/components/navigation-feedback";
import "./globals.css";
import { reviewRouterWebUrl } from "../src/features/site-identity/application/public-urls";
import {
  defaultSocialImage,
  defaultSeoDescription,
  defaultSeoTitle,
  seoKeywords,
  siteName,
} from "../src/features/site-identity/application/seo";
import { webAuth } from "../src/features/auth/application/auth-deployment";

export const metadata: Metadata = {
  metadataBase: new URL(reviewRouterWebUrl),
  applicationName: siteName,
  title: {
    default: defaultSeoTitle,
    template: `%s | ${siteName}`,
  },
  description: defaultSeoDescription,
  keywords: [...seoKeywords],
  authors: [{ name: siteName }],
  creator: siteName,
  publisher: siteName,
  manifest: "/manifest.webmanifest",
  category: "Developer tools",
  icons: {
    icon: [
      { url: "/favicon.ico", type: "image/x-icon" },
      { url: "/review-router-icon.png", type: "image/png", sizes: "512x512" },
    ],
    shortcut: [{ url: "/favicon.ico", type: "image/x-icon" }],
    apple: [
      { url: "/review-router-icon.png", type: "image/png", sizes: "512x512" },
    ],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    title: defaultSeoTitle,
    description: defaultSeoDescription,
    url: "/",
    siteName,
    type: "website",
    images: [defaultSocialImage],
  },
  twitter: {
    card: "summary_large_image",
    title: defaultSeoTitle,
    description: defaultSeoDescription,
    images: [defaultSocialImage.url],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

const spaceGrotesk = localFont({
  src: "../src/features/site-identity/interface/fonts/space-grotesk-latin-variable.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-sans",
  display: "swap",
});

const jetBrainsMono = localFont({
  src: "../src/features/site-identity/interface/fonts/jetbrains-mono-latin-variable.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-mono",
  display: "swap",
});

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): Promise<React.ReactElement> {
  const profile = await loadHeaderProfile();

  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${spaceGrotesk.variable} ${jetBrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <link rel="describedby" title="llms.txt" href="/llms.txt" />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <AuthSignInProvider configuration={webAuth.publicConfiguration()}>
          <a
            href="#content"
            data-navigation-feedback="ignore"
            className="sr-only rounded-lg border border-cyan-300/40 bg-slate-950 px-3 py-2 text-cyan-50 focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50"
          >
            Skip to content
          </a>
          <SiteHeader profile={profile} />
          <NavigationFeedbackProvider>
            <div id="content">
              <QueryProvider>{children}</QueryProvider>
            </div>
          </NavigationFeedbackProvider>
          <AppToaster />
          <SiteFooter />
        </AuthSignInProvider>
      </body>
    </html>
  );
}
