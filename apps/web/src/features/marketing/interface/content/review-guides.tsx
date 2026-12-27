import Link from "next/link";

export type ReviewGuide = {
  title: string;
  intro: string;
  sections: readonly { title: string; paragraphs: readonly string[] }[];
  links: readonly { href: string; label: string }[];
};

export const reviewGuides = {
  "open-source": {
    title: "Open-source AI code review for your pull requests",
    intro:
      "ReviewRouter is an open-source control plane for AI-assisted code review, powered by OpenCodeReview. Use the hosted service or run the platform yourself, and choose a supported AI subscription or API key.",
    sections: [
      {
        title: "What is open source here?",
        paragraphs: [
          "The ReviewRouter platform and its review integration are available in the public repository. The review engine is OpenCodeReview. Inspect the source and deployment guide before deciding how to run it.",
          "Open source does not make the AI provider or CI free: your chosen model provider and runners have their own terms, limits and costs. The hosted control plane is free to start, subject to fair use.",
        ],
      },
      {
        title: "Set up a first review",
        paragraphs: [
          "For GitHub, install the app on selected repositories, choose a provider and inspect and merge the setup pull request. Open a pull request to run the review in GitHub Actions. Findings and a summary are posted back to the pull request.",
          "For GitLab, connect the appropriate instance and project and follow its setup flow. GitLab uses merge request discussions and GitLab CI/CD rather than GitHub Actions.",
        ],
      },
      {
        title: "Understand the boundaries",
        paragraphs: [
          "The configured AI provider receives review context that can include code, diffs and prompts. ReviewRouter stores operational data and normalized findings, which can contain source excerpts. Gateway and hosted credential modes have different custody and processing boundaries from direct CI credentials.",
          "AI findings need human review. Test the configuration on a small change and do not treat the tool as a replacement for security testing or an approval policy.",
        ],
      },
    ],
    links: [
      {
        href: "https://github.com/777genius/review-router-ai",
        label: "Review the source code",
      },
      { href: "/getting-started", label: "Follow the setup guide" },
      { href: "/security", label: "Read the security model" },
    ],
  },
  "self-hosted": {
    title: "Self-hosted AI code review with ReviewRouter",
    intro:
      "Run the ReviewRouter platform on infrastructure you control while your authorized CI jobs perform AI code reviews. You can also use the hosted control plane if you do not want to operate the platform yourself.",
    sections: [
      {
        title: "Before you deploy",
        paragraphs: [
          "The guided deployment requires a Linux x64 server, Docker Compose v2, Git, curl and a supported Node.js version. Prepare two public DNS names for the web app and API, with ports 80 and 443 available for HTTPS. You also need a GitHub account able to create and install an app and an AI provider account.",
          "Review the self-hosting guide for current system requirements, network access, backups and the exact installer options. Pin an approved source commit when following the reproducible installation path.",
        ],
      },
      {
        title: "From deployment to a review",
        paragraphs: [
          "Run the guided installer from an approved source checkout and supply the web URL, API URL and target repository. Create and authorize the GitHub App as directed, configure a supported provider and inspect the setup pull request before merging it.",
          "Open a small pull request to verify the runner, provider access and resulting review comment. Review provider and CI costs independently of the platform deployment.",
        ],
      },
      {
        title: "What self-hosting does and does not change",
        paragraphs: [
          "You operate the platform and its infrastructure. The model provider still receives the review context submitted to it unless you choose and configure a provider with a suitable processing boundary. Runner administrators can access credentials available to their jobs.",
          "Protect the public endpoints and secrets, maintain the installation and verify your backup and recovery process. ReviewRouter findings can contain source excerpts; consult the security model for credential and data flows.",
        ],
      },
    ],
    links: [
      {
        href: "https://github.com/777genius/review-router-ai/blob/main/docs/operations/review-router-self-hosted-end-to-end.md",
        label: "Self-hosting guide",
      },
      { href: "/getting-started", label: "Getting started" },
      { href: "/security", label: "Security and credential modes" },
    ],
  },
  github: {
    title: "AI pull request review for GitHub",
    intro:
      "ReviewRouter helps teams run AI-assisted pull request reviews in GitHub Actions using a supported AI subscription or API key. Review comments and a summary appear on the pull request.",
    sections: [
      {
        title: "Set up your first GitHub review",
        paragraphs: [
          "Install the ReviewRouter GitHub App on the repositories you select. In the dashboard, choose a supported provider and create the repository setup pull request. Inspect and merge that pull request to add the review workflow.",
          "Connect the provider using the method shown by the dashboard, then open a small pull request. GitHub Actions runs the review and publishes findings. The guide covers provider-specific setup and troubleshooting.",
        ],
      },
      {
        title: "Choose where credentials live",
        paragraphs: [
          "Direct provider setup can keep credentials in GitHub Actions secrets. Where available, Gateway or hosted account modes use protected server custody instead. The selected provider receives the submitted review context, which can include source and diffs.",
          "Repository permissions, workflow configuration, provider availability and runner usage affect the setup. Fork pull requests do not use secret-backed reviews by default. Check the security guide for the active mode before enabling reviews on sensitive repositories.",
        ],
      },
      {
        title: "Use AI review alongside your team",
        paragraphs: [
          "Start with a small change and verify that comments appear where expected. Inspect each finding for correctness and relevance, adjust the review configuration to your team's needs and retain human approval for important changes.",
        ],
      },
    ],
    links: [
      { href: "/getting-started", label: "GitHub setup guide" },
      { href: "/providers", label: "Provider connection methods" },
      { href: "/security", label: "Security model" },
    ],
  },
  gitlab: {
    title: "AI merge request review for GitLab",
    intro:
      "ReviewRouter supports AI-assisted merge request review for GitLab.com and self-managed GitLab. Reviews run in GitLab CI/CD and are published as merge request discussions.",
    sections: [
      {
        title: "Connect a GitLab project",
        paragraphs: [
          "For GitLab.com, connect your GitLab account and set up a project from the repositories page. Automatic reviews currently require a GitLab-hosted runner. Choose a supported AI provider and follow the project setup flow; test the result with a small merge request.",
          "For self-managed GitLab, start from the instance setup screen. The instance must be publicly reachable over HTTPS on port 443, with a trusted certificate, no redirect and no path in the address. Private-network instances are not supported.",
        ],
      },
      {
        title: "Choose an integration mode",
        paragraphs: [
          "The recommended OAuth application path for self-managed GitLab requires GitLab 19.0 or newer and enables protected review, publisher token rotation and repository access by GitLab role. Protected review on a Docker runner requires privileged mode, which weakens isolation; use a dedicated runner on a dedicated host.",
          "Basic access-token setup uses separate setup and review tokens. It does not provide protected review, automatic review branch updates, token rotation or repository access by GitLab role. People who can edit project CI can see the review token.",
        ],
      },
      {
        title: "Runner and provider boundaries",
        paragraphs: [
          "The instance and runners need access to the resources listed in the GitLab runtime guide, including the ReviewRouter API. Runner administrators can access credentials used by jobs. The selected AI provider receives the submitted review context, potentially including source code and diffs.",
        ],
      },
    ],
    links: [
      { href: "/getting-started#gitlab", label: "GitLab setup overview" },
      {
        href: "https://github.com/777genius/review-router-ai/blob/main/docs/capabilities.md#gitlab",
        label: "GitLab capabilities and requirements",
      },
      {
        href: "https://github.com/777genius/review-router-ai/blob/main/deploy/gitlab/README.md",
        label: "GitLab runtime reference",
      },
    ],
  },
} as const satisfies Record<string, ReviewGuide>;

