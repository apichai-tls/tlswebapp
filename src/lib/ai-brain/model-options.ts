export type AiTaskKey =
  | "study"
  | "chat"
  | "extract"
  | "ops_scan"
  | "fallback"
  | "image_presentation";

export interface AiModelRoutingConfig {
  study: string;
  chat: string;
  extract: string;
  ops_scan: string;
  fallback: string;
  image_presentation: string;
}

export type AiProvider = "openai" | "google";

export interface AiModelOption {
  id: string;
  label: string;
  provider: AiProvider;
  tier: "Flagship" | "Fast" | "Pro" | "Lite";
  description: string;
}

export function isOpenAiModel(modelId?: string | null): boolean {
  if (!modelId) return false;
  return /^(gpt-|o[134](-|$)|chatgpt-)/i.test(modelId.trim());
}

export const AVAILABLE_AI_MODELS: AiModelOption[] = [
  // OpenAI / ChatGPT Models
  {
    id: "gpt-5.5",
    label: "ChatGPT — GPT-5.5 (OpenAI Flagship)",
    provider: "openai",
    tier: "Flagship",
    description: "Latest OpenAI flagship ChatGPT model — highest quality Thai/English chat, design & reasoning",
  },
  {
    id: "gpt-5.4",
    label: "ChatGPT — GPT-5.4 (OpenAI)",
    provider: "openai",
    tier: "Flagship",
    description: "High-accuracy OpenAI GPT-5.4 model for complex operations, coding & vision",
  },
  {
    id: "gpt-5.4-mini",
    label: "ChatGPT — GPT-5.4 Mini (OpenAI)",
    provider: "openai",
    tier: "Fast",
    description: "Fast & smart GPT-5.4 Mini — great for Staff Assistant & Social Auto-Reply",
  },
  {
    id: "gpt-4.1",
    label: "ChatGPT — GPT-4.1 (OpenAI)",
    provider: "openai",
    tier: "Flagship",
    description: "Proven OpenAI ChatGPT model — reliable instruction following, Thai/English chat & vision",
  },
  {
    id: "gpt-4o",
    label: "ChatGPT — GPT-4o (OpenAI)",
    provider: "openai",
    tier: "Flagship",
    description: "Versatile multimodal ChatGPT model for staff assistant, vision & customer replies",
  },
  {
    id: "gpt-4.1-mini",
    label: "ChatGPT — GPT-4.1 Mini (OpenAI)",
    provider: "openai",
    tier: "Fast",
    description: "Fast, smart & affordable ChatGPT — ideal for everyday Staff Assistant & Social Auto-Reply",
  },
  {
    id: "gpt-4o-mini",
    label: "ChatGPT — GPT-4o Mini (OpenAI)",
    provider: "openai",
    tier: "Lite",
    description: "Ultra-low cost & fast ChatGPT — great as Auto-Fallback or high-volume replies",
  },
  {
    id: "o4-mini",
    label: "ChatGPT — o4-mini Reasoning (OpenAI)",
    provider: "openai",
    tier: "Pro",
    description: "OpenAI deep reasoning model for complex analysis, fraud audits & planning",
  },
  // Google Gemini Models
  {
    id: "gemini-4-neon",
    label: "Gemini 4 Neon (Google)",
    provider: "google",
    tier: "Flagship",
    description: "Highest reasoning depth — ideal for Deep Business Study & Ops Analysis",
  },
  {
    id: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen (Google)",
    provider: "google",
    tier: "Fast",
    description: "Fast Gemini 4 with 1K RPM quota — ideal for Chat & SOP Extraction",
  },
  {
    id: "gemini-4-argon",
    label: "Gemini 4 Argon (Google)",
    provider: "google",
    tier: "Flagship",
    description: "Gemini 4 series alternative reasoning model",
  },
  {
    id: "gemini-4-carbon",
    label: "Gemini 4 Carbon (Google)",
    provider: "google",
    tier: "Fast",
    description: "Gemini 4 series alternative throughput model",
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash (Google)",
    provider: "google",
    tier: "Fast",
    description: "Ultra-fast next-gen flash model for snappy chat & extraction",
  },
  {
    id: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro (Google)",
    provider: "google",
    tier: "Pro",
    description: "Proven deep-thinking Pro model for complex root-cause analysis",
  },
  {
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash (Google)",
    provider: "google",
    tier: "Fast",
    description: "Reliable balanced speed & quality — great as Auto-Fallback",
  },
  {
    id: "gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash-Lite (Google)",
    provider: "google",
    tier: "Lite",
    description: "Lowest cost & fastest latency for high-volume lightweight tasks",
  },
];

