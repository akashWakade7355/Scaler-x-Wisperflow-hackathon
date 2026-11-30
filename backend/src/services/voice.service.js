const { GoogleGenAI, Type } = require("@google/genai");
const { Prisma } = require("@prisma/client");
const { z } = require("zod");
const customerService = require("./customer.service");
const dashboardService = require("./dashboard.service");

const ALLOWED_INTENTS = [
  "ADD_CREDIT",
  "RECORD_REPAYMENT",
  "REPAY_FULL_BALANCE",
  "CHECK_BALANCE",
  "GET_INITIAL_UDHAAR",
  "GET_CUSTOMER_TRANSACTIONS",
  "TODAY_SUMMARY",
  "TODAY_UDHAAR_CUSTOMERS",
  "ALL_OUTSTANDING_CUSTOMERS",
  "CREATE_CUSTOMER",
  "UNKNOWN",
];

const ALLOWED_CLARIFICATION_INTENTS = [
  "CHECK_BALANCE",
  "GET_CUSTOMER_BALANCE",
  "GET_INITIAL_UDHAAR",
  "GET_CUSTOMER_TRANSACTIONS",
  "TODAY_SUMMARY",
  "TODAY_UDHAAR_CUSTOMERS",
  "ALL_OUTSTANDING_CUSTOMERS",
  "ADD_CREDIT",
  "RECORD_REPAYMENT",
  "REPAY_FULL_BALANCE",
  "CREATE_CUSTOMER",
];

