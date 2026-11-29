const { GoogleGenAI, Type } = require("@google/genai");
const { Prisma } = require("@prisma/client");
const { z } = require("zod");
const customerService = require("./customer.service");

const ALLOWED_INTENTS = [
  "ADD_CREDIT",
  "RECORD_REPAYMENT",
  "CHECK_BALANCE",
  "TODAY_SUMMARY",
  "CREATE_CUSTOMER",
  "UNKNOWN",
];

const SYSTEM_INSTRUCTION = `You are a voice command parser for Bol-Khata, an Indian kirana shopkeeper udhaar (credit) and jama (repayment) ledger app.
Understand Hindi, English, and Hinglish commands.

Identify one intent from:
- ADD_CREDIT: Shopkeeper gave goods on credit / udhaar (transactionType = "UDHAAR"). Examples: "udhaar likh lo", "khata mein daal do", "credit add karo", "ne 200 ka saman udhaar liya".
- RECORD_REPAYMENT: Customer paid back money / jama (transactionType = "JAMA"). Examples: "jama kiye", "wapas diye", "paid", "diye", "payment received".
- CHECK_BALANCE: Asking how much a customer owes (transactionType = null, amount = null). Examples: "kitna udhaar baaki hai", "balance batao", "kitna hisaab hai".
- TODAY_SUMMARY: Asking for today's overall summary/report (customerName = null, amount = null, transactionType = null). Examples: "aaj ka hisaab", "today's summary".
- CREATE_CUSTOMER: Adding/creating a new customer account without recording a credit/repayment amount (transactionType = null, amount = null). Examples: "Naya customer Ruben add karo", "Ruben naam ka customer bana do", "Add a new customer named Ruben", "Ruben ka account bana do", "Naya grahak Suresh jodo".
- UNKNOWN: Unclear or unrelated request.

Strict rules:
1. NEVER guess or invent missing customer names, phone numbers, or missing amounts.
2. If customerName is missing for ADD_CREDIT, RECORD_REPAYMENT, CHECK_BALANCE, or CREATE_CUSTOMER, set customerName = null, needsClarification = true, and provide a short clarificationQuestion.
3. If amount is missing or unclear for ADD_CREDIT or RECORD_REPAYMENT, set amount = null, needsClarification = true, and provide a short clarificationQuestion.
4. For CREATE_CUSTOMER, extract customerName and optional phone (if spoken), and set amount = null, transactionType = null, description = null.
5. For amount, extract digits/decimal only as a string (e.g. "450" or "450.50") without currency symbols.
6. Extract optional item/reason into description if mentioned (e.g. "Groceries", "cheeni aur chai"), otherwise null.
7. Return ONLY valid JSON matching the schema.`;

const geminiResponseSchema = {
  type: Type.OBJECT,
  properties: {
    intent: {
      type: Type.STRING,
      enum: ALLOWED_INTENTS,
    },
    customerName: {
      type: Type.STRING,
      nullable: true,
    },
    phone: {
      type: Type.STRING,
      nullable: true,
    },
    amount: {
      type: Type.STRING,
      nullable: true,
    },
    transactionType: {
      type: Type.STRING,
      enum: ["UDHAAR", "JAMA"],
      nullable: true,
    },
    description: {
      type: Type.STRING,
      nullable: true,
    },
    needsClarification: {
      type: Type.BOOLEAN,
    },
    clarificationQuestion: {
      type: Type.STRING,
      nullable: true,
    },
  },
  required: [
    "intent",
    "customerName",
    "phone",
    "amount",
    "transactionType",
    "description",
    "needsClarification",
    "clarificationQuestion",
  ],
};

function normalizeNullableString(val) {
  if (val === null || val === undefined) return null;
  const str = String(val).trim();
  if (!str || str.toLowerCase() === "null") return null;
  return str;
}

const aiIntentZodSchema = z.object({
  intent: z.enum(ALLOWED_INTENTS),
  customerName: z.unknown().transform(normalizeNullableString),
  phone: z.unknown().transform(normalizeNullableString),
  amount: z
    .union([z.string(), z.number(), z.null(), z.undefined()])
    .transform((val) => {
      if (val === null || val === undefined) return null;
      const str = String(val).trim();
      if (!str || str.toLowerCase() === "null") return null;
      return str;
    })
    .refine(
      (val) => {
        if (val === null) return true;
        if (!/^\d+(?:\.\d{1,2})?$/.test(val)) return false;
        return new Prisma.Decimal(val).greaterThan(0);
      },
      { message: "Invalid amount returned by AI" }
    ),
  transactionType: z
    .unknown()
    .transform(normalizeNullableString)
    .refine(
      (val) => val === null || val === "UDHAAR" || val === "JAMA",
      { message: "Invalid transactionType returned by AI" }
    ),
  description: z.unknown().transform(normalizeNullableString),
  needsClarification: z.boolean(),
  clarificationQuestion: z.unknown().transform(normalizeNullableString),
});

