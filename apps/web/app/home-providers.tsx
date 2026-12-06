import { ProviderMark } from "./dashboard/provider-logo";
import Image from "next/image";
import type { ProviderIdentity } from "../src/features/provider-setup/provider-identity";

/** Providers shown on the landing: the ones the product can actually connect. */
const providers: readonly {
  id?: ProviderIdentity;
  logo?: string;
  label: string;
}[] = [
  { id: "openai", label: "Codex" },
  { id: "anthropic", label: "Claude Code" },
  { logo: "bedrock", label: "Claude on Bedrock" },
  { logo: "vertexai", label: "Claude on Vertex AI" },
  { logo: "gemini", label: "Gemini" },
  { logo: "vertexai", label: "Gemini on Vertex AI" },
  { logo: "openai", label: "OpenAI API" },
  { id: "mimo", label: "MiMo" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "kimi", label: "Kimi Code" },
  { id: "grok", label: "Grok" },
  { logo: "antigravity", label: "Antigravity" },
  { id: "glm", label: "GLM" },
  { id: "minimax", label: "MiniMax" },
  { id: "nvidia", label: "NVIDIA Build" },
  { logo: "deepseek", label: "DeepSeek" },
  { logo: "opencode", label: "OpenCode Go / Zen" },
  { logo: "commandcode", label: "Command Code" },
  { logo: "cline", label: "Cline" },
];

export function HomeProviders(): React.ReactElement {
  return (
    <ul className="rr-home-providers" aria-label="Supported AI providers">
      {providers.map(({ id, logo, label }) => (
        <li key={label}>
          {logo ? (
            <Image
              src={`/provider-logos/${logo}.svg`}
              alt=""
              aria-hidden="true"
              width={20}
              height={16}
              className="h-4 w-5 object-contain"
              unoptimized
            />
          ) : (
            <ProviderMark providerId={id} />
          )}
          {label}
        </li>
      ))}
    </ul>
  );
}