const SYSTEM_INSTRUCTION = `You are a voice command parser for Bol-Khata, an Indian kirana shopkeeper udhaar (credit) and jama (repayment) ledger app.
Understand Hindi, English, and Hinglish commands.

Identify one primary intent from:
- ADD_CREDIT: Shopkeeper gave goods on credit / udhaar (transactionType = "UDHAAR"). Examples: "udhaar likh lo", "khata mein daal do", "credit add karo", "ne 200 ka saman udhaar liya".
- RECORD_REPAYMENT: Customer paid back a specific partial/fixed amount / jama (transactionType = "JAMA"). Examples: "ne 200 rupaye jama kiye", "wapas diye 500", "paid 300".
- REPAY_FULL_BALANCE: Customer repaid or cleared their ENTIRE / FULL outstanding debt without specifying a number (transactionType = "JAMA", amount = null). Examples: "Ruben ne apna saara udhaar chuka diya", "Ruben ka poora hisaab clear kar do", "Ruben ka pura balance jama ho gaya", "Clear all outstanding dues of Ruben", "Ruben has repaid his entire debt", "Ruben ne saara paisa wapas kar diya".
- CHECK_BALANCE: Asking specifically how much ONE named customer currently owes (transactionType = null, amount = null). Examples: "Raju ka balance batao", "Amit ka kitna udhaar baaki hai?", "Kitna balance hai Rahul ka?", "Rahul ne kitna udhaar liya tha?".
- GET_INITIAL_UDHAAR: Asking explicitly and clearly (with no ASR typos or ambiguity) for ONE named customer's FIRST / initial udhaar transaction (transactionType = null, amount = null). Examples: "Sahil ka pehla udhaar transaction dikhao", "Show Rahul's first udhaar entry".
- GET_CUSTOMER_TRANSACTIONS: Asking explicitly and clearly for ONE named customer's complete transaction history / ledger (transactionType = null, amount = null). Examples: "Sahil ka poora transaction history dikhao", "Show all transactions of Amit".
- TODAY_SUMMARY: Asking for today's overall summary/report totals (customerName = null, amount = null, transactionType = null). Examples: "aaj ka hisaab", "today's summary".
- TODAY_UDHAAR_CUSTOMERS: Asking specifically for the list/table of customers who took udhaar/credit TODAY ("aaj" / "today") (customerName = null, amount = null, transactionType = null). Examples: "Aaj kis kis customer ne udhaar liya?", "Jin customers ne aaj udhaar liya hai unki list dikhao", "Show customers who took udhaar today", "Give me today's credit customer report".
- ALL_OUTSTANDING_CUSTOMERS: Asking for a general list/report of ALL customers who currently owe money / have pending udhaar (NOT a single named customer, and NOT limited to today) (customerName = null, amount = null, transactionType = null). Examples: "Show me the list of all customers who have taken udhaar", "Kin kin customers ka udhaar baaki hai?", "Kin kin logon ka udhaar baaki hai?", "Mujhe un sabhi customers ki list dikhao jinhone udhaar liya hai", "Sabhi udhaar wale customers dikhao", "Jin customers ka balance pending hai unki list dikhao", "Show me all customers who have outstanding debt", "Display the list of people who owe money", "Show all customers with pending balances".
- CREATE_CUSTOMER: Adding/creating a new customer account, optionally WITH an initial credit/udhaar amount (transactionType = null, amount = null). Examples: "Naya customer Ruben add karo", "Ruben naam ka customer bana do", "Add a new customer named Ruben", "Naya customer Rahul add karo aur 200 rupaye udhaar likho", "Rahul naam ka customer banao, usko 500 rupaye udhaar diya hai", "Create a new customer named Amit with an initial credit of 500 rupees", "Suresh ka account banao aur 1000 rupaye udhaar mein likho".
- UNKNOWN: Unclear, incomplete, or genuinely ambiguous request.

Interactive Clarification Rules:
1. NEVER show clarification if the user's request is clear and unambiguous! Clear examples that MUST execute directly with needsClarification = false and clarificationOptions = null:
   - "Kitna balance hai Rahul ka?" -> CHECK_BALANCE
   - "Rahul ne kitna udhaar liya tha?" -> CHECK_BALANCE
   - "Amit ke 500 rupaye udhaar likho" -> ADD_CREDIT
   - "Aaj ka hisaab" -> TODAY_SUMMARY
2. When meaningful ambiguity exists — including:
   - garbled/ASR-confused words like "udaharan" (example vs udhaar) in "Show me the initial udaharan of Sahil" / "Show me the initial udaharan of Rohit",
   - vague customer queries like "Rahul ka hisaab dikhao" or "Rohit ka details dikhao" (could mean current balance, initial udhaar, or complete transaction history),
   - missing transaction direction like "Sahil 500" or "Rohit 500" (could be ADD_CREDIT, RECORD_REPAYMENT, or CHECK_BALANCE),
   - vague general requests without enough specifics:
   ALWAYS set needsClarification = true (even if you tentatively recognize a related intent).
   Preserve any clearly identified customerName and numeric amount.
   Provide a short, helpful clarificationQuestion.
   Generate EXACTLY 3 distinct, non-repetitive contextual options in clarificationOptions!
   - Each option MUST have: id ("option_1", "option_2", "option_3"), a short title, a brief description, a valid intent from ALLOWED_CLARIFICATION_INTENTS (CHECK_BALANCE, GET_CUSTOMER_BALANCE, GET_INITIAL_UDHAAR, GET_CUSTOMER_TRANSACTIONS, TODAY_SUMMARY, TODAY_UDHAAR_CUSTOMERS, ALL_OUTSTANDING_CUSTOMERS, ADD_CREDIT, RECORD_REPAYMENT, REPAY_FULL_BALANCE, CREATE_CUSTOMER), plus customerName, amount, transactionType, and descriptionParam as appropriate.
3. NEVER guess or invent missing customer names, phone numbers, or missing amounts.
4. Do NOT confuse ALL_OUTSTANDING_CUSTOMERS with CHECK_BALANCE: if the user asks for a list of multiple/all customers who owe udhaar without naming a specific individual, ALWAYS choose ALL_OUTSTANDING_CUSTOMERS and set customerName = null, needsClarification = false, clarificationOptions = null.
5. For REPAY_FULL_BALANCE, NEVER invent or extract a numeric amount — always set amount = null, transactionType = "JAMA", and needsClarification = false (unless customerName is missing).
6. For CREATE_CUSTOMER, extract customerName, optional phone, optional initialUdhaarAmount (digits/decimal string only), optional description; set amount = null, transactionType = null.
7. For ADD_CREDIT or RECORD_REPAYMENT, extract digits/decimal string into amount, initialUdhaarAmount = null.
8. Return ONLY valid JSON matching the schema.`;