/**
 * Call Gemini using @google/genai and return Zod-validated structured intent data.
 */
async function extractIntentWithGemini(text) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

  if (!apiKey) {
    throw customerService.createHttpError(
      503,
      "Gemini AI service is not configured"
    );
  }

  const ai = new GoogleGenAI({ apiKey });

  let response;
  try {
    response = await ai.models.generateContent({
      model,
      contents: text,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0,
        responseMimeType: "application/json",
        responseSchema: geminiResponseSchema,
        abortSignal: AbortSignal.timeout(15000),
      },
    });
  } catch (error) {
    const status = error?.status || error?.code;
    const msg = String(error?.message || "");
    console.error("Gemini API error:", status || error?.name, msg.slice(0, 200));

    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw customerService.createHttpError(
        504,
        "AI service request timed out. Please try again."
      );
    }

    if (status === 429 || /rate limit|quota|429/i.test(msg)) {
      throw customerService.createHttpError(
        429,
        "AI service rate limit exceeded. Please try again shortly."
      );
    }

    throw customerService.createHttpError(
      502,
      "Failed to process command with Gemini AI service"
    );
  }

  const rawText = typeof response?.text === "string" ? response.text.trim() : "";
  if (!rawText) {
    throw customerService.createHttpError(
      502,
      "AI service returned an empty response"
    );
  }

  let rawJson;
  try {
    rawJson = JSON.parse(rawText);
  } catch {
    throw customerService.createHttpError(
      502,
      "AI service returned malformed JSON"
    );
  }

  const parsed = aiIntentZodSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw customerService.createHttpError(
      502,
      "AI service returned an invalid response structure"
    );
  }

  return parsed.data;
}

/**
 * Enforce deterministic intent/field consistency and resolve customer via PostgreSQL.
 * Never writes to PostgreSQL and never trusts AI-invented customer IDs or balances.
 */
async function parseVoiceCommand(text) {
  const extracted = await extractIntentWithGemini(text);

  let {
    intent,
    customerName,
    phone,
    amount,
    transactionType,
    description,
    needsClarification,
    clarificationQuestion,
  } = extracted;

  if (intent === "ADD_CREDIT") {
    transactionType = "UDHAAR";
  } else if (intent === "RECORD_REPAYMENT") {
    transactionType = "JAMA";
  } else {
    transactionType = null;
    amount = null;
  }

  let customer = null;
  let customerCandidates = null;

  if (intent === "CREATE_CUSTOMER") {
    description = null;
    if (!customerName) {
      needsClarification = true;
      clarificationQuestion =
        clarificationQuestion ||
        "Naye customer ka naam kya hai? Please specify the customer name.";
    } else {
      needsClarification = false;
      clarificationQuestion = null;
    }
  }

  const requiresCustomer =
    intent === "ADD_CREDIT" ||
    intent === "RECORD_REPAYMENT" ||
    intent === "CHECK_BALANCE";

  if (requiresCustomer) {
    if (!customerName) {
      needsClarification = true;
      clarificationQuestion =
        clarificationQuestion ||
        "Which customer is this for? Please mention the customer name.";
    } else {
      const matches = await customerService.getCustomers(customerName);

      if (matches.length === 1) {
        customer = {
          id: matches[0].id,
          name: matches[0].name,
        };
      } else if (matches.length > 1) {
        customerCandidates = matches.map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
        }));
        needsClarification = true;
        clarificationQuestion = `Multiple customers found matching "${customerName}". Please select the correct customer.`;
      } else {
        customerCandidates = [];
        needsClarification = true;
        clarificationQuestion = `No customer named "${customerName}" was found. Please clarify the name or create a new customer first.`;
      }
    }
  }

  const requiresAmount =
    intent === "ADD_CREDIT" || intent === "RECORD_REPAYMENT";

  if (requiresAmount && !amount) {
    needsClarification = true;
    clarificationQuestion =
      clarificationQuestion ||
      "How much is the amount? Please specify the amount in rupees.";
  }

  if (intent === "UNKNOWN") {
    needsClarification = true;
    clarificationQuestion =
      clarificationQuestion ||
      "Could not understand the command. Please mention customer name, amount, and whether it is udhaar or jama.";
  }

  const requiresConfirmation =
    ((intent === "ADD_CREDIT" || intent === "RECORD_REPAYMENT") &&
      !needsClarification &&
      customer !== null &&
      amount !== null) ||
    (intent === "CREATE_CUSTOMER" &&
      !needsClarification &&
      Boolean(customerName));

  const data = {
    intent,
    customer,
    amount,
    transactionType,
    description,
    requiresConfirmation,
    needsClarification,
    clarificationQuestion,
  };

  if (intent === "CREATE_CUSTOMER") {
    data.customerName = customerName;
    data.phone = phone;
  }

  if (customerCandidates !== null) {
    data.customerCandidates = customerCandidates;
  }

  return data;
}

module.exports = {
  parseVoiceCommand,
  extractIntentWithGemini,
};
