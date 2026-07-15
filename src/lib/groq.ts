import Groq from "groq-sdk";
import type { Category, Severity } from "./types";

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

export interface HazardClassification {
  title: string;
  category: Category;
  severity: Severity;
  description: string;
}

// Groq Vision: analyze a hazard photo and classify it
export async function classifyHazardImage(imageDataUrl: string): Promise<HazardClassification> {
  const completion = await groq.chat.completions.create({
    model: "qwen/qwen3.6-27b",
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Look at this photo of a potential civic hazard. Respond with ONLY a JSON object,
no markdown fences, no preamble, with this exact shape:
{
  "title": "short 6-10 word description of the hazard",
  "category": "pothole" | "streetlight" | "electrical" | "water" | "garbage" | "road_damage" | "other",
  "severity": "low" | "medium" | "high" | "critical",
  "description": "2-3 sentence factual description of what's visible, for a formal complaint"
}
Severity should reflect real danger to public safety (e.g. exposed live wiring or a deep pothole
on a busy road is critical/high; a minor cosmetic issue is low).`,
          },
          { type: "image_url", image_url: { url: imageDataUrl } },
        ],
      },
    ],
    temperature: 0.2,
    response_format: { type: "json_object" },
  });

  const content = completion.choices[0]?.message?.content ?? "{}";
  return JSON.parse(content) as HazardClassification;
}

// Groq AI: draft a formal complaint from the classification + location
export async function draftComplaint(
  classification: HazardClassification,
  address: string
): Promise<string> {
  const completion = await groq.chat.completions.create({
    model: "openai/gpt-oss-120b",
    messages: [
      {
        role: "system",
        content:
          "You draft short, formal, properly-toned civic complaints addressed to a local municipal authority. Be factual, concise, and professional. 3-4 sentences plus a closing request for action. No markdown.",
      },
      {
        role: "user",
        content: `Hazard type: ${classification.category}
Severity: ${classification.severity}
Description: ${classification.description}
Location: ${address}

Draft the formal complaint.`,
      },
    ],
    temperature: 0.3,
  });

  return completion.choices[0]?.message?.content ?? "";
}

export interface DuplicateCandidate {
  id: string;
  title: string;
  description: string;
  distanceMeters: number;
}

export interface DuplicateMatch {
  id: string;
  title: string;
  score: number;
}

// Groq AI: given nearby existing hazards, decide if any are likely the same as the new one
export async function detectDuplicates(
  newHazard: { title: string; description: string },
  candidates: DuplicateCandidate[]
): Promise<DuplicateMatch[]> {
  if (candidates.length === 0) return [];

  const completion = await groq.chat.completions.create({
    model: "openai/gpt-oss-120b",
    messages: [
      {
        role: "system",
        content: `You detect duplicate civic hazard reports. Given a new report and a list of nearby
existing reports (with distance in meters), decide which existing reports are LIKELY describing
the same physical hazard. Respond with ONLY a JSON object, no markdown, in this shape:
{ "matches": [{ "id": "...", "score": 0.0-1.0 }] }
Only include matches with score > 0.6. Consider both description similarity AND distance —
reports more than ~100m apart are unlikely to be the same hazard even if similar.`,
      },
      {
        role: "user",
        content: `New report:
Title: ${newHazard.title}
Description: ${newHazard.description}

Nearby existing reports:
${candidates
  .map(
    (c, i) =>
      `${i + 1}. id=${c.id}, distance=${Math.round(c.distanceMeters)}m, title="${c.title}", description="${c.description}"`
  )
  .join("\n")}`,
      },
    ],
    temperature: 0.1,
    response_format: { type: "json_object" },
  });

  const content = completion.choices[0]?.message?.content ?? "{}";
  const parsed = JSON.parse(content) as { matches: { id: string; score: number }[] };

  return parsed.matches.map((m) => {
    const candidate = candidates.find((c) => c.id === m.id);
    return { id: m.id, title: candidate?.title ?? "", score: m.score };
  });
}
