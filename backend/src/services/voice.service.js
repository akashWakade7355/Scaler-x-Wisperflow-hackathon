const { GoogleGenAI, Type } = require("@google/genai");
const { Prisma } = require("@prisma/client");
const { z } = require("zod");
const customerService = require("./customer.service");

const ALLOWED_INTENTS = [
  "ADD_CREDIT",
  "RECORD_REPAYMENT",
  "REPAY_FULL_BALANCE",
  "CHECK_BALANCE",
  "TODAY_SUMMARY",
  "TODAY_UDHAAR_CUSTOMERS",
  "ALL_OUTSTANDING_CUSTOMERS",
  "CREATE_CUSTOMER",
  "UNKNOWN",
];

const SYSTEM_INSTRUCTION = `You are a voice command parser for Bol-Khata, an Indian kirana shopkeeper udhaar (credit) and jama (repayment) ledger app.
Understand Hindi, English, and Hinglish commands.

Identify one intent from:
- ADD_CREDIT: Shopkeeper gave goods on credit / udhaar (transactionType = "UDHAAR"). Examples: "udhaar likh lo", "khata mein daal do", "credit add karo", "ne 200 ka saman udhaar liya".
- RECORD_REPAYMENT: Customer paid back a specific partial/fixed amount / jama (transactionType = "JAMA"). Examples: "ne 200 rupaye jama kiye", "wapas diye 500", "paid 300".
- REPAY_FULL_BALANCE: Customer repaid or cleared their ENTIRE / FULL outstanding debt without specifying a number (transactionType = "JAMA", amount = null). Examples: "Ruben ne apna saara udhaar chuka diya", "Ruben ka poora hisaab clear kar do", "Ruben ka pura balance jama ho gaya", "Clear all outstanding dues of Ruben", "Ruben has repaid his entire debt", "Ruben ne saara paisa wapas kar diya".
- CHECK_BALANCE: Asking how much ONE specific named customer owes (transactionType = null, amount = null). Examples: "Raju ka balance batao", "Amit ka kitna udhaar baaki hai?".
- TODAY_SUMMARY: Asking for today's overall summary/report totals (customerName = null, amount = null, transactionType = null). Examples: "aaj ka hisaab", "today's summary".
- TODAY_UDHAAR_CUSTOMERS: Asking specifically for the list/table of customers who took udhaar/credit TODAY ("aaj" / "today") (customerName = null, amount = null, transactionType = null). Examples: "Aaj kis kis customer ne udhaar liya?", "Jin customers ne aaj udhaar liya hai unki list dikhao", "Show customers who took udhaar today", "Give me today's credit customer report".
- ALL_OUTSTANDING_CUSTOMERS: Asking for a general list/report of ALL customers who currently owe money / have pending udhaar (NOT a single named customer, and NOT limited to today) (customerName = null, amount = null, transactionType = null). Examples: "Show me the list of all customers who have taken udhaar", "Kin kin customers ka udhaar baaki hai?", "Kin kin logon ka udhaar baaki hai?", "Mujhe un sabhi customers ki list dikhao jinhone udhaar liya hai", "Sabhi udhaar wale customers dikhao", "Jin customers ka balance pending hai unki list dikhao", "Show me all customers who have outstanding debt", "Display the list of people who owe money", "Show all customers with pending balances".
- CREATE_CUSTOMER: Adding/creating a new customer account, optionally WITH an initial credit/udhaar amount (transactionType = null, amount = null). Examples: "Naya customer Ruben add karo", "Ruben naam ka customer bana do", "Add a new customer named Ruben", "Naya customer Rahul add karo aur 200 rupaye udhaar likho", "Rahul naam ka customer banao, usko 500 rupaye udhaar diya hai", "Create a new customer named Amit with an initial credit of 500 rupees", "Suresh ka account banao aur 1000 rupaye udhaar mein likho".
- UNKNOWN: Unclear or unrelated request.

Strict rules:
1. NEVER guess or invent missing customer names, phone numbers, or missing amounts.
2. Do NOT confuse ALL_OUTSTANDING_CUSTOMERS with CHECK_BALANCE: if the user asks for a list of multiple/all customers who owe udhaar ("kin kin", "sabhi", "all customers", "list of people") without naming a specific individual, ALWAYS choose ALL_OUTSTANDING_CUSTOMERS and set customerName = null, needsClarification = false.
3. If customerName is missing for ADD_CREDIT, RECORD_REPAYMENT, REPAY_FULL_BALANCE, CHECK_BALANCE (for an individual), or CREATE_CUSTOMER, set customerName = null, needsClarification = true, and provide a short clarificationQuestion.
4. If amount is missing or unclear for ADD_CREDIT or RECORD_REPAYMENT, set amount = null, needsClarification = true, and provide a short clarificationQuestion.
5. For REPAY_FULL_BALANCE, NEVER invent or extract a numeric amount — always set amount = null, transactionType = "JAMA", and needsClarification = false (unless customerName is missing).
6. For ALL_OUTSTANDING_CUSTOMERS, TODAY_UDHAAR_CUSTOMERS, and TODAY_SUMMARY, set customerName = null, amount = null, transactionType = null, needsClarification = false.
7. For CREATE_CUSTOMER:
   - Extract customerName, optional phone (if spoken), optional initialUdhaarAmount (if an initial credit/udhaar amount is spoken, digits/decimal only as string without currency symbols; otherwise null), and optional description (e.g. item/reason if spoken, otherwise null).
   - Always set amount = null and transactionType = null.
8. For amount in ADD_CREDIT or RECORD_REPAYMENT, extract digits/decimal only as a string (e.g. "450" or "450.50") without currency symbols, and initialUdhaarAmount = null.
9. Extract optional item/reason into description if mentioned (e.g. "Groceries", "cheeni aur chai"), otherwise null.
10. Return ONLY valid JSON matching the schema.`;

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
    initialUdhaarAmount: {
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
    "initialUdhaarAmount",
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

const optionalPositiveDecimalSchema = z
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
  );

