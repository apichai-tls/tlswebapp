/**
 * OpenAI (ChatGPT) API Helper for TLS AI Assistant, AI Brain & Social Auto-Reply.
 * Zero external dependencies — uses standard fetch against https://api.openai.com/v1.
 */

export interface OpenAiChatParams {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userText: string;
  imageAttachment?: { base64: string; mimeType: string; fileName?: string } | null;
  jsonMode?: boolean;
  temperature?: number;
}

export async function runOpenAiChatCompletion(
  params: OpenAiChatParams
): Promise<{ outputText: string; modelUsed: string } | null> {
  const apiKey = (params.apiKey || "").trim();
  const model = (params.model || "gpt-4.1").trim();
  if (!apiKey) return null;

  const isReasoningModel = /^o[134](-|$)/i.test(model);

  const userContent: any = params.imageAttachment
    ? [
        { type: "text", text: params.userText },
        {
          type: "image_url",
          image_url: {
            url: `data:${params.imageAttachment.mimeType};base64,${params.imageAttachment.base64}`,
          },
        },
      ]
    : params.userText;

  const messages: any[] = [
    {
      role: isReasoningModel ? "developer" : "system",
      content: params.jsonMode
        ? `${params.systemInstruction}\n\nIMPORTANT: Return ONLY a valid JSON object matching the schema described in the prompt.`
        : params.systemInstruction,
    },
    {
      role: "user",
      content: userContent,
    },
  ];

  const body: Record<string, any> = {
    model,
    messages,
  };

  if (params.jsonMode) {
    body.response_format = { type: "json_object" };
  }
  if (!isReasoningModel && typeof params.temperature === "number") {
    body.temperature = params.temperature;
  }

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      data?.error?.message ||
      `OpenAI API HTTP ${res.status} (${model})`;
    throw new Error(errMsg);
  }

  const content = data?.choices?.[0]?.message?.content;
  const outputText = typeof content === "string" ? content.trim() : "";
  if (!outputText) return null;

  return {
    outputText,
    modelUsed: data?.model || model,
  };
}

export async function generateOpenAiImage(params: {
  apiKey: string;
  prompt: string;
}): Promise<{ dataUrl: string; mimeType: string; modelUsed: string } | null> {
  const apiKey = (params.apiKey || "").trim();
  if (!apiKey) return null;

  const tryGen = async (model: string) => {
    const body: Record<string, any> = {
      model,
      prompt: params.prompt,
      size: "1024x1024",
      quality: "medium",
    };

    const res = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `OpenAI Image HTTP ${res.status}`);
    }

    const first = data?.data?.[0];
    if (first?.b64_json) {
      return {
        dataUrl: `data:image/png;base64,${first.b64_json}`,
        mimeType: "image/png",
        modelUsed: model,
      };
    }
    if (first?.url) {
      return {
        dataUrl: String(first.url),
        mimeType: "image/png",
        modelUsed: model,
      };
    }
    return null;
  };

  const candidates = [
    "gpt-image-2.6-sunburst",
    "gpt-image-2.6-flare",
    "gpt-image-2.5-sunburst",
    "gpt-image-2",
  ];

  let lastErr: any = null;
  for (const model of candidates) {
    try {
      const res = await tryGen(model);
      if (res) return res;
    } catch (err) {
      lastErr = err;
      console.warn(`[OpenAI Image] ${model} failed, trying next model:`, err);
    }
  }

  throw lastErr || new Error("OpenAI image generation failed across all models.");
}

export async function verifyOpenAiApiKey(apiKey: string): Promise<{
  ok: boolean;
  error?: string;
}> {
  const clean = (apiKey || "").trim();
  if (!clean) return { ok: false, error: "API key is empty" };
  try {
    const res = await fetch("https://api.openai.com/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${clean}` },
      cache: "no-store",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        ok: false,
        error: data?.error?.message || `HTTP ${res.status}`,
      };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Could not reach api.openai.com" };
  }
}
