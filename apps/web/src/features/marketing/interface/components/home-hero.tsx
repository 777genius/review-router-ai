import { ArrowUpRight } from "lucide-react";
import FoldText from "../../../../../vendor/react-bits/fold-text";
import { SourceProviderLogo } from "../../../provider-catalog/ui";
import { HomeCtaCluster, type HomeCtaClusterProps } from "./home-cta-cluster";
import { HomeHeroBackdrop } from "./home-hero-backdrop";
import { HomeHeroVideo } from "./home-hero-video";
import { HomeProviders } from "./home-providers";
import {
  openCodeReviewRepoUrl,
  reviewRouterSourceCodeUrl,
} from "../../../site-identity/public";
// import { HomeVisualPreview } from "./home-visual-preview";

type HomeHeroProps = Omit<
  HomeCtaClusterProps,
  "size" | "className" | "ctaClassName" | "labelClassName"
>;

export function HomeHero({
  appInstallUrl,
  hasConnectedApp,
  signedIn,
  githubHref,
  githubLabel,
}: HomeHeroProps): React.ReactElement {
  return (
    <section className="rr-home-hero" aria-labelledby="rr-home-title">
      <HomeHeroBackdrop />
      <div aria-hidden="true" className="rr-home-hero__signal" />
      <div className="rr-home-hero__grid">
        {/* No scroll-in wrapper: it would hide the heading again on hydration. */}
        <div className="rr-home-hero__intro">
          <h1 id="rr-home-title">
            <FoldText text="Open-source" />
            <br />
            <span>
              <FoldText text="AI code review" startIndex={1} />
            </span>
            <strong>
              <FoldText text="Full control and security" startIndex={4} />
            </strong>
          </h1>
          <p className="rr-home-hero__lead">
            Fast, focused pull request reviews. Use a supported AI subscription
            or API key — and see your reported tokens and costs.
          </p>
          <div className="rr-home-hero__actions">
            <HomeCtaCluster
              appInstallUrl={appInstallUrl}
              hasConnectedApp={hasConnectedApp}
              signedIn={signedIn}
              githubHref={githubHref}
              githubLabel={githubLabel}
              className="rr-home-hero__install"
            />
            <a
              href={reviewRouterSourceCodeUrl}
              className="rr-home-source"
              target="_blank"
              rel="noopener noreferrer"
            >
              <SourceProviderLogo
                provider="github"
                className="h-[18px] w-[18px]"
              />
              Source code <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>
          <p className="rr-home-hero__fine">
            Hosted or self-hosted · No seat pricing · Provider and CI usage are
            separate
          </p>
        </div>
        <div className="rr-home-hero__visual rr-home-motion">
          <HomeHeroVideo />
          {/*
            Previous hero visual, parked until we decide where it goes:
            <HomeVisualPreview />
          */}
        </div>
      </div>
      <div className="rr-home-hero__bottom">
        <a
          href={openCodeReviewRepoUrl}
          className="rr-home-hero__powered"
          target="_blank"
          rel="noopener noreferrer"
        >
          POWERED BY <b>OpenCodeReview</b>
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
        <HomeProviders />
        <a
          href="/providers"
          className="text-xs text-cyan-200 underline decoration-cyan-200/40 underline-offset-4 hover:text-cyan-100"
        >
          See provider connection methods and availability
        </a>
      </div>
    </section>
  );
}