const aiIntentZodSchema = z.object({
  intent: z.enum(ALLOWED_INTENTS),
  customerName: z.unknown().transform(normalizeNullableString),
  phone: z.unknown().transform(normalizeNullableString),
  initialUdhaarAmount: optionalPositiveDecimalSchema,
  amount: optionalPositiveDecimalSchema,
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
    initialUdhaarAmount,
    amount,
    transactionType,
    description,
    needsClarification,
    clarificationQuestion,
  } = extracted;

  if (intent === "ADD_CREDIT") {
    transactionType = "UDHAAR";
    initialUdhaarAmount = null;
  } else if (intent === "RECORD_REPAYMENT") {
    transactionType = "JAMA";
    initialUdhaarAmount = null;
  } else if (intent === "REPAY_FULL_BALANCE") {
    transactionType = "JAMA";
    amount = null;
    initialUdhaarAmount = null;
  } else if (intent === "CREATE_CUSTOMER") {
    initialUdhaarAmount = initialUdhaarAmount || amount || null;
    transactionType = null;
    amount = null;
  } else {
    transactionType = null;
    amount = null;
    initialUdhaarAmount = null;
  }

  let customer = null;
  let customerCandidates = null;
  let outstandingBalance = null;

  if (intent === "CREATE_CUSTOMER") {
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

  if (
    intent === "TODAY_SUMMARY" ||
    intent === "TODAY_UDHAAR_CUSTOMERS" ||
    intent === "ALL_OUTSTANDING_CUSTOMERS"
  ) {
    needsClarification = false;
    clarificationQuestion = null;
  }

  const requiresCustomer =
    intent === "ADD_CREDIT" ||
    intent === "RECORD_REPAYMENT" ||
    intent === "REPAY_FULL_BALANCE" ||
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

  if (intent === "REPAY_FULL_BALANCE" && customer !== null) {
    const balance = await customerService.getCustomerBalance(customer.id);
    outstandingBalance = balance.outstandingBalance;

    if (new Prisma.Decimal(balance.outstandingBalance).lessThanOrEqualTo(0)) {
      amount = "0.00";
      needsClarification = true;
      clarificationQuestion = `${customer.name} ka koi udhaar baaki nahi hai (Current balance: ₹0.00).`;
    } else {
      amount = balance.outstandingBalance;
      needsClarification = false;
      clarificationQuestion = null;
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
    (intent === "REPAY_FULL_BALANCE" &&
      !needsClarification &&
      customer !== null &&
      outstandingBalance !== null &&
      new Prisma.Decimal(outstandingBalance).greaterThan(0)) ||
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

  if (intent === "REPAY_FULL_BALANCE" && outstandingBalance !== null) {
    data.outstandingBalance = outstandingBalance;
  }

  if (intent === "CREATE_CUSTOMER") {
    data.customerName = customerName;
    data.phone = phone;
    data.initialUdhaarAmount = initialUdhaarAmount || null;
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