const geminiClarificationOptionSchema = {
  type: Type.OBJECT,
  properties: {
    id: { type: Type.STRING },
    title: { type: Type.STRING },
    description: { type: Type.STRING },
    intent: { type: Type.STRING, enum: ALLOWED_CLARIFICATION_INTENTS },
    customerName: { type: Type.STRING, nullable: true },
    amount: { type: Type.STRING, nullable: true },
    transactionType: { type: Type.STRING, enum: ["UDHAAR", "JAMA"], nullable: true },
    descriptionParam: { type: Type.STRING, nullable: true },
  },
  required: ["id", "title", "description", "intent"],
};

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
    clarificationOptions: {
      type: Type.ARRAY,
      items: geminiClarificationOptionSchema,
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

const aiClarificationOptionZodSchema = z.object({
  id: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(160),
  intent: z.enum(ALLOWED_CLARIFICATION_INTENTS),
  customerName: z.unknown().transform(normalizeNullableString).optional(),
  amount: optionalPositiveDecimalSchema.optional(),
  transactionType: z
    .unknown()
    .transform(normalizeNullableString)
    .refine(
      (val) => val === null || val === "UDHAAR" || val === "JAMA",
      { message: "Invalid option transactionType" }
    )
    .optional(),
  descriptionParam: z.unknown().transform(normalizeNullableString).optional(),
});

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
  clarificationOptions: z.unknown().optional().nullable(),
});

function canonicalizeIntent(intent) {
  return intent === "GET_CUSTOMER_BALANCE" ? "CHECK_BALANCE" : intent;
}

/**
 * Build contextual fallback options so ambiguous queries always return exactly 3 distinct, valid options.
 */
function buildContextualFallbackOptions({ customerName, customer, amount, description }) {
  const displayCustomer = customer?.name || customerName || null;
  const customerId = customer?.id || null;

  if (displayCustomer && amount) {
    return [
      {
        id: "option_1",
        title: `Add ₹${amount} Udhaar`,
        description: `Record ₹${amount} credit given to ${displayCustomer} (requires confirmation)`,
        intent: "ADD_CREDIT",
        parameters: {
          customerId,
          customerName: displayCustomer,
          amount,
          transactionType: "UDHAAR",
          description,
        },
      },
      {
        id: "option_2",
        title: `Record ₹${amount} Jama`,
        description: `Record ₹${amount} repayment from ${displayCustomer} (requires confirmation)`,
        intent: "RECORD_REPAYMENT",
        parameters: {
          customerId,
          customerName: displayCustomer,
          amount,
          transactionType: "JAMA",
          description,
        },
      },
      {
        id: "option_3",
        title: `Check ${displayCustomer}'s balance`,
        description: `See how much ${displayCustomer} currently owes`,
        intent: "GET_CUSTOMER_BALANCE",
        parameters: {
          customerId,
          customerName: displayCustomer,
          amount: null,
          transactionType: null,
          description: null,
        },
      },
    ];
  }

  if (displayCustomer) {
    return [
      {
        id: "option_1",
        title: "Current outstanding balance",
        description: `See how much ${displayCustomer} currently owes`,
        intent: "GET_CUSTOMER_BALANCE",
        parameters: {
          customerId,
          customerName: displayCustomer,
          amount: null,
          transactionType: null,
          description: null,
        },
      },
      {
        id: "option_2",
        title: "Initial Udhaar transaction",
        description: `See ${displayCustomer}'s first recorded credit transaction`,
        intent: "GET_INITIAL_UDHAAR",
        parameters: {
          customerId,
          customerName: displayCustomer,
          amount: null,
          transactionType: null,
          description: null,
        },
      },
      {
        id: "option_3",
        title: "Complete transaction history",
        description: `See all Udhaar and Jama transactions of ${displayCustomer}`,
        intent: "GET_CUSTOMER_TRANSACTIONS",
        parameters: {
          customerId,
          customerName: displayCustomer,
          amount: null,
          transactionType: null,
          description: null,
        },
      },
    ];
  }

  return [
    {
      id: "option_1",
      title: "Today's summary",
      description: "See today's Udhaar, Jama, and total outstanding",
      intent: "TODAY_SUMMARY",
      parameters: {
        customerId: null,
        customerName: null,
        amount: null,
        transactionType: null,
        description: null,
      },
    },
    {
      id: "option_2",
      title: "Pending balance customers",
      description: "Show all customers who currently owe udhaar",
      intent: "ALL_OUTSTANDING_CUSTOMERS",
      parameters: {
        customerId: null,
        customerName: null,
        amount: null,
        transactionType: null,
        description: null,
      },
    },
    {
      id: "option_3",
      title: "Today's Udhaar customers",
      description: "Show customers who took udhaar today",
      intent: "TODAY_UDHAAR_CUSTOMERS",
      parameters: {
        customerId: null,
        customerName: null,
        amount: null,
        transactionType: null,
        description: null,
      },
    },
  ];
}

