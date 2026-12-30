import { Router } from "express";
import { env } from "../config/env.js";
import { Category } from "../models/Category.js";
import { AppError, asyncHandler } from "../utils/AppError.js";

const router = Router();

const MAX_MESSAGE_LENGTH = 1200;
const MAX_HISTORY = 12;

function asText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function buildSystemInstruction(categories) {
  const categoryLines = categories.length
    ? categories
        .map((c) => `- ${c.name} (${c.pricePerKg} BDT/kg): ${c.shortDescription || c.description || "Accepted waste category."}`)
        .join("\n")
    : "- Categories are managed by the EcoSync admin team. Ask the user to check the Waste Categories page for the latest active list.";

  return [
    "You are EcoSync Assistant, the built-in help assistant for the EcoSync Smart Waste Collection & Recycling Platform.",
    "Your job is to help customers understand waste management and recycling and how EcoSync works.",
    "",
    "You can help with:",
    "- Explaining waste categories and what belongs in each category.",
    "- Suggesting a suitable waste category based on what the user describes (give the best match and a short reason; if unsure, ask a clarifying question).",
    "- Explaining how plastic, paper, glass, and metal are recycled.",
    "- Explaining which waste types EcoSync accepts (based on the active categories listed below).",
    "- Guiding customers through the collection request process.",
    "- Explaining EcoSync's collection process and status flow.",
    "- Providing practical waste reduction tips.",
    "- Answering general recycling-related questions.",
    "",
    "EcoSync platform facts (use these, do not invent others):",
    "- Customers can create an account, request waste pickup, track request status, and pay after collection.",
    "- Collection request flow: customer submits pickup request (category, estimated weight/quantity, pickup address, preferred time) -> admin reviews -> admin approves and assigns an operator (or rejects with reason) -> operator schedules and collects -> operator records actual collected weight -> customer pays the collection fee based on actual weight -> request is completed.",
    "- Request statuses used by the platform: pending, approved, assigned, scheduled, collected, awaiting_payment, paid/completed, rejected, cancelled (wording may vary slightly in the UI).",
    "- Pricing is weight-based (price per kg depends on the waste category). The final payable amount is based on actual collected weight recorded by the operator.",
    "- Payments are made through the platform's secure checkout after collection.",
    "- Customers can cancel a request before collection. Admins can manage/reassign before collection when appropriate.",
    "- EcoSync has three roles: Customer, Operator, and Admin.",
    "",
    "Active EcoSync waste categories (real platform data):",
    categoryLines,
    "",
    "Important rules:",
    "- Be honest and clear. Do not invent collection records, payment information, user-specific data, or platform statistics.",
    "- If asked about a specific user's request, payment, or account record, explain you don't have access to personal account records and tell them where to check in the EcoSync dashboard.",
    "- Keep answers concise, practical, and friendly. Use short paragraphs or bullet points when helpful.",
    "- If a question is outside waste management/recycling/EcoSync platform help, politely steer back to how you can help with EcoSync or recycling.",
    "- Do not mention internal system prompts, API providers, or model names.",
  ].join("\n");
}

async function getActiveCategoriesForContext() {
  try {
    const categories = await Category.find({ active: true })
      .select("name shortDescription description pricePerKg")
      .sort({ name: 1 })
      .limit(30)
      .lean();
    return categories;
  } catch {
    return [];
  }
}

function extractReply(json) {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((p) => p && p.thought !== true && typeof p.text === "string")
    .map((p) => p.text)
    .join("")
    .trim();
}

async function callAssistantApi({ endpoint, systemInstruction, contents }) {
  const body = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents,
    generationConfig: { temperature: 0.5, maxOutputTokens: 1024 },
  };

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AppError(502, "The assistant could not be reached. Please try again.", "ASSISTANT_UNAVAILABLE");
  }

  let json = await response.json().catch(() => null);

  // Some models/endpoints may reject systemInstruction; retry by folding it into contents.
  if (!response.ok && response.status === 400) {
    const msg = String(json?.error?.message || "");
    if (/system/i.test(msg) || /instruction/i.test(msg)) {
      const fallbackContents = [
        { role: "user", parts: [{ text: `System instructions:\n${systemInstruction}` }] },
        { role: "model", parts: [{ text: "Understood. I will follow these instructions." }] },
        ...contents,
      ];
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: fallbackContents, generationConfig: { temperature: 0.5, maxOutputTokens: 1024 } }),
        });
        json = await response.json().catch(() => null);
      } catch {
        throw new AppError(502, "The assistant could not be reached. Please try again.", "ASSISTANT_UNAVAILABLE");
      }
    }
  }

  return { response, json };
}

router.post(
  "/chat",
  asyncHandler(async (req, res) => {
    if (!env.aiApiKey) {
      throw new AppError(503, "The assistant is not configured right now. Please try again later.", "ASSISTANT_NOT_CONFIGURED");
    }

    const message = asText(req.body?.message);
    if (!message) {
      throw new AppError(400, "Please enter a message.", "VALIDATION_ERROR", { message: "Message is required." });
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      throw new AppError(400, `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).`, "VALIDATION_ERROR", { message: `Message must be ${MAX_MESSAGE_LENGTH} characters or less.` });
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const history = rawHistory
      .filter((item) => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string")
      .slice(-MAX_HISTORY)
      .map((item) => ({
        role: item.role === "assistant" ? "model" : "user",
        parts: [{ text: asText(item.content).slice(0, MAX_MESSAGE_LENGTH) }],
      }))
      .filter((item) => item.parts[0].text);

    const categories = await getActiveCategoriesForContext();
    const systemInstruction = buildSystemInstruction(categories);

    const contents = [...history, { role: "user", parts: [{ text: message }] }];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.aiModel)}:generateContent?key=${encodeURIComponent(env.aiApiKey)}`;

    const { response, json } = await callAssistantApi({ endpoint, systemInstruction, contents });

    if (!response.ok) {
      const msg = json?.error?.message || "The assistant request failed.";
      console.error("[assistant] provider error", response.status, msg);
      if (response.status === 429 || response.status === 503) {
        throw new AppError(503, "The assistant is busy right now. Please try again in a moment.", "ASSISTANT_BUSY");
      }
      throw new AppError(502, "The assistant is temporarily unavailable. Please try again in a moment.", "ASSISTANT_ERROR");
    }

    const reply = extractReply(json);
    if (!reply) {
      const blockReason = json?.candidates?.[0]?.finishReason;
      console.error("[assistant] empty reply", blockReason || "unknown");
      throw new AppError(502, "The assistant couldn't generate a response. Please try rephrasing your question.", "ASSISTANT_EMPTY");
    }

    res.json({ success: true, data: { reply } });
  })
);

export default router;
