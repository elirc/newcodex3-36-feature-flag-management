import crypto from "node:crypto";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { z } from "zod";

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json());

const flags = [
  { id: "flag-1", environment: "production", key: "new_checkout", enabled: true, rollout: 25, rules: [{ field: "plan", op: "eq", value: "pro" }] },
  { id: "flag-2", environment: "production", key: "ai_assist", enabled: false, rollout: 0, rules: [] }
];

app.get("/health", (_req, res) => res.json({ ok: true, service: "feature-flag-management" }));
app.get("/api/flags", (_req, res) => res.json(flags));

app.patch("/api/flags/:flagId", (req, res) => {
  const input = z.object({ enabled: z.boolean().optional(), rollout: z.number().int().min(0).max(100).optional() }).parse(req.body);
  const flag = flags.find((item) => item.id === req.params.flagId);
  if (!flag) return res.sendStatus(404);
  Object.assign(flag, input);
  res.json(flag);
});

app.post("/sdk/evaluate", (req, res) => {
  const input = z.object({ flagKey: z.string(), userKey: z.string(), attributes: z.record(z.unknown()).default({}) }).parse(req.body);
  const flag = flags.find((item) => item.key === input.flagKey);
  if (!flag || !flag.enabled) return res.json({ enabled: false, reason: "off" });
  const bucket = bucketUser(input.flagKey, input.userKey);
  const targeted = flag.rules.some((rule) => input.attributes[rule.field] === rule.value);
  res.json({ enabled: targeted || bucket < flag.rollout, bucket, reason: targeted ? "target_match" : "percentage_rollout" });
});

function bucketUser(flagKey: string, userKey: string) {
  const hash = crypto.createHash("sha256").update(`${flagKey}:${userKey}`).digest("hex");
  return parseInt(hash.slice(0, 8), 16) % 100;
}

app.listen(process.env.PORT ?? 4036, () => console.log("Feature Flag API listening"));