/**
 * Validate AI-generated clarification options and guarantee exactly 3 distinct, safe options.
 */
function normalizeClarificationOptions({ rawOptions, customerName, customer, amount, description }) {
  const valid = [];
  const seenKeys = new Set();

  if (Array.isArray(rawOptions)) {
    for (const candidate of rawOptions) {
      const parsed = aiClarificationOptionZodSchema.safeParse(candidate);
      if (!parsed.success) continue;

      const opt = parsed.data;
      const canonical = canonicalizeIntent(opt.intent);

      // Avoid proposing write intents that lack a concrete customer or amount unless REPAY_FULL_BALANCE / CREATE_CUSTOMER
      const resolvedCustomerName = opt.customerName ?? customer?.name ?? customerName ?? null;
      const resolvedAmount = opt.amount ?? amount ?? null;

      if ((canonical === "ADD_CREDIT" || canonical === "RECORD_REPAYMENT") && (!resolvedCustomerName || !resolvedAmount)) {
        continue;
      }
      if (
        (canonical === "CHECK_BALANCE" ||
          canonical === "GET_INITIAL_UDHAAR" ||
          canonical === "GET_CUSTOMER_TRANSACTIONS" ||
          canonical === "REPAY_FULL_BALANCE" ||
          canonical === "CREATE_CUSTOMER") &&
        !resolvedCustomerName
      ) {
        continue;
      }

      const txType =
        canonical === "ADD_CREDIT"
          ? "UDHAAR"
          : canonical === "RECORD_REPAYMENT" || canonical === "REPAY_FULL_BALANCE"
          ? "JAMA"
          : null;

      const dedupeKey = `${canonical}:${txType || ""}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      valid.push({
        id: `option_${valid.length + 1}`,
        title: opt.title,
        description: opt.description,
        intent: opt.intent,
        parameters: {
          customerId: customer?.id ?? null,
          customerName: resolvedCustomerName,
          amount: canonical === "ADD_CREDIT" || canonical === "RECORD_REPAYMENT" ? resolvedAmount : null,
          transactionType: txType,
          description: opt.descriptionParam ?? description ?? null,
        },
      });

      if (valid.length === 3) break;
    }
  }

  if (valid.length < 3) {
    const fallbacks = buildContextualFallbackOptions({
      customerName,
      customer,
      amount,
      description,
    });
    for (const fb of fallbacks) {
      const dedupeKey = `${canonicalizeIntent(fb.intent)}:${fb.parameters.transactionType || ""}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      valid.push({
        ...fb,
        id: `option_${valid.length + 1}`,
      });
      if (valid.length === 3) break;
    }
  }

  return valid.slice(0, 3);
}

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
 * Resolve customer by ID or name search, returning resolved customer or candidate list.
 */
