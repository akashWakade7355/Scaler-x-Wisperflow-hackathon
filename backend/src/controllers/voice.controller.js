const { z } = require("zod");
const voiceService = require("../services/voice.service");
const { createHttpError } = require("../services/customer.service");

const parseVoiceSchema = z.object({
  text: z
    .string({ error: "Voice command text is required" })
    .trim()
    .min(1, "Voice command text is required")
    .max(1000, "Voice command text is too long"),
});

const resolveClarificationSchema = z.object({
  originalInput: z.string().trim().max(1000).optional().default(""),
  selectedOptionId: z.string().trim().min(1).max(64),
  intent: z.enum(voiceService.ALLOWED_CLARIFICATION_INTENTS, {
    error: "Invalid clarification option intent",
  }),
  parameters: z
    .object({
      customerId: z.union([z.number().int().positive(), z.null()]).optional(),
      customerName: z.union([z.string().trim().max(120), z.null()]).optional(),
      amount: z.union([z.string().trim().max(32), z.number(), z.null()]).optional(),
      transactionType: z.enum(["UDHAAR", "JAMA"]).nullable().optional(),
      description: z.union([z.string().trim().max(500), z.null()]).optional(),
    })
    .optional()
    .default({}),
});

async function parseVoice(req, res, next) {
  try {
    const parsed = parseVoiceSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid request body";
      return next(createHttpError(400, message));
    }

    const result = await voiceService.parseVoiceCommand(parsed.data.text);

    return res.status(200).json({
      success: true,
      message: "Command interpreted successfully",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function resolveClarification(req, res, next) {
  try {
    const parsed = resolveClarificationSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid clarification payload";
      return next(createHttpError(400, message));
    }

    const result = await voiceService.resolveClarificationChoice(parsed.data);

    return res.status(200).json({
      success: true,
      message: "Clarification option processed",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  parseVoice,
  resolveClarification,
};