export const AVAILABLE_IMAGE_MODELS: AiModelOption[] = [
  // OpenAI / ChatGPT Image Models
  {
    id: "gpt-image-2.6-sunburst",
    label: "ChatGPT Image 2.6 Sunburst (OpenAI)",
    provider: "openai",
    tier: "Flagship",
    description: "OpenAI flagship image & poster generator — crisp text, posters & official company logo placement",
  },
  {
    id: "gpt-image-2.6-flare",
    label: "ChatGPT Image 2.6 Flare (OpenAI)",
    provider: "openai",
    tier: "Fast",
    description: "Fast OpenAI image generator for quick social graphics & presentation visuals",
  },
  {
    id: "gpt-image-2.5-sunburst",
    label: "ChatGPT Image 2.5 Sunburst (OpenAI)",
    provider: "openai",
    tier: "Pro",
    description: "Proven OpenAI commercial poster & marketing artwork model",
  },
  // Google Gemini Image Models
  {
    id: "gemini-3.1-flash-image",
    label: "Gemini 3.1 Flash Image (Google)",
    provider: "google",
    tier: "Flagship",
    description: "Google Gemini latest image & presentation visual model",
  },
  {
    id: "gemini-2.5-flash-image",
    label: "Gemini 2.5 Flash Image (Google)",
    provider: "google",
    tier: "Fast",
    description: "Fast Google Gemini image generator",
  },
];

export const RECOMMENDED_MODEL_ROUTING: AiModelRoutingConfig = {
  study: "gemini-4-neon",
  chat: "gemini-4-hydrogen",
  extract: "gemini-4-hydrogen",
  ops_scan: "gemini-4-neon",
  fallback: "gemini-2.5-flash",
  image_presentation: "gemini-3.1-flash-image",
};

export const CHATGPT_RECOMMENDED_MODEL_ROUTING: AiModelRoutingConfig = {
  study: "gpt-4.1",
  chat: "gpt-4.1",
  extract: "gpt-4.1-mini",
  ops_scan: "gpt-4.1",
  fallback: "gpt-4o-mini",
  image_presentation: "gpt-image-2.6-sunburst",
};

export const AI_TASK_DESCRIPTIONS: Array<{
  key: AiTaskKey;
  label: string;
  hint: string;
}> = [
  {
    key: "study",
    label: "Deep Business Study",
    hint: "Reads Orders, Task Chats, Branches & Services to build Business Memory",
  },
  {
    key: "chat",
    label: "Test & Teach AI Chat",
    hint: "Interactive Q&A and teaching conversation in English / Thai",
  },
  {
    key: "extract",
    label: "Customer Chat / SOP Extractor",
    hint: "Distills pasted LINE OA / WhatsApp chats & SOP docs into rules",
  },
  {
    key: "ops_scan",
    label: "Ops Bottleneck Scan & Proposals",
    hint: "Root-cause analysis of delays, billing leaks, and workflow proposals",
  },
  {
    key: "fallback",
    label: "Auto-Fallback Backup Model",
    hint: "Automatically used if the primary model hits rate limit or errors",
  },
  {
    key: "image_presentation",
    label: "Images, Posters & Presentations",
    hint: "Choose ChatGPT (OpenAI) or Gemini for generating posters, banners & presentation visuals",
  },
];