async function resolveCustomerRecord({ customerId, customerName }) {
  if (customerId !== undefined && customerId !== null) {
    const existing = await customerService.getCustomerById(customerId);
    return {
      customer: { id: existing.id, name: existing.name },
      customerCandidates: null,
      clarificationQuestion: null,
    };
  }

  if (!customerName) {
    return {
      customer: null,
      customerCandidates: null,
      clarificationQuestion: "Which customer is this for? Please mention the customer name.",
    };
  }

  const matches = await customerService.getCustomers(customerName);

  if (matches.length === 1) {
    return {
      customer: { id: matches[0].id, name: matches[0].name },
      customerCandidates: null,
      clarificationQuestion: null,
    };
  }

  if (matches.length > 1) {
    return {
      customer: null,
      customerCandidates: matches.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
      })),
      clarificationQuestion: `Multiple customers found matching "${customerName}". Please select the correct customer.`,
    };
  }

  return {
    customer: null,
    customerCandidates: [],
    clarificationQuestion: `No customer named "${customerName}" was found. Please clarify the name or create a new customer first.`,
  };
}

/**
 * Check whether the raw transcript contains an explicit Udhaar/Jama direction or action word.
 * Prevents bare "<Name> <Amount>" inputs like "Rohit 500" from silently defaulting to a write intent.
 */
function hasExplicitTransactionDirection(text) {
  return /\b(udhaar|udhar|credit|debit|karz|loan|jama|wapas|vapas|repay|repayment|paid|pay|received|receive|return|returned|settle|settled|clear|chuka|chukaya|chukaye|diya|diye|de\s+do|dedo|liya|liye|le\s+lo|lelo|mila|mile|bheja|bheje|likho|likh|jodo|add|added|record|entry|gave|give|lent|lend|borrowed|borrow|took|take|lena|dena|baaki|baki)\b/i.test(
    String(text || "")
  );
}

/**
 * Enforce deterministic intent/field consistency and resolve customer via PostgreSQL.
 * Never writes to PostgreSQL and never trusts AI-invented customer IDs or balances.
 */
