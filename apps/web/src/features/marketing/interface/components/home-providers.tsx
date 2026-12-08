import Image from "next/image";
import { ProviderMark } from "../../../provider-catalog/ui";
import type { ProviderIdentity } from "../../../provider-catalog/public";

/** Providers shown on the landing: the ones the product can actually connect. */
type HomeProvider =
  | {
      readonly id: ProviderIdentity;
      readonly label: string;
      readonly logo?: never;
    }
  | {
      readonly logo: string;
      readonly label: string;
      readonly id?: never;
    };

const providers: readonly HomeProvider[] = [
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
      {providers.map((provider) => (
        <li key={provider.label}>
          {provider.logo !== undefined ? (
            <Image
              src={`/provider-logos/${provider.logo}.svg`}
              alt=""
              aria-hidden="true"
              width={20}
              height={16}
              className="h-4 w-5 object-contain"
              unoptimized
            />
          ) : (
            <ProviderMark providerId={provider.id!} />
          )}
          {provider.label}
        </li>
      ))}
    </ul>
  );
}
