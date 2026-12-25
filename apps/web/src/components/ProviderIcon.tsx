import { Cpu, Server } from "lucide-react";
import claude from "@lobehub/icons-static-svg/icons/claude-color.svg";
import deepseek from "@lobehub/icons-static-svg/icons/deepseek-color.svg";
import gemini from "@lobehub/icons-static-svg/icons/gemini-color.svg";
import ollama from "@lobehub/icons-static-svg/icons/ollama.svg";
import openai from "@lobehub/icons-static-svg/icons/openai.svg";
import vllm from "@lobehub/icons-static-svg/icons/vllm-color.svg";
import "./providerIcon.css";

// Match the connection, never a model name served by a compatible endpoint.
const logos = new Map([
  ["Gemini", gemini],
  ["OpenAI", openai],
  ["Claude", claude],
  ["DeepSeek", deepseek],
  ["Ollama", ollama],
  ["vLLM", vllm],
]);

export function ProviderIcon({ provider, size = 16 }: { provider?: string; size?: number }) {
  const src = provider && logos.get(provider);
  if (!src) {
    const Icon = provider ? Server : Cpu;
    return <Icon className="provider-icon" size={size} aria-hidden="true" />;
  }
  return (
    <img
      className="provider-icon"
      data-monochrome={src === openai || src === ollama}
      src={src}
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}