async function parseVoiceCommand(text) {
  const extracted = await extractIntentWithGemini(text);
  // Force clarification for ambiguous typo "udaharan" which can be misinterpreted as "udhaar".
  if (/\budaharan\b/i.test(text)) {
    // Treat as unknown intent to trigger clarification flow with 3 options.
    extracted.intent = "UNKNOWN";
    extracted.needsClarification = true;
  }

  // Force clarification for ambiguous typo "udaharan" (means "udhaar" but ambiguous)
  if (/\budaharan\b/i.test(text)) {
    // Mark as ambiguous to trigger clarification flow
    extracted.needsClarification = true;
    // Preserve intent (could be resolved later) but let clarification generation handle it
  }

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
    clarificationOptions,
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
    if (!needsClarification) {
      amount = null;
    }
    initialUdhaarAmount = null;
  }

  let customer = null;
  let customerCandidates = null;
  let outstandingBalance = null;
  let resolvedOptions = [];

  if (intent === "CREATE_CUSTOMER") {
    if (!customerName) {
      needsClarification = true;
      clarificationQuestion =
        clarificationQuestion ||
        "Naye customer ka naam kya hai? Please specify the customer name.";
    } else if (!needsClarification) {
      clarificationQuestion = null;
    }
  }

  if (
    (intent === "TODAY_SUMMARY" ||
      intent === "TODAY_UDHAAR_CUSTOMERS" ||
      intent === "ALL_OUTSTANDING_CUSTOMERS") &&
    !needsClarification
  ) {
    clarificationQuestion = null;
  }

  const requiresCustomer =
    intent === "ADD_CREDIT" ||
    intent === "RECORD_REPAYMENT" ||
    intent === "REPAY_FULL_BALANCE" ||
    intent === "CHECK_BALANCE" ||
    intent === "GET_INITIAL_UDHAAR" ||
    intent === "GET_CUSTOMER_TRANSACTIONS";

  if (requiresCustomer || (needsClarification && customerName && intent !== "CREATE_CUSTOMER")) {
    const resolved = await resolveCustomerRecord({ customerName });

    if (resolved.customer) {
      customer = resolved.customer;
    } else if (resolved.customerCandidates !== null && resolved.customerCandidates.length === 0) {
      // Unknown customer: surface missing-customer message immediately rather than offering futile query options
      customerCandidates = [];
      needsClarification = true;
      clarificationQuestion = resolved.clarificationQuestion;
    } else if (!needsClarification && resolved.customerCandidates && resolved.customerCandidates.length > 1) {
      // Clear intent + duplicate customer names: ask user to pick the customer directly
      customerCandidates = resolved.customerCandidates;
      needsClarification = true;
      clarificationQuestion = resolved.clarificationQuestion;
    } else if (requiresCustomer && !customerName) {
      needsClarification = true;
      clarificationQuestion = clarificationQuestion || resolved.clarificationQuestion;
    }
  }

  if (intent === "REPAY_FULL_BALANCE" && customer !== null && !needsClarification) {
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

  if (
    requiresAmount &&
    amount &&
    !needsClarification &&
    !hasExplicitTransactionDirection(text)
  ) {
    needsClarification = true;
    const subjectName = customer?.name || customerName || "Customer";
    clarificationQuestion = `${subjectName} ke ₹${amount} ke sath kya karna hai? Udhaar likhna hai, jama karna hai, ya balance check karna hai?`;
  }

  if (intent === "UNKNOWN") {
    needsClarification = true;
  }

  // Generate 3 interactive clarification options whenever intent/meaning is ambiguous
  // (and we aren't solely blocked on missing customer or duplicate customer selection).
  const isBlockedOnCustomerLookup =
    customerCandidates !== null ||
    (requiresCustomer && !customerName && !amount);

  if (needsClarification && !isBlockedOnCustomerLookup && intent !== "REPAY_FULL_BALANCE") {
    resolvedOptions = normalizeClarificationOptions({
      rawOptions: clarificationOptions,
      customerName,
      customer,
      amount,
      description,
    });
    const subjectName = customer?.name || customerName;
    if (!clarificationQuestion) {
      clarificationQuestion = subjectName
        ? `I understood that you are asking about ${subjectName}, but I need to confirm what information you want.`
        : "I need to confirm what action or report you want to see.";
    }
  } else if (needsClarification && intent === "UNKNOWN") {
    resolvedOptions = normalizeClarificationOptions({
      rawOptions: clarificationOptions,
      customerName,
      customer,
      amount,
      description,
    });
    clarificationQuestion =
      clarificationQuestion ||
      "Could not understand the command clearly. Please choose one of the options below.";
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

  const status = needsClarification
    ? "clarification_required"
    : requiresConfirmation
    ? "confirmation_required"
    : "ready";

  const data = {
    status,
    originalInput: text,
    identifiedCustomer: customer?.name || customerName || null,
    intent,
    customer,
    amount: needsClarification ? null : amount,
    transactionType: needsClarification ? null : transactionType,
    description,
    requiresConfirmation,
    needsClarification,
    clarificationQuestion,
    options: resolvedOptions,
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

/**
 * Execute or prepare a user-selected clarification option safely using PostgreSQL truth.
 * Read-only intents return real PostgreSQL data; write intents only prepare confirmation payloads.
 */
async function resolveClarificationChoice({
  originalInput,
  selectedOptionId,
  intent,
  parameters = {},
}) {
  const canonicalIntent = canonicalizeIntent(intent);
  if (!ALLOWED_INTENTS.includes(canonicalIntent) || canonicalIntent === "UNKNOWN") {
    throw customerService.createHttpError(400, "Unsupported clarification intent");
  }

  const rawCustomerId = parameters?.customerId ?? null;
  const rawCustomerName = normalizeNullableString(parameters?.customerName);
  const rawAmount = parameters?.amount ?? null;
  const rawDescription = normalizeNullableString(parameters?.description);

  const needsCustomer =
    canonicalIntent === "CHECK_BALANCE" ||
    canonicalIntent === "GET_INITIAL_UDHAAR" ||
    canonicalIntent === "GET_CUSTOMER_TRANSACTIONS" ||
    canonicalIntent === "ADD_CREDIT" ||
    canonicalIntent === "RECORD_REPAYMENT" ||
    canonicalIntent === "REPAY_FULL_BALANCE";

  let customer = null;
  if (needsCustomer) {
    const resolved = await resolveCustomerRecord({
      customerId: rawCustomerId,
      customerName: rawCustomerName,
    });

    if (!resolved.customer) {
      return {
        status: "clarification_required",
        selectedOptionId,
        originalInput: originalInput || "",
        identifiedCustomer: rawCustomerName,
        intent: canonicalIntent,
        parsed: {
          status: "clarification_required",
          originalInput: originalInput || "",
          identifiedCustomer: rawCustomerName,
          intent: canonicalIntent,
          customer: null,
          amount: rawAmount,
          transactionType:
            canonicalIntent === "ADD_CREDIT"
              ? "UDHAAR"
              : canonicalIntent === "RECORD_REPAYMENT" ||
                canonicalIntent === "REPAY_FULL_BALANCE"
              ? "JAMA"
              : null,
          description: rawDescription,
          requiresConfirmation: false,
          needsClarification: true,
          clarificationQuestion: resolved.clarificationQuestion,
          customerCandidates: resolved.customerCandidates ?? [],
          options: [],
        },
      };
    }
    customer = resolved.customer;
  }

  // Read-only query execution
  if (canonicalIntent === "CHECK_BALANCE") {
    const balance = await customerService.getCustomerBalance(customer.id);
    return {
      status: "resolved",
      selectedOptionId,
      intent: "CHECK_BALANCE",
      resultType: "CUSTOMER_BALANCE",
      data: balance,
    };
  }

  if (canonicalIntent === "GET_INITIAL_UDHAAR") {
    const initialReport = await customerService.getInitialUdhaarTransaction(customer.id);
    return {
      status: "resolved",
      selectedOptionId,
      intent: "GET_INITIAL_UDHAAR",
      resultType: "INITIAL_UDHAAR",
      data: initialReport,
    };
  }

  if (canonicalIntent === "GET_CUSTOMER_TRANSACTIONS") {
    const ledger = await customerService.getCustomerLedger(customer.id);
    return {
      status: "resolved",
      selectedOptionId,
      intent: "GET_CUSTOMER_TRANSACTIONS",
      resultType: "CUSTOMER_LEDGER",
      data: ledger,
    };
  }

  if (canonicalIntent === "TODAY_SUMMARY") {
    const summary = await dashboardService.getDashboardSummary();
    return {
      status: "resolved",
      selectedOptionId,
      intent: "TODAY_SUMMARY",
      resultType: "TODAY_SUMMARY",
      data: summary,
    };
  }

  if (canonicalIntent === "TODAY_UDHAAR_CUSTOMERS") {
    const report = await dashboardService.getTodayUdhaarCustomers();
    return {
      status: "resolved",
      selectedOptionId,
      intent: "TODAY_UDHAAR_CUSTOMERS",
      resultType: "TODAY_UDHAAR_CUSTOMERS",
      data: report,
    };
  }

  if (canonicalIntent === "ALL_OUTSTANDING_CUSTOMERS") {
    const report = await dashboardService.getOutstandingCustomers();
    return {
      status: "resolved",
      selectedOptionId,
      intent: "ALL_OUTSTANDING_CUSTOMERS",
      resultType: "ALL_OUTSTANDING_CUSTOMERS",
      data: report,
    };
  }

  // Write intents: NEVER execute directly; return confirmation payload for shopkeeper approval
  if (canonicalIntent === "REPAY_FULL_BALANCE") {
    const balance = await customerService.getCustomerBalance(customer.id);
    const hasDebt = new Prisma.Decimal(balance.outstandingBalance).greaterThan(0);

    return {
      status: hasDebt ? "confirmation_required" : "clarification_required",
      selectedOptionId,
      intent: "REPAY_FULL_BALANCE",
      parsed: {
        status: hasDebt ? "confirmation_required" : "clarification_required",
        originalInput: originalInput || "",
        identifiedCustomer: customer.name,
        intent: "REPAY_FULL_BALANCE",
        customer,
        amount: hasDebt ? balance.outstandingBalance : "0.00",
        outstandingBalance: balance.outstandingBalance,
        transactionType: "JAMA",
        description: rawDescription,
        requiresConfirmation: hasDebt,
        needsClarification: !hasDebt,
        clarificationQuestion: hasDebt
          ? null
          : `${customer.name} ka koi udhaar baaki nahi hai (Current balance: ₹0.00).`,
        options: [],
      },
    };
  }

  if (canonicalIntent === "ADD_CREDIT" || canonicalIntent === "RECORD_REPAYMENT") {
    const txType = canonicalIntent === "ADD_CREDIT" ? "UDHAAR" : "JAMA";
    const validAmount = optionalPositiveDecimalSchema.safeParse(rawAmount);
    const amountVal = validAmount.success ? validAmount.data : null;
    const ready = customer !== null && amountVal !== null;

    return {
      status: ready ? "confirmation_required" : "clarification_required",
      selectedOptionId,
      intent: canonicalIntent,
      parsed: {
        status: ready ? "confirmation_required" : "clarification_required",
        originalInput: originalInput || "",
        identifiedCustomer: customer.name,
        intent: canonicalIntent,
        customer,
        amount: amountVal,
        transactionType: txType,
        description: rawDescription,
        requiresConfirmation: ready,
        needsClarification: !ready,
        clarificationQuestion: ready
          ? null
          : "Amount missing hai. Kripya amount batayein.",
        options: [],
      },
    };
  }

  if (canonicalIntent === "CREATE_CUSTOMER") {
    const validInitial = optionalPositiveDecimalSchema.safeParse(rawAmount);
    const initialUdhaarAmount = validInitial.success ? validInitial.data : null;
    const ready = Boolean(rawCustomerName);

    return {
      status: ready ? "confirmation_required" : "clarification_required",
      selectedOptionId,
      intent: "CREATE_CUSTOMER",
      parsed: {
        status: ready ? "confirmation_required" : "clarification_required",
        originalInput: originalInput || "",
        identifiedCustomer: rawCustomerName,
        intent: "CREATE_CUSTOMER",
        customer: null,
        customerName: rawCustomerName,
        phone: null,
        initialUdhaarAmount,
        amount: null,
        transactionType: null,
        description: rawDescription,
        requiresConfirmation: ready,
        needsClarification: !ready,
        clarificationQuestion: ready
          ? null
          : "Naye customer ka naam kya hai? Please specify the customer name.",
        options: [],
      },
    };
  }

  throw customerService.createHttpError(400, "Unsupported clarification intent");
}

module.exports = {
  ALLOWED_INTENTS,
  ALLOWED_CLARIFICATION_INTENTS,
  parseVoiceCommand,
  extractIntentWithGemini,
  resolveClarificationChoice,
  normalizeClarificationOptions,
};