export function ReviewGuidePage({
  guide,
}: {
  guide: ReviewGuide;
}): React.ReactElement {
  return (
    <main
      id="main-content"
      className="mx-auto w-full max-w-4xl px-5 py-14 sm:px-8 sm:py-20"
    >
      <p className="font-mono text-xs uppercase tracking-widest text-cyan-300">
        ReviewRouter guide
      </p>
      <h1 className="mt-4 text-4xl font-semibold tracking-tight text-cyan-50 sm:text-5xl">
        {guide.title}
      </h1>
      <p className="mt-6 max-w-3xl text-lg leading-8 text-slate-300">
        {guide.intro}
      </p>
      {guide.sections.map((section) => (
        <section className="mt-12" key={section.title}>
          <h2 className="text-2xl font-semibold text-cyan-50">
            {section.title}
          </h2>
          {section.paragraphs.map((paragraph) => (
            <p className="mt-4 leading-7 text-slate-300" key={paragraph}>
              {paragraph}
            </p>
          ))}
        </section>
      ))}
      <nav
        aria-label="Related documentation"
        className="mt-12 border-t border-slate-700 pt-8"
      >
        <h2 className="text-xl font-semibold text-cyan-50">Continue reading</h2>
        <ul className="mt-4 space-y-3">
          {guide.links.map((link) => (
            <li key={link.href}>
              <Link
                className="text-cyan-300 underline underline-offset-4 hover:text-cyan-100"
                href={link.href}
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
