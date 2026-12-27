import { HomeFaq } from "./home-faq";
import { HomeFaqBackdrop } from "./home-faq-backdrop";
import { HomeFeatures } from "./home-features";
import { HomeFinalCta } from "./home-final-cta";
import "./home-landing.css";
import { HomeHero } from "./home-hero";
import { HomeMotionObserver } from "./home-motion-observer";
import {
  getDashboardMutationStatus,
  getDashboardWorkspaceScope,
} from "../../../workspace-access/server";
import {
  countConnectedGitHubInstallations,
  getGitHubAppInstallUrl,
} from "../../../source-connections/server";
import {
  reviewRouterGitHubRepoUrl,
  reviewRouterSourceCodeUrl,
  reviewRouterWebUrl,
  siteName,
} from "../../../site-identity/public";

export const homeSeoDescription =
  "Open-source AI code review, free to start. Use your own subscription or API key, review in your CI, and see token usage and known costs. Hosted or self-hosted.";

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

export async function HomePage(): Promise<React.ReactElement> {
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
    signedIn: mutationStatus.signedIn,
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
        <HomeFaqBackdrop />
        <HomeFaq />
      </div>
      <nav
        aria-label="AI code review guides"
        className="mx-auto my-12 w-[calc(100%-2rem)] max-w-7xl border-t border-slate-700 pt-8 text-sm text-slate-300"
      >
        <h2 className="mb-4 text-lg font-semibold text-cyan-50">
          Explore AI code review
        </h2>
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <a
            className="text-cyan-300 underline underline-offset-4"
            href="/ai-code-review/open-source"
          >
            Open-source AI review
          </a>
          <a
            className="text-cyan-300 underline underline-offset-4"
            href="/ai-code-review/self-hosted"
          >
            Self-hosted review
          </a>
          <a
            className="text-cyan-300 underline underline-offset-4"
            href="/ai-code-review/github"
          >
            GitHub pull requests
          </a>
          <a
            className="text-cyan-300 underline underline-offset-4"
            href="/ai-code-review/gitlab"
          >
            GitLab merge requests
          </a>
        </div>
      </nav>
      <HomeFinalCta {...ctaContext} />
    </main>
  );
}
