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

module.exports = {
  parseVoice,
};
