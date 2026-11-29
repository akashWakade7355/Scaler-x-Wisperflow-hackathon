const crypto = require("node:crypto");
const { Prisma } = require("@prisma/client");
const prisma = require("../config/prisma");
const {
  createHttpError,
  parseCustomerId,
  computeCustomerBalance,
} = require("./customer.service");

/**
 * Format transaction record with fixed 2-decimal string amount.
 */
function formatTransaction(tx) {
  return {
    ...tx,
    amount: new Prisma.Decimal(tx.amount).toFixed(2),
  };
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
  const parsedCustomerId = parseCustomerId(customerId);
  const decimalAmount = new Prisma.Decimal(amount);
  const effectiveKey = idempotencyKey || crypto.randomUUID();

  try {
    const created = await prisma.$transaction(async (tx) => {
      // Lock the parent Customer row to serialize balance checks & insertions per customer
      const lockedCustomers = await tx.$queryRaw`
        SELECT id, name FROM "Customer" WHERE id = ${parsedCustomerId} FOR UPDATE
      `;

      if (!lockedCustomers || lockedCustomers.length === 0) {
        throw createHttpError(404, "Customer not found");
      }

      const existing = await tx.transaction.findUnique({
        where: { idempotencyKey: effectiveKey },
        select: {
          id: true,
          customerId: true,
          type: true,
          amount: true,
          description: true,
          originalText: true,
          idempotencyKey: true,
          createdAt: true,
        },
      });

      if (existing) {
        throw createHttpError(
          409,
          "Duplicate transaction request",
          formatTransaction(existing)
        );
      }

      if (type === "JAMA") {
        const balanceSummary = await computeCustomerBalance(tx, parsedCustomerId);
        if (decimalAmount.greaterThan(balanceSummary.outstandingBalanceDecimal)) {
          throw createHttpError(
            400,
            `Repayment amount (${decimalAmount.toFixed(2)}) exceeds outstanding balance (${balanceSummary.outstandingBalance})`
          );
        }
      }

      return tx.transaction.create({
        data: {
          customerId: parsedCustomerId,
          type,
          amount: decimalAmount,
          description: description || null,
          originalText: originalText || null,
          idempotencyKey: effectiveKey,
        },
        select: {
          id: true,
          customerId: true,
          type: true,
          amount: true,
          description: true,
          originalText: true,
          idempotencyKey: true,
          createdAt: true,
        },
      });
    });

    return formatTransaction(created);
  } catch (error) {
    // Fallback if a concurrent duplicate slipped past before commit
    if (error && error.code === "P2002") {
      const existing = await prisma.transaction.findUnique({
        where: { idempotencyKey: effectiveKey },
        select: {
          id: true,
          customerId: true,
          type: true,
          amount: true,
          description: true,
          originalText: true,
          idempotencyKey: true,
          createdAt: true,
        },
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
 * Retrieve transactions sorted newest first, with optional customerId and type filters.
 */
async function getTransactions({ customerId, type }) {
  const where = {};

  if (customerId !== undefined) {
    where.customerId = customerId;
  }

  if (type !== undefined) {
    where.type = type;
  }

  const transactions = await prisma.transaction.findMany({
    where,
    select: {
      id: true,
      customerId: true,
      type: true,
      amount: true,
      description: true,
      originalText: true,
      idempotencyKey: true,
      createdAt: true,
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
  getTransactions,
};
