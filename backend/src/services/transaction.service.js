const crypto = require("node:crypto");
const { Prisma } = require("@prisma/client");
const prisma = require("../config/prisma");
const {
  createHttpError,
  parseCustomerId,
  formatSignedAmount,
  computeCustomerBalance,
} = require("./customer.service");
const { getTodayBoundsIST } = require("./dashboard.service");

const TRANSACTION_SELECT = {
  id: true,
  customerId: true,
  type: true,
  amount: true,
  description: true,
  originalText: true,
  idempotencyKey: true,
  createdAt: true,
};

/**
 * Format transaction record with fixed 2-decimal magnitude and shopkeeper-signed amount.
 */
function formatTransaction(tx) {
  return {
    ...tx,
    amount: new Prisma.Decimal(tx.amount).abs().toFixed(2),
    signedAmount: formatSignedAmount(tx.type, tx.amount),
  };
}

/**
 * Run a customer-locked atomic transaction with idempotency and P2002 duplicate protection.
 */
async function withLockedCustomerTransaction(rawCustomerId, idempotencyKey, buildTxData) {
  const parsedCustomerId = parseCustomerId(rawCustomerId);
  const effectiveKey = idempotencyKey || crypto.randomUUID();

  try {
    const created = await prisma.$transaction(async (tx) => {
      const lockedCustomers = await tx.$queryRaw`
        SELECT id, name FROM "Customer" WHERE id = ${parsedCustomerId} FOR UPDATE
      `;

      if (!lockedCustomers || lockedCustomers.length === 0) {
        throw createHttpError(404, "Customer not found");
      }

      const existing = await tx.transaction.findUnique({
        where: { idempotencyKey: effectiveKey },
        select: TRANSACTION_SELECT,
      });

      if (existing) {
        throw createHttpError(
          409,
          "Duplicate transaction request",
          formatTransaction(existing)
        );
      }

      const data = await buildTxData(tx, lockedCustomers[0]);

      return tx.transaction.create({
        data: {
          ...data,
          customerId: parsedCustomerId,
          idempotencyKey: effectiveKey,
        },
        select: TRANSACTION_SELECT,
      });
    });

    return formatTransaction(created);
  } catch (error) {
    if (error && error.code === "P2002") {
      const existing = await prisma.transaction.findUnique({
        where: { idempotencyKey: effectiveKey },
        select: TRANSACTION_SELECT,
      });

      throw createHttpError(
        409,
        "Duplicate transaction request",
        existing ? formatTransaction(existing) : undefined
      );
    }

    throw error;
  }
}

/**
 * Record a UDHAAR or JAMA transaction atomically.
 * Locks the customer row with FOR UPDATE so concurrent JAMA checks stay consistent.
 */
async function recordTransaction({
  customerId,
  type,
  amount,
  description,
  originalText,
  idempotencyKey,
}) {
  const decimalAmount = new Prisma.Decimal(amount);

  return withLockedCustomerTransaction(
    customerId,
    idempotencyKey,
    async (tx, customer) => {
      if (type === "JAMA") {
        const balanceSummary = await computeCustomerBalance(tx, customer.id);
        if (decimalAmount.greaterThan(balanceSummary.outstandingBalanceDecimal)) {
          throw createHttpError(
            400,
            `Repayment amount (${decimalAmount.toFixed(2)}) exceeds outstanding balance (${balanceSummary.outstandingBalance})`
          );
        }
      }

      return {
        type,
        amount: decimalAmount,
        description: description || null,
        originalText: originalText || null,
      };
    }
  );
}

/**
 * Atomically read the customer's actual outstanding balance under a row lock
 * and record a JAMA transaction for the entire remaining amount.
 */
async function repayFullBalance({
  customerId,
  description,
  originalText,
  idempotencyKey,
}) {
  return withLockedCustomerTransaction(
    customerId,
    idempotencyKey,
    async (tx, customer) => {
      const balanceSummary = await computeCustomerBalance(tx, customer.id);
      if (balanceSummary.outstandingBalanceDecimal.lessThanOrEqualTo(0)) {
        throw createHttpError(
          400,
          `${customer.name} has no pending outstanding balance`
        );
      }

      return {
        type: "JAMA",
        amount: balanceSummary.outstandingBalanceDecimal,
        description: description || "Full outstanding balance cleared",
        originalText: originalText || null,
      };
    }
  );
}

/**
 * Retrieve transactions sorted newest first, with optional customerId, type, and period ("today" in Asia/Kolkata) filters.
 */
async function getTransactions({ customerId, type, period }) {
  const where = {};

  if (customerId !== undefined) {
    where.customerId = customerId;
  }

  if (type !== undefined) {
    where.type = type;
  }

  if (period === "today") {
    const { start, end } = getTodayBoundsIST();
    where.createdAt = {
      gte: start,
      lt: end,
    };
  }

  const transactions = await prisma.transaction.findMany({
    where,
    select: {
      ...TRANSACTION_SELECT,
      customer: {
        select: {
          id: true,
          name: true,
          phone: true,
        },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });

  return transactions.map(formatTransaction);
}

module.exports = {
  recordTransaction,
  repayFullBalance,
  getTransactions,
};
