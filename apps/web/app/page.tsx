import type { Metadata } from "next";
import { HomeFaq } from "../src/features/marketing/interface/components/home-faq";
import { HomeFeatures } from "../src/features/marketing/interface/components/home-features";
import { HomeFinalCta } from "../src/features/marketing/interface/components/home-final-cta";
import "../src/features/marketing/interface/components/home-landing.css";
import { HomeHero } from "../src/features/marketing/interface/components/home-hero";
import { HomeMotionObserver } from "../src/features/marketing/interface/components/home-motion-observer";
import {
  getDashboardMutationStatus,
  getDashboardWorkspaceScope,
} from "../src/features/workspace-access/adapters/server/dashboard-mutations";
import { countConnectedGitHubInstallations } from "../src/features/source-connections/adapters/server/connected-installations";
import { getGitHubAppInstallUrl } from "../src/features/source-connections/adapters/server/github-app-install-url";
import {
  reviewRouterGitHubRepoUrl,
  reviewRouterSourceCodeUrl,
  reviewRouterWebUrl,
} from "../src/features/site-identity/application/public-urls";
import {
  createPublicPageMetadata,
  siteName,
} from "../src/features/site-identity/application/seo";

const homeSeoDescription =
  "Open-source AI code review, free to start. Use your own subscription or API key, review in your CI, and see token usage and known costs. Hosted or self-hosted.";

export const metadata: Metadata = createPublicPageMetadata({
  title: "Open-source AI code review | Full control and security",
  description: homeSeoDescription,
  path: "/",
});

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${reviewRouterWebUrl}/#organization`,
      name: siteName,
      url: reviewRouterWebUrl,
      logo: `${reviewRouterWebUrl}/review-router-icon.png`,
      sameAs: [reviewRouterGitHubRepoUrl, reviewRouterSourceCodeUrl],
    },
    {
      "@type": "WebSite",
      "@id": `${reviewRouterWebUrl}/#website`,
      name: siteName,
      url: reviewRouterWebUrl,
      description: homeSeoDescription,
      inLanguage: "en-US",
      publisher: {
        "@id": `${reviewRouterWebUrl}/#organization`,
      },
    },
    {
      "@type": "WebApplication",
      "@id": `${reviewRouterWebUrl}/#free-ci-control-plane`,
      name: "ReviewRouter CI control plane",
      url: reviewRouterWebUrl,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web",
      description:
        "Free review setup, policy and status control plane; review execution remains in customer-authorized CI.",
      isAccessibleForFree: true,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
        description:
          "Current CI control-plane access. Provider and CI costs are separate; proposed hosted API plans are not for sale.",
      },
    },
    {
      "@type": "WebPage",
      "@id": `${reviewRouterWebUrl}/#webpage`,
      name: "ReviewRouter | Open-source AI code review",
      url: reviewRouterWebUrl,
      description: homeSeoDescription,
      isPartOf: {
        "@id": `${reviewRouterWebUrl}/#website`,
      },
      about: {
        "@id": `${reviewRouterWebUrl}/#organization`,
      },
      inLanguage: "en-US",
    },
  ],
} as const;

export default async function HomePage(): Promise<React.ReactElement> {
  const appInstallUrl = getGitHubAppInstallUrl();
  const [mutationStatus, workspaceScope] = await Promise.all([
    getDashboardMutationStatus(),
    getDashboardWorkspaceScope(),
  ]);
  const connectedInstallations = mutationStatus.signedIn
    ? await countConnectedGitHubInstallations(workspaceScope)
    : 0;
  const hasConnectedApp = connectedInstallations > 0;
  const githubHref = hasConnectedApp
    ? "/dashboard"
    : (appInstallUrl ?? "/setup");
  const githubLabel = hasConnectedApp ? "Open dashboard" : "Install GitHub App";

  const ctaContext = {
    appInstallUrl,
    hasConnectedApp,
    githubHref,
    githubLabel,
  };

  return (
    <main className="rr-landing flex min-h-screen w-full flex-col pb-10 md:pb-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <HomeMotionObserver />
      <HomeHero {...ctaContext} />
      <HomeFeatures />
      <div className="rr-home-faq-wrap rr-home-motion">
        <HomeFaq />
      </div>
      <HomeFinalCta {...ctaContext} />
    </main>
  );
}
