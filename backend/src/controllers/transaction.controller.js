const { Prisma } = require("@prisma/client");
const { z } = require("zod");
const transactionService = require("../services/transaction.service");
const {
  createHttpError,
  parseCustomerId,
} = require("../services/customer.service");

const MAX_DECIMAL_AMOUNT = new Prisma.Decimal("99999999.99");

const amountSchema = z
  .union([z.string(), z.number()], {
    error: "Amount is required",
  })
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine((val) => /^\d+(?:\.\d+)?$/.test(val), {
    message: "Amount must be a valid positive number",
  })
  .refine((val) => !val.includes(".") || val.split(".")[1].length <= 2, {
    message: "Amount can have at most 2 decimal places",
  })
  .refine((val) => {
    const dec = new Prisma.Decimal(val);
    return dec.greaterThan(0) && dec.lessThanOrEqualTo(MAX_DECIMAL_AMOUNT);
  }, {
    message: "Amount must be greater than zero",
  });

const recordTransactionSchema = z.object({
  customerId: z.union([z.number(), z.string()], {
    error: "customerId is required",
  }),
  type: z.enum(["UDHAAR", "JAMA"], {
    error: "Transaction type must be UDHAAR or JAMA",
  }),
  amount: amountSchema,
  description: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => val || null),
  originalText: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => val || null),
  idempotencyKey: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => val || null),
});

const repayFullSchema = z.object({
  customerId: z.union([z.number(), z.string()], {
    error: "customerId is required",
  }),
  description: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => val || null),
  originalText: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => val || null),
  idempotencyKey: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => val || null),
});

const listTransactionsQuerySchema = z.object({
  customerId: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val === "" ? undefined : val)),
  type: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val === "" ? undefined : val))
    .refine((val) => val === undefined || val === "UDHAAR" || val === "JAMA", {
      message: "Transaction type filter must be UDHAAR or JAMA",
    }),
  period: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val === "" ? undefined : val))
    .refine((val) => val === undefined || val === "today", {
      message: "Period filter must be today",
    }),
});

async function recordTransaction(req, res, next) {
  try {
    const parsed = recordTransactionSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid request body";
      return next(createHttpError(400, message));
    }

    const transaction = await transactionService.recordTransaction(parsed.data);

    return res.status(201).json({
      success: true,
      message: "Transaction recorded successfully",
      data: transaction,
    });
  } catch (error) {
    return next(error);
  }
}

async function getTransactions(req, res, next) {
  try {
    const parsed = listTransactionsQuerySchema.safeParse(req.query ?? {});

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid query parameters";
      return next(createHttpError(400, message));
    }

    const filters = {
      type: parsed.data.type,
      period: parsed.data.period,
    };

    if (parsed.data.customerId !== undefined) {
      filters.customerId = parseCustomerId(parsed.data.customerId);
    }

    const transactions = await transactionService.getTransactions(filters);

    return res.status(200).json({
      success: true,
      data: transactions,
    });
  } catch (error) {
    return next(error);
  }
}

async function repayFull(req, res, next) {
  try {
    const parsed = repayFullSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid request body";
      return next(createHttpError(400, message));
    }

    const transaction = await transactionService.repayFullBalance(parsed.data);

    return res.status(201).json({
      success: true,
      message: "Full outstanding balance cleared successfully",
      data: transaction,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  recordTransaction,
  repayFull,
  getTransactions,
};
